import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { isEscritorio } from '@/lib/roles';
import { acharReservatorio } from '@/lib/sensor-servico';

const LIMITE_PADRAO = 100;
const LIMITE_MAXIMO = 500;

// GET /api/alertas — alertas recebidos (mais recentes primeiro), pro
// "Dashboard Consolidado (Admin)" do PRD. Gestor e secretária (o
// Dashboard é do escritório); activity-logs/session-logs seguem só admin.
//
// ?limit=N devolve os N mais recentes (padrão 100, teto 500): o histórico
// cresce indefinidamente com a integração SensorLog, então sem teto cada
// carregamento do dashboard ficaria progressivamente mais pesado.
//
// Cada alerta vem com `reservatorio` e `condominio` resolvidos. O alerta
// guarda só reservatorio_id, e sozinho ele não diz nada pra quem lê o
// dashboard ("de qual caixa? de qual condomínio?"). Resolver isso no cliente
// exigiria varrer os reservatórios condomínio a condomínio (N+1); aqui sai
// em duas leituras, independente da quantidade de alertas.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !isEscritorio(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito ao escritório.' }, { status: 403 });
  }

  const limitParam = Number(request.nextUrl.searchParams.get('limit'));
  const limit = Number.isFinite(limitParam) && limitParam > 0
    ? Math.min(limitParam, LIMITE_MAXIMO)
    : LIMITE_PADRAO;

  const [todos, reservatorios, condominios, oss, semReservatorio] = await Promise.all([
    Database.getAlertas(),
    Database.getReservatorios(),
    Database.getCondominios(),
    Database.getOSs(),
    Database.getSensorMensagens({ reservatorio_id: null, limite: 500 }),
  ]);

  // Sensores que já mandaram mensagem e ainda não têm reservatório vinculado:
  // um por canal + nome, para o gestor copiar o id do canal no cadastro.
  const semVinculo = new Map<string, { canal_id: string; canal_nome?: string; sensor: string; recebido_em: string }>();
  for (const m of semReservatorio) {
    const chave = `${m.canal_id}|${m.sensor.toLowerCase()}`;
    if (semVinculo.has(chave) || acharReservatorio(reservatorios, m.canal_id, m.sensor)) continue;
    semVinculo.set(chave, { canal_id: m.canal_id, canal_nome: m.canal_nome, sensor: m.sensor, recebido_em: m.recebido_em });
  }

  // OS ainda aberta por reservatório (vinda de um alerta dele).
  const reservatorioDoAlerta = new Map(todos.map((a) => [a.id, a.reservatorio_id]));
  const osAberta = new Map<string, string>();
  for (const o of oss) {
    const reservatorioId = o.alerta_id ? reservatorioDoAlerta.get(o.alerta_id) : undefined;
    if (reservatorioId && o.status !== 'finalizada' && o.status !== 'cancelada') osAberta.set(reservatorioId, o.id);
  }

  const porReservatorio = new Map(reservatorios.map((r) => [r.id, r]));
  const porCondominio = new Map(condominios.map((c) => [c.id, c]));

  // Um alerta cujo reservatório não resolve não é descartado: é exatamente o
  // caso de de-para faltando/apagado que o PRD manda nunca engolir em
  // silêncio — chega com reservatorio/condominio nulos pra UI sinalizar.
  const alertas = todos.slice(0, limit).map((a) => {
    const reservatorio = porReservatorio.get(a.reservatorio_id) ?? null;
    const condominio = reservatorio ? porCondominio.get(reservatorio.condominio_id) ?? null : null;
    return {
      ...a,
      os_aberta_id: osAberta.get(a.reservatorio_id) ?? null,
      reservatorio: reservatorio && { id: reservatorio.id, nome_interno: reservatorio.nome_interno, tipo: reservatorio.tipo },
      condominio: condominio && { id: condominio.id, nome: condominio.nome },
    };
  });

  return NextResponse.json({ alertas, sem_vinculo: [...semVinculo.values()] });
}
