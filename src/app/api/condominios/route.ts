import { NextRequest, NextResponse } from 'next/server';
import { Database, type Contato } from '@/lib/db';
import { telefonesDoLocal } from '@/lib/endereco';
import { condominioParaPapel, getSessionFromRequest, isScopedToOwnCondominio, type SessionUser } from '@/lib/auth';
import { lerCorpoJson } from '@/lib/corpo-requisicao';
import { MSG_DUPLICADO_BLOQUEADO, MSG_DUPLICADO_CONFIRMAR, acharParecidos, avaliarDuplicado, prepararCadastroTecnico } from '@/lib/cadastro-tecnico';
import { nivelPadraoDoPapel } from '@/lib/contato-acesso';
import { enviarPushUsuarios } from '@/lib/push';
import { isEscritorio, podeEditarCondominio } from '@/lib/roles';
import { validarCadastro } from '@/lib/financeiro/cadastro';
import { ehIdRepetido, idDoCliente } from '@/lib/id-cliente';

// Condomínio cadastrado sem sinal que já tinha chegado: devolve o mesmo.
async function condominioJaGravado(session: SessionUser, id: string): Promise<NextResponse | null> {
  const condominio = await Database.getCondominioById(id);
  return condominio ? NextResponse.json({ success: true, condominio: condominioParaPapel(session.role, condominio), repetido: true }) : null;
}
const ID_INVALIDO = () => NextResponse.json({ error: 'Identificador do envio inválido.' }, { status: 400 });

// GET /api/condominios — lista condomínios. Escritório vê todos; síndico só o
// próprio; técnico todos (25/11). Campos de contrato só pro escritório.
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });

  const all = await Database.getCondominios();
  let visiveis = all;
  if (isScopedToOwnCondominio(session.role)) {
    const user = await Database.getUserById(session.id);
    visiveis = all.filter((c) => c.id === user?.condominio_id);
  } else if (!isEscritorio(session.role)) {
    if (session.role !== 'tecnico') return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
    // Técnico vê todos os condomínios (25/11): cadastra equipamentos e
    // contatos onde for à visita.
  }
  // Telefone pra ligar ao chegar (rota do dia): uma leitura de contatos pra
  // todos os condomínios, agrupada em memória — não uma consulta por item.
  const contatosPorCondominio = new Map<string, Contato[]>();
  for (const ct of await Database.getContatosAtivos()) {
    const l = contatosPorCondominio.get(ct.condominio_id);
    if (l) l.push(ct); else contatosPorCondominio.set(ct.condominio_id, [ct]);
  }
  return NextResponse.json({
    condominios: visiveis.map((c) => ({
      ...condominioParaPapel(session.role, c),
      contato_local: telefonesDoLocal(c, contatosPorCondominio.get(c.id) ?? [])[0] ?? null,
    })),
  });
}

// Cadastro rápido do técnico (10/12): chegou num condomínio que não está no
// sistema. Só os campos de src/lib/cadastro-tecnico.ts (o resto do corpo é
// descartado), sempre marcado pendente de revisão. Se já existe um condomínio
// bem parecido, devolve 409 com a lista até ele confirmar que é outro.
async function cadastrarComoTecnico(request: NextRequest, session: SessionUser) {
  const lido = await lerCorpoJson(request);
  if (lido.resposta) return lido.resposta;
  const idNovo = idDoCliente((lido.corpo as { id?: unknown } | null)?.id);
  if (idNovo === null) return ID_INVALIDO();
  if (idNovo) {
    const ja = await condominioJaGravado(session, idNovo);
    if (ja) return ja;
  }
  const prep = prepararCadastroTecnico(lido.corpo && typeof lido.corpo === 'object' ? lido.corpo : {}, session.name, new Date().toISOString());
  if (!prep.ok) return NextResponse.json({ error: prep.erro }, { status: 400 });
  const { dados, zelador, confirmarNovo } = prep.valor;
  try {
    const parecidos = acharParecidos({ nome: dados.nome ?? '', endereco: dados.endereco, bairro: dados.bairro }, await Database.getCondominios());
    // Trava de duplicado (18/12): muito parecido não passa nem confirmando; parecido exige confirmação.
    const situacao = avaliarDuplicado(parecidos, confirmarNovo);
    if (situacao !== 'livre') {
      return NextResponse.json(
        { error: situacao === 'bloqueado' ? MSG_DUPLICADO_BLOQUEADO : MSG_DUPLICADO_CONFIRMAR, parecidos, bloqueado: situacao === 'bloqueado' },
        { status: 409 }
      );
    }
    const limpo = Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== null && v !== undefined));
    const condominio = await Database.createCondominio({ ...limpo, id: idNovo });
    await Database.createAuditLog({
      entidade: 'condominio', entidade_id: condominio.id, acao: 'CADASTRO_RAPIDO_TECNICO', ator: session.name,
      detalhe: { confirmou_novo: confirmarNovo, parecidos: parecidos.map((p) => p.nome) },
    });
    let zeladorCadastrado = false;
    if (zelador) {
      await Database.createContato({
        condominio_id: condominio.id, papel: 'zelador', nome: zelador.nome, canal_preferencial: 'whatsapp',
        identificador_canal: zelador.telefone, nivel_escalonamento: nivelPadraoDoPapel('zelador'),
      });
      zeladorCadastrado = true;
    }
    // Avisa o escritório (gestor e secretária) para revisar. Não segura a resposta do técnico.
    void Database.getUsers()
      .then((users) =>
        enviarPushUsuarios(
          users.filter((u) => u.ativo && isEscritorio(u.papel)).map((u) => u.id),
          {
            titulo: 'Condomínio novo para revisar',
            corpo: `${condominio.nome} foi cadastrado por ${session.name}. Confira os dados.`,
            url: '/condominios',
            tag: 'condominio-novo',
          }
        )
      )
      .catch(() => {});
    return NextResponse.json({ success: true, condominio: condominioParaPapel(session.role, condominio), zelador_cadastrado: zeladorCadastrado });
  } catch (e) {
    if (idNovo && ehIdRepetido(e)) {
      const ja = await condominioJaGravado(session, idNovo);
      if (ja) return ja;
    }
    console.error('Erro no cadastro rápido de condomínio:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}

// POST /api/condominios — cria condomínio. Gestor: cadastro completo.
// Técnico: cadastro rápido (campos mínimos, fica pendente de revisão).
export async function POST(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (session?.role === 'tecnico') return cadastrarComoTecnico(request, session);
  if (!session || !podeEditarCondominio(session.role)) {
    return NextResponse.json({ error: 'Apenas administradores podem cadastrar condomínios.' }, { status: 403 });
  }
  let idNovo: string | null | undefined;
  try {
    const corpo = await request.json();
    idNovo = idDoCliente(corpo?.id);
    if (idNovo === null) return ID_INVALIDO();
    if (idNovo) {
      const ja = await condominioJaGravado(session, idNovo);
      if (ja) return ja;
    }
    const { dados, erro } = validarCadastro(corpo);
    if (erro) return NextResponse.json({ error: erro }, { status: 400 });
    if (!dados.nome) return NextResponse.json({ error: 'Informe o nome do condomínio.' }, { status: 400 });
    // Nome pode repetir (há "Panorama" em bairros diferentes); CNPJ não.
    if (dados.cnpj) {
      const outro = (await Database.getCondominios()).find((c) => c.cnpj === dados.cnpj);
      if (outro) return NextResponse.json({ error: `CNPJ já cadastrado em "${outro.nome}".` }, { status: 409 });
    }
    const limpo = Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== null));
    const condominio = await Database.createCondominio({ ...limpo, id: idNovo });
    return NextResponse.json({ success: true, condominio });
  } catch (e) {
    if (idNovo && ehIdRepetido(e)) {
      const ja = await condominioJaGravado(session, idNovo);
      if (ja) return ja;
    }
    console.error('Erro ao criar condomínio:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
