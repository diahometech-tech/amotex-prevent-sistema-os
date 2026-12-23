// public/sw.js de verdade, rodando com Cache API falsa: quem pode ter dados
// guardados no aparelho e o que nunca é guardado.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';
import { CAMPOS_CONTRATO } from '../src/lib/campos-contrato';

const ORIGEM = 'https://os.teste';
const fonte = readFileSync('public/sw.js', 'utf8');

function subirSW() {
  const caixas = new Map<string, Map<string, Response>>();
  const chave = (k: string | Request) => new URL(typeof k === 'string' ? k : k.url, ORIGEM).href;
  const abrir = (nome: string) => {
    if (!caixas.has(nome)) caixas.set(nome, new Map());
    const m = caixas.get(nome)!;
    return {
      match: async (k: string | Request, o?: { ignoreSearch?: boolean }) => {
        const alvo = chave(k);
        for (const [u, r] of m) if (u === alvo || (o?.ignoreSearch && u.split('?')[0] === alvo.split('?')[0])) return r.clone();
        return undefined;
      },
      put: async (k: string | Request, r: Response) => void m.set(chave(k), r),
      delete: async (k: string | Request) => m.delete(chave(k)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
    };
  };
  const caches = {
    open: async (n: string) => abrir(n),
    delete: async (n: string) => caixas.delete(n),
    keys: async () => [...caixas.keys()],
    match: async () => undefined,
  };
  const ouvintes: Record<string, (e: unknown) => void> = {};
  const estado = { rede: true, corpo: {} as Record<string, unknown> };
  const self = {
    addEventListener: (t: string, f: (e: unknown) => void) => (ouvintes[t] = f),
    location: { origin: ORIGEM, href: `${ORIGEM}/sw.js` },
    registration: {},
    clients: { claim: async () => {}, matchAll: async () => [] },
    skipWaiting: async () => {},
  };
  const Resp = class extends Response {
    static redirect(url: string) {
      return new Response(null, { status: 302, headers: { Location: url } }) as never;
    }
  };
  const fetchFalso = async (req: Request | string) => {
    if (!estado.rede) throw new TypeError('Failed to fetch');
    const caminho = new URL(typeof req === 'string' ? req : req.url, ORIGEM).pathname;
    const r = new Response(JSON.stringify(estado.corpo[caminho] ?? {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    Object.defineProperty(r, 'type', { value: 'basic' });
    return r;
  };
  vm.runInNewContext(fonte, { self, caches, fetch: fetchFalso, Response: Resp, Request, Headers, URL, URLSearchParams, console, setTimeout, clearTimeout, Promise, Set, JSON, Date, AbortController });
  async function pedir(caminho: string, opcoes: { headers?: Record<string, string>; navegar?: boolean } = {}): Promise<Response> {
    const request = {
      url: ORIGEM + caminho, method: 'GET', mode: opcoes.navegar ? 'navigate' : 'cors', destination: opcoes.navegar ? 'document' : '',
      headers: new Headers(opcoes.headers), clone() { return this; },
    };
    let resposta: Promise<Response> | undefined;
    const esperas: Promise<unknown>[] = [];
    ouvintes.fetch({ request, respondWith: (p: Promise<Response>) => (resposta = p), waitUntil: (p: Promise<unknown>) => esperas.push(p) });
    const r = await resposta!;
    await Promise.all(esperas);
    await new Promise((ok) => setTimeout(ok, 5));
    return r;
  }
  return { pedir, estado, caixas };
}

const CONDOMINIOS = { condominios: [{ id: 'c1', nome: 'Gaivotas', endereco: 'Rua A, 1', cnpj: '123', valor_mensal_centavos: 90000, observacoes: 'reservado' }] };
const eu = (role: string) => ({ user: { id: 'u1', role } });

describe('quem guarda dados no aparelho', () => {
  let sw: ReturnType<typeof subirSW>;
  beforeEach(() => {
    sw = subirSW();
    sw.estado.corpo['/api/condominios'] = CONDOMINIOS;
  });
  const abrir = async (role: string, celular: boolean) => {
    sw.estado.corpo['/api/auth/me'] = eu(role);
    await sw.pedir('/api/auth/me', celular ? { headers: { 'X-Amx-Campo': '1' } } : {});
    await sw.pedir('/api/condominios');
    sw.estado.rede = false;
    return sw.pedir('/api/condominios').catch(() => Response.error());
  };

  it('gestor no celular: guarda, sem CNPJ, valor nem observação', async () => {
    const r = await abrir('admin', true);
    expect(r.ok).toBe(true);
    expect((await r.json()).condominios).toEqual([{ id: 'c1', nome: 'Gaivotas', endereco: 'Rua A, 1' }]);
  });
  it('gestor no computador, secretária e síndico: não guarda nada', async () => {
    for (const [role, celular] of [['admin', false], ['secretaria', true], ['sindico', true]] as const) {
      sw = subirSW();
      sw.estado.corpo['/api/condominios'] = CONDOMINIOS;
      expect((await abrir(role, celular)).ok, role).toBe(false);
    }
  });
  it('trocar para a secretária no mesmo celular apaga o que era do gestor', async () => {
    await abrir('admin', true);
    sw.estado.rede = true;
    sw.estado.corpo['/api/auth/me'] = { user: { id: 'u2', role: 'secretaria' } };
    await sw.pedir('/api/auth/me', { headers: { 'X-Amx-Campo': '1' } });
    sw.estado.rede = false;
    expect((await sw.pedir('/api/condominios').catch(() => Response.error())).ok).toBe(false);
  });
  it('a lista de campos proibidos do sw.js cobre todos os de contrato', () => {
    const bloco = fonte.match(/CAMPOS_NAO_GUARDAR = new Set\(\[([\s\S]*?)\]\)/)![1];
    for (const c of CAMPOS_CONTRATO) expect(bloco, c).toContain(`'${c}'`);
  });
  it('condomínio nunca aberto, sem sinal: vai para a tela genérica', async () => {
    const id = '11111111-aaaa-4aaa-8aaa-111111111111';
    sw.estado.corpo['/condominios/ver'] = {};
    await sw.pedir('/condominios/ver', { navegar: true });
    sw.estado.rede = false;
    const r = await sw.pedir(`/condominios/${id}?novo=1`, { navegar: true });
    expect(r.headers.get('Location')).toBe(`/condominios/ver?id=${id}&novo=1`);
  });
});
