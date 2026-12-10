import { NextRequest, NextResponse } from 'next/server';
import { Database, type Equipamento } from '@/lib/db';
import { getSessionFromRequest, canAccessCondominio, podeOperarOS } from '@/lib/auth';
import { podeEditarEquipamento, podeOperarCampo, osEncerrada } from '@/lib/roles';
import { itemDeEquipamento } from '@/lib/os-checklist-inicial';
import { lerInspecaoObrigatoria } from '@/lib/inspecao-equipamento';
import { validarEquipamento } from '@/lib/equipamento-campos';
import { saveFotoEquipamentoDataUrl } from '@/lib/uploads';
import { lerCorpoJson } from '@/lib/corpo-requisicao';

// Janela em que um cadastro idêntico na mesma OS conta como reenvio, não como outro equipamento.
const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;
const REENVIO_MS = 2 * 60 * 1000;

type RouteContext = { params: Promise<{ id: string }> };

// Reenvio de um cadastro que já foi gravado (a resposta se perdeu): devolve o
// equipamento e, se veio `os_id`, o item "Inspecionar …" que nasceu com ele —
// a fila offline precisa do id real do item para trocar o id provisório.
async function respostaRepetida(equipamento: Equipamento, osId: unknown) {
  const checklist = typeof osId === 'string' && osId ? await Database.getChecklistByOS(osId) : [];
  const checklistItem = checklist.find((i) => i.equipamento_id === equipamento.id);
  return NextResponse.json({ success: true, equipamento, ...(checklistItem ? { checklistItem } : {}), repetido: true });
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Sessão expirada.' }, { status: 401 });
  if (!(await canAccessCondominio(session, id))) {
    return NextResponse.json({ error: 'Você não tem acesso a este condomínio.' }, { status: 403 });
  }
  const equipamentos = await Database.getEquipamentosByCondominio(id);
  return NextResponse.json({ equipamentos });
}

// POST — cadastra equipamento do parque de máquinas (feito na visita técnica,
// com foto opcional em `foto` como data URL). Admin ou técnico.
// Com `os_id` (1ª vistoria, dentro da OS) também cria o item "Inspecionar …"
// no checklist dessa OS; resposta `{equipamento, checklistItem}`.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const session = getSessionFromRequest(request);
  if (!session || !podeEditarEquipamento(session.role)) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }
  if (!(await canAccessCondominio(session, id))) {
    return NextResponse.json({ error: 'Você não tem acesso a este condomínio.' }, { status: 403 });
  }
  try {
    if (!(await Database.getCondominioById(id))) {
      return NextResponse.json({ error: 'Condomínio não encontrado.' }, { status: 404 });
    }
    // Celular que perdeu sinal no meio do envio: 400 sem log de erro.
    const lido = await lerCorpoJson(request);
    if (lido.resposta) return lido.resposta;
    const body = lido.corpo ?? {};
    // client_id (opcional): chave de reenvio da futura fila offline. Se já existe
    // equipamento com ela neste condomínio, devolve o existente em vez de criar outro.
    let clientId: string | undefined;
    if (body.client_id !== undefined && body.client_id !== null && body.client_id !== '') {
      if (typeof body.client_id !== 'string' || !CLIENT_ID.test(body.client_id)) {
        return NextResponse.json({ error: 'Identificador do envio inválido.' }, { status: 400 });
      }
      clientId = body.client_id;
      const ja = (await Database.getEquipamentosByCondominio(id)).find((e) => e.client_id === clientId);
      if (ja) return respostaRepetida(ja, body.os_id);
    }
    // Valida a OS ANTES de criar qualquer coisa: equipamento sem item no
    // checklist seria um cadastro pela metade.
    let os = null;
    if (body?.os_id) {
      os = await Database.getOSById(String(body.os_id));
      if (!os || os.condominio_id !== id) {
        return NextResponse.json({ error: 'OS não encontrada neste condomínio.' }, { status: 404 });
      }
      if (osEncerrada(os)) return NextResponse.json({ error: 'OS encerrada.' }, { status: 409 });
      // Técnico só cadastra pela OS que é dele (sem OS, o cadastro é livre em qualquer condomínio).
      if (!podeOperarCampo(session.role)) {
        return NextResponse.json({ error: 'Sem acesso a esta OS.' }, { status: 403 });
      }
      if (!podeOperarOS(session, os)) {
        return NextResponse.json({ error: 'Assuma a OS antes de cadastrar equipamentos por ela.' }, { status: 403 });
      }
    }
    const { dados, erro } = validarEquipamento(body ?? {});
    if (erro) return NextResponse.json({ error: erro }, { status: 400 });
    if (typeof body.foto === 'string' && body.foto) {
      const foto = saveFotoEquipamentoDataUrl(body.foto, id);
      if ('erro' in foto) return NextResponse.json({ error: foto.erro }, { status: 400 });
      dados.foto_url = foto.url;
    }
    // Reenvio por sinal ruim: o POST anterior gravou mas a resposta se perdeu.
    // Sem o checklist ainda não dá pra desfazer cadastro (equipamento em uso não
    // é apagado), então um cadastro idêntico feito há instantes nesta OS devolve
    // o que já existe em vez de criar o fantasma obrigatório.
    if (os) {
      const [checklist, existentes] = await Promise.all([Database.getChecklistByOS(os.id), Database.getEquipamentosByCondominio(id)]);
      const naOS = new Set(checklist.map((i) => i.equipamento_id).filter(Boolean));
      const repetido = existentes.find(
        (e) =>
          naOS.has(e.id) &&
          Date.now() - new Date(e.cadastrado_em).getTime() < REENVIO_MS &&
          e.tipo === dados.tipo &&
          (e.identificacao ?? '') === (dados.identificacao ?? '') &&
          (e.modelo ?? '') === (dados.modelo ?? '')
      );
      if (repetido) {
        const checklistItem = checklist.find((i) => i.equipamento_id === repetido.id);
        return NextResponse.json({ success: true, equipamento: repetido, checklistItem, repetido: true });
      }
    }
    let equipamento;
    try {
      equipamento = await Database.createEquipamento({ ...dados, condominio_id: id, ...(clientId ? { client_id: clientId } : {}) });
    } catch (e) {
      // Dois envios do mesmo client_id ao mesmo tempo: o índice único barra o segundo.
      if (clientId && (e as { code?: string } | null)?.code === '23505') {
        const ja = (await Database.getEquipamentosByCondominio(id)).find((x) => x.client_id === clientId);
        if (ja) return respostaRepetida(ja, body.os_id);
      }
      throw e;
    }
    await Database.createAuditLog({
      entidade: 'equipamento', entidade_id: equipamento.id, acao: 'CRIADO', ator: session.name,
      detalhe: { condominio_id: id, tipo: equipamento.tipo },
    });
    let checklistItem;
    if (os) {
      const inspecao = await lerInspecaoObrigatoria();
      checklistItem = await Database.createChecklistItem(itemDeEquipamento(os, equipamento, inspecao[os.tipo]));
      // O planejamento mensal cria todas as preventivas do mês com o parque
      // vazio: as outras OS abertas do condomínio também precisam do item novo,
      // senão a regra de foto por equipamento só valeria na OS do cadastro.
      for (const outra of await Database.getOSsByCondominio(id)) {
        if (outra.id === os.id || osEncerrada(outra)) continue;
        await Database.createChecklistItem(itemDeEquipamento(outra, equipamento, inspecao[outra.tipo]));
      }
    }
    return NextResponse.json({ success: true, equipamento, checklistItem });
  } catch (e) {
    console.error('Erro ao criar equipamento:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
