import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { tecnicoApoiaOS } from '@/lib/roles';
import { lerCorpoJson } from '@/lib/corpo-requisicao';

type RouteContext = { params: Promise<{ id: string }> };

// POST /api/os/[id]/apoio  body: { texto }
// Nota do técnico de apoio: vai para o histórico da OS ("Mateus (apoio)
// anotou: ..."). É o jeito simples de o apoio deixar observação sem mexer na
// observação da OS, que é do responsável. Foto de apoio usa a rota de fotos.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  const os = await Database.getOSById(id);
  if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  if (session.role !== 'tecnico' || !tecnicoApoiaOS(session.id, os)) {
    return NextResponse.json({ error: 'Só o técnico de apoio desta OS deixa nota aqui.' }, { status: 403 });
  }
  try {
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const texto = typeof lido.corpo?.texto === 'string' ? lido.corpo.texto.trim().slice(0, 500) : '';
    if (texto.length < 2) return NextResponse.json({ error: 'Escreva a nota.' }, { status: 400 });
    await Database.createAuditLog({ entidade: 'os', entidade_id: id, acao: 'NOTA_APOIO', ator: session.name, detalhe: { texto } });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error('Erro ao gravar nota de apoio:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
