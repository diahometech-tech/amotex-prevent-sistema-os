import { NextRequest, NextResponse } from 'next/server';
import { Database, Reservatorio } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { canalValido } from '@/lib/sensorlog';
import { sensorEmUso } from '@/lib/sensor-servico';

type RouteContext = { params: Promise<{ id: string }> };

const TIPOS: Reservatorio['tipo'][] = ['cisterna', 'superior', 'torre'];

// PATCH /api/reservatorios/[id] — edita reservatório existente. Só admin,
// mesma regra do POST em condominios/[id]/reservatorios.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Apenas administradores podem editar reservatórios.' }, { status: 403 });
  }
  try {
    const { nome_interno, nome_sensorlog, tipo, capacidade_litros, canal_sensorlog: canal } = await request.json();
    // Ausente = não mexe; vazio ou null = desvincula o canal.
    const canal_sensorlog = canal === undefined ? undefined : String(canal ?? '').trim() || null;
    if (canal_sensorlog && !canalValido(canal_sensorlog)) {
      return NextResponse.json({ error: 'O id do canal é um número negativo, como -1001234567890.' }, { status: 400 });
    }

    // PATCH é atualização parcial: campo ausente é permitido, mas campo
    // presente e vazio corromperia o registro — stripUndefined em db.ts só
    // filtra undefined, então "" passaria direto pro banco se não barrarmos
    // aqui, igual ao POST já faz.
    const camposTexto: [string, unknown][] = [
      ['nome interno', nome_interno],
      ['nome na SensorLog', nome_sensorlog],
      ['tipo', tipo],
    ];
    for (const [campo, valor] of camposTexto) {
      if (valor !== undefined && (typeof valor !== 'string' || valor.trim() === '')) {
        return NextResponse.json({ error: `Campo "${campo}" não pode ficar em branco.` }, { status: 400 });
      }
    }
    if (tipo !== undefined && !TIPOS.includes(tipo)) {
      return NextResponse.json({ error: 'Tipo de reservatório inválido.' }, { status: 400 });
    }
    // capacidade_litros: null é aceito de propósito (limpa o valor
    // cadastrado); qualquer outro valor precisa ser número positivo.
    if (
      capacidade_litros !== undefined && capacidade_litros !== null &&
      (typeof capacidade_litros !== 'number' || !Number.isFinite(capacidade_litros) || capacidade_litros <= 0)
    ) {
      return NextResponse.json({ error: 'Capacidade em litros deve ser um número positivo.' }, { status: 400 });
    }
    if (
      nome_interno === undefined && nome_sensorlog === undefined &&
      tipo === undefined && capacidade_litros === undefined && canal_sensorlog === undefined
    ) {
      return NextResponse.json({ error: 'Nenhum campo para atualizar foi enviado.' }, { status: 400 });
    }

    // Canal + nome é a chave que resolve um alerta ao condomínio certo — mesma
    // checagem do POST, excluindo o próprio registro.
    if (nome_sensorlog !== undefined || canal_sensorlog !== undefined) {
      const todos = await Database.getReservatorios();
      const atual = todos.find((r) => r.id === id);
      if (atual && sensorEmUso(todos, {
        condominio_id: atual.condominio_id,
        canal_sensorlog: canal_sensorlog === undefined ? atual.canal_sensorlog : canal_sensorlog,
        nome_sensorlog: nome_sensorlog ?? atual.nome_sensorlog,
      }, id)) {
        return NextResponse.json({ error: 'Já existe um reservatório com esse nome na SensorLog neste canal.' }, { status: 409 });
      }
    }

    const reservatorio = await Database.updateReservatorio(id, {
      nome_interno, nome_sensorlog, tipo, capacidade_litros, canal_sensorlog,
    });
    if (!reservatorio) {
      return NextResponse.json({ error: 'Reservatório não encontrado.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, reservatorio });
  } catch (e) {
    console.error('Erro ao editar reservatório:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
