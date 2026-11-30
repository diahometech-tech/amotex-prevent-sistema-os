import { NextResponse } from 'next/server';
import { Database } from '@/lib/db';

// Sempre consulta o banco na hora (o Next não pode servir resposta guardada).
export const dynamic = 'force-dynamic';

const LIMITE_MS = 8000;

// GET /api/health — usado pelo monitor externo. Responde 200 só se o banco
// responde dentro de 8 s. Sem detalhe do erro na resposta e SEM console.error
// de propósito: com o banco fora, logar aqui alimentaria o registro de erros
// (que grava no próprio banco) a cada checagem.
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Database.ping(),
      new Promise<never>((_, rejeita) => {
        timer = setTimeout(() => rejeita(new Error('timeout')), LIMITE_MS);
      }),
    ]);
    return NextResponse.json({ ok: true, banco: 'ok' }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: false, banco: 'fora' }, { status: 503 });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
