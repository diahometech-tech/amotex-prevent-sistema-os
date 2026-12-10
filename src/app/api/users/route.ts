import { NextRequest, NextResponse } from 'next/server';
import { Database, type User } from '@/lib/db';
import { getSessionFromRequest, canManageUsers } from '@/lib/auth';
import { isAdmin, isEscritorio, isPapelValido, isTecnico } from '@/lib/roles';
import { normalizarEspecialidade, normalizarTelegramChatId } from '@/lib/usuario-campos';
import { normalizarRegioesAtuacao } from '@/lib/regioes';

function safe(u: User) {
  const { senha_hash: _senha_hash, ...rest } = u;
  return rest;
}

// GET /api/users — lista usuários (sem senha).
//
// Admin recebe a lista completa (é a tela de gestão de usuários).
// Técnico recebe só id/nome dos OUTROS técnicos ativos: ele também abre OS
// (POST /api/os aceita admin e técnico) e precisa preencher o seletor de
// "técnico responsável" — sem isso o seletor ficava sempre vazio pra ele,
// porque a rota respondia 403 e o erro era engolido no client.
// Deliberadamente NÃO expõe síndicos, logins, papéis nem condominio_id: pra
// preencher o seletor basta id e nome. Síndico continua bloqueado.
// Secretária recebe a forma completa, mas só da equipe (sem síndicos): ela
// atribui técnico e marca o plantão, e precisa de especialidade/plantão.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !(isEscritorio(session.role) || isTecnico(session.role))) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }

  const users = await Database.getUsers();
  // app_ativo = tem a notificação do celular ligada (src/lib/push.ts). Só
  // quem gere a equipe vê; o técnico recebe a lista reduzida.
  const comApp = isEscritorio(session.role) ? new Set(await Database.getUsuarioIdsComPush()) : new Set<string>();
  const comAppFlag = (u: User) => ({ ...safe(u), app_ativo: comApp.has(u.id) });
  if (!isAdmin(session.role)) {
    if (isEscritorio(session.role)) {
      const equipe = users.filter((u) => u.papel !== 'sindico').map(comAppFlag);
      return NextResponse.json({ users: equipe });
    }
    const tecnicos = users
      .filter((u) => u.papel === 'tecnico' && u.ativo)
      .map((u) => ({ id: u.id, nome: u.nome }));
    return NextResponse.json({ users: tecnicos });
  }
  return NextResponse.json({ users: users.map(comAppFlag) });
}

// POST /api/users — cria usuário. Só admin.
export async function POST(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !canManageUsers(session.role)) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }
  try {
    const body = await request.json();
    const { nome, login, senha, papel, condominio_id } = body;
    if (!nome || !login || !senha || !papel) {
      return NextResponse.json({ error: 'Preencha nome, login, senha e papel.' }, { status: 400 });
    }
    if (!isPapelValido(papel)) {
      return NextResponse.json({ error: 'Papel inválido.' }, { status: 400 });
    }
    if (papel === 'sindico' && !condominio_id) {
      return NextResponse.json({ error: 'Informe o condomínio do síndico.' }, { status: 400 });
    }
    const especialidade = papel === 'tecnico' ? normalizarEspecialidade(body.especialidade ?? null) : null;
    if (especialidade === undefined) return NextResponse.json({ error: 'Especialidade inválida.' }, { status: 400 });
    const telegram_chat_id = normalizarTelegramChatId(body.telegram_chat_id ?? null);
    if (telegram_chat_id === undefined) {
      return NextResponse.json({ error: 'ID do Telegram inválido (só números).' }, { status: 400 });
    }
    const regioes_atuacao = papel === 'tecnico' ? normalizarRegioesAtuacao(body.regioes_atuacao ?? null) : [];
    if (regioes_atuacao === undefined) return NextResponse.json({ error: 'Região de atuação inválida.' }, { status: 400 });
    const exists = await Database.getUserByLogin(login);
    if (exists) {
      return NextResponse.json({ error: 'Este login já existe.' }, { status: 409 });
    }
    const user = await Database.createUser({
      nome, login, senha, papel, condominio_id,
      especialidade: especialidade ?? undefined,
      telegram_chat_id: telegram_chat_id ?? undefined,
      regioes_atuacao,
    });
    return NextResponse.json({ success: true, user: safe(user) });
  } catch (e) {
    console.error('Erro ao criar usuário:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
