import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assinaturaErro, ehRuidoDeConexao, ehRuidoDeTela, formatarAlertaErros, mesclarErro, normalizarMensagem, normalizarRota,
} from '../src/lib/erros-sistema';
import { instalarCapturaConsole } from '../src/lib/erros-servidor';
import type { ErroSistema } from '../src/lib/db';

const T0 = '2026-11-30T10:00:00.000Z';
const T1 = '2026-11-30T11:00:00.000Z';
const T2 = '2026-11-30T12:00:00.000Z';
const UUID_A = '8f14e45f-ceea-467a-9575-6a1c1e7b4f10';
const UUID_B = '1b2c3d4e-0000-4000-8000-123456789abc';

function erro(parcial: Partial<ErroSistema> = {}): ErroSistema {
  return {
    id: 'id-1', assinatura: 'abc', origem: 'tela', mensagem: 'Cannot read properties of undefined',
    ocorrencias: 1, primeira_em: T0, ultima_em: T0, aberto_em: T0, ...parcial,
  };
}

describe('normalizarRota', () => {
  it('tira query e hash', () => {
    expect(normalizarRota('/rotas?dia=2026-11-30#topo')).toBe('/rotas');
  });
  it('troca UUID, número e id curto por :id', () => {
    expect(normalizarRota(`/os/${UUID_A}`)).toBe('/os/:id');
    expect(normalizarRota('/api/os/123/fotos')).toBe('/api/os/:id/fotos');
    expect(normalizarRota('/painel/%2380F4E3')).toBe('/painel/:id');
    expect(normalizarRota('/condominios/80f4e3a1')).toBe('/condominios/:id');
  });
  it('não confunde palavra comum com id', () => {
    expect(normalizarRota('/admin/erros')).toBe('/admin/erros');
    expect(normalizarRota('/dashboard')).toBe('/dashboard');
    expect(normalizarRota('/decade')).toBe('/decade');
  });
  it('vazio vira string vazia', () => {
    expect(normalizarRota(undefined)).toBe('');
  });
});

describe('normalizarMensagem / assinaturaErro', () => {
  it('ids, números e textos entre aspas não mudam a mensagem normalizada', () => {
    expect(normalizarMensagem(`Falha na OS ${UUID_A} (item 12) "Bomba 3"`)).toBe(normalizarMensagem(`Falha na OS ${UUID_B} (item 99) "Motor 7"`));
  });
  it('colapsa espaços, usa minúsculas e corta em 200', () => {
    expect(normalizarMensagem('  Erro   AO  Gravar ')).toBe('erro ao gravar');
    expect(normalizarMensagem('a'.repeat(500))).toHaveLength(200);
  });
  it('mesma assinatura quando só id, número ou rota-com-id diferem', () => {
    const a = assinaturaErro('servidor', `Erro ao finalizar OS ${UUID_A}: timeout após 30 s`, `/api/os/${UUID_A}`);
    const b = assinaturaErro('servidor', `Erro ao finalizar OS ${UUID_B}: timeout após 45 s`, `/api/os/${UUID_B}`);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });
  it('origem diferente gera assinatura diferente', () => {
    expect(assinaturaErro('servidor', 'Falha', '/x')).not.toBe(assinaturaErro('tela', 'Falha', '/x'));
  });
  it('mensagem diferente gera assinatura diferente', () => {
    expect(assinaturaErro('tela', 'Falha A', '/x')).not.toBe(assinaturaErro('tela', 'Falha B', '/x'));
  });
});

describe('ehRuidoDeTela', () => {
  it.each([
    'ResizeObserver loop completed with undelivered notifications',
    'Script error.',
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource',
    'AbortError: The operation was aborted',
    'The user aborted a request',
  ])('é ruído: %s', (m) => {
    expect(ehRuidoDeTela(m)).toBe(true);
  });
  it('extensão do navegador no detalhe é ruído', () => {
    expect(ehRuidoDeTela('x is not a function', 'at chrome-extension://abc/content.js:1')).toBe(true);
    expect(ehRuidoDeTela('x', 'at moz-extension://abc/a.js')).toBe(true);
    expect(ehRuidoDeTela('x', 'at safari-web-extension://abc/a.js')).toBe(true);
  });
  it('erro de verdade não é ruído', () => {
    expect(ehRuidoDeTela('Cannot read properties of undefined', 'at Page (page.tsx:10)')).toBe(false);
  });
});

describe('mesclarErro', () => {
  it('primeira vez: insere e conta como novo', () => {
    const { registro, novo } = mesclarErro(undefined, erro({ ocorrencias: 7 }), T1);
    expect(novo).toBe(true);
    expect(registro).toMatchObject({ ocorrencias: 1, primeira_em: T1, ultima_em: T1, aberto_em: T1, resolvido_em: null });
  });
  it('repetição: soma ocorrência, guarda os dados da última e não é novo', () => {
    const existente = erro({ ocorrencias: 2, usuario: 'Ana', papel: 'tecnico', rota: '/a' });
    const { registro, novo } = mesclarErro(existente, erro({ usuario: 'Bia', papel: 'admin', rota: '/b' }), T1);
    expect(novo).toBe(false);
    expect(registro).toMatchObject({ ocorrencias: 3, usuario: 'Bia', papel: 'admin', rota: '/b', ultima_em: T1, primeira_em: T0, aberto_em: T0 });
  });
  it('repetição sem dados novos mantém os antigos', () => {
    const existente = erro({ usuario: 'Ana', detalhe: 'stack' });
    const { registro } = mesclarErro(existente, erro(), T1);
    expect(registro.usuario).toBe('Ana');
    expect(registro.detalhe).toBe('stack');
  });
  it('reabertura: resolvido que repete volta a abrir e conta como novo', () => {
    const existente = erro({ ocorrencias: 4, resolvido_em: T1, resolvido_por: 'Gestor' });
    const { registro, novo } = mesclarErro(existente, erro(), T2);
    expect(novo).toBe(true);
    expect(registro).toMatchObject({ ocorrencias: 5, aberto_em: T2, resolvido_em: null, resolvido_por: null, primeira_em: T0 });
  });
});

describe('formatarAlertaErros', () => {
  const link = 'https://os.amotexprevent.com.br/admin/erros';
  it('monta o texto do exemplo, sem Markdown', () => {
    const texto = formatarAlertaErros([
      erro({ origem: 'tela', papel: 'tecnico', rota: '/os/:id', mensagem: 'Cannot read properties of undefined', ocorrencias: 3 }),
      erro({ origem: 'servidor', rota: '/api/os/:id', mensagem: 'Erro ao finalizar OS: timeout', ocorrencias: 1 }),
    ], 5, link);
    expect(texto).toBe([
      'Sistema de OS: 2 erros novos',
      '• Tela (Técnico, /os/:id) — Cannot read properties of undefined — 3x',
      '• Servidor (/api/os/:id) — Erro ao finalizar OS: timeout — 1x',
      `Abertos agora: 5. Ver em: ${link}`,
    ].join('\n'));
    expect(texto).not.toMatch(/[*`]|\[.*\]\(/);
  });
  it('singular com um erro só', () => {
    expect(formatarAlertaErros([erro()], 1, link).split('\n')[0]).toBe('Sistema de OS: 1 erro novo');
  });
  it('no máximo 5 linhas de erro e "e mais N"', () => {
    const erros = Array.from({ length: 8 }, (_, i) => erro({ id: `e${i}`, mensagem: `Falha ${i}` }));
    const linhas = formatarAlertaErros(erros, 8, link).split('\n');
    expect(linhas.filter((l) => l.startsWith('• '))).toHaveLength(5);
    expect(linhas).toContain('e mais 3');
  });
  it('corta a mensagem de cada linha em 120', () => {
    const texto = formatarAlertaErros([erro({ mensagem: 'x'.repeat(300) })], 1, link);
    expect(texto.split('\n')[1]).toContain(`${'x'.repeat(120)} — 1x`);
    expect(texto).not.toContain('x'.repeat(121));
  });
});

describe('instalarCapturaConsole', () => {
  const originalDoTeste = console.error;
  let desinstalar: (() => void) | undefined;
  afterEach(() => {
    desinstalar?.();
    desinstalar = undefined;
    console.error = originalDoTeste;
  });

  // Silencia o log "original" para não poluir a saída dos testes.
  function preparar(registrar: (e: { mensagem: string; detalhe?: string; rota?: string }) => Promise<unknown>) {
    const saida = vi.fn();
    console.error = saida;
    desinstalar = instalarCapturaConsole(registrar);
    return saida;
  }

  it('captura mensagem do app com o erro anexado e sempre chama o log original primeiro', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    const saida = preparar(registrar);
    const e = new Error('timeout');
    console.error('Erro ao finalizar OS:', e);
    expect(saida).toHaveBeenCalledWith('Erro ao finalizar OS:', e);
    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar).toHaveBeenCalledWith({ mensagem: 'Erro ao finalizar OS: timeout', detalhe: e.stack });
  });

  it('usa o primeiro texto seguinte quando não há Error', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    preparar(registrar);
    console.error('[aviso-condominio] erro:', 'sem resposta');
    expect(registrar).toHaveBeenCalledWith({ mensagem: '[aviso-condominio] erro: sem resposta' });
  });

  it('não registra conexão perdida do celular (aborted, ECONNRESET, socket hang up)', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    preparar(registrar);
    console.error('Erro ao criar equipamento:', new Error('aborted'));
    console.error('Erro ao salvar foto:', new Error('read ECONNRESET'));
    const comCodigo = Object.assign(new Error('falha'), { code: 'ECONNRESET' });
    console.error('Erro ao finalizar OS:', comCodigo);
    console.error('Erro ao enviar:', 'socket hang up');
    console.error('Erro ao ler corpo:', new Error('Premature close'), 'ERR_STREAM_PREMATURE_CLOSE');
    expect(registrar).not.toHaveBeenCalled();
  });

  it('continua registrando erro real parecido', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    preparar(registrar);
    console.error('Erro ao criar equipamento:', new Error('duplicate key value violates unique constraint'));
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it('ignora mensagem de terceiros', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    const saida = preparar(registrar);
    console.error('Warning: Each child in a list should have a key');
    console.error(new Error('solto'));
    expect(saida).toHaveBeenCalledTimes(2);
    expect(registrar).not.toHaveBeenCalled();
  });

  it('ignora falha do próprio banco local (evita laço)', () => {
    const registrar = vi.fn().mockResolvedValue(undefined);
    preparar(registrar);
    console.error('Erro ao gravar DB local:', new Error('disco cheio'));
    console.error('Erro ao ler DB local:', new Error('json'));
    expect(registrar).not.toHaveBeenCalled();
  });

  it('não lança nem quebra o log se o registrar lançar ou rejeitar', async () => {
    const registrarLanca = vi.fn(() => { throw new Error('boom'); });
    const saida = preparar(registrarLanca as never);
    expect(() => console.error('Erro ao salvar:', new Error('x'))).not.toThrow();
    expect(saida).toHaveBeenCalledTimes(1);
    desinstalar?.();

    const registrarRejeita = vi.fn().mockRejectedValue(new Error('banco fora'));
    preparar(registrarRejeita);
    expect(() => console.error('Falha ao enviar aviso:', new Error('y'))).not.toThrow();
    await Promise.resolve();
    expect(registrarRejeita).toHaveBeenCalledTimes(1);
  });

  it('é idempotente: instalar duas vezes registra uma vez só', () => {
    const primeiro = vi.fn().mockResolvedValue(undefined);
    const segundo = vi.fn().mockResolvedValue(undefined);
    preparar(primeiro);
    instalarCapturaConsole(segundo);
    console.error('Erro ao fazer algo:', new Error('z'));
    expect(primeiro).toHaveBeenCalledTimes(1);
    expect(segundo).not.toHaveBeenCalled();
  });
});

describe('ehRuidoDeConexao', () => {
  it('reconhece o erro de produção', () => {
    expect(ehRuidoDeConexao('Erro ao criar equipamento: aborted', 'Error: aborted\n    at abortIncoming (node:_http_server:800:17)')).toBe(true);
  });
  it('olha o código do erro', () => {
    expect(ehRuidoDeConexao('falha', undefined, 'ECONNRESET')).toBe(true);
  });
  it('não pega erro comum', () => {
    expect(ehRuidoDeConexao('Erro ao finalizar OS: checklist pendente')).toBe(false);
  });
});
