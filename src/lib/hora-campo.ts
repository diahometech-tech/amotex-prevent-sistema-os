// Hora de uma ação feita no campo SEM SINAL e enviada depois pela fila offline
// (src/lib/fila-envio.ts): marcar item do checklist e finalizar a OS. O
// aparelho manda a hora em que o técnico tocou; o servidor só aceita se for
// plausível e, se não for, grava a dele. Nunca confia num relógio de celular
// errado: hora no futuro vira "agora", hora velha demais ou anterior à abertura
// da OS (ou à chegada) é ignorada. Função pura, usada pelas rotas.
import type { OS } from './db';

/** Quanto tempo pra trás a hora do aparelho ainda vale (o técnico pode ficar um dia sem sinal). */
export const JANELA_HORA_CAMPO_MS = 48 * 60 * 60 * 1000;

/**
 * Devolve a hora (ISO) a gravar, ou null se o servidor deve usar a dele.
 * - não é texto de data: null
 * - no futuro: "agora" (relógio adiantado não vale como atalho de prazo)
 * - mais de 48 h atrás, ou antes de `minimo` (abertura/chegada da OS): null
 */
export function horaDeCampoValida(valor: unknown, agora: number, minimo?: string | null): string | null {
  if (typeof valor !== 'string' || !valor) return null;
  const t = Date.parse(valor);
  if (Number.isNaN(t)) return null;
  if (t >= agora) return new Date(agora).toISOString();
  if (t < agora - JANELA_HORA_CAMPO_MS) return null;
  if (minimo) {
    const m = Date.parse(minimo);
    if (!Number.isNaN(m) && t < m) return null;
  }
  return new Date(t).toISOString();
}

/** Piso da hora de uma ação na OS: o mais tardio entre a abertura e a chegada. */
export function pisoDaOS(os: Pick<OS, 'criado_em' | 'entrada_em'>): string {
  if (os.entrada_em && Date.parse(os.entrada_em) > Date.parse(os.criado_em)) return os.entrada_em;
  return os.criado_em;
}

export type AvaliacaoFinalizar = 'finalizar' | 'ja_finalizada' | 'cancelada';

/**
 * O que fazer com um pedido de finalizar. A fila offline reenvia: se a resposta
 * se perdeu, o segundo pedido chega com a OS já finalizada e tem de dar 200 com
 * a OS (nunca 4xx, que o aparelho mostraria como "recusado"). Só vale para
 * quem pode mexer na OS (a checagem de permissão vem antes, na rota); o técnico
 * só é tratado como repetido se a OS é dele.
 */
export function avaliarFinalizar(
  os: Pick<OS, 'status' | 'tecnico_id'>,
  quem: { id: string; role: string }
): AvaliacaoFinalizar {
  if (os.status === 'cancelada') return 'cancelada';
  if (os.status === 'finalizada') {
    if (quem.role === 'tecnico' && os.tecnico_id !== quem.id) return 'finalizar'; // cai nas outras travas
    return 'ja_finalizada';
  }
  return 'finalizar';
}
