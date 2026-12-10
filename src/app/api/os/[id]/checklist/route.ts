import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, podeOperarOS } from '@/lib/auth';
import { podeOperarCampo, osEncerrada } from '@/lib/roles';
import { lerCorpoJson } from '@/lib/corpo-requisicao';

const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;

type RouteContext = { params: Promise<{ id: string }> };

// POST /api/os/[id]/checklist — adiciona item ao checklist (o técnico pode
// incluir verificação extra pedida na hora pelo síndico — roteiro guiado,
// mas flexível). Gestor ou técnico (campo), só nas OS que vê.
// `client_id` (opcional) vem da fila offline do celular: se o item já foi gravado e a resposta se
// perdeu, o reenvio devolve o mesmo item (`repetido: true`) em vez de criar outro. Esse caminho vem
// ANTES da trava de OS encerrada (o item já existe e está no PDF).
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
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
  // Mesmo critério do cadastro de equipamento: técnico só mexe na OS que já é dele.
  if (session.role === 'tecnico' && os.tecnico_id !== session.id) {
    return NextResponse.json({ error: 'Assuma a OS antes de mexer no checklist.' }, { status: 403 });
  }
  try {
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const { descricao, equipamento_id, obrigatorio, client_id } = lido.corpo ?? {};
    let clientId: string | undefined;
    if (client_id !== undefined && client_id !== null && client_id !== '') {
      if (typeof client_id !== 'string' || !CLIENT_ID.test(client_id)) {
        return NextResponse.json({ error: 'Identificador do envio inválido.' }, { status: 400 });
      }
      clientId = client_id;
      const ja = (await Database.getChecklistByOS(id)).find((i) => i.client_id === clientId);
      if (ja) return NextResponse.json({ success: true, item: ja, repetido: true });
    }
    if (osEncerrada(os)) return NextResponse.json({ error: 'OS encerrada.' }, { status: 409 });
    if (!descricao || typeof descricao !== 'string' || !descricao.trim()) {
      return NextResponse.json({ error: 'Descreva o item do checklist.' }, { status: 400 });
    }
    // Item ligado a equipamento vira exigência de foto: o equipamento tem de ser deste condomínio.
    if (equipamento_id !== undefined && equipamento_id !== null && equipamento_id !== '') {
      const eq = typeof equipamento_id === 'string' ? await Database.getEquipamentoById(equipamento_id) : null;
      if (!eq || eq.condominio_id !== os.condominio_id) {
        return NextResponse.json({ error: 'Equipamento não encontrado neste condomínio.' }, { status: 400 });
      }
    }
    let item;
    try {
      item = await Database.createChecklistItem({
        os_id: id, descricao: descricao.trim(), equipamento_id, obrigatorio, ...(clientId ? { client_id: clientId } : {}),
      });
    } catch (e) {
      // Dois envios do mesmo client_id ao mesmo tempo: o índice único barra o segundo.
      if (clientId && (e as { code?: string } | null)?.code === '23505') {
        const ja = (await Database.getChecklistByOS(id)).find((i) => i.client_id === clientId);
        if (ja) return NextResponse.json({ success: true, item: ja, repetido: true });
      }
      throw e;
    }
    return NextResponse.json({ success: true, item });
  } catch (e) {
    console.error('Erro ao criar item de checklist:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
