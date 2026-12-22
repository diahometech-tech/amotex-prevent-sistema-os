import { describe, expect, it } from 'vitest';
import type { OS } from '../src/lib/db';
import { calcularReagendamento, mesesDestino } from '../src/lib/reagendar-atrasadas';

type O = Pick<OS, 'id' | 'tipo' | 'status' | 'data_programada' | 'tecnico_id' | 'entrada_em' | 'condominio_id'>;
const os = (x: Partial<O>): O => ({ id: 'x', tipo: 'preventiva', status: 'aberta', condominio_id: 'c', tecnico_id: 't1', data_programada: '2026-11-10', ...x });
const HOJE = '2026-12-22'; // terça

describe('reagendar preventivas atrasadas (22/12)', () => {
  it('meses de destino: atual e os dois seguintes', () => {
    expect(mesesDestino(HOJE)).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('só mexe em preventiva aberta de mês encerrado', () => {
    const oss = [
      os({ id: 'a', condominio_id: 'c1' }),
      os({ id: 'feita', condominio_id: 'c2', status: 'finalizada' }),
      os({ id: 'iniciada', condominio_id: 'c3', entrada_em: '2026-11-10T10:00:00Z' }),
      os({ id: 'cancelada', condominio_id: 'c4', status: 'cancelada' }),
      os({ id: 'corretiva', condominio_id: 'c5', tipo: 'corretiva' }),
      os({ id: 'dezembro', condominio_id: 'c6', data_programada: '2026-12-15' }),
    ];
    const { itens } = calcularReagendamento({ oss, hoje: HOJE, mesDestino: '2027-01', meta: 5, frequencia: new Map() });
    expect(itens.map((i) => i.os_id)).toEqual(['a']);
    expect(itens[0]).toMatchObject({ acao: 'mover', de: '2026-11-10', para: '2027-01-04', tecnico_id: 't1' });
  });

  it('espalha pelos dias úteis respeitando a meta do técnico (contando o que já tem)', () => {
    const oss = [
      os({ id: 'ja', condominio_id: 'z', data_programada: '2027-01-04' }),
      os({ id: 'a', condominio_id: 'c1' }), os({ id: 'b', condominio_id: 'c2' }), os({ id: 'c', condominio_id: 'c3' }),
    ];
    const { itens } = calcularReagendamento({ oss, hoje: HOJE, mesDestino: '2027-01', meta: 2, frequencia: new Map() });
    // 01/01 é feriado. Segunda 04/01 já tem 1: cabe mais 1. Depois terça 05/01.
    expect(itens.map((i) => i.para)).toEqual(['2027-01-04', '2027-01-05', '2027-01-05']);
  });

  it('não duplica: condomínio que já tem a preventiva do mês tem a atrasada cancelada', () => {
    const oss = [
      os({ id: 'nov', condominio_id: 'c1' }),
      os({ id: 'jan', condominio_id: 'c1', data_programada: '2027-01-12' }),
      os({ id: 'out', condominio_id: 'c2', data_programada: '2026-10-05' }),
      os({ id: 'nov2', condominio_id: 'c2', data_programada: '2026-11-05' }),
    ];
    const { itens } = calcularReagendamento({ oss, hoje: HOJE, mesDestino: '2027-01', meta: 5, frequencia: new Map() });
    const por = Object.fromEntries(itens.map((i) => [i.os_id, i.acao]));
    expect(por).toEqual({ nov: 'cancelar', nov2: 'mover', out: 'cancelar' });
  });

  it('quinzenal aceita duas no mês', () => {
    const oss = [os({ id: 'a', condominio_id: 'q', data_programada: '2026-11-03' }), os({ id: 'b', condominio_id: 'q', data_programada: '2026-11-17' })];
    const { itens } = calcularReagendamento({ oss, hoje: HOJE, mesDestino: '2027-01', meta: 5, frequencia: new Map([['q', 2]]) });
    expect(itens.every((i) => i.acao === 'mover')).toBe(true);
  });

  it('mês atual começa amanhã; sem dia útil sobrando dá erro', () => {
    const { itens } = calcularReagendamento({ oss: [os({ id: 'a' })], hoje: HOJE, mesDestino: '2026-12', meta: 5, frequencia: new Map() });
    expect(itens[0].para).toBe('2026-12-23');
    // 24/12 (quinta) e 25/12 (Natal): a partir de 24 o único dia útil é 28.
    expect(calcularReagendamento({ oss: [os({ id: 'a' })], hoje: '2026-12-24', mesDestino: '2026-12', meta: 5, frequencia: new Map() }).itens[0].para).toBe('2026-12-28');
    const r = calcularReagendamento({ oss: [os({ id: 'a' })], hoje: '2026-12-31', mesDestino: '2026-12', meta: 5, frequencia: new Map() });
    expect(r.erro).toMatch(/Não sobra dia útil/);
  });

  it('sem vaga no mês: fica no último dia útil, acima da meta', () => {
    const oss = [os({ id: 'a', condominio_id: 'c1' }), os({ id: 'b', condominio_id: 'c2' })];
    const { itens } = calcularReagendamento({ oss, hoje: '2026-12-29', mesDestino: '2026-12', meta: 1, frequencia: new Map() });
    expect(itens.map((i) => [i.para, !!i.acimaDaMeta])).toEqual([['2026-12-30', false], ['2026-12-31', false]]);
    const cheio = calcularReagendamento({ oss: [...oss, os({ id: 'c', condominio_id: 'c3' })], hoje: '2026-12-29', mesDestino: '2026-12', meta: 1, frequencia: new Map() });
    expect(cheio.itens.find((i) => i.acimaDaMeta)?.para).toBe('2026-12-31');
  });
});
