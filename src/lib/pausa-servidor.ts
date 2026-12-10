// Pausa do técnico — parte de servidor (banco + aviso). As regras puras estão
// em src/lib/pausa.ts. Só servidor: importa o banco e o push.
import { Database, type PausaTecnico } from './db';
import {
  msAteSaldoAcabar,
  osEmAtendimento,
  pausasParaAvisarFim,
  SALDO_PAUSA_MIN,
  type PausaDto,
} from './pausa';
import { enviarPushUsuarios } from './push';

// Quanto do passado a tela precisa: o dia de hoje (até 24 h) + uma pausa
// esquecida aberta desde ontem. 36 h cobre os dois.
const JANELA_MS = 36 * 60 * 60 * 1000;

export function desdeDaJanela(agora: number): string {
  return new Date(agora - JANELA_MS).toISOString();
}

export function paraDto(p: PausaTecnico): PausaDto {
  return { id: p.id, inicio: p.inicio, fim: p.fim ?? null };
}

/** O que a tela do técnico precisa: pausas recentes, o saldo e se há OS em atendimento. */
export async function estadoDoTecnico(tecnicoId: string, agora: number = Date.now()) {
  const [pausas, oss] = await Promise.all([
    Database.getPausasDesde(desdeDaJanela(agora), tecnicoId),
    Database.getOSs(),
  ]);
  const os = osEmAtendimento(oss, tecnicoId);
  return {
    saldo_min: SALDO_PAUSA_MIN,
    pausas: pausas.map(paraDto),
    os_em_andamento: os ? { id: os.id, condominio_id: os.condominio_id } : null,
  };
}

/**
 * Manda "Sua pausa acabou" a quem gastou o saldo com a pausa ainda aberta.
 * Grava a marca ANTES de enviar: duas chamadas ao mesmo tempo não avisam duas
 * vezes. Nunca lança. Chamada por quem consulta o estado, por um temporizador
 * ao iniciar a pausa e pela rota de integração (n8n, a cada minuto).
 */
export async function avisarPausasVencidas(agora: number = Date.now()): Promise<number> {
  try {
    const abertas = await Database.getPausasAbertas();
    if (abertas.length === 0) return 0;
    const ids = [...new Set(abertas.map((p) => p.tecnico_id))];
    const recentes = (await Promise.all(ids.map((id) => Database.getPausasDesde(desdeDaJanela(agora), id)))).flat();
    const avisar = pausasParaAvisarFim(recentes, agora, SALDO_PAUSA_MIN);
    for (const p of avisar) {
      await Database.marcarAvisoPausa(p.id, new Date(agora).toISOString());
      await enviarPushUsuarios([p.tecnico_id], {
        titulo: 'Sua pausa acabou',
        corpo: `Os ${SALDO_PAUSA_MIN} min de pausa de hoje acabaram. Toque para voltar ao trabalho.`,
        url: '/rotas',
        tag: 'pausa-fim',
      });
    }
    return avisar.length;
  } catch (e) {
    console.error('[pausa] erro ao avisar pausas vencidas:', (e as Error)?.message);
    return 0;
  }
}

/** Temporizador de melhor esforço: o aviso sai na hora, mesmo sem ninguém consultando. */
export function agendarAvisoDePausa(pausas: { inicio: string; fim?: string | null }[], agora: number = Date.now()) {
  const ms = msAteSaldoAcabar(pausas, agora, SALDO_PAUSA_MIN);
  if (ms === null) return;
  const t = setTimeout(() => void avisarPausasVencidas(), ms + 1000);
  t.unref?.();
}

