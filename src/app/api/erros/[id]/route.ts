import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, canManageUsers } from '@/lib/auth';

// PATCH /api/erros/[id] — o gestor marca o erro como resolvido. Se o erro
// acontecer de novo, o registro reabre sozinho (ver mesclarErro).
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = getSessionFromRequest(request);
  if (!session || !canManageUsers(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito ao gestor.' }, { status: 403 });
  }
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || body.resolvido !== true) {
    return NextResponse.json({ error: 'Informe { "resolvido": true }.' }, { status: 400 });
  }
  const achou = await Database.resolverErro(id, session.name);
  if (!achou) return NextResponse.json({ error: 'Erro não encontrado.' }, { status: 404 });
  await Database.createAuditLog({ entidade: 'erro_sistema', entidade_id: id, acao: 'ERRO_RESOLVIDO', ator: session.name });
  return NextResponse.json({ ok: true });
}
