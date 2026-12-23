// Cadastros novos (OS, condomínio, contato, equipamento) com ou sem sinal: uma
// porta só para as telas. Com sinal vai direto; sem sinal fica guardado no
// aparelho e sobe sozinho (src/lib/fila-envio.ts). Secretária não usa a fila.
import type { Condominio, Contato, Equipamento, OS } from './db';
import type { ResultadoAviso } from './aviso';
import { condominioDaFila, contatoDaFila, equipamentoDaFila, osDaFila } from './cadastros-da-fila';
import { guardarCondominioLocal, guardarOsLocal } from './copia-local';
import { criarOuGuardar, listarFila, novoId, type ItemFila, type NovoCadastro } from './fila-envio';
import { podeSemSinal } from './offline-cache';

type Json = Record<string, unknown>;
export type Cadastrado<T> =
  | { ok: true; dado: T; /** Ficou guardado no aparelho. */ pendente: boolean; aviso?: ResultadoAviso }
  | { ok: false; erro: string; resposta: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** Anotação da OS aberta sem sinal: quem lê entende por que o aviso chegou depois. */
export function observacaoSemSinal(observacao: unknown, quando: Date): string {
  const nota = `Aberta sem sinal às ${doisDigitos(quando.getHours())}:${doisDigitos(quando.getMinutes())} de ${doisDigitos(quando.getDate())}/${doisDigitos(quando.getMonth() + 1)}`;
  return [typeof observacao === 'string' ? observacao.trim() : '', nota].filter(Boolean).join(' · ');
}

async function cadastrar<T>(
  role: string | undefined,
  novo: NovoCadastro,
  doServidor: (json: Json) => T | undefined,
  daFila: (item: ItemFila) => T | Promise<T>,
  corpoGuardado?: Json
): Promise<Cadastrado<T>> {
  const r = await criarOuGuardar(novo, { usarFila: podeSemSinal(role), corpoGuardado });
  if (r.guardado) return { ok: true, dado: await daFila(r.item), pendente: true };
  const dado = r.ok ? doServidor(r.json) : undefined;
  if (dado) return { ok: true, dado, pendente: false, aviso: r.json.aviso as ResultadoAviso | undefined };
  return { ok: false, erro: r.json.error || 'Não foi possível salvar.', resposta: r.json };
}

export function cadastrarOS(role: string | undefined, condominioId: string, corpo: Json): Promise<Cadastrado<OS>> {
  const agora = new Date();
  return cadastrar(
    role,
    { tipo: 'os_nova', os_id: novoId(), condominio_id: condominioId, corpo },
    (j) => j.os as OS | undefined,
    async (item) => {
      const os = osDaFila(item as Extract<ItemFila, { tipo: 'os_nova' }>);
      const novo = (await listarFila()).find((i) => i.tipo === 'condominio' && i.condominio_id === condominioId);
      await guardarOsLocal(os, novo?.tipo === 'condominio' ? condominioDaFila(novo) : null, []);
      return os;
    },
    { ...corpo, observacao: observacaoSemSinal(corpo.observacao, agora), aberta_em: agora.toISOString() }
  );
}

export function cadastrarCondominio(role: string | undefined, corpo: Json): Promise<Cadastrado<Condominio>> {
  return cadastrar(
    role,
    { tipo: 'condominio', condominio_id: novoId(), corpo },
    (j) => j.condominio as Condominio | undefined,
    async (item) => {
      const c = condominioDaFila(item as Extract<ItemFila, { tipo: 'condominio' }>);
      await guardarCondominioLocal(c);
      return c;
    }
  );
}

export function cadastrarContato(role: string | undefined, condominioId: string, corpo: Json): Promise<Cadastrado<Contato>> {
  return cadastrar(
    role,
    { tipo: 'contato', id: novoId(), condominio_id: condominioId, corpo },
    (j) => j.contato as Contato | undefined,
    (item) => contatoDaFila(item as Extract<ItemFila, { tipo: 'contato' }>)
  );
}

/** Pela página do condomínio (dentro da OS o equipamento já ia pela fila). */
export function cadastrarEquipamento(role: string | undefined, condominioId: string, corpo: Json): Promise<Cadastrado<Equipamento>> {
  return cadastrar(
    role,
    { tipo: 'equipamento', id: novoId(), os_id: '', condominio_id: condominioId, corpo },
    (j) => j.equipamento as Equipamento | undefined,
    (item) => equipamentoDaFila(item as Extract<ItemFila, { tipo: 'equipamento' }>)
  );
}
