import { describe, expect, it } from 'vitest';
import { linkMapa, linkWaze } from '../src/lib/endereco';

const comTexto = { nome: 'Ed. Sol', endereco: 'Rua A, 10', bairro: 'Moema', cidade: 'São Paulo', uf: 'SP' };

describe('links de mapa', () => {
  it('sem coordenadas usa o texto do endereço', () => {
    expect(linkWaze(comTexto)).toContain('waze.com/ul?q=');
    expect(linkMapa(comTexto)).toContain('maps/search/?api=1&query=');
  });
  it('com coordenadas usa lat/lng', () => {
    const c = { ...comTexto, lat: -23.5505, lng: -46.6333 };
    expect(linkWaze(c)).toBe('https://waze.com/ul?ll=-23.5505,-46.6333&navigate=yes');
    expect(linkMapa(c)).toBe('https://www.google.com/maps/dir/?api=1&destination=-23.5505,-46.6333');
  });
  it('funciona só com coordenadas, sem endereço', () => {
    const c = { nome: 'X', lat: -23.5, lng: -46.6 };
    expect(linkWaze(c)).toContain('ll=-23.5,-46.6');
    expect(linkMapa(c)).toContain('destination=-23.5,-46.6');
  });
  it('aceita número vindo como string do banco', () => {
    const c = { ...comTexto, lat: '-23.5' as unknown as number, lng: '-46.6' as unknown as number };
    expect(linkWaze(c)).toContain('ll=-23.5,-46.6');
  });
  it('coordenada inválida ou incompleta cai no texto', () => {
    expect(linkWaze({ ...comTexto, lat: 99, lng: 0 })).toContain('?q=');
    expect(linkMapa({ ...comTexto, lat: -23.5 })).toContain('query=');
  });
  it('sem nada devolve null', () => {
    expect(linkWaze({ nome: 'X' })).toBeNull();
  });
});
