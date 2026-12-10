import { lerCorpoJson } from '@/lib/corpo-requisicao';
import { NextRequest, NextResponse } from 'next/server';
import { avisarCondominio } from '@/lib/aviso-condominio';
import { Database, FinalizacaoBloqueadaError, type OS } from '@/lib/db';
import { hojeISO, normalizarDataProgramada } from '@/lib/os-agenda';
import { getSessionFromRequest, getClientIp, podeVerOS, podeLerOS, podeOperarOS, condominioParaPapel, osParaPapel } from '@/lib/auth';
import { tecnicoApoiaOS } from '@/lib/roles';
import { avaliarAssumirOS, isEscritorio, isScopedToOwnCondominio, isTecnico, podeAgendarOS, podeApagarOS, podeCancelarOS, podeMarcarACaminho, podeOperarCampo } from '@/lib/roles';
import { enviarPushUsuarios } from '@/lib/push';
import { camposDeLocalizacao, lerLocalizacao } from '@/lib/localizacao';
import { saveAssinaturaDataUrl, saveOsPdfBuffer } from '@/lib/uploads';
import { generateOsPdf } from '@/lib/os-pdf';
import { notifyN8n } from '@/lib/notify';
import { avisarCorretiva } from '@/lib/notificacao-corretiva';
import { vinculosDaOS } from '@/lib/os-vinculos';
import { chegadaPreencheCondominio } from '@/lib/rastreio';
import { avaliarFinalizar, horaDeCampoValida, pisoDaOS } from '@/lib/hora-campo';
import { avisoRotaEspalhada } from '@/lib/aviso-rota';
import { equipamentoForaDaOS, estaAguardando, lerPrecisaVoltar, type PrecisaVoltar } from '@/lib/os-retorno';
import { criarOSRetorno } from '@/lib/os-retorno-servidor';

type RouteContext = { params: Promise<{ id: string }> };

async function pessoasDoHistorico(logs: { ator: string; detalhe?: unknown }[], tecnicoId?: string) {
  const ids = new Set<string>(tecnicoId ? [tecnicoId] : []);
  const nomes = new Set<string>();
  for (const l of logs) {
    nomes.add(l.ator);
    const d = l.detalhe as { de?: unknown; para?: unknown } | undefined;
    for (const v of [d?.de, d?.para]) if (typeof v === 'string' && v) ids.add(v);
  }
  const usuarios = await Database.getUsers();
  return usuarios
    .filter((u) => ids.has(u.id) || nomes.has(u.nome))
    .map((u) => ({ id: u.id, nome: u.nome, papel: u.papel }));
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });

  const os = await Database.getOSById(id);
  if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  // Leitura: o técnico lê qualquer OS (25/11). Escrever (PATCH, checklist,
  // fotos) exige podeOperarOS (só a OS dele) ou, para assumir, a regra abaixo.
  if (!(await podeLerOS(session, os))) {
    return NextResponse.json({ error: 'Sem acesso a esta OS.' }, { status: 403 });
  }

  const [checklist, fotos, condominio, contatosTodos, logs, vinculos, fotosDaOrigem, usuarios] = await Promise.all([
    Database.getChecklistByOS(id),
    Database.getFotosByOS(id),
    Database.getCondominioById(os.condominio_id),
    Database.getContatosByCondominio(os.condominio_id),
    Database.getAuditLogsByEntidade('os', id),
    vinculosDaOS(os, session),
    // Retorno: as fotos da visita anterior (a bomba antes de sair) servem de referência na reinstalação.
    os.tipo_vinculo === 'retorno' && os.os_origem_id ? Database.getFotosByOS(os.os_origem_id) : Promise.resolve([]),
    os.tecnicos_apoio?.length ? Database.getUsers() : Promise.resolve([]),
  ]);
  const semHistorico = isScopedToOwnCondominio(session.role) || !(await podeVerOS(session, os)) ||
    (isTecnico(session.role) && !podeOperarOS(session, os) && !tecnicoApoiaOS(session.id, os));
  const dono = os.tecnico_id ? await Database.getUserById(os.tecnico_id) : null;
  // Contrato do condomínio só pro escritório; auditoria (logs) não vai pro
  // síndico — ele vê a OS pelo Painel, não o histórico interno.
  return NextResponse.json({
    os: osParaPapel(session.role, os), checklist, fotos,
    // Contatos ativos do local (zelador etc.): a tela monta os botões "Ligar".
    // Quem vê a OS já pode ver os contatos do condomínio.
    contatos: contatosTodos.filter((c) => c.ativo),
    condominio: condominio ? condominioParaPapel(session.role, condominio) : condominio,
    // Auditoria (IP, destinatários de aviso) não vai pro síndico nem pro técnico
    // que só LÊ a OS de outro (histórico do condomínio).
    logs: semHistorico ? [] : logs,
    // Nomes e papéis de quem aparece no histórico (ator, técnicos de/para),
    // pra tela escrever "Ana (secretária) trocou o técnico de Yuri para Mateus".
    pessoas: semHistorico ? [] : await pessoasDoHistorico(logs, os.tecnico_id),
    vinculos,
    // Fotos da OS de origem (só retorno) e nomes dos técnicos de apoio (não vão pro síndico).
    fotos_origem: fotosDaOrigem,
    apoio: isScopedToOwnCondominio(session.role)
      ? []
      : usuarios.filter((u) => os.tecnicos_apoio?.includes(u.id)).map((u) => ({ id: u.id, nome: u.nome })),
    // Nome do técnico responsável: o técnico que lê a OS de outro precisa dele (faixa "OS de ...").
    tecnico_nome: dono?.nome ?? null,
  });
}

// PATCH /api/os/[id] — atualiza campos, registra assinatura, e finaliza
// (aplicando a trava de qualidade: não finaliza com checklist obrigatório
// pendente — ver Database.finalizarOS). Cada campo é checado por papel:
// campo (chegada, status, assinaturas, finalizar) = gestor e técnico; agenda
// (técnico, prioridade, chamado) = escritório e técnico; data da visita = só
// escritório; cancelar = escritório. Sempre só nas OS que a sessão vê.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  if (!podeAgendarOS(session.role) && !podeOperarCampo(session.role) && !podeCancelarOS(session.role)) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }
  const original = await Database.getOSById(id);
  if (!original) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  if (!(await podeVerOS(session, original))) {
    return NextResponse.json({ error: 'Sem acesso a esta OS.' }, { status: 403 });
  }

  try {
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const body = lido.corpo ?? {};
    const {
      a_caminho, finalizar, cancelar, motivo, assinatura_zelador, assinatura_tecnico,
      assinatura_zelador_nome, assinatura_zelador_documento, precisa_voltar, pronto_reinstalar, ...rest
    } = body;

    // Cancelar: gestor e secretária, com motivo. Passa por Database.cancelarOS (nota na
    // observação + auditoria), nunca por um PATCH solto de status.
    if (cancelar) {
      if (!podeCancelarOS(session.role)) {
        return NextResponse.json({ error: 'Só o escritório pode cancelar uma OS.' }, { status: 403 });
      }
      const texto = typeof motivo === 'string' ? motivo.trim() : '';
      if (texto.length < 3) return NextResponse.json({ error: 'Informe o motivo do cancelamento.' }, { status: 400 });
      const os = await Database.cancelarOS(id, texto.slice(0, 500), session.name);
      if (!os) return NextResponse.json({ error: 'Esta OS já foi finalizada ou cancelada.' }, { status: 409 });
      notifyN8n('os_status_changed', os, { de: original.status });
      return NextResponse.json({ success: true, os: osParaPapel(session.role, os) });
    }
    if (rest.status === 'cancelada') {
      return NextResponse.json({ error: 'Use "Cancelar OS" para cancelar.' }, { status: 400 });
    }

    // "Estou a caminho": só o técnico da OS (ou o escritório, por ele). Antes
    // da chegada e em OS aberta. Repetir não muda a hora já gravada. A hora do
    // toque só vem do aparelho sem sinal (fila offline): vale se não é futura
    // nem anterior à abertura da OS; no envio normal o servidor grava a dele.
    if (a_caminho) {
      if (!podeMarcarACaminho(session.role)) {
        return NextResponse.json({ error: 'Só o técnico da OS marca que está a caminho.' }, { status: 403 });
      }
      if (isTecnico(session.role) && original.tecnico_id !== session.id) {
        return NextResponse.json({ error: 'Assuma a OS antes de avisar que está a caminho.' }, { status: 403 });
      }
      if (original.status === 'cancelada') {
        return NextResponse.json({ error: 'Esta OS foi cancelada.' }, { status: 409 });
      }
      if (original.status === 'finalizada' || original.status === 'em_andamento' || original.entrada_em) {
        return NextResponse.json({ error: 'O técnico já chegou ao local.' }, { status: 409 });
      }
      if (original.a_caminho_em) return NextResponse.json({ success: true, os: osParaPapel(session.role, original) });
      const agora = Date.now();
      let quando = agora;
      const enviada = typeof rest.a_caminho_em === 'string' ? Date.parse(rest.a_caminho_em) : NaN;
      if (!Number.isNaN(enviada) && enviada <= agora && enviada >= new Date(original.criado_em).getTime()) quando = enviada;
      const tecnico = original.tecnico_id ? await Database.getUserById(original.tecnico_id) : null;
      const os = await Database.updateOS(id, {
        a_caminho_em: new Date(quando).toISOString(),
        a_caminho_por: tecnico?.nome ?? session.name,
      });
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'A_CAMINHO', ator: session.name,
        detalhe: { tecnico: tecnico?.nome ?? null, ip: getClientIp(request) },
      });
      if (os) await avisarCondominio(os, 'a_caminho');
      return NextResponse.json({ success: true, os: os ? osParaPapel(session.role, os) : os });
    }
    // Permissão por campo: se o corpo mistura campo e agenda, cada um é
    // checado — qualquer campo não permitido recusa o pedido inteiro.
    const camposDeCampo = ['status', 'entrada_em', 'saida_em'].filter((f) => rest[f] !== undefined);
    const mandouNomeZelador = assinatura_zelador_nome !== undefined || assinatura_zelador_documento !== undefined;
    if (finalizar || mandouNomeZelador || typeof assinatura_zelador === 'string' || typeof assinatura_tecnico === 'string') {
      camposDeCampo.push('finalizar/assinatura');
    }
    if (camposDeCampo.length > 0 && !podeOperarCampo(session.role)) {
      return NextResponse.json(
        { error: 'O trabalho de campo (chegada, andamento, assinaturas e finalizar) é do técnico ou do gestor.' },
        { status: 403 }
      );
    }
    // Técnico só trabalha na OS que é dele (podeOperarOS): ver a OS de outro é
    // só leitura. Sem assumir, não registra chegada, assinatura nem finaliza.
    if (camposDeCampo.length > 0 && !podeOperarOS(session, original)) {
      return NextResponse.json({ error: 'Assuma a OS antes de registrar a chegada ou mexer nela.' }, { status: 403 });
    }
    // "Precisa voltar" (retirada/reinstalação, aguardando peça): só junto com
    // finalizar. Os equipamentos escolhidos têm que estar na lista da OS.
    let precisaVoltar: PrecisaVoltar | null = null;
    if (precisa_voltar !== undefined && precisa_voltar !== null) {
      if (!finalizar) return NextResponse.json({ error: '"Precisa voltar" só vale ao finalizar a OS.' }, { status: 400 });
      const lida = lerPrecisaVoltar(precisa_voltar, hojeISO());
      if (!lida.ok) return NextResponse.json({ error: lida.erro }, { status: 400 });
      const doChecklist = (await Database.getChecklistByOS(id)).flatMap((i) => (i.equipamento_id ? [i.equipamento_id] : []));
      const estranho = equipamentoForaDaOS(lida.valor.equipamentos, doChecklist);
      if (estranho) return NextResponse.json({ error: 'Um dos equipamentos do retorno não está na lista desta OS.' }, { status: 400 });
      precisaVoltar = lida.valor;
    }
    // "Pronto para reinstalar": só o escritório, só retorno ainda aguardando. Tira a flag
    // junto com o resto do PATCH (data e técnico do mesmo corpo seguem o caminho normal da agenda).
    if (pronto_reinstalar) {
      if (!isEscritorio(session.role)) {
        return NextResponse.json({ error: 'Só o escritório marca a OS como pronta para reinstalar.' }, { status: 403 });
      }
      if (!estaAguardando(original)) {
        return NextResponse.json({ error: 'Esta OS não está aguardando peça ou conserto.' }, { status: 409 });
      }
    }
    // Finalizar de novo uma OS já finalizada (a fila offline reenvia quando a
    // resposta se perdeu): 200 com a OS, sem refazer PDF nem avisos. Cancelada: 409.
    // `finalizado_em` (hora do toque sem sinal) vale se for plausível (hora-campo.ts).
    let saidaEm: string | undefined;
    if (finalizar) {
      const av = avaliarFinalizar(original, session);
      if (av === 'ja_finalizada') {
        // Se a primeira tentativa finalizou mas não chegou a criar o retorno, a repetição completa;
        // se o retorno já existe, devolve o mesmo (nunca cria dois).
        let retorno;
        if (precisaVoltar) {
          try {
            retorno = (await criarOSRetorno(original, precisaVoltar, session.name)).os;
          } catch (e) {
            console.error('Erro ao criar a OS de retorno (repetição):', e);
          }
        }
        return NextResponse.json({
          success: true, os: osParaPapel(session.role, original), repetido: true,
          ...(retorno ? { retorno: { id: retorno.id, aguardando: retorno.aguardando ?? null } } : {}),
        });
      }
      if (av === 'cancelada') return NextResponse.json({ error: 'Esta OS foi cancelada.' }, { status: 409 });
      saidaEm = horaDeCampoValida(rest.finalizado_em, Date.now(), pisoDaOS(original)) ?? undefined;
    }
    // Técnico só atribui a si mesmo (assumir); passar a OS adiante é do escritório.
    if (session.role === 'tecnico' && rest.tecnico_id !== undefined && rest.tecnico_id !== session.id) {
      return NextResponse.json({ error: 'Só o escritório pode trocar o técnico da OS.' }, { status: 403 });
    }
    // Na OS de outro técnico o único pedido do técnico é assumi-la.
    if (session.role === 'tecnico' && !podeOperarOS(session, original)) {
      const soAssumir = rest.tecnico_id === session.id && Object.keys(rest).every((k) => k === 'tecnico_id');
      if (!soAssumir) {
        return NextResponse.json({ error: 'Esta OS não está com você. Assuma a OS antes de alterá-la.' }, { status: 403 });
      }
    }
    // Assumir (25/11): sem técnico = direto; de outro técnico só se ainda não
    // começou; iniciada ou encerrada = 409.
    let anteriorAssumida: { id: string; nome: string } | null = null;
    if (session.role === 'tecnico' && rest.tecnico_id === session.id && original.tecnico_id !== session.id) {
      const r = avaliarAssumirOS(session.id, original);
      const anterior = original.tecnico_id ? await Database.getUserById(original.tecnico_id) : null;
      if (r === 'encerrada') return NextResponse.json({ error: 'Esta OS já foi encerrada.' }, { status: 409 });
      if (r === 'iniciada') {
        return NextResponse.json({ error: `Esta OS já foi iniciada por ${anterior?.nome ?? 'outro técnico'}.` }, { status: 409 });
      }
      if (r === 'tomar') anteriorAssumida = { id: original.tecnico_id as string, nome: anterior?.nome ?? 'outro técnico' };
    }
    // Mudar o dia da visita é do escritório; o técnico só assume a OS (tecnico_id = ele).
    if (session.role === 'tecnico' && rest.data_programada !== undefined) {
      return NextResponse.json({ error: 'Só o escritório reagenda a visita.' }, { status: 403 });
    }
    const camposDeAgenda = [
      'tecnico_id', 'data_programada', 'prioridade', 'observacao', 'solicitante_nome', 'solicitante_telefone', 'descricao_problema',
    ].filter((f) => rest[f] !== undefined);
    if (camposDeAgenda.length > 0 && !podeAgendarOS(session.role)) {
      return NextResponse.json({ error: 'Você não pode alterar a agenda ou os dados desta OS.' }, { status: 403 });
    }
    const updates: Record<string, unknown> = {};
    for (const f of [
      'status', 'prioridade', 'tecnico_id', 'entrada_em', 'saida_em', 'observacao',
      'solicitante_nome', 'solicitante_telefone', 'descricao_problema',
    ] as const) {
      if (rest[f] !== undefined) updates[f] = rest[f];
    }
    if (pronto_reinstalar) {
      updates.aguardando = null;
      updates.previsao_retorno = null;
    }
    // tecnico_id vazio = desatribuir (o <select> manda ''; a coluna é UUID).
    if (updates.tecnico_id === '') updates.tecnico_id = null;
    // A chegada já registrada não muda: a hora que o cliente manda só vale
    // na primeira vez (e só vem do aparelho sem sinal, via fila offline — o
    // envio normal deixa o servidor gravar a hora). Hora no futuro vira agora.
    if (updates.entrada_em !== undefined) {
      const t = typeof updates.entrada_em === 'string' ? Date.parse(updates.entrada_em) : NaN;
      if (original.entrada_em || Number.isNaN(t)) delete updates.entrada_em;
      else if (t > Date.now()) updates.entrada_em = new Date().toISOString();
    }
    // Chegada no condomínio = "Cheguei no local" (OSModal e Rota do dia). Se só o
    // status mudou, o servidor grava a hora: o prazo de 3h da corretiva
    // (src/lib/os-sla.ts) conta dela.
    if (updates.status === 'em_andamento' && !original.entrada_em && updates.entrada_em === undefined) {
      updates.entrada_em = new Date().toISOString();
    }
    // Localização do celular na chegada (só na primeira, junto com a própria
    // chegada) e na finalização (a primeira que chegar — assinatura do zelador
    // ou "Finalizar"). Coordenada inválida é ignorada: nunca barra o registro.
    if (updates.entrada_em !== undefined && !original.entrada_em && original.chegada_lat == null) {
      const loc = lerLocalizacao(rest, 'chegada');
      if (loc) Object.assign(updates, camposDeLocalizacao('chegada', loc));
    }
    if ((finalizar || typeof assinatura_zelador === 'string') && podeOperarCampo(session.role) && original.finalizacao_lat == null) {
      const loc = lerLocalizacao(rest, 'finalizacao');
      if (loc) Object.assign(updates, camposDeLocalizacao('finalizacao', loc));
    }
    // Chegada numa PREVENTIVA agendada pra OUTRO dia (adiantar a próxima
    // visita, ou fazer uma atrasada): a data dela passa a ser o dia da
    // chegada, pra "feitas hoje" da rota e o painel do mês contarem no dia
    // certo. O dia sai da hora da chegada (updates.entrada_em), não do relógio
    // do servidor: chegada sem sinal só sobe depois. Corretiva não muda de
    // data (o atraso dela continua visível). Só quando o PATCH não manda data
    // (o escritório reagendando manda).
    let reagendadaNaChegada: { de: string; para: string } | null = null;
    if (
      updates.status === 'em_andamento' && !original.entrada_em && rest.data_programada === undefined &&
      original.tipo === 'preventiva' && original.data_programada
    ) {
      const diaChegada = hojeISO(new Date(updates.entrada_em as string));
      if (original.data_programada !== diaChegada) {
        reagendadaNaChegada = { de: original.data_programada, para: diaChegada };
        updates.data_programada = diaChegada;
      }
    }
    if (rest.data_programada !== undefined) {
      const data = normalizarDataProgramada(rest.data_programada);
      if (data === undefined) return NextResponse.json({ error: 'Data da visita inválida.' }, { status: 400 });
      updates.data_programada = data;
    }

    // Nome (obrigatório para finalizar) e documento (opcional) de quem assinou
    // pelo condomínio. Podem vir junto com a assinatura ou depois, num PATCH só
    // com o nome (assinatura que subiu sem nome). OS encerrada não muda mais.
    if (mandouNomeZelador) {
      if (original.status === 'finalizada' || original.status === 'cancelada') {
        return NextResponse.json({ error: 'Esta OS já foi encerrada.' }, { status: 409 });
      }
      if (assinatura_zelador_nome !== undefined) {
        const nome = typeof assinatura_zelador_nome === 'string' ? assinatura_zelador_nome.trim().slice(0, 120) : '';
        if (nome.length < 2) return NextResponse.json({ error: 'Informe o nome de quem assinou.' }, { status: 400 });
        updates.assinatura_zelador_nome = nome;
      }
      if (assinatura_zelador_documento !== undefined) {
        updates.assinatura_zelador_documento =
          typeof assinatura_zelador_documento === 'string' ? assinatura_zelador_documento.trim().slice(0, 40) : '';
      }
    }
    if (typeof assinatura_zelador === 'string') {
      const url = saveAssinaturaDataUrl(assinatura_zelador, id, 'zelador');
      if (!url) return NextResponse.json({ error: 'Assinatura do zelador em formato inválido.' }, { status: 400 });
      updates.assinatura_zelador_url = url;
    }
    if (typeof assinatura_tecnico === 'string') {
      const url = saveAssinaturaDataUrl(assinatura_tecnico, id, 'tecnico');
      if (!url) return NextResponse.json({ error: 'Assinatura do técnico em formato inválido.' }, { status: 400 });
      updates.assinatura_tecnico_url = url;
    }

    // Histórico: "Chegada registrada às 10:32". Só quando a chegada é nova.
    const registrarChegada = async (atual: OS | null) => {
      if (!atual || original.entrada_em || !updates.entrada_em) return;
      // Na finalização o aviso "finalizado" já cobre a chegada.
      if (!finalizar) await avisarCondominio(atual, 'chegou');
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'CHEGADA_REGISTRADA', ator: session.name,
        detalhe: { em: updates.entrada_em },
      });
      // Primeira chegada com boa precisão ensina ao mapa onde fica o condomínio
      // (só se ainda não há localização; nunca sobrescreve). Falha aqui não
      // atrapalha a chegada.
      try {
        const lat = updates.chegada_lat as number | undefined;
        const lng = updates.chegada_lng as number | undefined;
        if (lat !== undefined && lng !== undefined) {
          const cond = await Database.getCondominioById(atual.condominio_id);
          if (cond && chegadaPreencheCondominio(cond, { precisao_m: updates.chegada_precisao_m as number | undefined })) {
            await Database.preencherLocalizacaoCondominio(cond.id, lat, lng, 'chegada');
          }
        }
      } catch (e) {
        console.error('Erro ao gravar a localização do condomínio pela chegada:', e);
      }
    };

    if (finalizar) {
      let os;
      try {
        os = await Database.finalizarOS(id, updates, session.name, saidaEm);
      } catch (e) {
        // finalizarOS só lança de propósito FinalizacaoBloqueadaError (trava
        // de qualidade — ver src/lib/os-finalizacao.ts), cujas pendências são
        // seguras pra mostrar ao usuário verbatim. Qualquer outra coisa (erro
        // de driver do Postgres, violação de constraint) não pode vazar pro
        // cliente: registra e troca por uma mensagem genérica.
        if (e instanceof FinalizacaoBloqueadaError) {
          // Aba aberta antes do campo "nome" existir não tem onde digitá-lo: avisa o que fazer.
          const dicaNome = e.pendencias.some((p) => p.startsWith('Falta o nome'))
            ? ' Se a tela não mostra o campo do nome, atualize a página e preencha na aba Assinaturas.'
            : '';
          return NextResponse.json(
            { error: `${e.message} ${e.pendencias.join('; ')}.${dicaNome}`, pendencias: e.pendencias },
            { status: 422 }
          );
        }
        console.error('Erro ao finalizar OS:', e);
        return NextResponse.json({ error: 'Não foi possível finalizar a OS.' }, { status: 422 });
      }
      if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });

      // Retorno (retirada/reinstalação): a OS de retorno nasce junto com a finalização,
      // antes do PDF (que cita "Precisa voltar"). Falha aqui não desfaz a finalização:
      // o aviso volta na resposta e o técnico pode repetir (não duplica).
      let retornoCriado: { id: string; aguardando: string | null } | undefined;
      let retornoErro: string | undefined;
      if (precisaVoltar) {
        try {
          const r = await criarOSRetorno(os, precisaVoltar, session.name);
          retornoCriado = { id: r.os.id, aguardando: r.os.aguardando ?? null };
        } catch (e) {
          console.error('Erro ao criar a OS de retorno:', e);
          retornoErro = 'OS finalizada, mas não foi possível criar a OS de retorno. Avise o escritório.';
        }
      }

      // Geração automática do PDF ao finalizar (PRD — Must). A OS já está
      // finalizada nesta altura: uma falha aqui (ex.: foto corrompida) não
      // pode desfazer a finalização, só fica sem o PDF pra tentar de novo.
      let pdfError: string | undefined;
      try {
        const [checklist, fotos, condominio, tecnico, vinculos] = await Promise.all([
          Database.getChecklistByOS(id),
          Database.getFotosByOS(id),
          Database.getCondominioById(os.condominio_id),
          os.tecnico_id ? Database.getUserById(os.tecnico_id) : Promise.resolve(null),
          vinculosDaOS(os),
        ]);
        if (condominio) {
          const buffer = await generateOsPdf({
            os, condominio, checklist, fotos, tecnico,
            origem: vinculos.origem, corretivas: vinculos.corretivas, retornos: vinculos.retornos, equipamento: vinculos.equipamento,
          });
          const pdf_url = saveOsPdfBuffer(buffer, id);
          os = (await Database.updateOS(id, { pdf_url })) ?? os;
        }
      } catch (e) {
        console.error('Erro ao gerar PDF da OS:', e);
        pdfError = 'OS finalizada, mas houve erro ao gerar o PDF.';
      }

      await registrarChegada(os);
      notifyN8n('os_finalizada', os);
      await avisarCondominio(os, 'finalizada');
      return NextResponse.json({
        success: true, os: osParaPapel(session.role, os), ...(pdfError ? { pdfError } : {}),
        ...(retornoCriado ? { retorno: retornoCriado } : {}), ...(retornoErro ? { retornoErro } : {}),
      });
    }

    const os = await Database.updateOS(id, updates);
    await registrarChegada(os);
    if (updates.status && updates.status !== original.status) {
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'STATUS_ALTERADO', ator: session.name,
        detalhe: { de: original.status, para: updates.status, ip: getClientIp(request) },
      });
      if (os) notifyN8n('os_status_changed', os, { de: original.status });
    }
    if (os && pronto_reinstalar) {
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'PRONTO_REINSTALAR', ator: session.name,
        detalhe: { aguardando: original.aguardando ?? null, desde: original.aguardando_desde ?? null },
      });
    }
    if (os && reagendadaNaChegada) {
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'REAGENDADA_NA_CHEGADA', ator: session.name, detalhe: reagendadaNaChegada,
      });
    }
    let aviso;
    if (os && updates.tecnico_id !== undefined && (updates.tecnico_id ?? null) !== (original.tecnico_id ?? null)) {
      await Database.createAuditLog({
        entidade: 'os', entidade_id: id, acao: 'TECNICO_ATRIBUIDO', ator: session.name,
        detalhe: { de: original.tecnico_id ?? null, para: updates.tecnico_id ?? null },
      });
      // Assumiu a OS de outro técnico: ele é avisado no celular.
      if (anteriorAssumida) {
        const cond = await Database.getCondominioById(os.condominio_id);
        await enviarPushUsuarios([anteriorAssumida.id], {
          titulo: 'OS assumida por outro técnico',
          corpo: `${session.name} assumiu a OS do ${cond?.nome ?? 'condomínio'} que estava com você.`,
          url: `/?os=${id}`,
          tag: `os-assumida-${id}`,
        });
      }
      // Corretiva ativa ganhou técnico. Se o próprio técnico assumiu, avisa o
      // grupo da abertura pra ninguém ir em dobro; se o escritório atribuiu ou
      // trocou, avisa só o técnico escolhido (+ gestores e secretária).
      if (os.tipo === 'corretiva' && os.status !== 'finalizada' && os.status !== 'cancelada') {
        if (os.tecnico_id) {
          aviso = await avisarCorretiva(session.role === 'tecnico' ? 'os_corretiva_assumida' : 'os_corretiva_atribuida', os);
        } else {
          // Escritório tirou o técnico: a OS voltou a ficar sem responsável e
          // o prazo de 3h continua — chama de novo pela regra de horário.
          aviso = await avisarCorretiva('os_corretiva_aberta', os);
        }
      }
    }
    // Rota espalhada (só aviso): quando o escritório muda técnico ou dia, avisa se o
    // dia desse técnico ficou misturando regiões distantes.
    let avisoRota: string | null = null;
    const mudouTecnico = updates.tecnico_id !== undefined && (updates.tecnico_id ?? null) !== (original.tecnico_id ?? null);
    const mudouDia = updates.data_programada !== undefined && (updates.data_programada ?? null) !== (original.data_programada ?? null);
    if (os && isEscritorio(session.role) && (mudouTecnico || mudouDia)) {
      avisoRota = await avisoRotaEspalhada(os).catch(() => null);
    }
    return NextResponse.json({
      success: true, os: os ? osParaPapel(session.role, os) : os,
      ...(aviso ? { aviso } : {}), ...(avisoRota ? { avisoRota } : {}),
    });
  } catch (e) {
    console.error('Erro ao atualizar OS:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}

// DELETE /api/os/[id] — apaga a OS de vez (checklist, fotos, assinaturas, PDF).
// Só gestor. Para tirar da fila sem perder o histórico, use "Cancelar OS".
export async function DELETE(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session || !podeApagarOS(session.role)) {
    return NextResponse.json({ error: 'Só gestores podem apagar uma OS.' }, { status: 403 });
  }
  try {
    const ok = await Database.apagarOS(id, session.name);
    if (!ok) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error('Erro ao apagar OS:', e);
    return NextResponse.json({ error: 'Não foi possível apagar a OS.' }, { status: 500 });
  }
}
