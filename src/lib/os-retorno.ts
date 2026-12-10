// Retorno: retirada e reinstalação / aguardando peça (Lote 2). O técnico
// retira a bomba hoje, leva para a oficina e reinstala outro dia; ao finalizar
// a visita ele marca "Precisa voltar" e o servidor abre sozinho uma OS de
// retorno ligada à visita original (os_origem_id + tipo_vinculo = 'retorno').
//
// A OS de retorno é CORRETIVA (tem foto antes/depois do equipamento) mas é
// PLANEJADA: não entra no prazo de 3h de chegada e não gera aviso urgente de
// corretiva. Regras puras, sem I/O — usadas pelo servidor e pela tela.
import type { Aguardando, OS } from './db';

export const MOTIVOS_RETORNO: { valor: Aguardando; rotulo: string }[] = [
  { valor: 'conserto', rotulo: 'Retirei equipamento para conserto' },
  { valor: 'peca', rotulo: 'Aguardando peça' },
  { valor: 'outro', rotulo: 'Outro' },
];

/** Rótulo curto (badge e filtro). */
export const ROTULO_AGUARDANDO: Record<Aguardando, string> = {
  peca: 'Aguardando peça',
  conserto: 'Equipamento em conserto',
  outro: 'Aguardando retorno',
};

/** Texto para o condomínio (Painel do síndico). */
export const ROTULO_AGUARDANDO_CONDOMINIO: Record<Aguardando, string> = {
  peca: 'Aguardando peça para reinstalação',
  conserto: 'Equipamento em conserto, aguardando reinstalação',
  outro: 'Aguardando retorno do técnico',
};

export function ehRetorno(os: Pick<OS, 'tipo_vinculo'>): boolean {
  return os.tipo_vinculo === 'retorno';
}

/** Retorno que ainda não está pronto para reinstalar (flag ligada, OS ativa). */
export function estaAguardando(os: Pick<OS, 'tipo_vinculo' | 'aguardando' | 'status'>): boolean {
  return ehRetorno(os) && !!os.aguardando && os.status !== 'finalizada' && os.status !== 'cancelada';
}

/**
 * OS planejada: corretiva que não é chamado urgente. Fora do prazo de 3h de
 * chegada, do alerta vermelho e do aviso de plantão. Fica "planejada" mesmo
 * depois que a flag `aguardando` sai e a visita é agendada.
 */
export function ehCorretivaPlanejada(os: Pick<OS, 'tipo' | 'tipo_vinculo'>): boolean {
  return os.tipo === 'corretiva' && ehRetorno(os);
}

// ===== Pedido de "Precisa voltar" =====

export interface PrecisaVoltar {
  motivo: Aguardando;
  observacao?: string;
  /** Previsão de volta (YYYY-MM-DD), opcional. */
  previsao?: string;
  /** Ids dos equipamentos envolvidos (da lista da OS). */
  equipamentos: string[];
}

export type LeituraPrecisaVoltar = { ok: true; valor: PrecisaVoltar } | { ok: false; erro: string };

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function dataValida(iso: string): boolean {
  if (!DATA_ISO.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * Lê e valida o corpo `precisa_voltar` da finalização. `hoje` (YYYY-MM-DD)
 * barra previsão no passado. Observação é obrigatória em "Outro".
 */
export function lerPrecisaVoltar(bruto: unknown, hoje: string): LeituraPrecisaVoltar {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return { ok: false, erro: 'Dados do retorno inválidos.' };
  const b = bruto as Record<string, unknown>;
  const motivo = b.motivo;
  if (motivo !== 'conserto' && motivo !== 'peca' && motivo !== 'outro') {
    return { ok: false, erro: 'Escolha o motivo do retorno.' };
  }
  const observacao = typeof b.observacao === 'string' ? b.observacao.trim().slice(0, 500) : '';
  if (motivo === 'outro' && observacao.length < 3) {
    return { ok: false, erro: 'Em "Outro", conte na observação por que a OS precisa voltar.' };
  }
  let previsao: string | undefined;
  if (b.previsao !== undefined && b.previsao !== null && b.previsao !== '') {
    if (typeof b.previsao !== 'string' || !dataValida(b.previsao)) return { ok: false, erro: 'Previsão de volta inválida.' };
    if (b.previsao < hoje) return { ok: false, erro: 'A previsão de volta não pode ser no passado.' };
    previsao = b.previsao;
  }
  const equipamentos: string[] = [];
  if (b.equipamentos !== undefined) {
    if (!Array.isArray(b.equipamentos) || b.equipamentos.some((e) => typeof e !== 'string' || !e)) {
      return { ok: false, erro: 'Equipamentos do retorno inválidos.' };
    }
    for (const e of b.equipamentos as string[]) if (!equipamentos.includes(e)) equipamentos.push(e);
  }
  return { ok: true, valor: { motivo, ...(observacao ? { observacao } : {}), ...(previsao ? { previsao } : {}), equipamentos } };
}

/** Os equipamentos escolhidos têm que estar na lista da OS (checklist). Devolve o id estranho, ou null. */
export function equipamentoForaDaOS(escolhidos: string[], daOS: Iterable<string>): string | null {
  const validos = new Set(daOS);
  return escolhidos.find((e) => !validos.has(e)) ?? null;
}

// ===== Criação da OS de retorno =====

type Original = Pick<OS, 'id' | 'condominio_id' | 'prioridade' | 'tecnico_id' | 'solicitante_nome' | 'solicitante_telefone'> &
  Partial<Pick<OS, 'equipamento_id' | 'descricao_problema'>>;

/**
 * Campos da OS de retorno a partir da original: corretiva, mesma prioridade,
 * mesmo condomínio, equipamentos escolhidos (ou o da original) e técnico
 * sugerido = o mesmo. SEM data agendada: o gestor agenda quando a peça chegar.
 */
export function montarOSRetorno(original: Original, dados: PrecisaVoltar, agoraISO: string): Partial<OS> {
  const equipamentos = dados.equipamentos.length > 0 ? dados.equipamentos : original.equipamento_id ? [original.equipamento_id] : [];
  const motivo = MOTIVOS_RETORNO.find((m) => m.valor === dados.motivo)?.rotulo ?? 'Retorno';
  const descricao = [`Retorno da OS #${original.id.slice(0, 6).toUpperCase()}: ${motivo}.`, dados.observacao].filter(Boolean).join(' ');
  return {
    condominio_id: original.condominio_id,
    tipo: 'corretiva',
    origem: 'manual',
    prioridade: original.prioridade,
    tecnico_id: original.tecnico_id,
    os_origem_id: original.id,
    tipo_vinculo: 'retorno',
    aguardando: dados.motivo,
    aguardando_desde: agoraISO,
    previsao_retorno: dados.previsao,
    retorno_equipamentos: equipamentos.length > 0 ? equipamentos : undefined,
    equipamento_id: equipamentos[0],
    canal_abertura: 'tecnico',
    solicitante_nome: original.solicitante_nome,
    solicitante_telefone: original.solicitante_telefone,
    descricao_problema: descricao,
  };
}

// ===== Exibição =====

function emMs(v: string | Date): number {
  return new Date(v).getTime();
}

/** "há 3 dias", "há 5 h", "agora há pouco" — quanto tempo a OS espera. */
export function tempoAguardando(desde: string | Date | null | undefined, agora: number = Date.now()): string {
  if (!desde) return '';
  const min = Math.max(0, (agora - emMs(desde)) / 60_000);
  if (min < 60) return 'há menos de 1 h';
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'há 1 dia' : `há ${d} dias`;
}

/** Dias inteiros esperando (ordenação: quem espera há mais tempo sobe). */
export function diasAguardando(desde: string | Date | null | undefined, agora: number = Date.now()): number {
  if (!desde) return 0;
  return Math.max(0, Math.floor((agora - emMs(desde)) / 86_400_000));
}

/** Previsão vencida (passou o dia e ainda aguarda). `hoje` = YYYY-MM-DD. */
export function previsaoVencida(previsao: string | null | undefined, hoje: string): boolean {
  return !!previsao && previsao < hoje;
}

/** Retornos aguardando, do que espera há mais tempo para o mais recente. */
export function ordenarAguardando<T extends Pick<OS, 'aguardando_desde' | 'criado_em'>>(oss: T[]): T[] {
  return [...oss].sort((a, b) => emMs(a.aguardando_desde ?? a.criado_em) - emMs(b.aguardando_desde ?? b.criado_em));
}
