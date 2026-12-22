import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { podePlanejarPreventivas } from '@/lib/roles';
import { hojeISO } from '@/lib/os-agenda';
import { lerDiasUteisPreventiva, lerMetaVisitas } from '@/lib/meta-visitas';
import { preventivaAberta } from '@/lib/reorganizar-fila';
import { calcularReagendamento, mesesDestino } from '@/lib/reagendar-atrasadas';

// POST /api/os/preventivas/reagendar-atrasadas — gestor e secretária.
// Corpo: { mes: 'YYYY-MM', confirmar?: boolean }. Sem `confirmar` devolve a
// prévia (nada é gravado); com `confirmar: true` recalcula e aplica: muda a
// data das atrasadas e cancela as que duplicariam. Regra em
// src/lib/reagendar-atrasadas.ts. Cada OS tem o seu registro na auditoria.
export async function POST(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !podePlanejarPreventivas(session.role)) {
    return NextResponse.json({ error: 'Apenas o escritório reagenda preventivas.' }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const hoje = hojeISO();
    const mes = typeof body?.mes === 'string' ? body.mes : '';
    if (!mesesDestino(hoje).includes(mes)) {
      return NextResponse.json({ error: 'Escolha o mês de destino.' }, { status: 400 });
    }
    const [oss, condominios, users, meta, diasUteis] = await Promise.all([
      Database.getOSs(), Database.getCondominios(), Database.getUsers(), lerMetaVisitas(), lerDiasUteisPreventiva(),
    ]);
    const { itens, erro } = calcularReagendamento({
      oss, hoje, mesDestino: mes, meta, diasUteis,
      frequencia: new Map(condominios.map((c) => [c.id, c.preventivas_por_mes])),
    });
    if (erro) return NextResponse.json({ error: erro }, { status: 400 });

    if (body?.confirmar !== true) {
      const nomeCond = new Map(condominios.map((c) => [c.id, c.nome]));
      const nomeTec = new Map(users.map((u) => [u.id, u.nome]));
      // Atrasadas já iniciadas (técnico chegou) não mudam: só informa.
      const iniciadas = oss.filter(
        (o) => o.tipo === 'preventiva' && o.status !== 'finalizada' && o.status !== 'cancelada' && !preventivaAberta(o) &&
          !!o.data_programada && o.data_programada < `${hoje.slice(0, 7)}-01`
      ).length;
      return NextResponse.json({
        meta, iniciadas,
        itens: itens.map((i) => ({ ...i, condominio_nome: nomeCond.get(i.condominio_id) ?? '', tecnico_nome: nomeTec.get(i.tecnico_id ?? '') ?? 'Sem técnico' })),
      });
    }

    let movidas = 0;
    let canceladas = 0;
    for (const i of itens) {
      // Confere de novo: o técnico pode ter chegado ou alguém mudado a data.
      const atual = await Database.getOSById(i.os_id);
      if (!atual || !preventivaAberta(atual) || atual.data_programada !== i.de) continue;
      if (i.acao === 'cancelar') {
        const ok = await Database.cancelarOS(i.os_id, `preventiva atrasada de ${i.de}; o condomínio já tem preventiva em ${mes}`, session.name, { reagendamento_lote: mes });
        if (ok) canceladas++;
      } else {
        await Database.updateOS(i.os_id, { data_programada: i.para });
        await Database.createAuditLog({
          entidade: 'os', entidade_id: i.os_id, acao: 'REAGENDADA_LOTE', ator: session.name,
          detalhe: { de: i.de, para: i.para, mes },
        });
        movidas++;
      }
    }
    return NextResponse.json({ success: true, movidas, canceladas });
  } catch (e) {
    console.error('Erro ao reagendar preventivas atrasadas:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
