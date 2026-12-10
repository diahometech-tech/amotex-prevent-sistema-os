import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { isEscritorio, podeGerirRotaDoDia } from '@/lib/roles';
import { dataValida, normalizarPartidaTipo } from '@/lib/rota-dia';
import { gerarRotaDeNovo, salvarOrdemDoDia, salvarPartidaDoDia } from '@/lib/rota-dia-servico';
import { temCoordenada } from '@/lib/rotas-regiao';

// GET /api/rotas/dia?data=AAAA-MM-DD — de onde parte a rota de cada técnico no dia
// e a ordem manual salva (se houver), mais o ponto de saída "de casa" de cada
// técnico. Escritório vê todos; o técnico só o próprio.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !(isEscritorio(session.role) || session.role === 'tecnico')) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }
  const data = request.nextUrl.searchParams.get('data');
  if (!dataValida(data)) return NextResponse.json({ error: 'Data inválida.' }, { status: 400 });
  const soEu = session.role === 'tecnico';
  const [rotas, users] = await Promise.all([Database.getRotasDia(data, data), Database.getUsers()]);
  const casas = users
    .filter((u) => u.papel === 'tecnico' && u.ativo && (!soEu || u.id === session.id) && temCoordenada({ lat: u.partida_lat, lng: u.partida_lng }))
    .map((u) => ({ tecnico_id: u.id, rotulo: u.partida_rotulo ?? '', lat: u.partida_lat as number, lng: u.partida_lng as number }));
  return NextResponse.json({ rotas: soEu ? rotas.filter((r) => r.tecnico_id === session.id) : rotas, casas });
}

// PUT /api/rotas/dia — só o escritório (gestor e secretária).
// Corpo: { tecnico_id, data, acao: 'partida', partida_tipo, partida_condominio_id? }
//      | { tecnico_id, data, acao: 'ordem', ordem: string[] }   (ids de condomínio)
//      | { tecnico_id, data, acao: 'gerar' }                    (apaga a ordem manual)
export async function PUT(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !podeGerirRotaDoDia(session.role)) {
    return NextResponse.json({ error: 'Só o escritório define a partida e a ordem da rota.' }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    if (typeof body?.tecnico_id !== 'string' || !dataValida(body?.data)) {
      return NextResponse.json({ error: 'Informe o técnico e o dia.' }, { status: 400 });
    }
    const base = { ator: session.name, tecnicoId: body.tecnico_id as string, data: body.data as string };
    let r;
    if (body.acao === 'partida') {
      const tipo = normalizarPartidaTipo(body.partida_tipo);
      if (!tipo) return NextResponse.json({ error: 'Ponto de partida inválido.' }, { status: 400 });
      r = await salvarPartidaDoDia({ ...base, tipo, condominioId: body.partida_condominio_id });
    } else if (body.acao === 'ordem') {
      r = await salvarOrdemDoDia({ ...base, ordem: body.ordem });
    } else if (body.acao === 'gerar') {
      r = await gerarRotaDeNovo(base);
    } else {
      return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
    }
    if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
    return NextResponse.json({ success: true, rota: r.valor });
  } catch (e) {
    console.error('Erro ao salvar a rota do dia:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
