// Pedir ajuda (Lote 2): o técnico em campo pede ajuda na OS em andamento
// (equipamento pesado, precisa de outro técnico, dúvida técnica). O pedido
// vai para o gestor, a secretária e o plantonista; fica "aberto" até alguém
// ser chamado como técnico de apoio ou o gestor marcar "resolvido". Regras
// puras, sem I/O.
import type { OS } from './db';

export type MotivoAjuda = 'pesado' | 'outro_tecnico' | 'duvida' | 'outro';

export const MOTIVOS_AJUDA: { valor: MotivoAjuda; rotulo: string }[] = [
  { valor: 'pesado', rotulo: 'Equipamento pesado' },
  { valor: 'outro_tecnico', rotulo: 'Preciso de outro técnico' },
  { valor: 'duvida', rotulo: 'Dúvida técnica' },
  { valor: 'outro', rotulo: 'Outro' },
];

export function rotuloMotivoAjuda(motivo: string | null | undefined): string {
  return MOTIVOS_AJUDA.find((m) => m.valor === motivo)?.rotulo ?? 'Pedido de ajuda';
}

export interface PedidoAjuda {
  motivo: MotivoAjuda;
  observacao?: string;
}

export type LeituraPedidoAjuda = { ok: true; valor: PedidoAjuda } | { ok: false; erro: string };

export function lerPedidoAjuda(bruto: unknown): LeituraPedidoAjuda {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return { ok: false, erro: 'Pedido inválido.' };
  const b = bruto as Record<string, unknown>;
  const motivo = MOTIVOS_AJUDA.find((m) => m.valor === b.motivo)?.valor;
  if (!motivo) return { ok: false, erro: 'Escolha o motivo do pedido de ajuda.' };
  const observacao = typeof b.observacao === 'string' ? b.observacao.trim().slice(0, 300) : '';
  if (motivo === 'outro' && observacao.length < 3) {
    return { ok: false, erro: 'Em "Outro", conte em poucas palavras do que você precisa.' };
  }
  return { ok: true, valor: { motivo, ...(observacao ? { observacao } : {}) } };
}

// ===== Estado =====

export type EstadoPedidoAjuda = 'nenhum' | 'aberto' | 'atendido';

type CamposAjuda = Pick<OS, 'ajuda_pedida_em' | 'ajuda_atendida_em'>;

function ms(v: string | Date): number {
  return new Date(v).getTime();
}

/**
 * 'aberto' = pediu e ninguém atendeu ainda; 'atendido' = alguém foi chamado
 * como apoio ou o gestor marcou resolvido DEPOIS do último pedido; 'nenhum' =
 * nunca pediu. Pedir de novo depois de atendido reabre (o pedido novo zera o
 * atendimento).
 */
export function estadoPedidoAjuda(os: Partial<CamposAjuda>): EstadoPedidoAjuda {
  if (!os.ajuda_pedida_em) return 'nenhum';
  if (os.ajuda_atendida_em && ms(os.ajuda_atendida_em) >= ms(os.ajuda_pedida_em)) return 'atendido';
  return 'aberto';
}

/** Pedido aberto em OS que ainda está ativa (some da lista do gestor quando a OS encerra). */
export function ajudaAbertaNaOS(os: Partial<CamposAjuda> & Pick<OS, 'status'>): boolean {
  return os.status !== 'finalizada' && os.status !== 'cancelada' && estadoPedidoAjuda(os) === 'aberto';
}

// ===== Atualizações (o servidor grava; a regra mora aqui) =====

export function atualizacaoPedirAjuda(p: PedidoAjuda, agoraISO: string): Partial<OS> {
  return {
    ajuda_pedida_em: agoraISO,
    ajuda_motivo: p.motivo,
    ajuda_obs: p.observacao ?? null,
    ajuda_atendida_em: null,
    ajuda_atendida_por: null,
  };
}

export function atualizacaoAtenderAjuda(porNome: string, agoraISO: string): Partial<OS> {
  return { ajuda_atendida_em: agoraISO, ajuda_atendida_por: porNome };
}

// ===== Técnicos de apoio =====

export type ResultadoApoio = { ok: true; lista: string[] } | { ok: false; erro: string };

/** Acrescenta um técnico de apoio. Não pode ser o responsável nem repetir; OS encerrada não aceita. */
export function adicionarApoio(os: Pick<OS, 'tecnico_id' | 'tecnicos_apoio' | 'status'>, tecnicoId: string): ResultadoApoio {
  if (os.status === 'finalizada' || os.status === 'cancelada') return { ok: false, erro: 'Esta OS já foi encerrada.' };
  if (!tecnicoId) return { ok: false, erro: 'Escolha o técnico de apoio.' };
  if (tecnicoId === os.tecnico_id) return { ok: false, erro: 'O técnico responsável já está na OS.' };
  const atual = os.tecnicos_apoio ?? [];
  if (atual.includes(tecnicoId)) return { ok: false, erro: 'Este técnico já está de apoio nesta OS.' };
  return { ok: true, lista: [...atual, tecnicoId] };
}

export function removerApoio(os: Pick<OS, 'tecnicos_apoio'>, tecnicoId: string): string[] {
  return (os.tecnicos_apoio ?? []).filter((id) => id !== tecnicoId);
}

/** OS (ativa) em que o técnico é apoio, para a lista e a rota dele. */
export function ehApoioDoTecnico(os: Pick<OS, 'tecnicos_apoio' | 'status'>, tecnicoId: string | undefined): boolean {
  return !!tecnicoId && os.status !== 'finalizada' && os.status !== 'cancelada' && (os.tecnicos_apoio ?? []).includes(tecnicoId);
}
