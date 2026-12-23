// O que foi cadastrado sem sinal e ainda está na fila, no formato que as telas
// já usam (OS, condomínio, contato, equipamento). Funções PURAS: a lista da
// tela = o que veio do servidor + o que está na fila.
import type { Condominio, Contato, Equipamento, OS } from './db';
import type { ItemFila } from './fila-envio';
import { CAMPOS_CONTRATO } from './campos-contrato';
import { idEquipamentoLocal } from './fila-regras';
import { hojeISO } from './os-agenda';

type Item<T extends ItemFila['tipo']> = Extract<ItemFila, { tipo: T }>;

/** Corpo sem os campos vazios do formulário. */
const semVazios = (corpo: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(corpo).filter(([, v]) => v !== null && v !== undefined && v !== ''));

export function osDaFila(i: Item<'os_nova'>): OS {
  const c = semVazios(i.corpo) as Partial<OS>;
  return {
    ...c,
    id: i.os_id,
    condominio_id: i.condominio_id,
    tipo: c.tipo ?? 'corretiva',
    origem: 'manual',
    status: 'aberta',
    prioridade: c.prioridade ?? (c.tipo === 'preventiva' ? 'media' : 'alta'),
    data_programada: c.data_programada ?? (c.tipo === 'preventiva' ? undefined : hojeISO(new Date(i.criado_em))),
    criado_em: i.criado_em,
  };
}

export function condominioDaFila(i: Item<'condominio'>): Condominio {
  const { numero, ...c } = semVazios(i.corpo) as Partial<Condominio> & { numero?: string };
  for (const k of CAMPOS_CONTRATO) delete c[k];
  return {
    ...c,
    id: i.condominio_id,
    nome: c.nome ?? 'Condomínio novo',
    ...(c.endereco && numero ? { endereco: `${c.endereco}, ${numero}` } : {}),
    monitoramento_ativo: false,
    criado_em: i.criado_em,
  };
}

export function contatoDaFila(i: Item<'contato'>): Contato {
  return { ...(semVazios(i.corpo) as unknown as Contato), ativo: true, id: i.id, condominio_id: i.condominio_id };
}

export function equipamentoDaFila(i: Item<'equipamento'>): Equipamento {
  return { ...(semVazios(i.corpo) as unknown as Equipamento), id: idEquipamentoLocal(i.id), condominio_id: i.condominio_id };
}

export function cadastrosDaFila(fila: ItemFila[]) {
  return {
    oss: fila.flatMap((i) => (i.tipo === 'os_nova' ? [osDaFila(i)] : [])),
    condominios: fila.flatMap((i) => (i.tipo === 'condominio' ? [condominioDaFila(i)] : [])),
    contatos: fila.flatMap((i) => (i.tipo === 'contato' ? [contatoDaFila(i)] : [])),
    equipamentos: fila.flatMap((i) => (i.tipo === 'equipamento' ? [equipamentoDaFila(i)] : [])),
  };
}

/** Lista do servidor + pendentes que ela ainda não tem. */
export function comPendentes<T extends { id: string }>(lista: T[], pendentes: T[]): T[] {
  if (pendentes.length === 0) return lista;
  const ids = new Set(lista.map((x) => x.id));
  const novos = pendentes.filter((p) => !ids.has(p.id));
  return novos.length ? [...novos, ...lista] : lista;
}
