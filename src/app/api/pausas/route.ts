import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { lerCorpoJson } from '@/lib/corpo-requisicao';
import { podePausar, podeVerPausas } from '@/lib/roles';
import { decidirIniciarPausa, diaDaPausa, horaFimPausa, horaInicioPausa, montarEquipePausa, SALDO_PAUSA_MIN } from '@/lib/pausa';
import { hojeISO } from '@/lib/os-agenda';
import { agendarAvisoDePausa, avisarPausasVencidas, desdeDaJanela, estadoDoTecnico } from '@/lib/pausa-servidor';

// GET /api/pausas — técnico: a própria pausa do dia (pausas recentes, saldo e
// se há OS em atendimento; a tela calcula o contador). Gestor e secretária: o
// estado de cada técnico ativo hoje.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  const agora = Date.now();
  if (podePausar(session.role)) {
    void avisarPausasVencidas(agora);
    return NextResponse.json(await estadoDoTecnico(session.id, agora));
  }
  if (podeVerPausas(session.role)) {
    await avisarPausasVencidas(agora);
    const [users, pausas] = await Promise.all([Database.getUsers(), Database.getPausasDesde(desdeDaJanela(agora))]);
    const tecnicos = users.filter((u) => u.ativo && u.papel === 'tecnico').map((u) => ({ id: u.id, nome: u.nome }));
    return NextResponse.json({ saldo_min: SALDO_PAUSA_MIN, equipe: montarEquipePausa(tecnicos, pausas, agora, SALDO_PAUSA_MIN) });
  }
  return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
}

// POST /api/pausas  { acao: 'iniciar' | 'encerrar', em?: ISO }
// `em` é a hora do toque no aparelho (sem sinal o envio chega depois); o
// servidor só aceita se for plausível (src/lib/hora-campo.ts). Os dois são
// repetíveis: iniciar com pausa aberta e encerrar sem pausa aberta dão 200.
export async function POST(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  if (!podePausar(session.role)) return NextResponse.json({ error: 'Só o técnico usa a pausa.' }, { status: 403 });
  const lido = await lerCorpoJson(request);
  if (lido.resposta) return lido.resposta;
  const { acao, em } = lido.corpo ?? {};
  if (acao !== 'iniciar' && acao !== 'encerrar') {
    return NextResponse.json({ error: 'Ação inválida. Use iniciar ou encerrar.' }, { status: 400 });
  }
  const agora = Date.now();
  try {
    const aberta = await Database.getPausaAbertaDoTecnico(session.id);
    if (acao === 'encerrar') {
      if (aberta) await Database.encerrarPausa(aberta.id, horaFimPausa(em, agora, aberta.inicio));
      return NextResponse.json(await estadoDoTecnico(session.id, agora));
    }

    const antes = await estadoDoTecnico(session.id, agora);
    const decisao = decidirIniciarPausa(!!aberta, !!antes.os_em_andamento);
    if (decisao.acao === 'bloqueada') return NextResponse.json({ error: decisao.motivo }, { status: 409 });
    if (decisao.acao === 'iniciar') {
      const hoje = hojeISO(new Date(agora));
      const doDia = antes.pausas.filter((p) => p.fim && diaDaPausa(p.inicio) === hoje);
      const ultimoFim = doDia.map((p) => p.fim as string).sort().pop() ?? null;
      const inicio = horaInicioPausa(em, agora, ultimoFim);
      // Saldo já zerado: a pausa abre estourada desde o primeiro minuto; sem
      // "sua pausa acabou" (ele sabe) e o gestor vê o excesso crescer.
      const jaEsgotado = doDia.reduce((t, p) => t + (Date.parse(p.fim as string) - Date.parse(p.inicio)), 0) >= SALDO_PAUSA_MIN * 60_000;
      try {
        await Database.criarPausa({ tecnico_id: session.id, inicio, ...(jaEsgotado ? { aviso_fim_em: new Date(agora).toISOString() } : {}) });
      } catch (e) {
        // Dois toques ao mesmo tempo: o índice único deixou só um; o outro vira "já em pausa".
        if ((e as { code?: string })?.code !== '23505') throw e;
      }
    }
    const depois = await estadoDoTecnico(session.id, agora);
    agendarAvisoDePausa(depois.pausas, agora);
    return NextResponse.json(depois);
  } catch (e) {
    console.error('Erro na pausa:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}

