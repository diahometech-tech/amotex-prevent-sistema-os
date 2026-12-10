import { describe, expect, it } from 'vitest';
import {
  aplicarOrdemManual, dataValida, escolherPontoPartida, lerCoordenada, moverParada, normalizarOrdemManual,
  normalizarPartidaTipo, normalizarRotuloPartida,
} from '../src/lib/rota-dia';
import { BASE_AMOTEX, custoDesempatePartida, sugerirPorRegiao, type ItemParaDistribuir, type TecnicoRegiao } from '../src/lib/rotas-regiao';

const SANTO_AMARO = { lat: -23.655, lng: -46.709 };
const INTERLAGOS = { lat: -23.70, lng: -46.69 };
const SANTANA = { lat: -23.502, lng: -46.629 };

describe('ponto de partida', () => {
  it('sem escolha parte da base (comportamento de antes)', () => {
    const p = escolherPontoPartida({});
    expect(p.tipo).toBe('base');
    expect(p.caiuNaBase).toBe(false);
    expect(p.lat).toBe(BASE_AMOTEX.lat);
    expect(p.texto).toBe('Saindo de: Base Amotex');
  });
  it('casa com localização usa a casa e mostra o bairro, não a coordenada', () => {
    const p = escolherPontoPartida({ tipo: 'casa', casa: { rotulo: ' Jabaquara ', ...INTERLAGOS } });
    expect(p.tipo).toBe('casa');
    expect(p.texto).toBe('Saindo de: casa (Jabaquara)');
    expect(p.texto).not.toMatch(/-23/);
    expect(p.lat).toBe(INTERLAGOS.lat);
  });
  it('casa sem bairro: "casa"', () => {
    expect(escolherPontoPartida({ tipo: 'casa', casa: { rotulo: '', ...INTERLAGOS } }).texto).toBe('Saindo de: casa');
  });
  it('casa sem localização cai na base e avisa', () => {
    const p = escolherPontoPartida({ tipo: 'casa', casa: { rotulo: 'X', lat: null, lng: null } });
    expect(p.tipo).toBe('base');
    expect(p.pedido).toBe('casa');
    expect(p.caiuNaBase).toBe(true);
    expect(p.aviso).toMatch(/ainda não cadastrou/);
    expect(escolherPontoPartida({ tipo: 'casa' }).caiuNaBase).toBe(true);
  });
  it('a partir de um condomínio usa o condomínio', () => {
    const p = escolherPontoPartida({ tipo: 'condominio', condominio: { nome: 'Edifício Aurora', ...SANTANA } });
    expect(p.tipo).toBe('condominio');
    expect(p.texto).toBe('Saindo de: Edifício Aurora');
    expect(p.lng).toBe(SANTANA.lng);
  });
  it('condomínio removido ou sem localização cai na base', () => {
    expect(escolherPontoPartida({ tipo: 'condominio', condominio: null }).caiuNaBase).toBe(true);
    expect(escolherPontoPartida({ tipo: 'condominio', condominio: { nome: 'A', lat: null, lng: undefined } }).tipo).toBe('base');
  });
  it('valida o tipo vindo do pedido', () => {
    expect(normalizarPartidaTipo('casa')).toBe('casa');
    expect(normalizarPartidaTipo('lua')).toBeUndefined();
    expect(normalizarPartidaTipo(undefined)).toBeUndefined();
  });
});

describe('ordem manual', () => {
  const itens = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const chave = (x: { id: string }) => x.id;
  const ids = (l: { id: string }[]) => l.map((x) => x.id);

  it('sem ordem salva devolve a lista como veio', () => {
    expect(ids(aplicarOrdemManual(itens, null, chave))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(aplicarOrdemManual(itens, [], chave))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('segue a ordem salva', () => {
    expect(ids(aplicarOrdemManual(itens, ['d', 'b', 'a', 'c'], chave))).toEqual(['d', 'b', 'a', 'c']);
  });
  it('condomínio novo no dia vai para o fim; o que saiu do dia some da ordem', () => {
    const r = aplicarOrdemManual(itens, ['c', 'x', 'a'], chave);
    expect(ids(r)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('novo com urgência vai para o topo (prazo de 3h), os outros novos no fim', () => {
    const r = aplicarOrdemManual(itens, ['c', 'a'], chave, (x) => x.id === 'd');
    expect(ids(r)).toEqual(['d', 'c', 'a', 'b']);
  });
  it('id repetido na ordem salva não duplica e a entrada não é alterada', () => {
    const copia = [...itens];
    expect(ids(aplicarOrdemManual(itens, ['b', 'b', 'a'], chave))).toEqual(['b', 'a', 'c', 'd']);
    expect(itens).toEqual(copia);
  });
  it('sobe e desce uma parada; nos extremos não muda', () => {
    expect(moverParada(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moverParada(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moverParada(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moverParada(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
    expect(moverParada(['a', 'b'], 'z', 1)).toEqual(['a', 'b']);
  });
  it('valida a ordem vinda do pedido', () => {
    expect(normalizarOrdemManual(['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(normalizarOrdemManual('a')).toBeUndefined();
    expect(normalizarOrdemManual([1])).toBeUndefined();
    expect(normalizarOrdemManual([''])).toBeUndefined();
    expect(normalizarOrdemManual(Array.from({ length: 301 }, (_, i) => String(i)))).toBeUndefined();
  });
});

describe('validação de entrada', () => {
  it('data, coordenada e rótulo', () => {
    expect(dataValida('2026-12-10')).toBe(true);
    expect(dataValida('2026-02-30')).toBe(false);
    expect(dataValida('10/12/2026')).toBe(false);
    expect(lerCoordenada(-23.5, -46.6)).toEqual({ lat: -23.5, lng: -46.6 });
    expect(lerCoordenada(0, 0)).toBeUndefined();
    expect(lerCoordenada(95, 0)).toBeUndefined();
    expect(lerCoordenada('1', 2)).toBeUndefined();
    expect(normalizarRotuloPartida('  Vila   Mariana ')).toBe('Vila Mariana');
    expect(normalizarRotuloPartida('')).toBeNull();
    expect(normalizarRotuloPartida('x'.repeat(41))).toBeUndefined();
    expect(normalizarRotuloPartida(5)).toBeUndefined();
  });
});

describe('desempate pela distância do ponto de saída', () => {
  it('é minúsculo e só existe com os dois pontos', () => {
    expect(custoDesempatePartida(null, SANTANA)).toBe(0);
    expect(custoDesempatePartida(SANTANA, {})).toBe(0);
    const perto = custoDesempatePartida(SANTO_AMARO, INTERLAGOS);
    const longe = custoDesempatePartida(SANTO_AMARO, SANTANA);
    expect(perto).toBeGreaterThan(0);
    expect(longe).toBeGreaterThan(perto);
    expect(longe).toBeLessThanOrEqual(0.1);
    expect(custoDesempatePartida(SANTO_AMARO, { lat: 10, lng: 10 })).toBe(0.1); // teto
  });

  const item: ItemParaDistribuir = { os_id: 'o1', nome: 'Cond Interlagos', regiao: 'Zona Sul', ...INTERLAGOS, data_atual: null, tecnico_atual: null };
  const dias = ['2026-12-14'];
  const sul = { regioes: ['Zona Sul'] };

  it('com tudo empatado, fica com o técnico que sai mais perto (casa cadastrada)', () => {
    const tecnicos: TecnicoRegiao[] = [
      { id: 'a', ...sul, partida: SANTANA }, // casa longe
      { id: 'b', ...sul, partida: SANTO_AMARO }, // casa perto
    ];
    const r = sugerirPorRegiao({ itens: [item], tecnicos, dias, meta: 5 });
    expect(r.propostas[0].tecnico_id).toBe('b');
    // Sem pontos de saída, o desempate é o de sempre (id).
    const sem = sugerirPorRegiao({ itens: [item], tecnicos: tecnicos.map((t) => ({ id: t.id, regioes: t.regioes })), dias, meta: 5 });
    expect(sem.propostas[0].tecnico_id).toBe('a');
  });
  it('o ponto escolhido para o dia vale mais que a casa; base não desempata', () => {
    const tecnicos: TecnicoRegiao[] = [
      { id: 'a', ...sul, partida: SANTO_AMARO, partidaPorDia: { '2026-12-14': SANTANA } }, // hoje sai de longe
      { id: 'b', ...sul, partida: SANTANA, partidaPorDia: { '2026-12-14': INTERLAGOS } }, // hoje sai de perto
    ];
    expect(sugerirPorRegiao({ itens: [item], tecnicos, dias, meta: 5 }).propostas[0].tecnico_id).toBe('b');
    const base: TecnicoRegiao[] = [
      { id: 'a', ...sul, partida: SANTO_AMARO, partidaPorDia: { '2026-12-14': null } },
      { id: 'b', ...sul, partida: SANTANA, partidaPorDia: { '2026-12-14': null } },
    ];
    expect(sugerirPorRegiao({ itens: [item], tecnicos: base, dias, meta: 5 }).propostas[0].tecnico_id).toBe('a');
  });
  it('nunca vence a região de atuação: quem atende a região ganha mesmo morando longe', () => {
    const tecnicos: TecnicoRegiao[] = [
      { id: 'a', regioes: ['Zona Norte'], partida: INTERLAGOS }, // casa colada no condomínio, mas atende outra região
      { id: 'b', ...sul, partida: SANTANA },
    ];
    expect(sugerirPorRegiao({ itens: [item], tecnicos, dias, meta: 5 }).propostas[0].tecnico_id).toBe('b');
  });
});
