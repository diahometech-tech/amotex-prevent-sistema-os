import { beforeEach, describe, expect, it, vi } from 'vitest';

const json = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200 });

const OSS = [
  { id: 'hoje', condominio_id: 'c1', status: 'aberta', data_programada: '2026-01-01' },
  { id: 'mes-que-vem', condominio_id: 'c2', status: 'aberta', data_programada: '2030-01-01' },
  { id: 'andando', condominio_id: 'c1', status: 'em_andamento' },
  { id: 'feita', condominio_id: 'c3', status: 'finalizada' },
  { id: 'cancelada', condominio_id: 'c3', status: 'cancelada' },
];

function ambiente(opcoes: { role?: string; controlado?: boolean } = {}) {
  const pedidos: string[] = [];
  const ouvintes: (() => void)[] = [];
  const sw = {
    controller: opcoes.controlado === false ? null : {},
    ready: Promise.resolve({ active: { postMessage: () => {} } }),
    addEventListener: (_: string, fn: () => void) => ouvintes.push(fn),
    removeEventListener: () => {},
    getRegistration: async () => ({ active: { postMessage: () => {} } }),
  };
  vi.stubGlobal('navigator', { onLine: true, serviceWorker: sw });
  vi.stubGlobal('fetch', async (url: string) => {
    pedidos.push(`${sw.controller ? '' : 'SEM-CONTROLE '}${url}`);
    if (url === '/api/auth/me') return json({ user: { id: 't1', role: opcoes.role ?? 'tecnico' } });
    if (url === '/api/os') return json({ oss: OSS });
    return json({});
  });
  const assumir = () => {
    sw.controller = {};
    ouvintes.forEach((fn) => fn());
  };
  return { pedidos, assumir };
}

describe('prepararModoSemSinal', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('guarda todas as OS abertas, de qualquer data, e nenhuma encerrada', async () => {
    const { pedidos } = ambiente();
    const { prepararModoSemSinal } = await import('../src/lib/offline-cache');
    const r = await prepararModoSemSinal();
    expect(pedidos).toEqual(
      expect.arrayContaining(['/api/auth/me', '/api/os', '/api/os/hoje', '/api/os/mes-que-vem', '/api/os/andando', '/api/condominios/c2/equipamentos'])
    );
    expect(pedidos).not.toContain('/api/os/feita');
    expect(pedidos).not.toContain('/api/os/cancelada');
    expect(r).toMatchObject({ total: 3, guardadas: 3 });
  });

  it('no primeiro acesso, espera o service worker assumir antes de pedir os dados', async () => {
    const { pedidos, assumir } = ambiente({ controlado: false });
    const { prepararModoSemSinal } = await import('../src/lib/offline-cache');
    const promessa = prepararModoSemSinal();
    await new Promise((r) => setTimeout(r, 10));
    expect(pedidos).toEqual([]);
    assumir();
    await promessa;
    expect(pedidos[0]).toBe('/api/auth/me');
    expect(pedidos.some((p) => p.startsWith('SEM-CONTROLE'))).toBe(false);
  });

  it('não guarda nada para quem não é técnico', async () => {
    const { pedidos } = ambiente({ role: 'admin' });
    const { prepararModoSemSinal } = await import('../src/lib/offline-cache');
    expect(await prepararModoSemSinal()).toBeNull();
    expect(pedidos).toEqual(['/api/auth/me']);
  });
});
