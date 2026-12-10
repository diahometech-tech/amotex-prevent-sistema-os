import { describe, expect, it } from 'vitest';
import { avaliarFinalizar, horaDeCampoValida, JANELA_HORA_CAMPO_MS, pisoDaOS } from '../src/lib/hora-campo';

const agora = Date.parse('2026-12-10T15:00:00.000Z');
const h = (min: number) => new Date(agora - min * 60_000).toISOString();

describe('hora de ação feita sem sinal', () => {
  it('aceita hora passada plausível', () => {
    expect(horaDeCampoValida(h(90), agora)).toBe(h(90));
  });

  it('hora no futuro vira agora', () => {
    expect(horaDeCampoValida(new Date(agora + 3_600_000).toISOString(), agora)).toBe(new Date(agora).toISOString());
  });

  it('mais de 48 h atrás não vale (servidor usa a hora dele)', () => {
    expect(horaDeCampoValida(new Date(agora - JANELA_HORA_CAMPO_MS - 1000).toISOString(), agora)).toBeNull();
    expect(horaDeCampoValida(new Date(agora - JANELA_HORA_CAMPO_MS + 1000).toISOString(), agora)).not.toBeNull();
  });

  it('antes da abertura/chegada da OS não vale', () => {
    expect(horaDeCampoValida(h(120), agora, h(60))).toBeNull();
    expect(horaDeCampoValida(h(30), agora, h(60))).toBe(h(30));
  });

  it('lixo vira null', () => {
    expect(horaDeCampoValida(undefined, agora)).toBeNull();
    expect(horaDeCampoValida('', agora)).toBeNull();
    expect(horaDeCampoValida('ontem', agora)).toBeNull();
    expect(horaDeCampoValida(123, agora)).toBeNull();
  });

  it('piso da OS: o mais tardio entre abertura e chegada', () => {
    expect(pisoDaOS({ criado_em: h(300) })).toBe(h(300));
    expect(pisoDaOS({ criado_em: h(300), entrada_em: h(100) })).toBe(h(100));
    expect(pisoDaOS({ criado_em: h(100), entrada_em: h(300) })).toBe(h(100));
  });
});

describe('finalizar é idempotente (reenvio da fila)', () => {
  const tec = { id: 't1', role: 'tecnico' };
  it('OS aberta: finaliza', () => {
    expect(avaliarFinalizar({ status: 'em_andamento', tecnico_id: 't1' }, tec)).toBe('finalizar');
    expect(avaliarFinalizar({ status: 'aberta', tecnico_id: 't1' }, tec)).toBe('finalizar');
  });
  it('OS já finalizada pelo mesmo técnico: devolve 200 (ja_finalizada)', () => {
    expect(avaliarFinalizar({ status: 'finalizada', tecnico_id: 't1' }, tec)).toBe('ja_finalizada');
  });
  it('gestor repetindo também não recebe erro', () => {
    expect(avaliarFinalizar({ status: 'finalizada', tecnico_id: 't1' }, { id: 'a1', role: 'admin' })).toBe('ja_finalizada');
  });
  it('OS finalizada de outro técnico não vira "repetida" para este', () => {
    expect(avaliarFinalizar({ status: 'finalizada', tecnico_id: 't2' }, tec)).toBe('finalizar');
  });
  it('cancelada nunca finaliza', () => {
    expect(avaliarFinalizar({ status: 'cancelada', tecnico_id: 't1' }, tec)).toBe('cancelada');
  });
});
