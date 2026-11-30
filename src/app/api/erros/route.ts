import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, getClientIp, canManageUsers } from '@/lib/auth';
import { checkRateLimit, recordFailure } from '@/lib/rate-limit';
import { cortar, ehRuidoDeTela, LIMITES_ERRO } from '@/lib/erros-sistema';

export const dynamic = 'force-dynamic';

const JANELA_MS = 60_000;
const MAX_POR_JANELA = 30;

// POST /api/erros — a tela (celular ou computador) avisa que quebrou.
// Aceita SEM sessão de propósito: a tela de login também pode quebrar, e
// sessão vencida no meio do uso não pode esconder o erro. Em troca, limita por
// IP (30 por minuto; acima disso responde 204 sem gravar, para o navegador não
// tentar de novo) e filtra o ruído também aqui.
export async function POST(request: NextRequest) {
  const chave = `erros:${getClientIp(request)}`;
  if (!checkRateLimit(chave, JANELA_MS, MAX_POR_JANELA).allowed) return new NextResponse(null, { status: 204 });
  // Todo envio conta (não só falha): o limite é de volume.
  recordFailure(chave, JANELA_MS, MAX_POR_JANELA);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 });
  }
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
  const mensagem = texto(body?.mensagem);
  if (!mensagem) return NextResponse.json({ error: 'Informe a mensagem do erro.' }, { status: 400 });

  const detalhe = texto(body.detalhe);
  if (ehRuidoDeTela(mensagem, detalhe)) return new NextResponse(null, { status: 204 });

  const session = getSessionFromRequest(request);
  try {
    await Database.registrarErro({
      origem: 'tela',
      mensagem: cortar(mensagem, LIMITES_ERRO.mensagem),
      detalhe: detalhe ? cortar(detalhe, LIMITES_ERRO.detalhe) : undefined,
      rota: texto(body.rota) ? cortar(String(body.rota), LIMITES_ERRO.rota) : undefined,
      navegador: texto(body.navegador) ? cortar(String(body.navegador), LIMITES_ERRO.navegador) : undefined,
      ...(session ? { papel: session.role, usuario: session.name } : {}),
    });
  } catch {
    // Sem console.error: com o banco fora, logar aqui só gera mais erro para registrar.
    return NextResponse.json({ error: 'Não foi possível registrar.' }, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}

// GET /api/erros — lista para a tela do gestor.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !canManageUsers(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito ao gestor.' }, { status: 403 });
  }
  return NextResponse.json({ erros: await Database.getErros() });
}
