import { describe, expect, it } from 'vitest';
import { cadastroIncompleto, camposFaltando, contarIncompletos } from '../src/lib/cadastro-incompleto';
import type { Condominio } from '../src/lib/db';

const completo: Condominio = {
  id: '1', nome: 'Cond A', monitoramento_ativo: true, criado_em: '2026-12-01',
  endereco: 'Rua X, 10', bairro: 'Centro', regiao: 'sul', lat: -23.6, lng: -46.6,
  responsavel_nome: 'Ana', responsavel_telefone: '11999990000',
  cnpj: '12345678000199', valor_mensal_centavos: 50000, dia_vencimento: 10,
  contrato_inicio: '2026-01-01', emails_cobranca: 'a@b.com',
};

describe('cadastro incompleto', () => {
  it('cadastro completo não gera alerta', () => {
    expect(camposFaltando(completo)).toEqual([]);
    expect(cadastroIncompleto(completo)).toBe(false);
  });
  it('lista o que falta, incluindo texto em branco e valor zero', () => {
    const c = { ...completo, cnpj: '  ', valor_mensal_centavos: 0, lat: undefined };
    expect(camposFaltando(c)).toEqual(['Localização no mapa', 'CNPJ', 'Valor mensal']);
  });
  it('sem dia de vencimento vale o padrão e não gera alerta', () => {
    expect(camposFaltando({ ...completo, dia_vencimento: undefined })).toEqual([]);
  });
  it('condomínio desativado não entra no alerta', () => {
    expect(camposFaltando({ ...completo, ativo: false, cnpj: undefined })).toEqual([]);
  });
  it('conta só os incompletos', () => {
    expect(contarIncompletos([completo, { ...completo, regiao: '' }, { ...completo, ativo: false, regiao: '' }])).toBe(1);
  });
});
