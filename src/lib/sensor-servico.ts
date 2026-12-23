// Ingestão de uma mensagem de canal de sensor: grava, resolve o reservatório,
// registra o alerta e diz se o gestor deve ser avisado. O n8n só transporta
// (Telegram → aqui → Telegram). Nesta fase nenhuma OS é aberta sozinha.
import { Database, type Reservatorio, type SensorMensagem } from './db';
import { chaveSensor, deveAvisar, lerMensagemSensor, REPETICAO_AVISO_MS, ROTULO_EVENTO } from './sensorlog';
import { escaparMarkdown } from './telegram-texto';

export interface EntradaSensor {
  canal_id: string;
  canal_nome?: string;
  message_id: number;
  /** Instante da mensagem no Telegram (ISO). */
  recebido_em: string;
  texto: string;
}

export type ResultadoSensor =
  | { status: 'ignorada' | 'duplicada' | 'leitura' | 'canal_sem_vinculo' | 'sensor_sem_vinculo' | 'nao_reconhecida' | 'alerta'; avisar: false }
  | { status: 'sensor_sem_vinculo' | 'nao_reconhecida' | 'alerta'; avisar: true; mensagem: string };

export function acharReservatorio(lista: Reservatorio[], canalId: string, sensor: string): Reservatorio | null {
  return lista.find((r) => r.canal_sensorlog === canalId && chaveSensor(r.nome_sensorlog) === chaveSensor(sensor)) ?? null;
}

function linkDashboard(): string {
  const base = process.env.APP_URL?.replace(/\/$/, '');
  return base ? `\n${base}/dashboard` : '';
}

export async function receberMensagemSensor(entrada: EntradaSensor): Promise<ResultadoSensor> {
  const lida = lerMensagemSensor(entrada.texto);
  if (!lida) return { status: 'ignorada', avisar: false };

  const reservatorios = await Database.getReservatorios();
  const reservatorio = acharReservatorio(reservatorios, entrada.canal_id, lida.sensor);
  // Vincular um canal a um reservatório é o que o autoriza: canal que ninguém
  // vinculou é guardado e aparece no painel, mas nunca dispara aviso.
  const canalVinculado = reservatorios.some((r) => r.canal_sensorlog === entrada.canal_id);
  const anteriores = canalVinculado
    ? await Database.getSensorMensagens({ canal_id: entrada.canal_id, limite: 200 })
    : [];

  const gravada: SensorMensagem | null = await Database.insertSensorMensagem({
    canal_id: entrada.canal_id,
    canal_nome: entrada.canal_nome,
    message_id: entrada.message_id,
    sensor: lida.sensor,
    texto: entrada.texto,
    evento: lida.tipo === 'evento' ? lida.evento : null,
    reservatorio_id: reservatorio?.id ?? null,
    recebido_em: entrada.recebido_em,
  });
  if (!gravada) return { status: 'duplicada', avisar: false };

  try {
    if (!canalVinculado) return { status: 'canal_sem_vinculo', avisar: false };

    if (!reservatorio) {
      const jaVisto = anteriores.some((m) => chaveSensor(m.sensor) === chaveSensor(lida.sensor));
      if (jaVisto) return { status: 'sensor_sem_vinculo', avisar: false };
      return {
        status: 'sensor_sem_vinculo',
        avisar: true,
        mensagem: `Sensor sem vínculo no canal ${escaparMarkdown(entrada.canal_nome ?? entrada.canal_id)}: ${escaparMarkdown(lida.sensor)}. Cadastre o reservatório no sistema.${linkDashboard()}`,
      };
    }

    await Database.updateReservatorio(reservatorio.id, { ultima_mensagem_recebida_em: entrada.recebido_em });
    if (lida.tipo === 'leitura') return { status: 'leitura', avisar: false };

    const condominio = await Database.getCondominioById(reservatorio.condominio_id);
    const onde = `${escaparMarkdown(condominio?.nome ?? 'Condomínio')} · ${escaparMarkdown(reservatorio.nome_interno)}`;
    const agora = Date.parse(entrada.recebido_em);

    if (!lida.evento) {
      const recente = anteriores.some((m) => m.reservatorio_id === reservatorio.id && m.evento === null
        && agora - new Date(m.recebido_em).getTime() < REPETICAO_AVISO_MS);
      if (recente) return { status: 'nao_reconhecida', avisar: false };
      return {
        status: 'nao_reconhecida',
        avisar: true,
        mensagem: `Mensagem de sensor não reconhecida\n${onde}\n${escaparMarkdown(entrada.texto.slice(0, 300))}${linkDashboard()}`,
      };
    }

    const historico = await Database.getAlertasByReservatorio(reservatorio.id);
    const [anterior] = [...historico].sort((a, b) => new Date(b.recebido_em).getTime() - new Date(a.recebido_em).getTime());
    const lidaAntes = anterior?.texto_original ? lerMensagemSensor(anterior.texto_original) : null;
    const nivelAnterior = lidaAntes?.tipo === 'evento' ? lidaAntes.nivel : null;
    await Database.createAlerta({
      reservatorio_id: reservatorio.id,
      texto_original: entrada.texto,
      evento: lida.evento,
      classificado_por: 'regra',
      recebido_em: entrada.recebido_em,
    });
    if (!deveAvisar(lida.evento, anterior ? { ...anterior, nivel: nivelAnterior } : null, agora, lida.nivel)) return { status: 'alerta', avisar: false };

    const nivel = lida.nivel === null ? '' : ` (${String(lida.nivel).replace('.', ',')}%)`;
    const suspeita = lida.suspeita ? '\nLeitura fora do possível: confira o sensor.' : '';
    return {
      status: 'alerta',
      avisar: true,
      mensagem: `*Alerta de sensor*\n${onde}\n${ROTULO_EVENTO[lida.evento]}${nivel}${suspeita}${linkDashboard()}`,
    };
  } catch (e) {
    // Desfaz a marca de "já recebida" para o reenvio do n8n processar de novo.
    await Database.deleteSensorMensagem(gravada.id).catch(() => {});
    throw e;
  }
}

/** Ids dos alertas do mesmo reservatório — para não abrir duas OS do mesmo problema. */
export async function osAbertaDoReservatorio(reservatorioId: string) {
  const alertas = new Set((await Database.getAlertasByReservatorio(reservatorioId)).map((a) => a.id));
  const oss = await Database.getOSs();
  return oss.find((o) => o.alerta_id && alertas.has(o.alerta_id) && o.status !== 'finalizada' && o.status !== 'cancelada') ?? null;
}

/**
 * Mesmo canal não pode ter dois sensores com o mesmo nome. Sem canal cadastrado,
 * a checagem vale dentro do próprio condomínio.
 */
export function sensorEmUso(
  lista: Reservatorio[],
  novo: { condominio_id: string; canal_sensorlog?: string | null; nome_sensorlog: string },
  ignorarId?: string
): boolean {
  return lista.some((r) => r.id !== ignorarId
    && chaveSensor(r.nome_sensorlog) === chaveSensor(novo.nome_sensorlog)
    && (novo.canal_sensorlog ? r.canal_sensorlog === novo.canal_sensorlog : r.condominio_id === novo.condominio_id));
}
