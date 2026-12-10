import { describe, expect, it } from 'vitest';
import { filtrarCondominios, filtrarPorTexto, normalizarBusca } from '../src/lib/busca-texto';

const lista = [
  { nome: 'Edifício São José', endereco: 'Rua Açaí, 10', bairro: 'Moema', cidade: 'São Paulo', regiao: 'Zona Sul' },
  { nome: 'Residencial Bela Vista', endereco: 'Av. Brasil, 500', bairro: 'Centro', cidade: 'Osasco', regiao: 'Oeste' },
  { nome: 'Condomínio Sem Dados' },
];

describe('busca de texto', () => {
  it('normaliza acento, maiúscula e espaços', () => {
    expect(normalizarBusca('  São   JOSÉ ')).toBe('sao jose');
    expect(normalizarBusca(null)).toBe('');
  });
  it('acha por nome ignorando acento e maiúscula', () => {
    expect(filtrarCondominios(lista, 'sao jose').map((c) => c.nome)).toEqual(['Edifício São José']);
    expect(filtrarCondominios(lista, 'CONDOMINIO').map((c) => c.nome)).toEqual(['Condomínio Sem Dados']);
  });
  it('acha por endereço, bairro, cidade e região', () => {
    expect(filtrarCondominios(lista, 'acai')).toHaveLength(1);
    expect(filtrarCondominios(lista, 'centro')[0].nome).toBe('Residencial Bela Vista');
    expect(filtrarCondominios(lista, 'osasco')).toHaveLength(1);
    expect(filtrarCondominios(lista, 'zona sul')).toHaveLength(1);
  });
  it('várias palavras em campos diferentes, em qualquer ordem', () => {
    expect(filtrarCondominios(lista, 'moema jose')).toHaveLength(1);
    expect(filtrarCondominios(lista, 'moema osasco')).toHaveLength(0);
  });
  it('termo vazio devolve tudo; sem resultado devolve vazio', () => {
    expect(filtrarCondominios(lista, '   ')).toHaveLength(3);
    expect(filtrarCondominios(lista, 'xyz')).toHaveLength(0);
  });
  it('genérico com campos próprios', () => {
    expect(filtrarPorTexto([{ a: 'Ação' }], 'acao', (i) => [i.a])).toHaveLength(1);
  });
});
