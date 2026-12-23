// Cadastrar sem sinal: OS, condomínio, contato e equipamento pela fila de verdade
// (em memória), com `fetch` falso.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cadastrarCondominio, cadastrarContato, cadastrarEquipamento, cadastrarOS } from '../src/lib/cadastro-sem-sinal';
import { cadastrosDaFila, comPendentes } from '../src/lib/cadastros-da-fila';
import { confirmarCondominioNovo, descartarItem, enfileirar, listarFila, processarFila, usarCondominioExistente } from '../src/lib/fila-envio';
import { dependentes, idEquipamentoLocal, pendenciasFinalizacaoComFila } from '../src/lib/fila-regras';
import { ehIdRepetido, idDoCliente } from '../src/lib/id-cliente';

type Chamada = { url: string; corpo: Record<string, unknown> };
let chamadas: Chamada[] = [];
let sinal = true;
let responder: (c: Chamada) => { status: number; json: unknown } | null = () => null;
const C1 = '22222222-aaaa-4aaa-8aaa-222222222222';
const pausa = () => new Promise((r) => setTimeout(r, 3));

beforeEach(async () => {
  chamadas = [];
  sinal = true;
  responder = () => null;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!sinal) throw new TypeError('Failed to fetch');
    const c = { url, corpo: JSON.parse(String(init.body)) as Record<string, unknown> };
    chamadas.push(c);
    const r = responder(c) ?? { status: 200, json: { success: true } };
    return { ok: r.status < 300, status: r.status, json: async () => r.json } as Response;
  });
  for (const i of await listarFila()) await descartarItem(i.id);
});
afterEach(() => vi.unstubAllGlobals());
const sincronizar = async () => {
  sinal = true;
  await processarFila();
  await processarFila();
};

describe('cadastrar sem sinal', () => {
  it('com sinal vai direto e não passa pela fila', async () => {
    responder = (c) => ({ status: 200, json: { contato: { ...c.corpo, condominio_id: C1 } } });
    const r = await cadastrarContato('tecnico', C1, { nome: 'Zé' });
    expect(r).toMatchObject({ ok: true, pendente: false, dado: { nome: 'Zé' } });
    expect(idDoCliente(chamadas[0].corpo.id)).toBe(chamadas[0].corpo.id);
    expect(await listarFila()).toHaveLength(0);
  });

  it('resposta perdida: a fila repete com o MESMO id (o servidor não duplica)', async () => {
    let id: unknown;
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      id = JSON.parse(String(init.body)).id;
      throw new TypeError('Failed to fetch');
    });
    const r = await cadastrarOS('admin', C1, { tipo: 'corretiva', descricao_problema: 'x' });
    expect(r.ok && r.pendente && r.dado.id).toBe(id);
    expect((await listarFila())[0].os_id).toBe(id);
  });

  it('secretária não usa a fila: erro na hora', async () => {
    sinal = false;
    const r = await cadastrarOS('secretaria', C1, { tipo: 'corretiva' });
    expect(r.ok).toBe(false);
    expect(await listarFila()).toHaveLength(0);
  });

  it('condomínio novo, contato, equipamento, OS e chegada sobem na ordem, ligados entre si', async () => {
    sinal = false;
    const c = await cadastrarCondominio('tecnico', { nome: 'Novo', endereco: 'Rua B', numero: '9', bairro: 'X' });
    if (!c.ok) throw new Error();
    await pausa();
    await cadastrarContato('tecnico', c.dado.id, { nome: 'Zé' });
    await pausa();
    const eq = await cadastrarEquipamento('tecnico', c.dado.id, { tipo: 'Bomba' });
    if (!eq.ok) throw new Error();
    await pausa();
    const os = await cadastrarOS('tecnico', c.dado.id, { tipo: 'corretiva', descricao_problema: 'vaza', equipamento_id: eq.dado.id });
    if (!os.ok) throw new Error();
    await pausa();
    await enfileirar({ tipo: 'chegada', os_id: os.dado.id, entrada_em: new Date().toISOString() });

    const tela = cadastrosDaFila(await listarFila());
    expect(tela.condominios[0]).toMatchObject({ nome: 'Novo', endereco: 'Rua B, 9' });
    expect(tela.oss[0]).toMatchObject({ id: os.dado.id, condominio_id: c.dado.id, status: 'aberta' });
    expect(comPendentes([{ id: os.dado.id }], tela.oss as { id: string }[])).toHaveLength(1);

    responder = (p) => (p.url.endsWith('/equipamentos') ? { status: 200, json: { equipamento: { id: 'eq-real' } } } : null);
    await sincronizar();
    expect(chamadas.map((x) => x.url)).toEqual([
      '/api/condominios', `/api/condominios/${c.dado.id}/contatos`, `/api/condominios/${c.dado.id}/equipamentos`, '/api/os', `/api/os/${os.dado.id}`,
    ]);
    expect(chamadas[3].corpo).toMatchObject({ id: os.dado.id, condominio_id: c.dado.id, equipamento_id: 'eq-real' });
    expect(chamadas[3].corpo.observacao).toMatch(/^Aberta sem sinal às \d\d:\d\d de \d\d\/\d\d$/);
    expect(chamadas[3].corpo.aberta_em).toBeTruthy();
    expect(await listarFila()).toHaveLength(0);
  });

  describe('condomínio recusado por já existir parecido', () => {
    const preparar = async () => {
      sinal = false;
      const c = await cadastrarCondominio('tecnico', { nome: 'Reneta' });
      if (!c.ok) throw new Error();
      await pausa();
      await cadastrarOS('tecnico', c.dado.id, { tipo: 'corretiva', descricao_problema: 'x' });
      responder = (p) => (p.url === '/api/condominios' && !p.corpo.confirmar_novo ? { status: 409, json: { error: 'Parecido', parecidos: [{ id: C1, nome: 'Renata' }], bloqueado: false } } : null);
      await sincronizar();
      return c.dado.id;
    };
    it('a OS espera; "É este" passa a OS para o que existe', async () => {
      const id = await preparar();
      expect(chamadas.map((c) => c.url)).toEqual(['/api/condominios']);
      expect(await listarFila()).toHaveLength(2);
      await usarCondominioExistente(`condominio-${id}`, C1);
      await sincronizar();
      expect(chamadas.at(-1)).toMatchObject({ url: '/api/os', corpo: { condominio_id: C1 } });
      expect(await listarFila()).toHaveLength(0);
    });
    it('"É outro" reenvia confirmando e a OS vai atrás', async () => {
      const id = await preparar();
      await confirmarCondominioNovo(`condominio-${id}`);
      await sincronizar();
      expect(chamadas.slice(1).map((c) => c.url)).toEqual(['/api/condominios', '/api/os']);
      expect(chamadas[1].corpo).toMatchObject({ id, confirmar_novo: true });
    });
    it('descartar leva junto o que dependia dele', async () => {
      const id = await preparar();
      const fila = await listarFila();
      expect(dependentes(fila.find((i) => i.tipo === 'condominio')!, fila)).toHaveLength(1);
      await descartarItem(`condominio-${id}`);
      expect(await listarFila()).toHaveLength(0);
    });
  });

  it('contrato digitado pelo gestor vai no envio, mas não aparece na cópia da tela', async () => {
    sinal = false;
    const r = await cadastrarCondominio('admin', { nome: 'Alfa', cnpj: '1', valor_mensal_centavos: 5 });
    expect(r.ok && r.dado).not.toHaveProperty('cnpj');
    await sincronizar();
    expect(chamadas[0].corpo).toMatchObject({ cnpj: '1', valor_mensal_centavos: 5 });
  });

  it('OS que ainda não subiu não pode ser finalizada', async () => {
    sinal = false;
    const r = await cadastrarOS('tecnico', C1, { tipo: 'corretiva', descricao_problema: 'x' });
    if (!r.ok) throw new Error();
    const falta = pendenciasFinalizacaoComFila({ os: r.dado, checklist: [], fotos: [], fila: await listarFila() });
    expect(falta.join()).toContain('ainda não subiu');
  });
});

describe('id criado no aparelho', () => {
  it('aceita só UUID', () => {
    expect(idDoCliente(undefined)).toBeUndefined();
    expect(idDoCliente(C1)).toBe(C1);
    expect(idDoCliente('../x')).toBeNull();
    expect(idDoCliente(5)).toBeNull();
    expect(ehIdRepetido({ code: '23505' })).toBe(true);
    expect(idEquipamentoLocal('a')).toBe('local-eq-a');
  });
});
