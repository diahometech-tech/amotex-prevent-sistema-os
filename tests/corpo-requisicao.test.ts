import { describe, expect, it, vi } from 'vitest';
import { lerCorpoJson } from '../src/lib/corpo-requisicao';

describe('lerCorpoJson', () => {
  it('devolve o corpo quando o JSON é válido', async () => {
    const r = await lerCorpoJson(new Request('http://x/', { method: 'POST', body: JSON.stringify({ a: 1 }) }));
    expect(r.corpo).toEqual({ a: 1 });
    expect(r.resposta).toBeUndefined();
  });
  it('JSON cortado responde 400 sem console.error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await lerCorpoJson(new Request('http://x/', { method: 'POST', body: '{"a":' }));
    expect(r.resposta?.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('conexão perdida no meio do corpo responde 400 sem console.error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stream = new ReadableStream({ start: (c) => c.error(new Error('aborted')) });
    const req = new Request('http://x/', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    const r = await lerCorpoJson(req);
    expect(r.resposta?.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
