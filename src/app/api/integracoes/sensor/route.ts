import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { Database } from '@/lib/db';
import { canalValido } from '@/lib/sensorlog';
import { receberMensagemSensor } from '@/lib/sensor-servico';

const TEXTO_MAXIMO = 2000;

// POST /api/integracoes/sensor — chamado pelo n8n a cada publicação em canal
// onde o bot dos sensores é admin. Autenticado pelo mesmo segredo das demais
// integrações (header X-Amotex-Secret = N8N_WEBHOOK_SECRET).
// Corpo: { canal_id, canal_nome, message_id, data (segundos Unix), texto }.
// Resposta: { status, avisar, mensagem?, destinatarios? } — o n8n só entrega.
export async function POST(request: NextRequest) {
  const segredo = process.env.N8N_WEBHOOK_SECRET;
  if (!segredo) return NextResponse.json({ error: 'Integração não configurada.' }, { status: 503 });
  const a = Buffer.from(request.headers.get('x-amotex-secret') ?? '');
  const b = Buffer.from(segredo);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });

  const corpo = await request.json().catch(() => null);
  const canal_id = String(corpo?.canal_id ?? '');
  const message_id = Number(corpo?.message_id);
  const data = Number(corpo?.data);
  const texto = typeof corpo?.texto === 'string' ? corpo.texto.slice(0, TEXTO_MAXIMO) : '';
  if (!canalValido(canal_id) || !Number.isSafeInteger(message_id) || !Number.isFinite(data) || data <= 0) {
    return NextResponse.json({ error: 'Informe canal_id, message_id e data.' }, { status: 400 });
  }

  try {
    const resultado = await receberMensagemSensor({
      canal_id,
      canal_nome: typeof corpo.canal_nome === 'string' ? corpo.canal_nome.slice(0, 200) : undefined,
      message_id,
      recebido_em: new Date(data * 1000).toISOString(),
      texto,
    });
    if (!resultado.avisar) return NextResponse.json(resultado);
    const destinatarios = (await Database.getUsers())
      .filter((u) => u.ativo && u.papel === 'admin' && u.telegram_chat_id)
      .map((u) => ({ nome: u.nome, telegram_chat_id: u.telegram_chat_id }));
    return NextResponse.json({ ...resultado, destinatarios });
  } catch (e) {
    console.error('Erro ao receber mensagem de sensor:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
