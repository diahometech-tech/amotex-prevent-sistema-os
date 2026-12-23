import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, canAccessCondominio } from '@/lib/auth';
import { podeEditarCondominio, podeVerReservatorios } from '@/lib/roles';
import { canalValido } from '@/lib/sensorlog';
import { sensorEmUso } from '@/lib/sensor-servico';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  if (!podeVerReservatorios(session.role) || !(await canAccessCondominio(session, id))) {
    return NextResponse.json({ error: 'Você não tem acesso a este condomínio.' }, { status: 403 });
  }
  const reservatorios = await Database.getReservatoriosByCondominio(id);
  return NextResponse.json({ reservatorios });
}

// POST — cadastra reservatório, incluindo o de-para com o nome usado pela
// SensorLog (é a chave que resolve um alerta ao condomínio certo). Só admin.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session || !podeEditarCondominio(session.role)) {
    return NextResponse.json({ error: 'Apenas administradores podem cadastrar reservatórios.' }, { status: 403 });
  }
  try {
    const { nome_interno, nome_sensorlog, tipo, capacidade_litros, canal_sensorlog: canal } = await request.json();
    const canal_sensorlog = String(canal ?? '').trim() || null;
    if (!nome_interno || !nome_sensorlog || !tipo) {
      return NextResponse.json({ error: 'Preencha nome interno, nome na SensorLog e tipo.' }, { status: 400 });
    }
    if (canal_sensorlog && !canalValido(canal_sensorlog)) {
      return NextResponse.json({ error: 'O id do canal é um número negativo, como -1001234567890.' }, { status: 400 });
    }
    if (sensorEmUso(await Database.getReservatorios(), { condominio_id: id, canal_sensorlog, nome_sensorlog })) {
      return NextResponse.json({ error: 'Já existe um reservatório com esse nome na SensorLog neste canal.' }, { status: 409 });
    }
    const reservatorio = await Database.createReservatorio({
      condominio_id: id, nome_interno, nome_sensorlog, tipo, capacidade_litros, canal_sensorlog,
    });
    return NextResponse.json({ success: true, reservatorio });
  } catch (e) {
    console.error('Erro ao criar reservatório:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
