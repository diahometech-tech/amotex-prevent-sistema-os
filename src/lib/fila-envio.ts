// Fila de envio offline (só no navegador): o fluxo da OS sem sinal — foto,
// assinatura, "a caminho", chegada, item do checklist (marcar/desmarcar e
// acrescentar), equipamento novo e finalizar a OS.
//
// Problema: o técnico trabalha em casa de bombas e subsolo, sem sinal. Antes
// disto, a foto era mandada direto e, sem rede, dava "Erro de conexão" e se
// perdia — o técnico tinha que lembrar de tirar de novo.
//
// Agora todo envio entra PRIMEIRO na fila, gravada no aparelho (IndexedDB),
// e só depois é mandado. Se a rede falha, o item fica guardado e é reenviado
// sozinho: quando o navegador avisa que a rede voltou, a cada 30 s e quando o
// app volta pra frente. Sobrevive a fechar a aba ou reiniciar o celular — é
// enviado na próxima vez que o app abrir (o AppShell liga a sincronização).
//
// Regras:
// - Um envio por vez, na ordem em que entraram.
// - Falha de rede, 5xx, 408 e 429: tenta de novo depois (para a rodada).
// - 401 (sessão expirou): para e espera o técnico entrar de novo; nada se perde.
// - Outro 4xx (ex.: OS cancelada, arquivo inválido): o servidor recusou de
//   vez. O item fica marcado com o motivo pra pessoa ver e descartar — nunca
//   some sem aviso.
// - Foto leva client_id: se o upload chegou e a resposta se perdeu, o reenvio
//   não duplica (ver src/app/api/os/[id]/fotos/route.ts).
// - Assinatura: só vale a última de cada papel por OS (id fixo, sobrescreve).
// - Chegada ("Cheguei no local") sem sinal: guarda a hora do toque; o servidor
//   só aceita essa hora se a OS ainda não tem chegada. Leva junto a
//   localização do celular, quando houve.
// - "Estou a caminho" sem sinal: guarda a hora do toque (o servidor só aceita
//   se a OS ainda não tem chegada nem cancelamento).
// - Assinatura do zelador leva a localização da finalização, quando houve.
// - Item do checklist: leva a hora do toque (`feito_em`). Marcar e desmarcar o
//   mesmo item sem sinal ocupa um lugar só: vale o último toque.
// - Item novo do checklist e equipamento novo: levam client_id (o id do envio);
//   o servidor não duplica se o reenvio chegar depois de a resposta se perder.
//   Enquanto não sobem, a tela mostra um id provisório (src/lib/fila-regras.ts);
//   quando sobem, o id real entra no lugar em foto e marcação que esperavam.
// - Pausa de almoço (iniciar/encerrar) sem sinal: guarda a hora do toque; o
//   servidor só aceita se for plausível (não no futuro, até 48 h) e os dois
//   pedidos são repetíveis. Sem OS (os_id vazio); a tela mostra a pausa por
//   cima do que o servidor tem (aplicarPendentesNasPausas em src/lib/pausa.ts).
// - Finalizar leva a hora do toque (`finalizado_em`) e SEMPRE vai depois de todo
//   o resto da mesma OS. O servidor aceita repetir (OS já finalizada = 200) e,
//   se recusar (ex.: checklist obrigatório pendente), a finalização fica
//   marcada como recusada, com o motivo, e a tela avisa o técnico.
//
// - OS nova, condomínio novo e contato novo (22/12): o celular cria o id
//   definitivo (UUID), então o que depende deles já aponta para o id certo e o
//   reenvio não duplica. Enquanto o "pai" não sobe, os dependentes esperam
//   (paiPendente em src/lib/fila-regras.ts). Condomínio recusado por já existir
//   um parecido guarda a lista para a pessoa decidir na faixa de envios.
//
// Se o IndexedDB não estiver disponível (aba anônima de alguns navegadores),
// a fila funciona só em memória: ainda reenvia enquanto a aba estiver aberta.
import type { ChecklistItem, Condominio, Contato, Equipamento, Foto, OS } from './db';
import type { PrecisaVoltar } from './os-retorno';
import type { Localizacao } from './localizacao';
import type { EstadoPausaApi } from './pausa';
import { corpoComLocalizacao } from './localizacao-cliente';
import { esquecerCopiaLocal } from './copia-local';
import {
  dependentes,
  dependentesDeIdsLocais,
  idEnvioChecklistItem,
  idEquipamentoLocal,
  idItemLocal,
  idsLocaisGerados,
  paiPendente,
  ordenarParaEnvio,
  referenciasLocais,
  trocarIdsLocais,
} from './fila-regras';

export type ItemFila =
  | {
      id: string;
      tipo: 'os_nova';
      // Id definitivo da OS, criado no aparelho.
      os_id: string;
      condominio_id: string;
      corpo: Record<string, unknown>;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'condominio';
      os_id: string; // sempre vazio
      // Id definitivo do condomínio, criado no aparelho.
      condominio_id: string;
      corpo: Record<string, unknown>;
      /** Recusado por já existir parecido: a pessoa escolhe usar um destes ou confirma que é outro. */
      parecidos?: { id: string; nome: string }[];
      bloqueado?: boolean;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      // `id` = id definitivo do contato.
      id: string;
      tipo: 'contato';
      os_id: string; // sempre vazio
      condominio_id: string;
      corpo: Record<string, unknown>;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'foto';
      os_id: string;
      momento: 'antes' | 'depois';
      equipamento_id?: string;
      data: string; // data URL
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'assinatura';
      os_id: string;
      papel: 'tecnico' | 'zelador';
      data: string;
      // Só na assinatura do zelador: quem assinou (viaja junto, mesmo offline).
      nome?: string;
      documento?: string;
      localizacao?: Localizacao;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'chegada';
      os_id: string;
      // Hora do aparelho no toque em "Cheguei no local" (o prazo de 3h da
      // corretiva conta daqui, mesmo que o envio demore).
      entrada_em: string;
      localizacao?: Localizacao;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'a_caminho';
      os_id: string;
      // Hora do aparelho no toque em "Estou a caminho".
      a_caminho_em: string;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'checklist_item';
      os_id: string;
      // Pode ser um id provisório (item novo que ainda não subiu).
      item_id: string;
      concluido: boolean;
      // Hora do aparelho no toque.
      feito_em: string;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      // `id` = client_id do envio.
      id: string;
      tipo: 'checklist_novo';
      os_id: string;
      descricao: string;
      obrigatorio: boolean;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      // `id` = client_id do envio. `os_id` vazio = cadastro sem OS (da página do condomínio).
      id: string;
      tipo: 'equipamento';
      os_id: string;
      condominio_id: string;
      // Corpo do cadastro (com a foto em data URL já reduzida), sem os_id nem client_id.
      corpo: Record<string, unknown>;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'pausa';
      // Sempre vazio: a pausa não é de uma OS.
      os_id: string;
      acao: 'iniciar' | 'encerrar';
      // Hora do aparelho no toque.
      em: string;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    }
  | {
      id: string;
      tipo: 'finalizar';
      os_id: string;
      // Hora do aparelho no toque em "Finalizar OS".
      finalizado_em: string;
      localizacao?: Localizacao;
      // "Precisa voltar" (retirada/reinstalação): viaja junto, mesmo sem sinal.
      // O servidor cria a OS de retorno uma vez só, mesmo que o envio se repita.
      precisa_voltar?: PrecisaVoltar;
      criado_em: string;
      tentativas: number;
      erro?: string;
      recusado?: boolean;
    };

export type ItemAssinatura = Extract<ItemFila, { tipo: 'assinatura' }>;

export type EventoFila =
  | { tipo: 'mudou' }
  | { tipo: 'foto_enviada'; item: ItemFila; foto: Foto }
  | { tipo: 'assinatura_enviada'; item: ItemFila; os: OS }
  | { tipo: 'chegada_enviada'; item: ItemFila; os: OS }
  | { tipo: 'a_caminho_enviado'; item: ItemFila; os: OS }
  | { tipo: 'checklist_item_enviado'; item: ItemFila; checklistItem: ChecklistItem }
  | { tipo: 'checklist_novo_enviado'; item: ItemFila; checklistItem: ChecklistItem }
  | { tipo: 'equipamento_enviado'; item: ItemFila; equipamento: Equipamento; checklistItem?: ChecklistItem }
  | { tipo: 'finalizar_enviado'; item: ItemFila; os: OS }
  | { tipo: 'os_nova_enviada'; item: ItemFila; os: OS }
  | { tipo: 'condominio_enviado'; item: ItemFila; condominio: Condominio }
  | { tipo: 'contato_enviado'; item: ItemFila; contato: Contato }
  | { tipo: 'pausa_enviada'; item: ItemFila; estado: EstadoPausaApi }
  | { tipo: 'sessao_expirada' };

const DB_NOME = 'amotex-fila-envio';
const STORE = 'itens';

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoria = new Map<string, ItemFila>();
const ouvintes = new Set<(e: EventoFila) => void>();

function abrirDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NOME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function comStore<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await abrirDb();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, modo);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function gravar(item: ItemFila): Promise<void> {
  memoria.set(item.id, item);
  try {
    await comStore('readwrite', (s) => s.put(item));
  } catch {
    // sem espaço / IDB quebrado: fica na memória
  }
}

async function apagar(id: string): Promise<void> {
  memoria.delete(id);
  try {
    await comStore('readwrite', (s) => s.delete(id));
  } catch {
    // ignora
  }
}

async function lerItem(id: string): Promise<ItemFila | undefined> {
  if (memoria.has(id)) return memoria.get(id);
  try {
    return (await comStore('readonly', (s) => s.get(id))) as ItemFila | undefined;
  } catch {
    return undefined;
  }
}

// Uma assinatura nova pode substituir a antiga (mesmo id) enquanto a antiga
// está sendo enviada. Só mexe no registro se ele ainda for o mesmo que saiu.
async function aindaIgual(item: ItemFila): Promise<boolean> {
  const atual = await lerItem(item.id);
  return !!atual && atual.criado_em === item.criado_em;
}

async function atualizar(item: ItemFila, patch: Partial<Pick<ItemFila, 'tentativas' | 'erro' | 'recusado'>> & { parecidos?: { id: string; nome: string }[]; bloqueado?: boolean }) {
  if (await aindaIgual(item)) await gravar({ ...item, ...patch } as ItemFila);
}

export async function listarFila(): Promise<ItemFila[]> {
  let doBanco: ItemFila[] = [];
  try {
    doBanco = ((await comStore('readonly', (s) => s.getAll())) as ItemFila[] | undefined) ?? [];
  } catch {
    doBanco = [];
  }
  const porId = new Map<string, ItemFila>(doBanco.map((i) => [i.id, i]));
  for (const [id, item] of memoria) porId.set(id, item);
  return [...porId.values()].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
}

function emitir(e: EventoFila) {
  for (const fn of ouvintes) {
    try {
      fn(e);
    } catch {
      // um ouvinte com erro não derruba os outros
    }
  }
}

export function ouvirFila(fn: (e: EventoFila) => void): () => void {
  ouvintes.add(fn);
  return () => {
    ouvintes.delete(fn);
  };
}

export function novoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** Cadastros que podem ir direto ou pela fila (criarOuGuardar). */
export type NovoCadastro =
  | { tipo: 'os_nova'; os_id: string; condominio_id: string; corpo: Record<string, unknown> }
  | { tipo: 'condominio'; condominio_id: string; corpo: Record<string, unknown> }
  | { tipo: 'contato'; id: string; condominio_id: string; corpo: Record<string, unknown> }
  | { tipo: 'equipamento'; id: string; os_id: string; condominio_id: string; corpo: Record<string, unknown> };

type NovoItem =
  | NovoCadastro
  | { tipo: 'foto'; os_id: string; momento: 'antes' | 'depois'; equipamento_id?: string; data: string }
  | { tipo: 'assinatura'; os_id: string; papel: 'tecnico' | 'zelador'; data: string; nome?: string; documento?: string; localizacao?: Localizacao }
  | { tipo: 'chegada'; os_id: string; entrada_em: string; localizacao?: Localizacao }
  | { tipo: 'a_caminho'; os_id: string; a_caminho_em: string }
  | { tipo: 'checklist_item'; os_id: string; item_id: string; concluido: boolean; feito_em: string }
  | { tipo: 'checklist_novo'; os_id: string; descricao: string; obrigatorio: boolean }
  | { tipo: 'equipamento'; os_id: string; condominio_id: string; corpo: Record<string, unknown> }
  | { tipo: 'pausa'; acao: 'iniciar' | 'encerrar'; em: string }
  | { tipo: 'finalizar'; os_id: string; finalizado_em: string; localizacao?: Localizacao; precisa_voltar?: PrecisaVoltar };

/** Guarda no aparelho e já tenta mandar. Devolve o item gravado. */
export async function enfileirar(novo: NovoItem): Promise<ItemFila> {
  const item = montarItem(novo);
  await gravar(item);
  emitir({ tipo: 'mudou' });
  void processarFila();
  return item;
}

function montarItem(novo: NovoItem): ItemFila {
  const base = { criado_em: new Date().toISOString(), tentativas: 0 };
  return (() => {
    switch (novo.tipo) {
      case 'foto':
      case 'checklist_novo':
        return { ...novo, ...base, id: novoId() };
      case 'equipamento':
        return { ...novo, ...base, id: 'id' in novo ? novo.id : novoId() };
      case 'os_nova':
        return { ...novo, ...base, id: `os-${novo.os_id}` };
      case 'condominio':
        return { ...novo, ...base, os_id: '', id: `condominio-${novo.condominio_id}` };
      case 'contato':
        return { ...novo, ...base, os_id: '' };
      case 'pausa':
        return { ...novo, ...base, os_id: '', id: novoId() };
      case 'chegada':
        return { ...novo, ...base, id: `chegada-${novo.os_id}` };
      case 'a_caminho':
        return { ...novo, ...base, id: `a-caminho-${novo.os_id}` };
      // Id fixo: o toque novo substitui o que ainda não subiu.
      case 'checklist_item':
        return { ...novo, ...base, id: idEnvioChecklistItem(novo.os_id, novo.item_id) };
      case 'finalizar':
        return { ...novo, ...base, id: `finalizar-${novo.os_id}` };
      case 'assinatura':
        return { ...novo, ...base, id: `assinatura-${novo.os_id}-${novo.papel}` };
    }
  })();
}

export type ResultadoCadastro =
  | { guardado: true; item: ItemFila }
  | { guardado: false; ok: boolean; status: number; json: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Cadastro novo: manda direto se houver sinal; sem resposta (ou se depende de
 * algo que ainda está na fila), guarda no aparelho. O id é o mesmo nos dois
 * caminhos: se o pedido chegou e só a resposta se perdeu, a fila não duplica.
 */
export async function criarOuGuardar(
  novo: NovoCadastro,
  { usarFila = true, corpoGuardado, ms = 15_000 }: { usarFila?: boolean; /** Corpo a enviar se for pela fila (ex.: com a hora do toque). */ corpoGuardado?: Record<string, unknown>; ms?: number } = {}
): Promise<ResultadoCadastro> {
  const item = montarItem(novo);
  const semRede = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!usarFila || (!semRede && !paiPendente(item, await listarFila()) && referenciasLocais(item).length === 0)) {
    const pedido = pedidoDoItem(item);
    try {
      const res = await fetchComTempo(pedido.url, { method: pedido.metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pedido.corpo) }, ms);
      return { guardado: false, ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
    } catch {
      if (!usarFila) return { guardado: false, ok: false, status: 0, json: { error: 'Sem conexão. Tente de novo quando a internet voltar.' } };
      // sem conexão: guarda abaixo
    }
  }
  return { guardado: true, item: await enfileirar(corpoGuardado ? { ...novo, corpo: corpoGuardado } : novo) };
}

/** Descarta o envio e o que dependia dele. */
export async function descartarItem(id: string): Promise<void> {
  const fila = await listarFila();
  const pai = fila.find((i) => i.id === id);
  const itens = pai ? [pai, ...dependentes(pai, fila)] : [];
  for (const i of itens) {
    await apagar(i.id);
    await esquecerCopiaLocal(i);
  }
  emitir({ tipo: 'mudou' });
}

/** Condomínio recusado por parecido: a pessoa confirmou que é outro. */
export async function confirmarCondominioNovo(id: string): Promise<void> {
  const item = await lerItem(id);
  if (item?.tipo !== 'condominio') return;
  await gravar({ ...item, corpo: { ...item.corpo, confirmar_novo: true }, recusado: false, erro: undefined, parecidos: undefined, bloqueado: undefined });
  emitir({ tipo: 'mudou' });
  void processarFila();
}

/** Condomínio recusado por já existir: o que foi feito nele passa para o que já está cadastrado. */
export async function usarCondominioExistente(id: string, existenteId: string): Promise<void> {
  const item = await lerItem(id);
  if (item?.tipo !== 'condominio') return;
  for (const i of await listarFila()) {
    if (i.id !== id && 'condominio_id' in i && i.condominio_id === item.condominio_id) await gravar({ ...i, condominio_id: existenteId });
  }
  await apagar(id);
  await esquecerCopiaLocal(item);
  emitir({ tipo: 'mudou' });
  void processarFila();
}

type Resultado = 'ok' | 'tentar_depois' | 'recusado' | 'sessao';

// Sinal fraco pode deixar o pedido pendurado pra sempre e travar a fila inteira.
// Passou do tempo: conta como sem conexão e tenta de novo na próxima rodada. É
// seguro porque todo envio é repetível (client_id, id fixo ou "já está assim").
const TEMPO_ENVIO_MS = 60_000;

async function fetchComTempo(url: string, init: RequestInit, ms = TEMPO_ENVIO_MS): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function pedidoDoItem(item: ItemFila): { url: string; metodo: 'POST' | 'PATCH'; corpo: unknown } {
  switch (item.tipo) {
    case 'foto':
      return {
        url: `/api/os/${item.os_id}/fotos`,
        metodo: 'POST',
        corpo: {
          momento: item.momento,
          data: item.data,
          client_id: item.id,
          ...(item.equipamento_id ? { equipamento_id: item.equipamento_id } : {}),
        },
      };
    case 'checklist_item':
      return {
        url: `/api/os/${item.os_id}/checklist/${item.item_id}`,
        metodo: 'PATCH',
        corpo: { concluido: item.concluido, feito_em: item.feito_em },
      };
    case 'checklist_novo':
      return {
        url: `/api/os/${item.os_id}/checklist`,
        metodo: 'POST',
        corpo: { descricao: item.descricao, obrigatorio: item.obrigatorio, client_id: item.id },
      };
    case 'equipamento':
      return {
        url: `/api/condominios/${item.condominio_id}/equipamentos`,
        metodo: 'POST',
        corpo: { ...item.corpo, ...(item.os_id ? { os_id: item.os_id } : {}), client_id: item.id },
      };
    case 'os_nova':
      return { url: '/api/os', metodo: 'POST', corpo: { ...item.corpo, condominio_id: item.condominio_id, id: item.os_id } };
    case 'condominio':
      return { url: '/api/condominios', metodo: 'POST', corpo: { ...item.corpo, id: item.condominio_id } };
    case 'contato':
      return { url: `/api/condominios/${item.condominio_id}/contatos`, metodo: 'POST', corpo: { ...item.corpo, id: item.id } };
    case 'pausa':
      return { url: '/api/pausas', metodo: 'POST', corpo: { acao: item.acao, em: item.em } };
    case 'finalizar':
      return {
        url: `/api/os/${item.os_id}`,
        metodo: 'PATCH',
        corpo: {
          finalizar: true,
          finalizado_em: item.finalizado_em,
          ...(item.precisa_voltar ? { precisa_voltar: item.precisa_voltar } : {}),
          ...corpoComLocalizacao('finalizacao', item.localizacao ?? null),
        },
      };
    case 'chegada':
      return {
        url: `/api/os/${item.os_id}`,
        metodo: 'PATCH',
        corpo: { entrada_em: item.entrada_em, status: 'em_andamento', ...corpoComLocalizacao('chegada', item.localizacao ?? null) },
      };
    case 'a_caminho':
      return { url: `/api/os/${item.os_id}`, metodo: 'PATCH', corpo: { a_caminho: true, a_caminho_em: item.a_caminho_em } };
    case 'assinatura':
      return {
        url: `/api/os/${item.os_id}`,
        metodo: 'PATCH',
        corpo:
          item.papel === 'tecnico'
            ? { assinatura_tecnico: item.data }
            : {
                ...corpoComLocalizacao('finalizacao', item.localizacao ?? null),
                assinatura_zelador: item.data,
                ...(item.nome ? { assinatura_zelador_nome: item.nome } : {}),
                ...(item.documento ? { assinatura_zelador_documento: item.documento } : {}),
              },
      };
  }
}

/** Troca os ids provisórios pelos reais em tudo que ficou esperando na fila. */
async function aplicarMapaDeIds(mapa: Record<string, string>): Promise<void> {
  for (const item of await listarFila()) {
    const trocado = trocarIdsLocais(item, mapa);
    if (trocado) await gravar(trocado);
  }
}

/** Equipamento ou item recusado: o que dependia dele não tem como subir. */
async function recusarDependentes(item: ItemFila): Promise<void> {
  const ids = idsLocaisGerados(item);
  if (ids.length === 0) return;
  for (const dep of dependentesDeIdsLocais(await listarFila(), ids)) {
    await atualizar(dep, {
      recusado: true,
      tentativas: dep.tentativas + 1,
      erro: 'O equipamento ou item anterior não foi aceito, então este envio também não pôde subir.',
    });
  }
}

async function aoEnviar(item: ItemFila, json: Record<string, any>): Promise<void> { // eslint-disable-line @typescript-eslint/no-explicit-any
  // Primeiro os ids reais, depois apagar: se o aparelho fechar no meio, o
  // reenvio devolve os mesmos ids (client_id) e nada se perde.
  if (item.tipo === 'equipamento' && json.equipamento?.id) {
    const mapa: Record<string, string> = { [idEquipamentoLocal(item.id)]: json.equipamento.id };
    if (json.checklistItem?.id) mapa[idItemLocal(item.id)] = json.checklistItem.id;
    await aplicarMapaDeIds(mapa);
  }
  if (item.tipo === 'checklist_novo' && json.item?.id) await aplicarMapaDeIds({ [idItemLocal(item.id)]: json.item.id });
  if (await aindaIgual(item)) await apagar(item.id);
  if (item.tipo === 'foto' && json.foto) emitir({ tipo: 'foto_enviada', item, foto: json.foto });
  if (item.tipo === 'assinatura' && json.os) emitir({ tipo: 'assinatura_enviada', item, os: json.os });
  if (item.tipo === 'chegada' && json.os) emitir({ tipo: 'chegada_enviada', item, os: json.os });
  if (item.tipo === 'a_caminho' && json.os) emitir({ tipo: 'a_caminho_enviado', item, os: json.os });
  if (item.tipo === 'checklist_item' && json.item) emitir({ tipo: 'checklist_item_enviado', item, checklistItem: json.item });
  if (item.tipo === 'checklist_novo' && json.item) emitir({ tipo: 'checklist_novo_enviado', item, checklistItem: json.item });
  if (item.tipo === 'equipamento' && json.equipamento) {
    emitir({ tipo: 'equipamento_enviado', item, equipamento: json.equipamento, ...(json.checklistItem ? { checklistItem: json.checklistItem } : {}) });
  }
  if (item.tipo === 'pausa' && json.pausas) emitir({ tipo: 'pausa_enviada', item, estado: json as EstadoPausaApi });
  if (item.tipo === 'os_nova' && json.os) emitir({ tipo: 'os_nova_enviada', item, os: json.os });
  if (item.tipo === 'condominio' && json.condominio) emitir({ tipo: 'condominio_enviado', item, condominio: json.condominio });
  if (item.tipo === 'contato' && json.contato) emitir({ tipo: 'contato_enviado', item, contato: json.contato });
  if (item.tipo === 'finalizar' && json.os) emitir({ tipo: 'finalizar_enviado', item, os: json.os });
}

async function enviar(item: ItemFila): Promise<Resultado> {
  // Ainda com id provisório: o equipamento/item de que ele depende não subiu
  // (foi descartado ou recusado). Mandar assim só daria erro no servidor.
  if (referenciasLocais(item).length > 0) {
    await atualizar(item, { recusado: true, tentativas: item.tentativas + 1, erro: 'O equipamento ou item anterior não foi enviado.' });
    return 'recusado';
  }
  const pedido = pedidoDoItem(item);
  let res: Response;
  try {
    res = await fetchComTempo(pedido.url, {
      method: pedido.metodo,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pedido.corpo),
    });
  } catch {
    await atualizar(item, { tentativas: item.tentativas + 1, erro: 'Sem conexão' });
    return 'tentar_depois';
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok) {
    await aoEnviar(item, json);
    return 'ok';
  }
  if (res.status === 401) {
    await atualizar(item, { erro: 'Sessão expirada — entre de novo para enviar' });
    return 'sessao';
  }
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    await atualizar(item, { tentativas: item.tentativas + 1, erro: `Servidor indisponível (${res.status})` });
    return 'tentar_depois';
  }
  await atualizar(item, { tentativas: item.tentativas + 1, recusado: true, erro: json.error || `Recusado (${res.status})`,
    ...(item.tipo === 'condominio' && Array.isArray(json.parecidos)
      ? { parecidos: json.parecidos.slice(0, 3).map((p: { id: string; nome: string }) => ({ id: p.id, nome: p.nome })), bloqueado: json.bloqueado === true }
      : {}),
  });
  await recusarDependentes(item);
  return 'recusado';
}

let processando: Promise<void> | null = null;

/** Manda o que estiver na fila, um por vez. Chamadas simultâneas se juntam. */
export function processarFila(): Promise<void> {
  if (processando) return processando;
  const rodada = (async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    // Pega a fila de novo a cada item: a troca de ids provisórios e as recusas em
    // cadeia mudam os itens que ainda faltam enviar.
    const prontos = async () => {
      const fila = await listarFila();
      return ordenarParaEnvio(fila.filter((i) => !i.recusado)).filter((i) => !paiPendente(i, fila));
    };
    let itens = await prontos();
    const jaVistos = new Set<string>();
    while (itens.length > 0) {
      const item = itens.find((i) => !jaVistos.has(`${i.id}|${i.criado_em}`));
      if (!item) break;
      jaVistos.add(`${item.id}|${item.criado_em}`);
      const r = await enviar(item);
      emitir({ tipo: 'mudou' });
      if (r === 'sessao') {
        emitir({ tipo: 'sessao_expirada' });
        return;
      }
      if (r === 'tentar_depois') return; // rede caiu: espera a próxima rodada
      itens = await prontos();
    }
  })();
  processando = rodada;
  // Libera DEPOIS de atribuir: sem rede a rodada termina na hora, e um
  // `finally` dentro dela rodaria antes da atribuição — a fila ficava presa
  // numa rodada já encerrada e nunca mais tentava.
  const liberar = () => {
    if (processando === rodada) processando = null;
  };
  rodada.then(liberar, liberar);
  return rodada;
}

/** Liga o reenvio automático. Chamado uma vez pelo AppShell. */
export function iniciarSincronizacao(): () => void {
  const tentar = () => void processarFila();
  const aoVoltar = () => {
    if (document.visibilityState === 'visible') tentar();
  };
  window.addEventListener('online', tentar);
  document.addEventListener('visibilitychange', aoVoltar);
  const timer = window.setInterval(tentar, 30_000);
  tentar();
  return () => {
    window.removeEventListener('online', tentar);
    document.removeEventListener('visibilitychange', aoVoltar);
    window.clearInterval(timer);
  };
}
