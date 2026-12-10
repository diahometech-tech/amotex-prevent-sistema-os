// Rota flexível — funções puras (sem I/O). A rota de um técnico em um dia não é
// fixa: o gestor escolhe de onde ela parte (base, casa do técnico ou um
// condomínio), pede para calcular de novo e, se quiser, ajusta a ordem à mão.
// Sem nada gravado, vale o de sempre: parte da base, ordem por proximidade.
import { BASE_AMOTEX, temCoordenada, type Coordenada } from './rotas-regiao';

export type { Coordenada };

export type PartidaTipo = 'base' | 'casa' | 'condominio';

export const PARTIDA_TIPOS: readonly PartidaTipo[] = ['base', 'casa', 'condominio'];

export function normalizarPartidaTipo(v: unknown): PartidaTipo | undefined {
  return typeof v === 'string' && (PARTIDA_TIPOS as readonly string[]).includes(v) ? (v as PartidaTipo) : undefined;
}

export interface PartidaResolvida extends Coordenada {
  /** O que vale de fato (cai para "base" quando o ponto pedido não tem localização). */
  tipo: PartidaTipo;
  /** O que foi pedido. */
  pedido: PartidaTipo;
  /** "Base Amotex", "casa (Jabaquara)", "Condomínio X". */
  rotulo: string;
  /** Frase pronta: "Saindo de: casa (Jabaquara)". */
  texto: string;
  /** Pedido não pôde ser atendido e a rota partiu da base. */
  caiuNaBase: boolean;
  /** Por que caiu na base (para mostrar ao gestor). */
  aviso?: string;
}

const BASE: Coordenada = { lat: BASE_AMOTEX.lat, lng: BASE_AMOTEX.lng };

/**
 * Escolhe o ponto de onde a rota parte. `tipo` ausente = base (comportamento
 * de antes). Casa sem localização cadastrada, ou condomínio sem localização no
 * mapa, não trava a rota: ela parte da base e `aviso` explica.
 */
export function escolherPontoPartida({
  tipo,
  condominio,
  casa,
}: {
  tipo?: PartidaTipo | null;
  condominio?: { nome?: string | null; lat?: number | null; lng?: number | null } | null;
  casa?: { rotulo?: string | null; lat?: number | null; lng?: number | null } | null;
}): PartidaResolvida {
  const pedido: PartidaTipo = tipo ?? 'base';
  const daBase = (aviso?: string): PartidaResolvida => ({
    ...BASE, tipo: 'base', pedido, rotulo: BASE_AMOTEX.nome, texto: `Saindo de: ${BASE_AMOTEX.nome}`,
    caiuNaBase: pedido !== 'base', ...(aviso ? { aviso } : {}),
  });

  if (pedido === 'casa') {
    const ponto = casa ? lerCoordenada(casa.lat, casa.lng) : undefined;
    if (!casa || !ponto) {
      return daBase('O técnico ainda não cadastrou o ponto de saída de casa. A rota está saindo da base.');
    }
    const bairro = (casa.rotulo ?? '').trim();
    const rotulo = bairro ? `casa (${bairro})` : 'casa';
    return { lat: ponto.lat, lng: ponto.lng, tipo: 'casa', pedido, rotulo, texto: `Saindo de: ${rotulo}`, caiuNaBase: false };
  }
  if (pedido === 'condominio') {
    const ponto = condominio ? lerCoordenada(condominio.lat, condominio.lng) : undefined;
    if (!condominio || !ponto) {
      return daBase('O condomínio escolhido não tem localização no mapa (ou foi removido). A rota está saindo da base.');
    }
    const rotulo = (condominio.nome ?? '').trim() || 'condomínio';
    return { lat: ponto.lat, lng: ponto.lng, tipo: 'condominio', pedido, rotulo, texto: `Saindo de: ${rotulo}`, caiuNaBase: false };
  }
  return daBase();
}

/**
 * Aplica a ordem manual salva à lista do dia.
 *  - o que está na ordem salva segue a ordem salva;
 *  - o que saiu do dia (não está mais na lista) é ignorado;
 *  - o que entrou depois da ordem salva vai para o fim, na ordem em que veio —
 *    exceto o que `urgente` marca (chamado com prazo de 3h), que vai para o topo.
 * Sem ordem salva devolve a lista como veio. Não muda a lista de entrada.
 */
export function aplicarOrdemManual<T>(
  itens: readonly T[],
  ordem: readonly string[] | null | undefined,
  chave: (item: T) => string,
  urgente?: (item: T) => boolean
): T[] {
  if (!ordem || ordem.length === 0) return [...itens];
  const porChave = new Map<string, T>();
  for (const it of itens) if (!porChave.has(chave(it))) porChave.set(chave(it), it);
  const usados = new Set<string>();
  const salvos: T[] = [];
  for (const id of ordem) {
    const it = porChave.get(id);
    if (it !== undefined && !usados.has(id)) {
      salvos.push(it);
      usados.add(id);
    }
  }
  const novos = itens.filter((it) => !usados.has(chave(it)));
  const novosUrgentes = urgente ? novos.filter(urgente) : [];
  const novosComuns = urgente ? novos.filter((it) => !urgente(it)) : novos;
  return [...novosUrgentes, ...salvos, ...novosComuns];
}

/** Sobe (-1) ou desce (+1) uma parada na lista de ids. Nos extremos, não muda nada. */
export function moverParada(ids: readonly string[], id: string, direcao: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + direcao;
  const copia = [...ids];
  if (i === -1 || j < 0 || j >= copia.length) return copia;
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

export const MAX_PARADAS_ORDEM = 300;

/**
 * Valida a ordem vinda de um pedido: lista de ids (texto) sem repetição.
 * Devolve a lista limpa, ou undefined se o formato é inválido.
 */
export function normalizarOrdemManual(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_PARADAS_ORDEM) return undefined;
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string' || x.length === 0 || x.length > 64) return undefined;
    if (!vistos.has(x)) {
      vistos.add(x);
      out.push(x);
    }
  }
  return out;
}

/** Datas no formato AAAA-MM-DD. */
export function dataValida(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Lat/lng de um pedido (celular ou condomínio): número, dentro do mundo, fora de 0,0. */
export function lerCoordenada(lat: unknown, lng: unknown): Coordenada | undefined {
  if (typeof lat !== 'number' || typeof lng !== 'number') return undefined;
  const c = { lat, lng };
  return temCoordenada(c) ? c : undefined;
}

/** "Jabaquara", "Vila Mariana": o rótulo digitado pelo técnico, sem espaços sobrando; até 40 caracteres. */
export function normalizarRotuloPartida(v: unknown): string | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return undefined;
  const limpo = v.replace(/\s+/g, ' ').trim();
  if (limpo.length > 40) return undefined;
  return limpo || null;
}
