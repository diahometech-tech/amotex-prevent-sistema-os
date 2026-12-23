// Regras PURAS da fila de envio offline (src/lib/fila-envio.ts): ids
// provisórios, troca pelo id real, ordem de envio, o que a tela mostra por
// cima dos dados do servidor e a validação local da finalização. Sem IndexedDB,
// sem rede e sem React — por isso é testável (tests/fila-regras.test.ts).
import type { ChecklistItem, Foto, OS } from './db';
import type { ItemFila } from './fila-envio';
import { descricaoInspecao, INSPECAO_OBRIGATORIA_PADRAO } from './item-equipamento';
import { pendenciasFinalizacao } from './os-finalizacao';

// ---------- ids provisórios ----------
// Equipamento e item de checklist criados SEM SINAL ainda não têm id no
// servidor. A tela os mostra com um id provisório, derivado do id do envio na
// fila; quando o envio chega, o id real entra no lugar em tudo que ficou
// esperando (foto do equipamento, marcação do item).
const PREFIXO_LOCAL = 'local-';

export const idEquipamentoLocal = (envioId: string) => `${PREFIXO_LOCAL}eq-${envioId}`;
export const idItemLocal = (envioId: string) => `${PREFIXO_LOCAL}ci-${envioId}`;
export const ehIdLocal = (id?: string | null): boolean => !!id && id.startsWith(PREFIXO_LOCAL);

/** Marcar/desmarcar o mesmo item duas vezes sem sinal ocupa UM lugar na fila: vale o último toque. */
export const idEnvioChecklistItem = (osId: string, itemId: string) => `checklist-${osId}-${itemId}`;

/** Ids provisórios de que o item depende (precisam ser trocados antes do envio). */
export function referenciasLocais(item: ItemFila): string[] {
  if (item.tipo === 'foto') return ehIdLocal(item.equipamento_id) ? [item.equipamento_id as string] : [];
  if (item.tipo === 'checklist_item') return ehIdLocal(item.item_id) ? [item.item_id] : [];
  if (item.tipo === 'os_nova') {
    const eq = item.corpo.equipamento_id;
    return typeof eq === 'string' && ehIdLocal(eq) ? [eq] : [];
  }
  return [];
}

/** `item` só pode subir depois de `pai`: OS ou condomínio criados no aparelho e ainda na fila. */
export function dependeDe(item: ItemFila, pai: ItemFila): boolean {
  if (item.id === pai.id) return false;
  if (pai.tipo === 'condominio') return 'condominio_id' in item && item.condominio_id === pai.condominio_id;
  if (pai.tipo === 'os_nova') {
    return item.os_id === pai.os_id || (item.tipo === 'os_nova' && item.corpo.os_origem_id === pai.os_id);
  }
  return false;
}

/** Tudo que só faz sentido se `pai` subir, direto ou por tabela (condomínio > OS > foto). */
export function dependentes(pai: ItemFila, fila: ItemFila[]): ItemFila[] {
  const saida = new Map<string, ItemFila>();
  const juntar = (p: ItemFila) => {
    for (const i of fila) {
      if (i.id === pai.id || saida.has(i.id) || !dependeDe(i, p)) continue;
      saida.set(i.id, i);
      juntar(i);
    }
  };
  juntar(pai);
  return [...saida.values()];
}

export function paiPendente(item: ItemFila, fila: ItemFila[]): ItemFila | undefined {
  return fila.find((p) => dependeDe(item, p));
}

/** Item com os ids provisórios trocados pelos reais; null se nada mudou. */
export function trocarIdsLocais(item: ItemFila, mapa: Record<string, string>): ItemFila | null {
  if (item.tipo === 'foto' && item.equipamento_id && mapa[item.equipamento_id]) {
    return { ...item, equipamento_id: mapa[item.equipamento_id] };
  }
  if (item.tipo === 'checklist_item' && mapa[item.item_id]) {
    return { ...item, item_id: mapa[item.item_id] };
  }
  if (item.tipo === 'os_nova' && typeof item.corpo.equipamento_id === 'string' && mapa[item.corpo.equipamento_id]) {
    return { ...item, corpo: { ...item.corpo, equipamento_id: mapa[item.corpo.equipamento_id] } };
  }
  return null;
}

/** Itens da fila que esperam por um dos ids provisórios dados (e ainda não foram recusados). */
export function dependentesDeIdsLocais(fila: ItemFila[], ids: string[]): ItemFila[] {
  return fila.filter((i) => !i.recusado && referenciasLocais(i).some((r) => ids.includes(r)));
}

/** Ids provisórios que o envio `item` vai gerar (equipamento e o item "Inspecionar …"; ou o item novo). */
export function idsLocaisGerados(item: ItemFila): string[] {
  if (item.tipo === 'equipamento') return [idEquipamentoLocal(item.id), ...(item.os_id ? [idItemLocal(item.id)] : [])];
  if (item.tipo === 'checklist_novo') return [idItemLocal(item.id)];
  return [];
}

// ---------- ordem ----------
/**
 * Ordem de envio: a de chegada na fila (criado_em), mas a finalização de uma OS
 * SEMPRE depois de todo o resto da mesma OS — o servidor gera o PDF e avisa o
 * condomínio na finalização, e foto ou assinatura que subisse depois ficaria
 * fora dele.
 */
export function ordenarParaEnvio<T extends ItemFila>(itens: T[]): T[] {
  const porData = [...itens].sort((a, b) => a.criado_em.localeCompare(b.criado_em) || a.id.localeCompare(b.id));
  // Posição do último item "comum" de cada OS.
  const ultimo = new Map<string, number>();
  porData.forEach((i, idx) => {
    if (i.tipo !== 'finalizar') ultimo.set(i.os_id, idx);
  });
  const adiadas = new Map<string, T>();
  const saida: T[] = [];
  porData.forEach((i, idx) => {
    if (i.tipo === 'finalizar') {
      const u = ultimo.get(i.os_id);
      if (u !== undefined && u > idx) adiadas.set(i.os_id, i);
      else saida.push(i);
      return;
    }
    saida.push(i);
    const f = ultimo.get(i.os_id) === idx ? adiadas.get(i.os_id) : undefined;
    if (f) {
      saida.push(f);
      adiadas.delete(i.os_id);
    }
  });
  return saida;
}

// ---------- o que a tela mostra ----------
export type ChecklistItemView = ChecklistItem & { pendente?: boolean };

/**
 * Checklist do servidor com o que está na fila POR CIMA: item marcado sem
 * sinal aparece marcado (com selo de "aguardando envio"), item novo e
 * equipamento novo aparecem na lista. Recarregar a OS com a rede de volta não
 * desmarca o que ainda não subiu. Item recusado não entra: a tela volta ao que
 * o servidor tem e o aviso da fila explica o motivo.
 */
export function aplicarPendentesNoChecklist(
  checklist: ChecklistItem[],
  fila: ItemFila[],
  os: Pick<OS, 'id' | 'tipo'>
): ChecklistItemView[] {
  const lista: ChecklistItemView[] = checklist.map((i) => ({ ...i }));
  for (const item of ordenarParaEnvio(fila.filter((i) => i.os_id === os.id && !i.recusado))) {
    if (item.tipo === 'equipamento') {
      lista.push({
        id: idItemLocal(item.id),
        os_id: os.id,
        equipamento_id: idEquipamentoLocal(item.id),
        descricao: descricaoInspecao({
          tipo: String(item.corpo.tipo ?? 'Equipamento'),
          identificacao: typeof item.corpo.identificacao === 'string' ? item.corpo.identificacao : undefined,
          modelo: typeof item.corpo.modelo === 'string' ? item.corpo.modelo : undefined,
        }),
        obrigatorio: INSPECAO_OBRIGATORIA_PADRAO[os.tipo],
        concluido: false,
        pendente: true,
      });
    } else if (item.tipo === 'checklist_novo') {
      if (lista.some((i) => i.client_id === item.id)) continue;
      lista.push({
        id: idItemLocal(item.id),
        os_id: os.id,
        descricao: item.descricao,
        obrigatorio: item.obrigatorio,
        concluido: false,
        pendente: true,
      });
    } else if (item.tipo === 'checklist_item') {
      const i = lista.findIndex((x) => x.id === item.item_id);
      if (i >= 0) lista[i] = { ...lista[i], concluido: item.concluido, concluido_em: item.concluido ? item.feito_em : null, pendente: true };
    }
  }
  return lista;
}

/**
 * O que ainda impede finalizar, olhando o servidor E a fila: o que está
 * guardado no aparelho conta como feito (foto, assinatura, item marcado,
 * equipamento novo). Mesma regra do servidor (src/lib/os-finalizacao.ts) —
 * assim a finalização sem sinal não deixa enfileirar o que o servidor vai
 * recusar. Item recusado da fila não conta.
 */
export function pendenciasFinalizacaoComFila({
  os,
  checklist,
  fotos,
  fila,
}: {
  os: Pick<OS, 'id' | 'tipo' | 'assinatura_tecnico_url' | 'assinatura_zelador_url' | 'assinatura_zelador_nome'> & { equipamento_id?: string };
  checklist: ChecklistItem[];
  fotos: Pick<Foto, 'momento' | 'equipamento_id'>[];
  fila: ItemFila[];
}): string[] {
  const ativos = fila.filter((i) => i.os_id === os.id && !i.recusado);
  const assinatura = (papel: 'tecnico' | 'zelador') =>
    ativos.flatMap((i) => (i.tipo === 'assinatura' && i.papel === papel ? [i] : []))[0];
  const zelador = assinatura('zelador');
  const faltando = pendenciasFinalizacao({
    os: {
      ...os,
      assinatura_tecnico_url: os.assinatura_tecnico_url || assinatura('tecnico')?.data,
      assinatura_zelador_url: os.assinatura_zelador_url || zelador?.data,
      assinatura_zelador_nome: os.assinatura_zelador_nome || zelador?.nome,
    },
    checklist: aplicarPendentesNoChecklist(checklist, fila, os),
    fotos: [...fotos, ...ativos.flatMap((i) => (i.tipo === 'foto' ? [{ momento: i.momento, equipamento_id: i.equipamento_id }] : []))],
  });
  // OS aberta sem sinal: o checklist padrão nasce no servidor. Finalizar antes
  // disso seria recusado depois, com o técnico já longe do condomínio.
  const novaNaFila = fila.some((i) => i.tipo === 'os_nova' && i.os_id === os.id);
  return novaNaFila ? [...faltando, 'Esta OS ainda não subiu: finalize quando o sinal voltar'] : faltando;
}

// ---------- texto da lista de envios ----------
export function rotuloItemFila(item: ItemFila): string {
  const os = `OS #${item.os_id.slice(0, 6).toUpperCase()}`;
  switch (item.tipo) {
    case 'os_nova':
      return `Nova ${String(item.corpo.tipo ?? 'OS')} — ${os}`;
    case 'condominio':
      return `Condomínio novo: ${String(item.corpo.nome ?? '')}`;
    case 'contato':
      return `Contato: ${String(item.corpo.nome ?? '')}`;
    case 'foto':
      return `Foto ${item.momento === 'antes' ? 'antes' : 'depois'} — ${os}`;
    case 'assinatura':
      return `Assinatura do ${item.papel === 'tecnico' ? 'técnico' : 'zelador'} — ${os}`;
    case 'chegada':
      return `Chegada no local — ${os}`;
    case 'a_caminho':
      return `Aviso de "a caminho" — ${os}`;
    case 'checklist_item':
      return `Item do checklist ${item.concluido ? 'marcado' : 'desmarcado'} — ${os}`;
    case 'checklist_novo':
      return `Novo item do checklist: ${item.descricao} — ${os}`;
    case 'equipamento':
      return `Equipamento cadastrado: ${String(item.corpo.tipo ?? '')} — ${item.os_id ? os : 'condomínio'}`;
    case 'pausa':
      return item.acao === 'iniciar' ? 'Início da pausa' : 'Volta da pausa';
    case 'finalizar':
      return `Finalização da ${os}`;
  }
}
