import { describe, expect, it } from 'vitest';
import { camposEditaveisDoCondominio, corpoPermitidoDoCondominio, podeEditarComoChegar } from '../src/lib/roles';
import { COMO_CHEGAR_MAX, validarCadastro } from '../src/lib/financeiro/cadastro';

describe('como chegar: permissões', () => {
  it('técnico, secretária e gestor editam; síndico não', () => {
    expect(podeEditarComoChegar('tecnico')).toBe(true);
    expect(podeEditarComoChegar('secretaria')).toBe(true);
    expect(podeEditarComoChegar('admin')).toBe(true);
    expect(podeEditarComoChegar('sindico')).toBe(false);
    expect(podeEditarComoChegar(undefined)).toBe(false);
  });
  it('técnico só consegue alterar como_chegar, mesmo mandando outros campos', () => {
    const corpo = corpoPermitidoDoCondominio('tecnico', {
      nome: 'Hackeado', valor_mensal: '1', cnpj: '1', lat: 1, lng: 2, endereco: 'X', como_chegar: 'Portão cinza',
    });
    expect(corpo).toEqual({ como_chegar: 'Portão cinza' });
  });
  it('secretária edita endereço e como_chegar, não contrato', () => {
    const corpo = corpoPermitidoDoCondominio('secretaria', { endereco: 'X', como_chegar: 'Y', valor_mensal: '9', nome: 'Z' });
    expect(corpo).toEqual({ endereco: 'X', como_chegar: 'Y' });
  });
  it('gestor edita tudo; síndico nada', () => {
    expect(camposEditaveisDoCondominio('admin')).toBeNull();
    expect(camposEditaveisDoCondominio('sindico')).toEqual([]);
    expect(corpoPermitidoDoCondominio('admin', { nome: 'A' })).toEqual({ nome: 'A' });
    expect(corpoPermitidoDoCondominio('sindico', { como_chegar: 'A' })).toEqual({});
  });
  it('corpo inválido vira objeto vazio', () => {
    expect(corpoPermitidoDoCondominio('tecnico', null)).toEqual({});
  });
});

describe('como chegar: validação', () => {
  it('guarda o texto aparado e permite limpar', () => {
    expect(validarCadastro({ como_chegar: '  entrada pela rua de trás ' }).dados.como_chegar).toBe('entrada pela rua de trás');
    expect(validarCadastro({ como_chegar: '' }).dados.como_chegar).toBeNull();
  });
  it('recusa texto acima do limite', () => {
    expect(validarCadastro({ como_chegar: 'a'.repeat(COMO_CHEGAR_MAX + 1) }).erro).toMatch(/500/);
    expect(validarCadastro({ como_chegar: 'a'.repeat(COMO_CHEGAR_MAX) }).erro).toBeUndefined();
  });
});
