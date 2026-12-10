import { describe, expect, it } from 'vitest';
import type { OS } from '../src/lib/db';
import {
  diasAguardando, ehCorretivaPlanejada, estaAguardando, lerPrecisaVoltar, montarOSRetorno, ordenarAguardando, previsaoVencida,
} from '../src/lib/os-retorno';
import { slaChegada } from '../src/lib/os-sla';
import { computeOsPrioridade } from '../src/lib/os-priority';
import { equipamentosObrigatorios } from '../src/lib/os-finalizacao';
import { permissaoCancelarChamado } from '../src/lib/os-cancelamento';

const original = {
  id: 'abcdef12-0000',
  condominio_id: 'c1',
  prioridade: 'alta' as OS['prioridade'],
  tecnico_id: 't1',
  equipamento_id: 'e1',
  solicitante_nome: 'Seu Zé',
  solicitante_telefone: '1199999',
};
const AGORA = '2026-12-10T12:00:00.000Z';

describe('lerPrecisaVoltar', () => {
  it('aceita motivo válido, sem previsão e sem equipamento', () => {
    expect(lerPrecisaVoltar({ motivo: 'peca' }, '2026-12-10')).toEqual({ ok: true, valor: { motivo: 'peca', equipamentos: [] } });
  });
  it('exige o motivo', () => {
    expect(lerPrecisaVoltar({}, '2026-12-10').ok).toBe(false);
    expect(lerPrecisaVoltar({ motivo: 'xpto' }, '2026-12-10').ok).toBe(false);
    expect(lerPrecisaVoltar(null, '2026-12-10').ok).toBe(false);
  });
  it('"outro" exige observação', () => {
    expect(lerPrecisaVoltar({ motivo: 'outro' }, '2026-12-10').ok).toBe(false);
    expect(lerPrecisaVoltar({ motivo: 'outro', observacao: 'cliente pediu' }, '2026-12-10').ok).toBe(true);
  });
  it('previsão no passado ou inválida é recusada; hoje vale', () => {
    expect(lerPrecisaVoltar({ motivo: 'peca', previsao: '2026-12-09' }, '2026-12-10').ok).toBe(false);
    expect(lerPrecisaVoltar({ motivo: 'peca', previsao: '31/12/2026' }, '2026-12-10').ok).toBe(false);
    expect(lerPrecisaVoltar({ motivo: 'peca', previsao: '2026-12-10' }, '2026-12-10').ok).toBe(true);
  });
  it('tira equipamentos repetidos e recusa lixo', () => {
    const r = lerPrecisaVoltar({ motivo: 'conserto', equipamentos: ['e1', 'e1', 'e2'] }, '2026-12-10');
    expect(r.ok && r.valor.equipamentos).toEqual(['e1', 'e2']);
    expect(lerPrecisaVoltar({ motivo: 'conserto', equipamentos: [1] }, '2026-12-10').ok).toBe(false);
  });
});

describe('montarOSRetorno', () => {
  const dados = { motivo: 'peca' as const, observacao: 'bomba 2', previsao: '2026-12-20', equipamentos: ['e1', 'e2'] };
  const nova = montarOSRetorno(original, dados, AGORA);

  it('corretiva vinculada, mesma prioridade, condomínio e técnico, sem data agendada', () => {
    expect(nova).toMatchObject({
      tipo: 'corretiva', condominio_id: 'c1', prioridade: 'alta', tecnico_id: 't1',
      os_origem_id: original.id, tipo_vinculo: 'retorno', aguardando: 'peca', aguardando_desde: AGORA, previsao_retorno: '2026-12-20',
    });
    expect(nova.data_programada).toBeUndefined();
  });
  it('equipamento principal é o primeiro; todos ficam em retorno_equipamentos', () => {
    expect(nova.equipamento_id).toBe('e1');
    expect(nova.retorno_equipamentos).toEqual(['e1', 'e2']);
  });
  it('sem equipamento escolhido usa o da OS original', () => {
    const n = montarOSRetorno(original, { motivo: 'conserto', equipamentos: [] }, AGORA);
    expect(n.equipamento_id).toBe('e1');
    expect(n.retorno_equipamentos).toEqual(['e1']);
  });
  it('a descrição cita a OS original e a observação', () => {
    expect(nova.descricao_problema).toContain('#ABCDEF');
    expect(nova.descricao_problema).toContain('bomba 2');
  });
});

describe('estado aguardando', () => {
  it('só enquanto a flag está ligada e a OS ativa', () => {
    expect(estaAguardando({ tipo_vinculo: 'retorno', aguardando: 'peca', status: 'aberta' })).toBe(true);
    expect(estaAguardando({ tipo_vinculo: 'retorno', aguardando: null, status: 'aberta' })).toBe(false);
    expect(estaAguardando({ tipo_vinculo: 'retorno', aguardando: 'peca', status: 'cancelada' })).toBe(false);
    expect(estaAguardando({ tipo_vinculo: null, aguardando: 'peca', status: 'aberta' })).toBe(false);
  });
  it('previsão vencida e dias esperando', () => {
    expect(previsaoVencida('2026-12-09', '2026-12-10')).toBe(true);
    expect(previsaoVencida('2026-12-10', '2026-12-10')).toBe(false);
    expect(previsaoVencida(null, '2026-12-10')).toBe(false);
    expect(diasAguardando('2026-12-07T12:00:00Z', new Date('2026-12-10T12:00:00Z').getTime())).toBe(3);
  });
  it('ordena quem espera há mais tempo primeiro', () => {
    const l = ordenarAguardando([
      { aguardando_desde: '2026-12-09T00:00:00Z', criado_em: '2026-12-09T00:00:00Z' },
      { aguardando_desde: '2026-12-01T00:00:00Z', criado_em: '2026-12-01T00:00:00Z' },
    ]);
    expect(l[0].criado_em).toBe('2026-12-01T00:00:00Z');
  });
});

describe('retorno fica fora do prazo de 3h e do alerta urgente', () => {
  const criado = '2026-12-01T00:00:00.000Z';
  const retorno = { tipo: 'corretiva' as const, tipo_vinculo: 'retorno' as const, status: 'aberta' as const, criado_em: criado, prioridade: 'normal' as OS['prioridade'], origem: 'manual' as OS['origem'] };

  it('é corretiva planejada, mesmo depois de agendada', () => {
    expect(ehCorretivaPlanejada({ tipo: 'corretiva', tipo_vinculo: 'retorno' })).toBe(true);
    expect(ehCorretivaPlanejada({ tipo: 'corretiva', tipo_vinculo: null })).toBe(false);
  });
  it('sem prazo de chegada (SLA)', () => {
    expect(slaChegada(retorno)).toBeNull();
    expect(slaChegada({ ...retorno, tipo_vinculo: null })).not.toBeNull();
  });
  it('não vira urgente; corretiva comum continua urgente', () => {
    expect(computeOsPrioridade(retorno).nivel).toBe('normal');
    expect(computeOsPrioridade({ ...retorno, tipo_vinculo: null }).nivel).toBe('urgente');
  });
  it('síndico não cancela retorno', () => {
    const p = permissaoCancelarChamado({ tipo: 'corretiva', status: 'aberta', tipo_vinculo: 'retorno' });
    expect(p.pode).toBe(false);
    expect(!p.pode && p.motivo).toBe('retorno');
  });
});

describe('fotos obrigatórias no retorno', () => {
  const checklist = [{ equipamento_id: 'e1' }, { equipamento_id: 'e2' }, { equipamento_id: 'e3' }];
  it('só o equipamento principal, sem retorno_equipamentos', () => {
    expect(equipamentosObrigatorios({ tipo: 'corretiva', equipamento_id: 'e1' }, checklist).map((i) => i.equipamento_id)).toEqual(['e1']);
  });
  it('todos os equipamentos escolhidos no "Precisa voltar"', () => {
    expect(
      equipamentosObrigatorios({ tipo: 'corretiva', equipamento_id: 'e1', retorno_equipamentos: ['e1', 'e3'] }, checklist).map((i) => i.equipamento_id)
    ).toEqual(['e1', 'e3']);
  });
});
