import { describe, expect, it } from 'vitest';
import {
  adicionarApoio, ajudaAbertaNaOS, atualizacaoAtenderAjuda, atualizacaoPedirAjuda, ehApoioDoTecnico, estadoPedidoAjuda, lerPedidoAjuda, removerApoio,
} from '../src/lib/os-ajuda';
import { destinatariosDoPedido } from '../src/lib/notificacao-ajuda';
import { podeChamarApoio, tecnicoAnexaFotoOS, tecnicoApoiaOS, tecnicoOperaOS, tecnicoPodePedirAjuda } from '../src/lib/roles';

describe('lerPedidoAjuda', () => {
  it('exige motivo conhecido', () => {
    expect(lerPedidoAjuda({}).ok).toBe(false);
    expect(lerPedidoAjuda({ motivo: 'pesado' }).ok).toBe(true);
    expect(lerPedidoAjuda({ motivo: 'inventado' }).ok).toBe(false);
  });
  it('"outro" pede observação; observação é cortada em 300', () => {
    expect(lerPedidoAjuda({ motivo: 'outro' }).ok).toBe(false);
    const r = lerPedidoAjuda({ motivo: 'duvida', observacao: 'x'.repeat(500) });
    expect(r.ok && r.valor.observacao?.length).toBe(300);
  });
});

describe('estado do pedido de ajuda', () => {
  const t0 = '2026-12-10T10:00:00.000Z';
  const t1 = '2026-12-10T10:30:00.000Z';
  it('nenhum, aberto, atendido', () => {
    expect(estadoPedidoAjuda({})).toBe('nenhum');
    expect(estadoPedidoAjuda({ ajuda_pedida_em: t0 })).toBe('aberto');
    expect(estadoPedidoAjuda({ ajuda_pedida_em: t0, ajuda_atendida_em: t1 })).toBe('atendido');
  });
  it('pedir de novo depois de atendido reabre', () => {
    expect(estadoPedidoAjuda({ ajuda_pedida_em: t1, ajuda_atendida_em: t0 })).toBe('aberto');
  });
  it('atualizações gravam o que o estado espera', () => {
    const pedido = atualizacaoPedirAjuda({ motivo: 'pesado', observacao: 'bomba' }, t0);
    expect(estadoPedidoAjuda(pedido)).toBe('aberto');
    const atendido = { ...pedido, ...atualizacaoAtenderAjuda('Maria', t1) };
    expect(estadoPedidoAjuda(atendido)).toBe('atendido');
  });
  it('só conta como aberta em OS ativa', () => {
    expect(ajudaAbertaNaOS({ ajuda_pedida_em: t0, status: 'em_andamento' })).toBe(true);
    expect(ajudaAbertaNaOS({ ajuda_pedida_em: t0, status: 'finalizada' })).toBe(false);
  });
});

describe('técnicos de apoio', () => {
  const os = { tecnico_id: 't1', tecnicos_apoio: ['t2'] as string[] | null, status: 'em_andamento' as const };
  it('não repete, não aceita o responsável nem OS encerrada', () => {
    expect(adicionarApoio(os, 't3')).toEqual({ ok: true, lista: ['t2', 't3'] });
    expect(adicionarApoio(os, 't2').ok).toBe(false);
    expect(adicionarApoio(os, 't1').ok).toBe(false);
    expect(adicionarApoio({ ...os, status: 'finalizada' }, 't3').ok).toBe(false);
    expect(adicionarApoio({ ...os, tecnicos_apoio: null }, 't3')).toEqual({ ok: true, lista: ['t3'] });
  });
  it('remove', () => {
    expect(removerApoio(os, 't2')).toEqual([]);
    expect(removerApoio({ tecnicos_apoio: null }, 't2')).toEqual([]);
  });
  it('apoio aparece só enquanto a OS está ativa', () => {
    expect(ehApoioDoTecnico(os, 't2')).toBe(true);
    expect(ehApoioDoTecnico({ ...os, status: 'cancelada' }, 't2')).toBe(false);
    expect(ehApoioDoTecnico(os, undefined)).toBe(false);
  });
});

describe('permissões do apoio (roles)', () => {
  const os = { tecnico_id: 't1', tecnicos_apoio: ['t2'] as string[] | null, status: 'em_andamento' as const };
  it('apoio anexa foto, mas não opera a OS', () => {
    expect(tecnicoApoiaOS('t2', os)).toBe(true);
    expect(tecnicoAnexaFotoOS('t2', os)).toBe(true);
    expect(tecnicoOperaOS('t2', os)).toBe(false);
  });
  it('responsável anexa foto; outro técnico não', () => {
    expect(tecnicoAnexaFotoOS('t1', os)).toBe(true);
    expect(tecnicoAnexaFotoOS('t9', os)).toBe(false);
  });
  it('OS encerrada: apoio perde o acesso', () => {
    expect(tecnicoAnexaFotoOS('t2', { ...os, status: 'finalizada' })).toBe(false);
  });
  it('pedir ajuda: só o responsável, com a OS em andamento', () => {
    expect(tecnicoPodePedirAjuda('t1', os)).toBe(true);
    expect(tecnicoPodePedirAjuda('t1', { ...os, status: 'aberta' })).toBe(false);
    expect(tecnicoPodePedirAjuda('t2', os)).toBe(false);
  });
  it('chamar apoio: escritório sempre; técnico só de plantão; síndico nunca', () => {
    expect(podeChamarApoio('admin', false)).toBe(true);
    expect(podeChamarApoio('secretaria', false)).toBe(true);
    expect(podeChamarApoio('tecnico', true)).toBe(true);
    expect(podeChamarApoio('tecnico', false)).toBe(false);
    expect(podeChamarApoio('sindico', true)).toBe(false);
    expect(podeChamarApoio(undefined, true)).toBe(false);
  });
});

describe('destinatários do pedido de ajuda', () => {
  const us = [
    { id: 'a', papel: 'admin' as const, ativo: true },
    { id: 's', papel: 'secretaria' as const, ativo: true },
    { id: 't1', papel: 'tecnico' as const, ativo: true },
    { id: 't2', papel: 'tecnico' as const, ativo: true },
    { id: 'x', papel: 'admin' as const, ativo: false },
    { id: 'sd', papel: 'sindico' as const, ativo: true },
  ];
  it('gestor, secretária e plantonista; sem quem pediu, sem inativo, sem síndico', () => {
    expect(destinatariosDoPedido(us, ['t2'], 't1').map((u) => u.id).sort()).toEqual(['a', 's', 't2']);
    expect(destinatariosDoPedido(us, ['t1'], 't1').map((u) => u.id).sort()).toEqual(['a', 's']);
  });
});
