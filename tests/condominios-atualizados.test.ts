import { afterEach, describe, expect, it, vi } from 'vitest';
import { buscarCondominiosAtualizados } from '../src/lib/offline-cache';

function resposta(corpo: unknown, headers: Record<string, string> = {}, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers });
}

afterEach(() => vi.unstubAllGlobals());

describe('buscarCondominiosAtualizados', () => {
  it('devolve a lista quando veio da rede', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta({ condominios: [{ id: 'a' }, { id: 'b' }] })));
    expect(await buscarCondominiosAtualizados()).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('ignora a cópia guardada do modo sem sinal (lista pode estar velha)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta({ condominios: [{ id: 'a' }] }, { 'X-Offline-Cache': '1' })));
    expect(await buscarCondominiosAtualizados()).toBeNull();
  });

  it('devolve null sem rede ou com erro', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('sem rede'); }));
    expect(await buscarCondominiosAtualizados()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => resposta({ error: 'x' }, {}, 401)));
    expect(await buscarCondominiosAtualizados()).toBeNull();
  });
});
