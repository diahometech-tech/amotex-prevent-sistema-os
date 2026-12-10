import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { avisarPausasVencidas } from '@/lib/pausa-servidor';

// POST /api/integracoes/pausas-avisar — chamado pelo n8n (agendado, a cada
// minuto), não por gente. Manda "Sua pausa acabou" a quem gastou o saldo com a
// pausa ainda aberta. É um reforço: o aviso também sai quando alguém consulta
// as pausas e por um temporizador no servidor. Mesmo segredo do resumo diário
// (header X-Amotex-Secret = N8N_WEBHOOK_SECRET).
export async function POST(request: NextRequest) {
  const segredo = process.env.N8N_WEBHOOK_SECRET;
  if (!segredo) return NextResponse.json({ error: 'Integração não configurada.' }, { status: 503 });
  const enviado = request.headers.get('x-amotex-secret') ?? '';
  const a = Buffer.from(enviado);
  const b = Buffer.from(segredo);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  return NextResponse.json({ avisados: await avisarPausasVencidas() });
}
