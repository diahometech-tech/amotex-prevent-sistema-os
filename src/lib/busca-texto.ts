// Busca por texto sem acento e sem diferença de maiúscula/minúscula — função
// pura, usada nas listas e seletores de condomínio (técnico digita "sao
// paulo" e acha "São Paulo").
import type { Condominio } from './db';

export function normalizarBusca(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Todas as palavras digitadas precisam aparecer em algum dos campos (em
// qualquer ordem). Termo vazio devolve a lista inteira.
export function filtrarPorTexto<T>(itens: T[], termo: string, campos: (item: T) => Array<string | null | undefined>): T[] {
  const palavras = normalizarBusca(termo).split(' ').filter(Boolean);
  if (palavras.length === 0) return itens;
  return itens.filter((item) => {
    const alvo = normalizarBusca(campos(item).filter(Boolean).join(' '));
    return palavras.every((p) => alvo.includes(p));
  });
}

type CondominioBuscavel = Pick<Partial<Condominio>, 'nome' | 'endereco' | 'bairro' | 'cidade' | 'regiao'>;

export function camposBuscaCondominio(c: CondominioBuscavel): Array<string | null | undefined> {
  return [c.nome, c.endereco, c.bairro, c.cidade, c.regiao];
}

export function filtrarCondominios<T extends CondominioBuscavel>(itens: T[], termo: string): T[] {
  return filtrarPorTexto(itens, termo, camposBuscaCondominio);
}
