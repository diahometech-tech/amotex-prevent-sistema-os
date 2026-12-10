// Avisos do "Pedir ajuda" e do técnico de apoio (Lote 2). Só servidor.
//
// Pedido de ajuda: push comum (nunca a tela vermelha de corretiva) para
// gestores, secretária e o(s) plantonista(s) de agora, mais o evento
// `os_ajuda_solicitada` para o n8n (Telegram). O evento leva só condomínio,
// técnico e motivo; a observação livre vai apenas no push interno.
// Apoio chamado: push comum para o técnico chamado.
import { Database, type OS, type User } from './db';
import { notifyN8n, webhookConfigurado } from './notify';
import { enviarPushUsuarios } from './push';
import { plantonistasEm } from './plantao';
import { escaparMarkdown } from './telegram-texto';
import { rotuloMotivoAjuda, type PedidoAjuda } from './os-ajuda';

function linkOs(osId: string): string | undefined {
  const base = process.env.APP_URL?.replace(/\/$/, '');
  return base ? `${base}/?os=${osId}` : undefined;
}

/** Quem recebe o pedido: gestores, secretária e plantonistas de agora, menos quem pediu. */
export function destinatariosDoPedido<T extends Pick<User, 'id' | 'papel' | 'ativo'>>(
  usuarios: T[],
  plantonistaIds: Iterable<string>,
  quemPediuId: string
): T[] {
  const plantao = new Set(plantonistaIds);
  return usuarios.filter(
    (u) => u.ativo !== false && u.id !== quemPediuId && (u.papel === 'admin' || u.papel === 'secretaria' || plantao.has(u.id))
  );
}

export function mensagemPedidoAjuda(condominioNome: string, tecnicoNome: string, motivo: string, link?: string): string {
  return [
    `*PEDIDO DE AJUDA* — ${escaparMarkdown(condominioNome)}`,
    `Técnico: ${escaparMarkdown(tecnicoNome)}`,
    `Motivo: ${escaparMarkdown(motivo)}`,
    link,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface ResultadoAvisoAjuda {
  /** Pessoas avisadas no celular (app). */
  viaApp: number;
  /** Pessoas avisadas pelo Telegram (via n8n). */
  viaTelegram: number;
}

export async function avisarPedidoAjuda(os: OS, tecnico: User, pedido: PedidoAjuda): Promise<ResultadoAvisoAjuda> {
  const resultado: ResultadoAvisoAjuda = { viaApp: 0, viaTelegram: 0 };
  try {
    const [condominio, usuarios, escala] = await Promise.all([
      Database.getCondominioById(os.condominio_id),
      Database.getUsers(),
      Database.getPlantaoEscala(),
    ]);
    const nome = condominio?.nome ?? 'condomínio';
    const motivo = rotuloMotivoAjuda(pedido.motivo);
    const plantonistas = plantonistasEm(new Date(), escala, usuarios).usuarios;
    const alvos = destinatariosDoPedido(usuarios, plantonistas.map((u) => u.id), tecnico.id);

    const push = await enviarPushUsuarios(
      alvos.map((u) => u.id),
      {
        titulo: `Pedido de ajuda — ${nome}`,
        corpo: [`${tecnico.nome}: ${motivo}`, pedido.observacao].filter(Boolean).join('\n'),
        url: `/?os=${os.id}`,
        tag: `ajuda-${os.id}`,
      }
    );
    resultado.viaApp = push.usuariosAlcancados.length;

    const comTelegram = webhookConfigurado() ? alvos.filter((u) => u.telegram_chat_id) : [];
    if (webhookConfigurado()) {
      const mensagem = mensagemPedidoAjuda(nome, tecnico.nome, motivo, linkOs(os.id));
      notifyN8n('os_ajuda_solicitada', os, {
        mensagem,
        destinatarios: comTelegram.map((u) => ({ nome: u.nome, papel: u.papel, telegram_chat_id: u.telegram_chat_id! })),
        condominio: { nome },
        tecnico_nome: tecnico.nome,
        motivo,
        link: linkOs(os.id),
      });
      resultado.viaTelegram = comTelegram.length;
    }
  } catch (e) {
    console.error('[ajuda] erro ao avisar o pedido:', (e as Error)?.message);
  }
  return resultado;
}

export async function avisarApoioChamado(os: OS, apoio: User, chamadoPor: string): Promise<void> {
  try {
    const [condominio, responsavel] = await Promise.all([
      Database.getCondominioById(os.condominio_id),
      os.tecnico_id ? Database.getUserById(os.tecnico_id) : Promise.resolve(null),
    ]);
    const nome = condominio?.nome ?? 'condomínio';
    await enviarPushUsuarios([apoio.id], {
      titulo: `Você foi chamado para apoiar — ${nome}`,
      corpo: `${responsavel ? `${responsavel.nome} está na OS.` : 'OS em andamento.'} Chamado por ${chamadoPor}.`,
      url: `/?os=${os.id}`,
      tag: `apoio-${os.id}`,
    });
    if (webhookConfigurado() && apoio.telegram_chat_id) {
      notifyN8n('os_apoio_chamado', os, {
        mensagem: `*Você foi chamado para apoiar* — ${escaparMarkdown(nome)}\n${linkOs(os.id) ?? ''}`.trim(),
        destinatarios: [{ nome: apoio.nome, papel: apoio.papel, telegram_chat_id: apoio.telegram_chat_id }],
        condominio: { nome },
        link: linkOs(os.id),
      });
    }
  } catch (e) {
    console.error('[ajuda] erro ao avisar o apoio:', (e as Error)?.message);
  }
}
