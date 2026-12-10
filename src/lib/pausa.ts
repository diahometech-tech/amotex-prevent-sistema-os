// Pausa de almoço do técnico (10/12) — regras PURAS, sem I/O, usadas pelo
// servidor (src/app/api/pausas) e pela tela (PausaTecnico, PausasDaEquipe).
//
// Funciona como o app de pausa de motorista: o técnico tem um SALDO por dia
// (60 min) e pode dividir em várias pausas. O relógio corre enquanto há pausa
// aberta. Estourou o saldo: a pausa NÃO se encerra sozinha — fica aberta,
// marcada "estourada (+X min)", até o técnico voltar; o gestor vê.
//
// Um dia = dia civil em São Paulo (a pausa conta no dia em que COMEÇOU).
import type { OS } from './db';
import { horaDeCampoValida } from './hora-campo';
import { hojeISO } from './os-agenda';
import { osEncerrada } from './roles';

/** Saldo de pausa por dia, em minutos. Único lugar onde o número mora. */
export const SALDO_PAUSA_MIN = 60;

export const MSG_OS_EM_ANDAMENTO =
  'Você está com uma OS em andamento (chegada registrada). Finalize a visita antes de pausar.';

/** O que GET/POST /api/pausas devolvem ao técnico. */
export interface EstadoPausaApi {
  saldo_min: number;
  pausas: PausaDto[];
  os_em_andamento: { id: string; condominio_id: string } | null;
}

/** Pausa como a tela e o servidor trocam entre si. */
export interface PausaDto {
  id: string;
  inicio: string;
  fim: string | null;
  /** Só na tela: ainda não subiu (aguardando envio). */
  pendente?: boolean;
}

export type EstadoPausa = 'livre' | 'em_pausa' | 'estourada';

export interface StatusPausa {
  estado: EstadoPausa;
  saldo_min: number;
  usado_ms: number;
  restante_ms: number;
  estouro_ms: number;
  /** Saldo do dia zerado (com ou sem pausa aberta). */
  esgotado: boolean;
  aberta_desde: string | null;
  /** Hora prevista para o saldo acabar (só em pausa dentro do saldo). */
  previsto_fim: string | null;
}

const MIN_MS = 60_000;

/** Dia (YYYY-MM-DD, fuso da operação) em que a pausa começou. */
export function diaDaPausa(inicioIso: string): string {
  return hojeISO(new Date(inicioIso));
}

function duracaoMs(p: { inicio: string; fim?: string | null }, agora: number): number {
  const ini = Date.parse(p.inicio);
  const fim = p.fim ? Date.parse(p.fim) : agora;
  if (Number.isNaN(ini) || Number.isNaN(fim)) return 0;
  return Math.max(0, fim - ini);
}

/**
 * Situação do técnico. `pausas` pode trazer vários dias: contam as do `dia`
 * (as encerradas) e QUALQUER pausa aberta — uma pausa esquecida aberta desde
 * ontem continua estourada, não some à meia-noite.
 */
export function calcularStatusPausa(
  pausas: { inicio: string; fim?: string | null }[],
  agora: number,
  saldoMin: number = SALDO_PAUSA_MIN,
  dia: string = hojeISO(new Date(agora))
): StatusPausa {
  const saldoMs = saldoMin * MIN_MS;
  let usado = 0;
  let aberta: { inicio: string } | null = null;
  for (const p of pausas) {
    if (!p.fim) {
      usado += duracaoMs(p, agora);
      if (!aberta || Date.parse(p.inicio) < Date.parse(aberta.inicio)) aberta = p;
    } else if (diaDaPausa(p.inicio) === dia) {
      usado += duracaoMs(p, agora);
    }
  }
  const restante = Math.max(0, saldoMs - usado);
  const estouro = Math.max(0, usado - saldoMs);
  const estado: EstadoPausa = aberta ? (estouro > 0 ? 'estourada' : 'em_pausa') : 'livre';
  return {
    estado,
    saldo_min: saldoMin,
    usado_ms: usado,
    restante_ms: restante,
    estouro_ms: estouro,
    esgotado: usado >= saldoMs,
    aberta_desde: aberta?.inicio ?? null,
    previsto_fim: estado === 'em_pausa' ? new Date(agora + restante).toISOString() : null,
  };
}

/** Minutos para exibir: arredonda pra cima (faltam 0,2 min = "1 min"). */
export function minutosCima(ms: number): number {
  return ms <= 0 ? 0 : Math.ceil(ms / MIN_MS);
}

export function horaCurta(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
}

/** Texto único da situação, igual na tela do técnico e na do gestor. */
export function textoStatusPausa(s: StatusPausa): string {
  if (s.estado === 'estourada') return `Pausa estourada (+${minutosCima(s.estouro_ms)} min)`;
  if (s.estado === 'em_pausa') return `Em pausa — faltam ${minutosCima(s.restante_ms)} min`;
  const usado = minutosCima(s.usado_ms);
  if (usado === 0) return `Pausa de hoje: ${s.saldo_min} min`;
  if (s.esgotado) return `Pausa de hoje usada: ${usado} de ${s.saldo_min} min`;
  return `Pausa de hoje: usou ${usado} de ${s.saldo_min} min`;
}

// ---------- hora do toque (aparelho sem sinal) ----------

/** Hora gravada ao INICIAR: a do aparelho se plausível (não no futuro, até 48 h, depois da última pausa), senão a do servidor. */
export function horaInicioPausa(valor: unknown, agora: number, fimDaUltima?: string | null): string {
  return horaDeCampoValida(valor, agora, fimDaUltima) ?? new Date(agora).toISOString();
}

/** Hora gravada ao ENCERRAR: nunca antes do início da pausa; inválida vira a do servidor. */
export function horaFimPausa(valor: unknown, agora: number, inicio: string): string {
  return horaDeCampoValida(valor, agora, inicio) ?? new Date(Math.max(agora, Date.parse(inicio))).toISOString();
}

// ---------- pode pausar? ----------

/** OS com chegada registrada e não encerrada, do técnico: ele está no atendimento. */
export function osEmAtendimento<T extends Pick<OS, 'tecnico_id' | 'entrada_em' | 'status'>>(oss: T[], tecnicoId: string): T | undefined {
  return oss.find((o) => o.tecnico_id === tecnicoId && !!o.entrada_em && !osEncerrada(o));
}

export type DecisaoIniciar = { acao: 'iniciar' } | { acao: 'ja_em_pausa' } | { acao: 'bloqueada'; motivo: string };

/** Iniciar repetido é idempotente; com OS em andamento não pausa. */
export function decidirIniciarPausa(temAberta: boolean, osEmAndamento: boolean): DecisaoIniciar {
  if (temAberta) return { acao: 'ja_em_pausa' };
  if (osEmAndamento) return { acao: 'bloqueada', motivo: MSG_OS_EM_ANDAMENTO };
  return { acao: 'iniciar' };
}

// ---------- fila offline ----------

export interface ItemPausaFila {
  tipo: string;
  acao?: 'iniciar' | 'encerrar';
  em?: string;
  criado_em: string;
  recusado?: boolean;
}

/**
 * Pausas do servidor com os toques guardados no aparelho POR CIMA, na ordem em
 * que aconteceram: iniciar abre (se não há aberta), encerrar fecha a aberta.
 * Item recusado não entra (o aviso da fila explica o motivo).
 */
export function aplicarPendentesNasPausas(pausas: PausaDto[], fila: ItemPausaFila[]): PausaDto[] {
  const lista = pausas.map((p) => ({ ...p }));
  const itens = fila
    .filter((i) => i.tipo === 'pausa' && !i.recusado && i.em)
    .sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  for (const i of itens) {
    const aberta = lista.find((p) => !p.fim);
    if (i.acao === 'iniciar' && !aberta) lista.push({ id: `local-pausa-${i.criado_em}`, inicio: i.em as string, fim: null, pendente: true });
    if (i.acao === 'encerrar' && aberta) {
      aberta.fim = Date.parse(i.em as string) >= Date.parse(aberta.inicio) ? (i.em as string) : aberta.inicio;
      aberta.pendente = true;
    }
  }
  return lista;
}

// ---------- visão do gestor ----------

export interface PausaEquipeItem {
  tecnico_id: string;
  nome: string;
  estado: EstadoPausa;
  saldo_min: number;
  usado_min: number;
  estouro_min: number;
  aberta_desde: string | null;
  previsto_fim: string | null;
  texto: string;
}

/** Uma linha por técnico (todos que vierem em `tecnicos`), com o estado de hoje. */
export function montarEquipePausa(
  tecnicos: { id: string; nome: string }[],
  pausas: { tecnico_id: string; inicio: string; fim?: string | null }[],
  agora: number,
  saldoMin: number = SALDO_PAUSA_MIN
): PausaEquipeItem[] {
  return tecnicos.map((t) => {
    const s = calcularStatusPausa(pausas.filter((p) => p.tecnico_id === t.id), agora, saldoMin);
    let texto = textoStatusPausa(s);
    if (s.estado === 'em_pausa' && s.previsto_fim) texto = `Em pausa até ~${horaCurta(s.previsto_fim)}`;
    if (s.estado === 'livre' && s.usado_ms > 0) texto = `Usou ${minutosCima(s.usado_ms)} de ${s.saldo_min} min de pausa hoje`;
    if (s.estado === 'livre' && s.usado_ms === 0) texto = '';
    return {
      tecnico_id: t.id,
      nome: t.nome,
      estado: s.estado,
      saldo_min: s.saldo_min,
      usado_min: minutosCima(s.usado_ms),
      estouro_min: minutosCima(s.estouro_ms),
      aberta_desde: s.aberta_desde,
      previsto_fim: s.previsto_fim,
      texto,
    };
  });
}

// ---------- aviso "sua pausa acabou" ----------

/**
 * Pausas abertas cujo técnico já gastou o saldo do dia e ainda não foi avisado.
 * Devolve os ids das pausas a avisar (uma por técnico).
 */
export function pausasParaAvisarFim<P extends { id: string; tecnico_id: string; inicio: string; fim?: string | null; aviso_fim_em?: string | null }>(
  pausas: P[],
  agora: number,
  saldoMin: number = SALDO_PAUSA_MIN
): P[] {
  const porTecnico = new Map<string, P[]>();
  for (const p of pausas) {
    const l = porTecnico.get(p.tecnico_id);
    if (l) l.push(p);
    else porTecnico.set(p.tecnico_id, [p]);
  }
  const avisar: P[] = [];
  for (const lista of porTecnico.values()) {
    const aberta = lista.find((p) => !p.fim);
    if (!aberta || aberta.aviso_fim_em) continue;
    if (calcularStatusPausa(lista, agora, saldoMin).esgotado) avisar.push(aberta);
  }
  return avisar;
}

/** Quanto falta (ms) até o saldo zerar com a pausa aberta; null se não há aberta. Serve de prazo do aviso. */
export function msAteSaldoAcabar(pausas: { inicio: string; fim?: string | null }[], agora: number, saldoMin: number = SALDO_PAUSA_MIN): number | null {
  const s = calcularStatusPausa(pausas, agora, saldoMin);
  return s.aberta_desde ? s.restante_ms : null;
}
