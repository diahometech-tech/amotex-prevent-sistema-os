import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { podePlanejarPreventivas } from '@/lib/roles';
import { normalizarRegioesAtuacao } from '@/lib/regioes';
import { aplicarDistribuicao, calcularDistribuicao, escopoValido, type PropostaConfirmada } from '@/lib/distribuir-rotas';

// POST /api/os/preventivas/distribuir — "Sugerir por região". Gestor e secretária.
// Corpo: { de, ate, incluirAtribuidas?, confirmar?, propostas? } (datas AAAA-MM-DD).
// Sem `confirmar` devolve só a proposta (nada é gravado). Com `confirmar: true`
// grava as `propostas` que o gestor aprovou (já com as trocas dele): o servidor
// confere cada uma de novo e ignora a que não vale mais. Regras em
// src/lib/rotas-regiao.ts e src/lib/distribuir-rotas.ts.
export async function POST(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !podePlanejarPreventivas(session.role)) {
    return NextResponse.json({ error: 'Apenas o escritório distribui as rotas de preventivas.' }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const periodo = escopoValido(body?.de, body?.ate);
    if (typeof periodo === 'string') return NextResponse.json({ error: periodo }, { status: 400 });
    const escopo = { ...periodo, incluirAtribuidas: body?.incluirAtribuidas === true };

    if (body?.confirmar === true) {
      if (!Array.isArray(body.propostas) || body.propostas.length === 0 || body.propostas.length > 1000) {
        return NextResponse.json({ error: 'Nada para aplicar.' }, { status: 400 });
      }
      const propostas: PropostaConfirmada[] = body.propostas.filter(
        (p: unknown): p is PropostaConfirmada =>
          !!p && typeof p === 'object' &&
          typeof (p as PropostaConfirmada).os_id === 'string' &&
          typeof (p as PropostaConfirmada).tecnico_id === 'string' &&
          typeof (p as PropostaConfirmada).data === 'string'
      );
      const r = await aplicarDistribuicao(session.name, escopo, propostas);
      return NextResponse.json({ success: true, ...r });
    }
    // Regiões ajustadas só para esta sugestão (id do técnico → regiões); não gravam nada.
    const temporarias: Record<string, string[]> = {};
    if (body?.regioesTemporarias && typeof body.regioesTemporarias === 'object' && !Array.isArray(body.regioesTemporarias)) {
      for (const [id, regioes] of Object.entries(body.regioesTemporarias as Record<string, unknown>)) {
        const ok = normalizarRegioesAtuacao(regioes);
        if (ok === undefined) return NextResponse.json({ error: 'Região inválida.' }, { status: 400 });
        temporarias[id] = ok;
      }
    }
    return NextResponse.json(await calcularDistribuicao(escopo, undefined, temporarias));
  } catch (e) {
    console.error('Erro ao distribuir rotas por região:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
