import { NextRequest, NextResponse } from 'next/server';
import { Database } from '@/lib/db';
import { getSessionFromRequest, osParaPapel, podeVerOS } from '@/lib/auth';
import { podeChamarApoio, tecnicoPodePedirAjuda } from '@/lib/roles';
import { lerCorpoJson } from '@/lib/corpo-requisicao';
import { plantonistasEm } from '@/lib/plantao';
import {
  adicionarApoio, atualizacaoAtenderAjuda, atualizacaoPedirAjuda, estadoPedidoAjuda, lerPedidoAjuda, removerApoio,
} from '@/lib/os-ajuda';
import { avisarApoioChamado, avisarPedidoAjuda } from '@/lib/notificacao-ajuda';

type RouteContext = { params: Promise<{ id: string }> };

// POST /api/os/[id]/ajuda  body: { motivo, observacao? }
// O técnico responsável pede ajuda com a OS em andamento. Gera registro no
// histórico e avisa gestor, secretária e plantonista (push comum, sem a tela
// vermelha de corretiva). Pedir de novo depois de atendido reabre.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  if (session.role !== 'tecnico') {
    return NextResponse.json({ error: 'Só o técnico da OS pede ajuda.' }, { status: 403 });
  }
  const os = await Database.getOSById(id);
  if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  if (!tecnicoPodePedirAjuda(session.id, os)) {
    return NextResponse.json({ error: 'Só o técnico da OS pede ajuda, e com a OS em andamento (depois de chegar ao local).' }, { status: 403 });
  }
  try {
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const pedido = lerPedidoAjuda(lido.corpo);
    if (!pedido.ok) return NextResponse.json({ error: pedido.erro }, { status: 400 });
    // Pedido já aberto: não reenvia o aviso (toque duplo, fila de cliente). Devolve o estado.
    if (estadoPedidoAjuda(os) === 'aberto') {
      return NextResponse.json({ success: true, os: osParaPapel(session.role, os), repetido: true });
    }
    const atualizada = await Database.updateOS(id, atualizacaoPedirAjuda(pedido.valor, new Date().toISOString()));
    if (!atualizada) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
    await Database.createAuditLog({
      entidade: 'os', entidade_id: id, acao: 'AJUDA_PEDIDA', ator: session.name,
      detalhe: { motivo: pedido.valor.motivo, observacao: pedido.valor.observacao ?? null },
    });
    const tecnico = await Database.getUserById(session.id);
    const aviso = tecnico ? await avisarPedidoAjuda(atualizada, tecnico, pedido.valor) : { viaApp: 0, viaTelegram: 0 };
    return NextResponse.json({ success: true, os: osParaPapel(session.role, atualizada), aviso });
  } catch (e) {
    console.error('Erro ao pedir ajuda:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}

// PATCH /api/os/[id]/ajuda  body: { acao: 'chamar_apoio' | 'tirar_apoio' | 'resolver', tecnico_id? }
// Gestor, secretária e o plantonista de agora. Chamar apoio atende o pedido
// aberto; "resolver" atende sem chamar ninguém.
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  const os = await Database.getOSById(id);
  if (!os) return NextResponse.json({ error: 'OS não encontrada.' }, { status: 404 });
  if (!(await podeVerOS(session, os))) return NextResponse.json({ error: 'Sem acesso a esta OS.' }, { status: 403 });

  try {
    const [usuarios, escala] = await Promise.all([Database.getUsers(), Database.getPlantaoEscala()]);
    const dePlantao = plantonistasEm(new Date(), escala, usuarios).usuarios.some((u) => u.id === session.id);
    if (!podeChamarApoio(session.role, dePlantao)) {
      return NextResponse.json({ error: 'Só o gestor, a secretária ou o técnico de plantão chamam apoio.' }, { status: 403 });
    }
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const { acao, tecnico_id } = lido.corpo ?? {};
    const agora = new Date().toISOString();

    if (acao === 'resolver') {
      if (estadoPedidoAjuda(os) !== 'aberto') return NextResponse.json({ error: 'Não há pedido de ajuda aberto nesta OS.' }, { status: 409 });
      const atualizada = await Database.updateOS(id, atualizacaoAtenderAjuda(session.name, agora));
      await Database.createAuditLog({ entidade: 'os', entidade_id: id, acao: 'AJUDA_ATENDIDA', ator: session.name, detalhe: { via: 'resolvido' } });
      return NextResponse.json({ success: true, os: atualizada ? osParaPapel(session.role, atualizada) : atualizada });
    }

    if (acao === 'tirar_apoio') {
      if (typeof tecnico_id !== 'string' || !(os.tecnicos_apoio ?? []).includes(tecnico_id)) {
        return NextResponse.json({ error: 'Este técnico não está de apoio nesta OS.' }, { status: 409 });
      }
      const atualizada = await Database.updateOS(id, { tecnicos_apoio: removerApoio(os, tecnico_id) });
      await Database.createAuditLog({ entidade: 'os', entidade_id: id, acao: 'APOIO_RETIRADO', ator: session.name, detalhe: { tecnico_id } });
      return NextResponse.json({ success: true, os: atualizada ? osParaPapel(session.role, atualizada) : atualizada });
    }

    if (acao === 'chamar_apoio') {
      if (typeof tecnico_id !== 'string') return NextResponse.json({ error: 'Escolha o técnico de apoio.' }, { status: 400 });
      const apoio = usuarios.find((u) => u.id === tecnico_id);
      if (!apoio || apoio.papel !== 'tecnico' || apoio.ativo === false) {
        return NextResponse.json({ error: 'Técnico de apoio inválido.' }, { status: 400 });
      }
      const r = adicionarApoio(os, tecnico_id);
      if (!r.ok) return NextResponse.json({ error: r.erro }, { status: 409 });
      // Chamar apoio atende o pedido de ajuda que estava aberto.
      const atendeu = estadoPedidoAjuda(os) === 'aberto';
      const atualizada = await Database.updateOS(id, { tecnicos_apoio: r.lista, ...(atendeu ? atualizacaoAtenderAjuda(session.name, agora) : {}) });
      await Database.createAuditLog({ entidade: 'os', entidade_id: id, acao: 'APOIO_CHAMADO', ator: session.name, detalhe: { tecnico_id } });
      if (atendeu) {
        await Database.createAuditLog({ entidade: 'os', entidade_id: id, acao: 'AJUDA_ATENDIDA', ator: session.name, detalhe: { via: 'apoio', tecnico_id } });
      }
      if (atualizada) await avisarApoioChamado(atualizada, apoio, session.name);
      return NextResponse.json({ success: true, os: atualizada ? osParaPapel(session.role, atualizada) : atualizada });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (e) {
    console.error('Erro ao atualizar apoio da OS:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
