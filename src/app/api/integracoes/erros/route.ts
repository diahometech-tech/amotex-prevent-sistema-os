import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { Database } from '@/lib/db';
import { formatarAlertaErros } from '@/lib/erros-sistema';

export const dynamic = 'force-dynamic';

const JANELA_PADRAO_MS = 10 * 60_000;
const JANELA_MAXIMA_MS = 24 * 3_600_000;

// GET /api/integracoes/erros?desde=ISO — chamado pelo n8n (a cada poucos
// minutos), não por gente. Mesma autenticação do resumo diário (header
// X-Amotex-Secret = N8N_WEBHOOK_SECRET). Devolve os erros que ABRIRAM desde
// `desde` (novos ou reabertos e ainda não resolvidos), o texto pronto e os
// gestores com Telegram — o n8n só entrega.
export async function GET(request: NextRequest) {
  const segredo = process.env.N8N_WEBHOOK_SECRET;
  if (!segredo) return NextResponse.json({ error: 'Integração não configurada.' }, { status: 503 });
  const enviado = request.headers.get('x-amotex-secret') ?? '';
  const a = Buffer.from(enviado);
  const b = Buffer.from(segredo);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });

  // `desde` ausente ou inválido = últimos 10 min; nunca além de 24 h (um
  // parâmetro velho não pode despejar o histórico inteiro no Telegram).
  const agora = Date.now();
  const pedido = Date.parse(request.nextUrl.searchParams.get('desde') ?? '');
  const desde = Math.max(Number.isFinite(pedido) ? pedido : agora - JANELA_PADRAO_MS, agora - JANELA_MAXIMA_MS);

  const [erros, users] = await Promise.all([Database.getErros(), Database.getUsers()]);
  const abertos = erros.filter((e) => !e.resolvido_em).length;
  const novos = erros.filter((e) => !e.resolvido_em && Date.parse(e.aberto_em) >= desde);
  const base = (process.env.APP_URL ?? '').replace(/\/+$/, '') || 'https://os.amotexprevent.com.br';
  const destinatarios = users
    .filter((u) => u.ativo && u.papel === 'admin' && u.telegram_chat_id)
    .map((u) => ({ nome: u.nome, telegram_chat_id: u.telegram_chat_id }));

  return NextResponse.json({
    // O stack não vai: o n8n não precisa dele e o texto do aviso não o usa.
    novos: novos.map(({ detalhe: _detalhe, ...resto }) => resto),
    abertos,
    temAlgo: novos.length > 0,
    mensagem: formatarAlertaErros(novos, abertos, `${base}/admin/erros`),
    destinatarios,
  });
}
