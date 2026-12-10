import { describe, expect, it } from 'vitest';
import { adicionarAlerta, lerMensagemAlerta } from '../src/lib/alerta-corretiva';
import { montarPayloadPush, opcoesEnvioPush } from '../src/lib/push';

describe('alerta de corretiva na tela', () => {
  it('lê a mensagem do service worker', () => {
    const a = lerMensagemAlerta({ tipo: 'corretiva_urgente', titulo: 'Corretiva - Ed. Sol', corpo: 'Chegar até 15:00', url: '/?os=abc', tag: 'os-abc' });
    expect(a).toEqual({ titulo: 'Corretiva - Ed. Sol', corpo: 'Chegar até 15:00', url: '/?os=abc', tag: 'os-abc' });
  });
  it('ignora mensagem de outro tipo ou inválida', () => {
    expect(lerMensagemAlerta(null)).toBeNull();
    expect(lerMensagemAlerta('x')).toBeNull();
    expect(lerMensagemAlerta({ tipo: 'outra' })).toBeNull();
  });
  it('só aceita caminho do próprio app', () => {
    for (const url of ['https://mal.com', '//mal.com', 'javascript:alert(1)', '/\\mal.com']) {
      expect(lerMensagemAlerta({ tipo: 'corretiva_urgente', url })?.url).toBe('/');
    }
    expect(lerMensagemAlerta({ tipo: 'corretiva_urgente', url: '/?os=1' })?.url).toBe('/?os=1');
  });
  it('usa valores padrão quando faltam campos', () => {
    expect(lerMensagemAlerta({ tipo: 'corretiva_urgente' })).toEqual({ titulo: 'Corretiva urgente', corpo: '', url: '/', tag: 'corretiva' });
  });
  it('a mesma OS substitui o alerta anterior', () => {
    const a = { titulo: 'A', corpo: '', url: '/', tag: 'os-1' };
    const b = { titulo: 'B', corpo: '', url: '/', tag: 'os-2' };
    const a2 = { titulo: 'A2', corpo: '', url: '/', tag: 'os-1' };
    expect(adicionarAlerta(adicionarAlerta([a], b), a2)).toEqual([b, a2]);
  });
});

describe('payload de push', () => {
  it('aviso comum mantém o formato de sempre (sem urgente)', () => {
    const p = JSON.parse(montarPayloadPush({ titulo: 'T', corpo: 'C', url: '/x', tag: 'os-1' }));
    expect(p).toEqual({ titulo: 'T', corpo: 'C', url: '/x', tag: 'os-1' });
    expect('urgente' in p).toBe(false);
  });
  it('aviso urgente leva a marca para o service worker', () => {
    const p = JSON.parse(montarPayloadPush({ titulo: 'T', corpo: 'C', tag: 'os-1', urgente: true }));
    expect(p.urgente).toBe(true);
    expect(p.url).toBe('/');
  });
  it('envio com prioridade alta e validade de 3h', () => {
    expect(opcoesEnvioPush()).toEqual({ TTL: 10800, urgency: 'high' });
  });
});
