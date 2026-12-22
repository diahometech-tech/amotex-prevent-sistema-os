import { describe, expect, it } from 'vitest';
import { canalValido, deveAvisar, lerMensagemSensor } from '../src/lib/sensorlog';

const evento = (texto: string) => {
  const m = lerMensagemSensor(texto);
  if (!m || m.tipo !== 'evento') throw new Error('esperava um evento');
  return m;
};

describe('lerMensagemSensor (amostras reais de 22/12)', () => {
  it('nível abaixo e baixando, com leitura impossível', () => {
    const m = evento('Superior: -10.0% ⬇ ⚠️ \n    O nível está abaixo da faixa normal e baixando.');
    expect(m).toMatchObject({ sensor: 'Superior', evento: 'NIVEL_BAIXO', nivel: -10, suspeita: true });
  });

  it('voltou ao normal, sem percentual', () => {
    const m = evento('Superior: ✅\n    O nível está dentro da faixa normal.');
    expect(m).toMatchObject({ evento: 'RECUPEROU', nivel: null, suspeita: false });
  });

  it('acima da faixa', () => {
    const m = evento('Superior: 104.3% ⬆ ⚠ \n    O nível está acima da faixa normal e subindo.');
    expect(m).toMatchObject({ evento: 'NIVEL_ALTO', nivel: 104.3, suspeita: false });
  });

  it('abaixo da faixa', () => {
    expect(evento('Inferior: 28.2% ⬇ ⚠ \n O nível está abaixo da faixa normal e baixando.').evento).toBe('NIVEL_BAIXO');
    expect(evento('Inferior: 42.5% ⚠ \n O nível está abaixo da faixa normal.').evento).toBe('NIVEL_BAIXO');
  });

  it('sensor mudo', () => {
    const m = evento('Inferior: ⚠ \n    O nível está indefinido a mais de 3 horas.');
    expect(m).toMatchObject({ sensor: 'Inferior', evento: 'SEM_REPORTE', nivel: null });
  });

  it('texto desconhecido vira evento null, não some', () => {
    expect(evento('Bomba 1: ⚠\n Boia travada.').evento).toBeNull();
  });

  it('conversa comum no canal não é mensagem de sensor', () => {
    expect(lerMensagemSensor('Bom dia, pessoal')).toBeNull();
    expect(lerMensagemSensor('Aviso: reunião amanhã')).toBeNull();
    expect(lerMensagemSensor('')).toBeNull();
  });

  it('leitura periódica', () => {
    expect(lerMensagemSensor('Nome: "Superior"\nNível: 80')).toEqual({ tipo: 'leitura', sensor: 'Superior' });
  });
});

describe('deveAvisar', () => {
  const agora = Date.parse('2026-12-22T15:00:00Z');
  const ha = (horas: number) => new Date(agora - horas * 3_600_000).toISOString();

  it('avisa na mudança de estado e silencia a repetição por 6h', () => {
    expect(deveAvisar('NIVEL_BAIXO', null, agora)).toBe(true);
    expect(deveAvisar('NIVEL_BAIXO', { evento: 'RECUPEROU', recebido_em: ha(1) }, agora)).toBe(true);
    expect(deveAvisar('NIVEL_BAIXO', { evento: 'NIVEL_BAIXO', recebido_em: ha(1) }, agora)).toBe(false);
    expect(deveAvisar('NIVEL_BAIXO', { evento: 'NIVEL_BAIXO', recebido_em: ha(7) }, agora)).toBe(true);
  });

  it('reavisa antes das 6h se o nível baixo caiu 10 pontos', () => {
    const antes = { evento: 'NIVEL_BAIXO' as const, recebido_em: ha(1), nivel: 42.5 };
    expect(deveAvisar('NIVEL_BAIXO', antes, agora, 28.2)).toBe(true);
    expect(deveAvisar('NIVEL_BAIXO', antes, agora, 40)).toBe(false);
  });

  it('recuperação só avisa depois de um problema', () => {
    expect(deveAvisar('RECUPEROU', null, agora)).toBe(false);
    expect(deveAvisar('RECUPEROU', { evento: 'RECUPEROU', recebido_em: ha(9) }, agora)).toBe(false);
    expect(deveAvisar('RECUPEROU', { evento: 'NIVEL_BAIXO', recebido_em: ha(1) }, agora)).toBe(true);
  });
});

describe('canalValido', () => {
  it('aceita só id numérico negativo', () => {
    expect(canalValido('-1001234567890')).toBe(true);
    expect(canalValido('@canal')).toBe(false);
    expect(canalValido('123456789')).toBe(false);
  });
});
