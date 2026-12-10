// A fila de verdade (src/lib/fila-envio.ts) rodando em memória (sem IndexedDB
// no Node) com `fetch` falso: simula ficar sem sinal e voltar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { descartarItem, enfileirar, listarFila, processarFila } from '../src/lib/fila-envio';
import { idEquipamentoLocal, idItemLocal } from '../src/lib/fila-regras';

type Chamada = { url: string; metodo: string; corpo: Record<string, unknown> };
let chamadas: Chamada[] = [];
let sinal = true;
let respostas: (c: Chamada) => { status: number; json: unknown } | null = () => null;

function resposta(status: number, json: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => json } as Response;
}

beforeEach(async () => {
  chamadas = [];
  sinal = true;
  respostas = () => null;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!sinal) throw new TypeError('Failed to fetch');
    const c = { url, metodo: String(init.method), corpo: JSON.parse(String(init.body)) as Record<string, unknown> };
    chamadas.push(c);
    const r = respostas(c);
    return r ? resposta(r.status, r.json) : resposta(200, { success: true });
  });
  for (const i of await listarFila()) await descartarItem(i.id);
});
afterEach(() => vi.unstubAllGlobals());

// `enfileirar` já dispara uma rodada em segundo plano; a primeira chamada se junta
// a ela (que pode ter começado antes de o sinal voltar) e a segunda é uma rodada nova.
async function sincronizar() {
  await processarFila();
  await processarFila();
}

const espera = () => new Promise((r) => setTimeout(r, 3)); // criado_em é em ms: itens no mesmo ms não têm ordem
const OS = '11111111-aaaa-4aaa-8aaa-111111111111';

describe('fila offline do fluxo da OS', () => {
  it('sem sinal nada se perde; com sinal sobe tudo e a finalização vai por último', async () => {
    sinal = false;
    // Finalizar entra ANTES de uma foto na fila (ordem forçada): ainda assim sobe por último.
    await enfileirar({ tipo: 'finalizar', os_id: OS, finalizado_em: '2026-12-10T10:00:00.000Z' });
    await espera();
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'item-1', concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    await espera();
    await enfileirar({ tipo: 'foto', os_id: OS, momento: 'depois', data: 'data:image/jpeg;base64,AAAA' });
    await sincronizar();
    expect(chamadas).toHaveLength(0);
    expect(await listarFila()).toHaveLength(3);

    sinal = true;
    await sincronizar();
    expect(chamadas.map((c) => `${c.metodo} ${c.url}`)).toEqual([
      `PATCH /api/os/${OS}/checklist/item-1`,
      `POST /api/os/${OS}/fotos`,
      `PATCH /api/os/${OS}`,
    ]);
    expect(chamadas[0].corpo).toEqual({ concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    expect(chamadas[2].corpo).toMatchObject({ finalizar: true, finalizado_em: '2026-12-10T10:00:00.000Z' });
    expect(await listarFila()).toHaveLength(0);
  });

  it('coalescência: marcar e desmarcar o mesmo item sem sinal manda UM pedido, o último toque', async () => {
    sinal = false;
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'item-1', concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'item-2', concluido: true, feito_em: '2026-12-10T09:01:00.000Z' });
    await new Promise((r) => setTimeout(r, 5));
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'item-1', concluido: false, feito_em: '2026-12-10T09:02:00.000Z' });
    const fila = await listarFila();
    expect(fila).toHaveLength(2);
    sinal = true;
    await sincronizar();
    expect(chamadas.filter((c) => c.url.endsWith('/item-1'))).toHaveLength(1);
    expect(chamadas.find((c) => c.url.endsWith('/item-1'))?.corpo.concluido).toBe(false);
  });

  it('equipamento novo: id provisório vira o real na foto e na marcação antes de elas subirem', async () => {
    sinal = false;
    const eq = await enfileirar({ tipo: 'equipamento', os_id: OS, condominio_id: 'cond-1', corpo: { tipo: 'Bomba', identificacao: 'B1' } });
    const local = idEquipamentoLocal(eq.id);
    const itemLocal = idItemLocal(eq.id);
    await espera();
    await enfileirar({ tipo: 'foto', os_id: OS, momento: 'antes', data: 'data:image/jpeg;base64,AAAA', equipamento_id: local });
    await espera();
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: itemLocal, concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    respostas = (c) =>
      c.url.includes('/equipamentos')
        ? { status: 200, json: { success: true, equipamento: { id: 'eq-real' }, checklistItem: { id: 'ci-real' } } }
        : null;
    sinal = true;
    await sincronizar();
    expect(chamadas.map((c) => c.url)).toEqual([
      '/api/condominios/cond-1/equipamentos',
      `/api/os/${OS}/fotos`,
      `/api/os/${OS}/checklist/ci-real`,
    ]);
    expect(chamadas[0].corpo).toMatchObject({ tipo: 'Bomba', os_id: OS, client_id: eq.id });
    expect(chamadas[1].corpo.equipamento_id).toBe('eq-real');
    expect(await listarFila()).toHaveLength(0);
  });

  it('equipamento recusado: foto e marcação que dependiam dele ficam recusadas, nada vai com id provisório', async () => {
    const eq = await enfileirar({ tipo: 'equipamento', os_id: OS, condominio_id: 'cond-1', corpo: { tipo: 'Bomba' } });
    sinal = false;
    await sincronizar();
    await enfileirar({ tipo: 'foto', os_id: OS, momento: 'antes', data: 'x', equipamento_id: idEquipamentoLocal(eq.id) });
    respostas = (c) => (c.url.includes('/equipamentos') ? { status: 409, json: { error: 'OS encerrada.' } } : null);
    sinal = true;
    await sincronizar();
    expect(chamadas.map((c) => c.url)).toEqual(['/api/condominios/cond-1/equipamentos']);
    const fila = await listarFila();
    expect(fila.every((i) => i.recusado)).toBe(true);
    expect(fila.find((i) => i.tipo === 'equipamento')?.erro).toBe('OS encerrada.');
  });

  it('finalização recusada fica na fila com o motivo do servidor e não trava o resto', async () => {
    await (async () => {
      sinal = false;
      await enfileirar({ tipo: 'finalizar', os_id: OS, finalizado_em: '2026-12-10T10:00:00.000Z' });
      await enfileirar({ tipo: 'foto', os_id: 'os-outra-bbbbbbbb', momento: 'antes', data: 'x' });
    })();
    respostas = (c) => (c.corpo.finalizar ? { status: 422, json: { error: 'Falta assinatura do zelador.' } } : null);
    sinal = true;
    await sincronizar();
    const fila = await listarFila();
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({ tipo: 'finalizar', recusado: true, erro: 'Falta assinatura do zelador.' });
    expect(chamadas).toHaveLength(2);
  });

  it('erro de rede no meio para a rodada e mantém a ordem na próxima', async () => {
    sinal = false;
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'a', concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    await new Promise((r) => setTimeout(r, 3));
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: 'b', concluido: true, feito_em: '2026-12-10T09:01:00.000Z' });
    sinal = true;
    respostas = (c) => (c.url.endsWith('/a') && chamadas.length === 1 ? { status: 503, json: {} } : null);
    await sincronizar();
    // a falhou (503) e parou a rodada; b nunca passa na frente de a
    expect(chamadas.map((c) => c.url.split('/').pop())).toEqual(['a', 'a', 'b']);
  });

  it('item novo do checklist leva client_id e o id real entra na marcação seguinte', async () => {
    sinal = false;
    const novo = await enfileirar({ tipo: 'checklist_novo', os_id: OS, descricao: 'Ver boia', obrigatorio: false });
    await new Promise((r) => setTimeout(r, 3));
    await enfileirar({ tipo: 'checklist_item', os_id: OS, item_id: idItemLocal(novo.id), concluido: true, feito_em: '2026-12-10T09:00:00.000Z' });
    respostas = (c) => (c.metodo === 'POST' ? { status: 200, json: { success: true, item: { id: 'ci-real' } } } : null);
    sinal = true;
    await sincronizar();
    expect(chamadas[0].corpo).toEqual({ descricao: 'Ver boia', obrigatorio: false, client_id: novo.id });
    expect(chamadas[1].url).toBe(`/api/os/${OS}/checklist/ci-real`);
  });
});
