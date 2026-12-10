import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, podeOperarOS } from '@/lib/auth';
import { podeOperarCampo, osEncerrada } from '@/lib/roles';
import { horaDeCampoValida, pisoDaOS } from '@/lib/hora-campo';

type RouteContext = { params: Promise<{ id: string; itemId: string }> };

// PATCH /api/os/[id]/checklist/[itemId] — marca ou desmarca o item. Corpo { concluido: boolean };
// sem corpo = marcar (compatível com a fila e chamadas antigas). Gestor ou técnico (campo), só nas OS que vê.
// `feito_em` (opcional): hora do toque quando o técnico marcou SEM SINAL e o item subiu depois
// pela fila offline (src/lib/hora-campo.ts decide se vale; senão grava a hora do servidor).
// Repetir o mesmo pedido não muda nada (nem a hora já gravada): a fila reenvia se a resposta se perdeu.
// Marcar e desmarcar só enquanto a OS não está finalizada/cancelada e, para o técnico, só na OS dele.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id, itemId } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session || !podeOperarCampo(session.role)) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }
  const os = await Database.getOSById(id);
  if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  // Escrita: o técnico só mexe na OS que é dele (ver a OS de outro é só leitura).
  if (!podeOperarOS(session, os)) {
    return NextResponse.json({ error: 'Esta OS não está com você. Assuma a OS antes de mexer nela.' }, { status: 403 });
  }
  // O item tem que ser desta OS (antes bastava saber o id de qualquer item).
  const doChecklist = await Database.getChecklistByOS(id);
  if (!doChecklist.some((i) => i.id === itemId)) {
    return NextResponse.json({ error: 'Item não encontrado.' }, { status: 404 });
  }
  let concluido = true;
  let feitoEm: unknown;
  try {
    const corpo = await request.json();
    if (corpo && typeof corpo.concluido === 'boolean') concluido = corpo.concluido;
    feitoEm = corpo?.feito_em;
  } catch {
    // sem corpo (ou corpo inválido) = marcar, como sempre foi
  }
  // Mesma regra nos dois sentidos: OS encerrada não muda, e o técnico só mexe na OS dele.
  if (osEncerrada(os)) return NextResponse.json({ error: 'OS encerrada.' }, { status: 409 });
  if (session.role === 'tecnico' && os.tecnico_id !== session.id) {
    return NextResponse.json({ error: 'Assuma a OS antes de mexer no checklist.' }, { status: 403 });
  }
  const atual = doChecklist.find((i) => i.id === itemId);
  // Já está assim: nada a gravar (reenvio da fila; preserva a hora do primeiro toque).
  if (atual && atual.concluido === concluido) return NextResponse.json({ success: true, item: atual });
  const quando = horaDeCampoValida(feitoEm, Date.now(), pisoDaOS(os)) ?? undefined;
  const item = concluido
    ? await Database.concluirChecklistItem(itemId, quando)
    : await Database.setChecklistItemConcluido(itemId, false);
  if (!item) return NextResponse.json({ error: 'Item não encontrado.' }, { status: 404 });
  if (!concluido && atual?.concluido) {
    await Database.createAuditLog({
      entidade: 'os',
      entidade_id: id,
      acao: 'CHECKLIST_DESMARCADO',
      ator: session.name,
      detalhe: { item_id: itemId, descricao: item.descricao },
    });
  }
  return NextResponse.json({ success: true, item });
}
