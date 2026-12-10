import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { podeDefinirPontoDeSaida } from '@/lib/roles';
import { definirPontoDeSaida } from '@/lib/rota-dia-servico';

// PUT /api/users/[id]/partida — ponto de saída "de casa" do técnico (rota flexível).
// Corpo: { acao: 'gps', lat, lng, rotulo? }  só o próprio técnico (GPS do celular)
//      | { acao: 'condominio', condominio_id } o técnico (o dele) ou o escritório: "igual ao condomínio X"
//      | { acao: 'limpar' }                     o técnico (o dele) ou o escritório
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = getSessionFromRequest(request);
  const { id } = await params;
  if (!session || !podeDefinirPontoDeSaida(session.role, id, session.id)) {
    return NextResponse.json({ error: 'Acesso negado. O técnico grava o próprio ponto de saída.' }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const r = await definirPontoDeSaida({
      ator: session.name, tecnicoId: id, acao: body?.acao, lat: body?.lat, lng: body?.lng, rotulo: body?.rotulo,
      condominioId: body?.condominio_id, porGpsDoProprio: session.role === 'tecnico' && session.id === id,
    });
    if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
    return NextResponse.json({ success: true, ...r.valor });
  } catch (e) {
    console.error('Erro ao gravar o ponto de saída:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
