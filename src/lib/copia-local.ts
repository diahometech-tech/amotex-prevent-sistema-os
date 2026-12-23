// A OS e o condomínio criados sem sinal precisam ABRIR no aparelho. As listas
// saem da fila (src/lib/cadastros-da-fila.ts); a tela de detalhe busca no
// servidor, então a cópia guardada pelo service worker (public/sw.js) recebe o
// registro novo no formato da resposta. Quando ele sobe, a resposta verdadeira
// substitui a cópia. Só para quem vai a campo: em outro perfil não grava nada.
import type { Condominio, Contato, OS } from './db';
import type { ItemFila } from './fila-envio';

// Nomes de public/sw.js.
const CACHE_API = 'amx-api-v1';
const CACHE_META = 'amx-meta-v1';
const META_URL = '/__amx_meta';

type Json = Record<string, unknown>;

async function ler(caminho: string): Promise<Json | null> {
  const r = await (await caches.open(CACHE_API)).match(caminho);
  return r ? await r.json() : null;
}

async function gravar(caminho: string, corpo: Json): Promise<void> {
  await (await caches.open(CACHE_API)).put(
    caminho,
    new Response(JSON.stringify(corpo), {
      headers: { 'Content-Type': 'application/json', 'X-Offline-Salvo-Em': new Date().toISOString() },
    })
  );
}

async function comSeguranca(fn: () => Promise<void>): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const r = await (await caches.open(CACHE_META)).match(META_URL);
    const meta = r ? await r.json() : null;
    if (meta?.role !== 'tecnico' && !(meta?.role === 'admin' && meta.campo === true)) return;
    await fn();
  } catch {
    // sem espaço ou sem cópia: o envio continua na fila do mesmo jeito
  }
}

export const guardarOsLocal = (os: OS, condominio: Condominio | null, contatos: Contato[]) =>
  comSeguranca(async () => {
    const detalhe = await ler(`/api/condominios/${os.condominio_id}`);
    const lista = (await ler('/api/condominios'))?.condominios as Condominio[] | undefined;
    await gravar(`/api/os/${os.id}`, {
      os, checklist: [], fotos: [], logs: [],
      condominio: condominio ?? lista?.find((c) => c.id === os.condominio_id) ?? null,
      contatos: detalhe?.contatos ?? contatos,
    });
  });

export const guardarCondominioLocal = (c: Condominio) =>
  comSeguranca(async () => {
    await gravar(`/api/condominios/${c.id}`, { condominio: c, reservatorios: [], contatos: [], equipamentos: [], oss: [] });
    await gravar(`/api/condominios/${c.id}/equipamentos`, { equipamentos: [] });
  });

/** Envio descartado: tira a cópia do que nunca chegou ao servidor. */
export const esquecerCopiaLocal = (item: ItemFila) =>
  comSeguranca(async () => {
    const cache = await caches.open(CACHE_API);
    if (item.tipo === 'os_nova') await cache.delete(`/api/os/${item.os_id}`);
    if (item.tipo === 'condominio') {
      await cache.delete(`/api/condominios/${item.condominio_id}`);
      await cache.delete(`/api/condominios/${item.condominio_id}/equipamentos`);
    }
  });
