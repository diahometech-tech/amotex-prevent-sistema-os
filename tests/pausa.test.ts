import { describe, expect, it } from 'vitest';
import {
  aplicarPendentesNasPausas,
  calcularStatusPausa,
  decidirIniciarPausa,
  horaFimPausa,
  horaInicioPausa,
  montarEquipePausa,
  MSG_OS_EM_ANDAMENTO,
  osEmAtendimento,
  pausasParaAvisarFim,
  SALDO_PAUSA_MIN,
  textoStatusPausa,
} from '../src/lib/pausa';

// 10/12/2026, 12:00 em São Paulo (UTC-3) = 15:00Z.
const agora = Date.parse('2026-12-10T15:00:00.000Z');
const antes = (min: number) => new Date(agora - min * 60_000).toISOString();

describe('saldo da pausa', () => {
  it('o saldo padrão é de 60 minutos, num lugar só', () => {
    expect(SALDO_PAUSA_MIN).toBe(60);
  });

  it('sem pausa: livre, saldo cheio', () => {
    const s = calcularStatusPausa([], agora);
    expect(s.estado).toBe('livre');
    expect(s.restante_ms).toBe(60 * 60_000);
    expect(s.esgotado).toBe(false);
    expect(textoStatusPausa(s)).toBe('Pausa de hoje: 60 min');
  });

  it('pausa aberta há 18 min: faltam 42 e a hora prevista é daqui a 42 min', () => {
    const s = calcularStatusPausa([{ inicio: antes(18), fim: null }], agora);
    expect(s.estado).toBe('em_pausa');
    expect(textoStatusPausa(s)).toBe('Em pausa — faltam 42 min');
    expect(s.previsto_fim).toBe(new Date(agora + 42 * 60_000).toISOString());
  });

  it('soma as pausas do dia (pode dividir)', () => {
    const s = calcularStatusPausa(
      [
        { inicio: antes(240), fim: antes(220) }, // 20 min
        { inicio: antes(100), fim: antes(85) }, // 15 min
      ],
      agora
    );
    expect(s.estado).toBe('livre');
    expect(s.usado_ms).toBe(35 * 60_000);
    expect(textoStatusPausa(s)).toBe('Pausa de hoje: usou 35 de 60 min');
  });

  it('passou do saldo com a pausa aberta: estourada, não fecha sozinha', () => {
    const s = calcularStatusPausa([{ inicio: antes(70), fim: null }], agora);
    expect(s.estado).toBe('estourada');
    expect(s.estouro_ms).toBe(10 * 60_000);
    expect(s.esgotado).toBe(true);
    expect(textoStatusPausa(s)).toBe('Pausa estourada (+10 min)');
    expect(s.previsto_fim).toBeNull();
  });

  it('o excesso soma as pausas anteriores do dia', () => {
    const s = calcularStatusPausa(
      [
        { inicio: antes(200), fim: antes(160) }, // 40 min
        { inicio: antes(30), fim: null }, // 30 min abertos = 70 no dia
      ],
      agora
    );
    expect(s.estado).toBe('estourada');
    expect(s.estouro_ms).toBe(10 * 60_000);
  });

  it('exatamente 60 min usados e voltou: livre e esgotado', () => {
    const s = calcularStatusPausa([{ inicio: antes(120), fim: antes(60) }], agora);
    expect(s.estado).toBe('livre');
    expect(s.esgotado).toBe(true);
    expect(textoStatusPausa(s)).toBe('Pausa de hoje usada: 60 de 60 min');
  });

  it('pausa de ontem encerrada não gasta o saldo de hoje', () => {
    const ontem = [{ inicio: '2026-12-09T15:00:00.000Z', fim: '2026-12-09T15:50:00.000Z' }];
    expect(calcularStatusPausa(ontem, agora).usado_ms).toBe(0);
  });

  it('pausa esquecida aberta desde ontem continua estourada', () => {
    const s = calcularStatusPausa([{ inicio: '2026-12-09T15:00:00.000Z', fim: null }], agora);
    expect(s.estado).toBe('estourada');
    expect(s.estouro_ms).toBeGreaterThan(0);
  });

  it('o dia é o de São Paulo: 23h30 de ontem em SP não conta hoje', () => {
    // 02:30Z do dia 10 = 23:30 do dia 9 em SP.
    const s = calcularStatusPausa([{ inicio: '2026-12-10T02:30:00.000Z', fim: '2026-12-10T03:00:00.000Z' }], agora);
    expect(s.usado_ms).toBe(0);
  });

  it('relógio do aparelho atrasado não gera tempo negativo', () => {
    const s = calcularStatusPausa([{ inicio: new Date(agora + 5 * 60_000).toISOString(), fim: null }], agora);
    expect(s.usado_ms).toBe(0);
  });
});

describe('hora do toque sem sinal', () => {
  it('início: aceita hora passada plausível, senão usa a do servidor', () => {
    expect(horaInicioPausa(antes(30), agora)).toBe(antes(30));
    expect(horaInicioPausa('lixo', agora)).toBe(new Date(agora).toISOString());
    expect(horaInicioPausa(undefined, agora)).toBe(new Date(agora).toISOString());
  });

  it('início no futuro vira agora; mais de 48 h atrás é ignorada', () => {
    expect(horaInicioPausa(new Date(agora + 3_600_000).toISOString(), agora)).toBe(new Date(agora).toISOString());
    expect(horaInicioPausa(new Date(agora - 49 * 3_600_000).toISOString(), agora)).toBe(new Date(agora).toISOString());
  });

  it('início antes do fim da pausa anterior é ignorado', () => {
    expect(horaInicioPausa(antes(50), agora, antes(40))).toBe(new Date(agora).toISOString());
    expect(horaInicioPausa(antes(30), agora, antes(40))).toBe(antes(30));
  });

  it('fim nunca fica antes do início da pausa', () => {
    expect(horaFimPausa(antes(5), agora, antes(20))).toBe(antes(5));
    expect(horaFimPausa(antes(30), agora, antes(20))).toBe(new Date(agora).toISOString());
    expect(horaFimPausa('x', agora, antes(20))).toBe(new Date(agora).toISOString());
  });
});

describe('quando pode pausar', () => {
  const os = (extra: object) => ({ tecnico_id: 't1', status: 'em_andamento' as const, entrada_em: antes(10), ...extra });

  it('com OS de chegada registrada e não finalizada, não pausa', () => {
    expect(osEmAtendimento([os({})], 't1')).toBeTruthy();
    expect(decidirIniciarPausa(false, true)).toEqual({ acao: 'bloqueada', motivo: MSG_OS_EM_ANDAMENTO });
  });

  it('OS finalizada, cancelada, de outro técnico ou sem chegada não impede', () => {
    expect(osEmAtendimento([os({ status: 'finalizada' })], 't1')).toBeUndefined();
    expect(osEmAtendimento([os({ status: 'cancelada' })], 't1')).toBeUndefined();
    expect(osEmAtendimento([os({ tecnico_id: 't2' })], 't1')).toBeUndefined();
    expect(osEmAtendimento([os({ entrada_em: undefined, status: 'aberta' })], 't1')).toBeUndefined();
  });

  it('iniciar repetido é idempotente', () => {
    expect(decidirIniciarPausa(true, false)).toEqual({ acao: 'ja_em_pausa' });
    expect(decidirIniciarPausa(true, true)).toEqual({ acao: 'ja_em_pausa' });
    expect(decidirIniciarPausa(false, false)).toEqual({ acao: 'iniciar' });
  });
});

describe('toques guardados no aparelho', () => {
  const base = [{ id: 'p1', inicio: antes(240), fim: antes(220) }];

  it('iniciar sem sinal aparece como pausa aberta e pendente', () => {
    const l = aplicarPendentesNasPausas(base, [{ tipo: 'pausa', acao: 'iniciar', em: antes(10), criado_em: antes(10) }]);
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ inicio: antes(10), fim: null, pendente: true });
  });

  it('iniciar e encerrar sem sinal viram uma pausa fechada', () => {
    const l = aplicarPendentesNasPausas(base, [
      { tipo: 'pausa', acao: 'encerrar', em: antes(2), criado_em: antes(2) },
      { tipo: 'pausa', acao: 'iniciar', em: antes(20), criado_em: antes(20) },
    ]);
    expect(l[1]).toMatchObject({ inicio: antes(20), fim: antes(2) });
  });

  it('encerrar uma pausa que o servidor já tem aberta a fecha na tela', () => {
    const aberta = [{ id: 'p2', inicio: antes(30), fim: null }];
    const l = aplicarPendentesNasPausas(aberta, [{ tipo: 'pausa', acao: 'encerrar', em: antes(1), criado_em: antes(1) }]);
    expect(l[0].fim).toBe(antes(1));
  });

  it('item recusado e outros tipos de fila não entram', () => {
    const l = aplicarPendentesNasPausas(base, [
      { tipo: 'pausa', acao: 'iniciar', em: antes(10), criado_em: antes(10), recusado: true },
      { tipo: 'foto', criado_em: antes(5) },
    ]);
    expect(l).toEqual(base);
  });

  it('iniciar repetido na fila não abre duas pausas', () => {
    const l = aplicarPendentesNasPausas([], [
      { tipo: 'pausa', acao: 'iniciar', em: antes(10), criado_em: antes(10) },
      { tipo: 'pausa', acao: 'iniciar', em: antes(8), criado_em: antes(8) },
    ]);
    expect(l).toHaveLength(1);
  });
});

describe('visão do gestor', () => {
  const tecnicos = [
    { id: 'a', nome: 'Ana' },
    { id: 'b', nome: 'Bruno' },
    { id: 'c', nome: 'Caio' },
  ];
  const pausas = [
    { tecnico_id: 'a', inicio: antes(18), fim: null },
    { tecnico_id: 'b', inicio: antes(75), fim: null },
    { tecnico_id: 'c', inicio: antes(90), fim: antes(70) },
  ];
  const eq = montarEquipePausa(tecnicos, pausas, agora);

  it('em pausa até ~12:42 (hora de São Paulo)', () => {
    expect(eq[0]).toMatchObject({ estado: 'em_pausa', usado_min: 18 });
    expect(eq[0].texto).toBe('Em pausa até ~12:42');
  });

  it('pausa estourada mostra o excesso', () => {
    expect(eq[1]).toMatchObject({ estado: 'estourada', estouro_min: 15 });
    expect(eq[1].texto).toBe('Pausa estourada (+15 min)');
  });

  it('quem voltou mostra o total usado; quem nem pausou fica sem texto', () => {
    expect(eq[2]).toMatchObject({ estado: 'livre', usado_min: 20 });
    expect(eq[2].texto).toBe('Usou 20 de 60 min de pausa hoje');
    expect(montarEquipePausa([{ id: 'z', nome: 'Zé' }], [], agora)[0].texto).toBe('');
  });
});

describe('aviso "sua pausa acabou"', () => {
  const p = (extra: object) => ({ id: 'p', tecnico_id: 't', inicio: antes(65), fim: null, aviso_fim_em: null, ...extra });

  it('avisa quem gastou o saldo e ainda está em pausa', () => {
    expect(pausasParaAvisarFim([p({})], agora)).toHaveLength(1);
  });

  it('não avisa antes de zerar nem duas vezes', () => {
    expect(pausasParaAvisarFim([p({ inicio: antes(30) })], agora)).toHaveLength(0);
    expect(pausasParaAvisarFim([p({ aviso_fim_em: antes(1) })], agora)).toHaveLength(0);
  });

  it('não avisa quem já voltou', () => {
    expect(pausasParaAvisarFim([p({ fim: antes(1) })], agora)).toHaveLength(0);
  });

  it('conta as pausas anteriores do dia do mesmo técnico, e um aviso por técnico', () => {
    const lista = [
      p({ id: 'x', inicio: antes(200), fim: antes(160) }), // 40 min
      p({ id: 'y', inicio: antes(25) }), // 25 abertos = 65
      p({ id: 'z', tecnico_id: 'outro', inicio: antes(10) }),
    ];
    expect(pausasParaAvisarFim(lista, agora).map((a) => a.id)).toEqual(['y']);
  });
});
