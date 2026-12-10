import { describe, expect, it } from 'vitest';
import {
  avaliarRotaEspalhada, avaliarRotasPorTecnicoDia, distanciaKm, maiorSaltoKm, ordenarPorProximidade,
  regioesDistantes, sugerirPorRegiao, type ItemParaDistribuir, type TecnicoRegiao,
} from '../src/lib/rotas-regiao';
import { normalizarRegioesAtuacao } from '../src/lib/regioes';
import { planejarPreventivasMes } from '../src/lib/planejamento-preventiva';

// Pontos reais de São Paulo (aproximados).
const SE = { lat: -23.55, lng: -46.634 }; // Centro
const SANTANA = { lat: -23.502, lng: -46.629 }; // Zona Norte
const TUCURUVI = { lat: -23.47, lng: -46.605 }; // Zona Norte
const SANTO_AMARO = { lat: -23.655, lng: -46.709 }; // Zona Sul
const INTERLAGOS = { lat: -23.70, lng: -46.69 }; // Zona Sul
const TATUAPE = { lat: -23.54, lng: -46.575 }; // Zona Leste
const PINHEIROS = { lat: -23.567, lng: -46.70 }; // Zona Oeste

describe('distância (haversine)', () => {
  it('Sé a Santo Amaro fica perto de 13 km em linha reta', () => {
    const d = distanciaKm(SE, SANTO_AMARO);
    expect(d).toBeGreaterThan(12);
    expect(d).toBeLessThan(15);
  });
  it('mesmo ponto = 0 e é simétrica', () => {
    expect(distanciaKm(SE, SE)).toBe(0);
    expect(distanciaKm(SE, SANTANA)).toBeCloseTo(distanciaKm(SANTANA, SE), 9);
  });
});

describe('ordem por proximidade', () => {
  it('vizinho mais próximo: não vai e volta entre norte e sul', () => {
    const itens = [
      { id: 'sul2', nome: 'Sul 2', regiao: 'Zona Sul', ...INTERLAGOS },
      { id: 'norte1', nome: 'Norte 1', regiao: 'Zona Norte', ...SANTANA },
      { id: 'sul1', nome: 'Sul 1', regiao: 'Zona Sul', ...SANTO_AMARO },
      { id: 'norte2', nome: 'Norte 2', regiao: 'Zona Norte', ...TUCURUVI },
    ];
    const ids = ordenarPorProximidade(itens).map((i) => i.id);
    // Cada região fica num bloco só: sem ir e voltar entre norte e sul.
    const pos = (id: string) => ids.indexOf(id);
    expect(Math.abs(pos('norte1') - pos('norte2'))).toBe(1);
    expect(Math.abs(pos('sul1') - pos('sul2'))).toBe(1);
  });

  it('a ordem encurta o trajeto em relação à ordem de chegada', () => {
    const itens = [
      { id: 'a', ...SANTANA },
      { id: 'b', ...INTERLAGOS },
      { id: 'c', ...TUCURUVI },
      { id: 'd', ...SANTO_AMARO },
    ];
    const total = (l: { lat: number; lng: number }[]) => l.slice(1).reduce((s, p, i) => s + distanciaKm(l[i], p), 0);
    expect(total(ordenarPorProximidade(itens))).toBeLessThan(total(itens));
  });

  it('sem coordenada nenhuma, cai para região e CEP', () => {
    const itens = [
      { id: 'c', nome: 'C', regiao: 'Zona Sul', cep: '04500-000' },
      { id: 'a', nome: 'A', regiao: 'Centro', cep: '01000-000' },
      { id: 'b', nome: 'B', regiao: 'Zona Sul', cep: '04100-000' },
      { id: 'x', nome: 'X' },
    ];
    expect(ordenarPorProximidade(itens).map((i) => i.id)).toEqual(['a', 'b', 'c', 'x']);
  });

  it('quem não tem coordenada entra junto da sua região', () => {
    const itens = [
      { id: 'n1', regiao: 'Zona Norte', ...SANTANA },
      { id: 's1', regiao: 'Zona Sul', ...SANTO_AMARO },
      { id: 'n2', regiao: 'Zona Norte', ...TUCURUVI },
      { id: 'n3', nome: 'sem coordenada', regiao: 'Zona Norte' },
      { id: 'z', nome: 'sem região nem coordenada' },
    ];
    const ids = ordenarPorProximidade(itens).map((i) => i.id);
    // n3 entra logo depois da última visita da Zona Norte; o sem região vai pro fim.
    const ultimaNorte = Math.max(ids.indexOf('n1'), ids.indexOf('n2'));
    expect(ids.indexOf('n3')).toBe(ultimaNorte + 1);
    expect(ids[ids.length - 1]).toBe('z');
  });

  it('não altera a lista de entrada e é estável', () => {
    const itens = [{ id: 'b', ...SANTO_AMARO }, { id: 'a', ...SANTANA }];
    const copia = JSON.parse(JSON.stringify(itens));
    const r1 = ordenarPorProximidade(itens);
    expect(itens).toEqual(copia);
    expect(ordenarPorProximidade(itens).map((i) => i.id)).toEqual(r1.map((i) => i.id));
  });

  it('com ponto de partida, começa pelo mais perto dele', () => {
    const itens = [{ id: 'norte', ...SANTANA }, { id: 'sul', ...INTERLAGOS }];
    expect(ordenarPorProximidade(itens, INTERLAGOS)[0].id).toBe('sul');
  });

  it('maior salto: undefined sem 2 coordenadas', () => {
    expect(maiorSaltoKm([{ ...SE }])).toBeUndefined();
    expect(maiorSaltoKm([{ nome: 'x' }, { ...SE }])).toBeUndefined();
    expect(maiorSaltoKm([SE, SANTO_AMARO])).toBeGreaterThan(10);
  });
});

describe('aviso de rota espalhada', () => {
  it('Zona Sul e Zona Norte no mesmo dia avisa, com a frase pronta', () => {
    const aviso = avaliarRotaEspalhada([{ regiao: 'Zona Sul' }, { regiao: 'Zona Norte' }]);
    expect(aviso?.texto).toBe('Rota espalhada: Zona Sul e Zona Norte no mesmo dia');
    expect(aviso?.regioes).toEqual(['Zona Sul', 'Zona Norte']);
  });
  it('Leste e Oeste também; Centro com qualquer zona não', () => {
    expect(avaliarRotaEspalhada([{ regiao: 'Zona Leste' }, { regiao: 'Zona Oeste' }])).not.toBeNull();
    expect(avaliarRotaEspalhada([{ regiao: 'Centro' }, { regiao: 'Zona Sul' }])).toBeNull();
    expect(avaliarRotaEspalhada([{ regiao: 'Zona Sul' }, { regiao: 'Zona Sul' }])).toBeNull();
    expect(avaliarRotaEspalhada([{ regiao: 'Zona Sul' }, { regiao: 'Zona Leste' }])).toBeNull();
  });
  it('"Outra" (fora do estado) não combina com nenhuma outra', () => {
    expect(regioesDistantes('Outra', 'Centro')).toBe(true);
    expect(regioesDistantes('Outra', 'Outra')).toBe(false);
  });
  it('um condomínio só ou nenhum: sem aviso', () => {
    expect(avaliarRotaEspalhada([])).toBeNull();
    expect(avaliarRotaEspalhada([{ regiao: 'Zona Sul' }])).toBeNull();
  });
  it('sem região mas com coordenada: avisa quando o salto passa de 15 km', () => {
    const longe = avaliarRotaEspalhada([{ ...SANTANA }, { ...INTERLAGOS }]);
    expect(longe?.texto).toMatch(/^Rota espalhada: até \d+ km entre visitas/);
    expect(avaliarRotaEspalhada([{ ...SE }, { ...SANTANA }])).toBeNull(); // ~5 km
  });
  it('com região e salto grande, junta as duas informações', () => {
    const aviso = avaliarRotaEspalhada([{ regiao: 'Zona Norte', ...SANTANA }, { regiao: 'Zona Sul', ...INTERLAGOS }]);
    expect(aviso?.texto).toMatch(/Zona Norte e Zona Sul no mesmo dia \(até \d+ km entre visitas\)/);
  });
  it('mesmo condomínio duas vezes no dia não é espalhado', () => {
    expect(avaliarRotaEspalhada([{ regiao: 'Zona Sul', ...SANTO_AMARO }, { regiao: 'Zona Sul', ...SANTO_AMARO }])).toBeNull();
  });
  it('avalia cada técnico e dia separadamente', () => {
    const avisos = avaliarRotasPorTecnicoDia([
      { tecnico_id: 'a', data: '2026-12-01', regiao: 'Zona Sul' },
      { tecnico_id: 'a', data: '2026-12-01', regiao: 'Zona Norte' },
      { tecnico_id: 'a', data: '2026-12-02', regiao: 'Zona Sul' },
      { tecnico_id: 'b', data: '2026-12-01', regiao: 'Zona Norte' },
      { tecnico_id: null, data: '2026-12-01', regiao: 'Zona Sul' },
    ]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tecnico_id: 'a', data: '2026-12-01' });
  });
});

describe('regiões de atuação (validação)', () => {
  it('aceita nomes sem se importar com caixa/acento, sem repetir, na ordem fixa', () => {
    expect(normalizarRegioesAtuacao(['zona sul', 'CENTRO', 'Zona Sul'])).toEqual(['Centro', 'Zona Sul']);
  });
  it('vazio ou null limpa; lixo é inválido', () => {
    expect(normalizarRegioesAtuacao([])).toEqual([]);
    expect(normalizarRegioesAtuacao(null)).toEqual([]);
    expect(normalizarRegioesAtuacao(['Marte'])).toBeUndefined();
    expect(normalizarRegioesAtuacao('Zona Sul')).toBeUndefined();
    expect(normalizarRegioesAtuacao([1])).toBeUndefined();
  });
});

describe('sugerir por região', () => {
  const dias = ['2026-12-01', '2026-12-02', '2026-12-03'];
  const A: TecnicoRegiao = { id: 'a', nome: 'A', regioes: ['Zona Sul', 'Centro'] };
  const B: TecnicoRegiao = { id: 'b', nome: 'B', regioes: ['Zona Norte'] };
  const C: TecnicoRegiao = { id: 'c', nome: 'C', regioes: ['Zona Leste', 'Zona Oeste'] };
  const item = (os_id: string, regiao: string | undefined, extra: Partial<ItemParaDistribuir> = {}): ItemParaDistribuir => ({ os_id, regiao, nome: os_id, ...extra });

  it('cada condomínio vai para o técnico que atende a região', () => {
    const r = sugerirPorRegiao({
      itens: [item('o1', 'Zona Sul'), item('o2', 'Zona Norte'), item('o3', 'Zona Leste'), item('o4', 'Centro')],
      tecnicos: [A, B, C], dias, meta: 5,
    });
    const tec = (id: string) => r.propostas.find((p) => p.os_id === id)!.tecnico_id;
    expect(tec('o1')).toBe('a');
    expect(tec('o2')).toBe('b');
    expect(tec('o3')).toBe('c');
    expect(tec('o4')).toBe('a');
    expect(r.semTecnicoDaRegiao).toBe(0);
    expect(r.propostas.every((p) => p.motivo === 'regiao_do_tecnico')).toBe(true);
  });

  it('respeita a meta por dia: o excedente vai para o dia seguinte, não para outra região', () => {
    const itens = Array.from({ length: 7 }, (_, i) => item(`s${i}`, 'Zona Sul'));
    const r = sugerirPorRegiao({ itens, tecnicos: [A, B], dias, meta: 5 });
    const doDia = (d: string) => r.propostas.filter((p) => p.data === d && p.tecnico_id === 'a').length;
    expect(r.propostas.every((p) => p.tecnico_id === 'a')).toBe(true);
    expect(doDia('2026-12-01')).toBe(5);
    expect(doDia('2026-12-02')).toBe(2);
    expect(r.acimaDaMeta).toBe(0);
  });

  it('nunca mistura Sul e Norte no mesmo dia do mesmo técnico quando há alternativa', () => {
    // Técnicos sem região (generalistas): ainda assim a Zona Sul e a Zona Norte não dividem dia/técnico.
    const g1: TecnicoRegiao = { id: 'g1', regioes: [] };
    const g2: TecnicoRegiao = { id: 'g2', regioes: [] };
    const r = sugerirPorRegiao({
      itens: [item('s1', 'Zona Sul'), item('n1', 'Zona Norte'), item('s2', 'Zona Sul'), item('n2', 'Zona Norte')],
      tecnicos: [g1, g2], dias: ['2026-12-01'], meta: 5,
    });
    const avisos = avaliarRotasPorTecnicoDia(r.propostas.map((p) => ({
      tecnico_id: p.tecnico_id, data: p.data, regiao: p.os_id.startsWith('s') ? 'Zona Sul' : 'Zona Norte',
    })));
    expect(avisos).toEqual([]);
  });

  it('sem técnico da região: usa quem não tem região cadastrada, antes de quem atende outra', () => {
    const livre: TecnicoRegiao = { id: 'l', regioes: [] };
    const r = sugerirPorRegiao({ itens: [item('o', 'Zona Oeste')], tecnicos: [A, B, livre], dias, meta: 5 });
    expect(r.propostas[0].tecnico_id).toBe('l');
    expect(r.propostas[0].motivo).toBe('tecnico_sem_regiao');
  });

  it('se ninguém atende a região, escolhe mesmo assim e avisa na contagem', () => {
    const r = sugerirPorRegiao({ itens: [item('o', 'Zona Oeste')], tecnicos: [A, B], dias, meta: 5 });
    expect(r.propostas).toHaveLength(1);
    expect(r.propostas[0].motivo).toBe('sem_tecnico_da_regiao');
    expect(r.semTecnicoDaRegiao).toBe(1);
  });

  it('condomínio sem região vai para o técnico menos carregado', () => {
    const r = sugerirPorRegiao({
      itens: [item('o1', 'Zona Sul'), item('o2', 'Zona Sul'), item('x', undefined)],
      tecnicos: [A, B], dias: ['2026-12-01'], meta: 5,
    });
    expect(r.propostas.find((p) => p.os_id === 'x')!.tecnico_id).toBe('b');
  });

  it('mantém o dia que a OS já tem quando cabe', () => {
    const r = sugerirPorRegiao({
      itens: [item('o1', 'Zona Sul', { data_atual: '2026-12-03' })], tecnicos: [A], dias, meta: 5,
    });
    expect(r.propostas[0]).toMatchObject({ data: '2026-12-03', muda_data: false, muda_tecnico: true });
  });

  it('visitas fixas ocupam vaga e região do dia', () => {
    const r = sugerirPorRegiao({
      itens: [item('o1', 'Zona Sul')], tecnicos: [A], dias: ['2026-12-01', '2026-12-02'], meta: 1,
      fixas: [{ tecnico_id: 'a', data: '2026-12-01', regiao: 'Zona Sul' }],
    });
    expect(r.propostas[0].data).toBe('2026-12-02');
  });

  it('não cabe em lugar nenhum: fica acima da meta e conta', () => {
    const r = sugerirPorRegiao({ itens: [item('o1', 'Zona Sul'), item('o2', 'Zona Sul')], tecnicos: [A], dias: ['2026-12-01'], meta: 1 });
    expect(r.propostas.filter((p) => p.acimaDaMeta)).toHaveLength(1);
    expect(r.acimaDaMeta).toBe(1);
  });

  it('é determinística e não depende da ordem de entrada', () => {
    const itens = [item('o1', 'Zona Sul'), item('o2', 'Zona Norte'), item('o3', 'Zona Sul'), item('o4', undefined)];
    const r1 = sugerirPorRegiao({ itens, tecnicos: [A, B, C], dias, meta: 2 });
    const r2 = sugerirPorRegiao({ itens: [...itens].reverse(), tecnicos: [C, B, A], dias, meta: 2 });
    const chave = (r: typeof r1) => r.propostas.map((p) => `${p.os_id}:${p.tecnico_id}:${p.data}`).sort();
    expect(chave(r1)).toEqual(chave(r2));
  });

  it('com coordenadas, junta o que está perto no mesmo dia', () => {
    const g: TecnicoRegiao = { id: 'g', regioes: [] };
    const r = sugerirPorRegiao({
      itens: [
        item('n1', 'Zona Norte', SANTANA), item('n2', 'Zona Norte', TUCURUVI),
        item('s1', 'Zona Sul', SANTO_AMARO), item('s2', 'Zona Sul', INTERLAGOS),
      ],
      tecnicos: [g], dias: ['2026-12-01', '2026-12-02'], meta: 2,
    });
    const dia = (id: string) => r.propostas.find((p) => p.os_id === id)!.data;
    expect(dia('n1')).toBe(dia('n2'));
    expect(dia('s1')).toBe(dia('s2'));
    expect(dia('n1')).not.toBe(dia('s1'));
  });

  it('entradas vazias não quebram', () => {
    expect(sugerirPorRegiao({ itens: [], tecnicos: [A], dias, meta: 5 }).propostas).toEqual([]);
    expect(sugerirPorRegiao({ itens: [item('o', 'Zona Sul')], tecnicos: [], dias, meta: 5 }).propostas).toEqual([]);
    expect(sugerirPorRegiao({ itens: [item('o', 'Zona Sul')], tecnicos: [A], dias: [], meta: 5 }).propostas).toEqual([]);
  });
});

describe('planejamento mensal com regiões de atuação', () => {
  const regioes = ['Zona Sul', 'Zona Norte', 'Zona Leste'];
  const condominios = Array.from({ length: 18 }, (_, i) => ({
    id: `c${String(i).padStart(2, '0')}`,
    nome: `Cond ${i}`,
    regiao: regioes[i % 3],
    cep: `0${[4, 2, 3][i % 3]}000-000`,
  }));
  const base = { mes: '2026-12', hoje: '2026-12-01', condominios, tecnicos: ['a', 'b', 'c'], oss: [], meta: 5 };
  const regiaoDe = (id: string) => condominios.find((c) => c.id === id)!.regiao;

  it('cada técnico fica com as regiões dele', () => {
    const plano = planejarPreventivasMes({
      ...base,
      regioesAtuacao: { a: ['Zona Sul'], b: ['Zona Norte'], c: ['Zona Leste'] },
    });
    expect(plano.itens).toHaveLength(18);
    for (const i of plano.itens) {
      const esperado = { 'Zona Sul': 'a', 'Zona Norte': 'b', 'Zona Leste': 'c' }[regiaoDe(i.condominio_id)!];
      expect(i.tecnico_id).toBe(esperado);
    }
  });

  it('um técnico com Sul + Leste não pega Norte; nenhum dia mistura regiões distantes', () => {
    const plano = planejarPreventivasMes({
      ...base,
      regioesAtuacao: { a: ['Zona Sul', 'Zona Leste'], b: ['Zona Norte'], c: ['Zona Leste'] },
    });
    const norte = plano.itens.filter((i) => regiaoDe(i.condominio_id) === 'Zona Norte');
    expect(norte.every((i) => i.tecnico_id === 'b')).toBe(true);
    const avisos = avaliarRotasPorTecnicoDia(plano.itens.map((i) => ({ tecnico_id: i.tecnico_id, data: i.data, regiao: regiaoDe(i.condominio_id) })));
    expect(avisos).toEqual([]);
  });

  it('sem regiões cadastradas o resultado é o mesmo de antes', () => {
    const sem = planejarPreventivasMes(base);
    expect(planejarPreventivasMes({ ...base, regioesAtuacao: {} })).toEqual(sem);
    expect(planejarPreventivasMes({ ...base, regioesAtuacao: { a: [], b: [], c: [] } })).toEqual(sem);
  });
});

describe('BASE_AMOTEX', () => {
  it('a rota começa pelo condomínio mais perto da base (Zona Sul)', async () => {
    const { BASE_AMOTEX, ordenarPorProximidade } = await import('../src/lib/rotas-regiao');
    const itens = [
      { id: 'norte', nome: 'Santana', regiao: 'Zona Norte', lat: -23.5016, lng: -46.6247 },
      { id: 'sul', nome: 'Santo Amaro', regiao: 'Zona Sul', lat: -23.6545, lng: -46.7090 },
      { id: 'centro', nome: 'Sé', regiao: 'Centro', lat: -23.5505, lng: -46.6340 },
    ];
    const ids = ordenarPorProximidade(itens, { lat: BASE_AMOTEX.lat, lng: BASE_AMOTEX.lng }).map((i) => i.id);
    expect(ids).toEqual(['sul', 'centro', 'norte']);
  });
});
