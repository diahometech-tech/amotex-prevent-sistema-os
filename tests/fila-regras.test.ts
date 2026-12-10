import { describe, expect, it } from 'vitest';
import type { ChecklistItem } from '../src/lib/db';
import type { ItemFila } from '../src/lib/fila-envio';
import {
  aplicarPendentesNoChecklist,
  dependentesDeIdsLocais,
  ehIdLocal,
  idEquipamentoLocal,
  idItemLocal,
  ordenarParaEnvio,
  pendenciasFinalizacaoComFila,
  trocarIdsLocais,
} from '../src/lib/fila-regras';

const base = { tentativas: 0 };
const t = (n: number) => `2026-12-10T10:00:${String(n).padStart(2, '0')}.000Z`;
const OS = 'os-aaaaaaaa';

const itemFila = (p: Partial<ItemFila> & { tipo: ItemFila['tipo'] }, n: number): ItemFila =>
  ({ id: `id-${n}`, os_id: OS, criado_em: t(n), ...base, ...p }) as ItemFila;

const item = (p: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id: 'i1', os_id: OS, descricao: 'Verificar luz', obrigatorio: true, concluido: false, ...p,
});

describe('ordem de envio', () => {
  it('segue a ordem de chegada na fila', () => {
    const a = itemFila({ tipo: 'checklist_item', item_id: 'i1', concluido: true, feito_em: t(1) }, 1);
    const b = itemFila({ tipo: 'foto', momento: 'antes', data: 'x' }, 2);
    expect(ordenarParaEnvio([b, a]).map((i) => i.id)).toEqual(['id-1', 'id-2']);
  });

  it('finalizar vai depois de todo o resto da MESMA OS, mesmo tendo entrado antes', () => {
    const fin = itemFila({ tipo: 'finalizar', finalizado_em: t(1) }, 1);
    const foto = itemFila({ tipo: 'foto', momento: 'depois', data: 'x' }, 2);
    const ass = itemFila({ tipo: 'assinatura', papel: 'tecnico', data: 'x' }, 3);
    expect(ordenarParaEnvio([fin, foto, ass]).map((i) => i.tipo)).toEqual(['foto', 'assinatura', 'finalizar']);
  });

  it('finalizar de uma OS não espera item de outra OS', () => {
    const fin = itemFila({ tipo: 'finalizar', finalizado_em: t(1) }, 1);
    const outra = itemFila({ tipo: 'foto', os_id: 'os-bbbbbbbb', momento: 'antes', data: 'x' }, 2);
    expect(ordenarParaEnvio([fin, outra]).map((i) => i.id)).toEqual(['id-1', 'id-2']);
  });

  it('finalizar sozinho na fila fica onde está', () => {
    const fin = itemFila({ tipo: 'finalizar', finalizado_em: t(1) }, 1);
    expect(ordenarParaEnvio([fin])).toEqual([fin]);
  });
});

describe('ids provisórios', () => {
  it('reconhece e troca o id provisório do equipamento nas fotos que esperam', () => {
    const local = idEquipamentoLocal('abc12345');
    expect(ehIdLocal(local)).toBe(true);
    expect(ehIdLocal('2f8d0c1e-0000-4000-8000-000000000000')).toBe(false);
    const foto = itemFila({ tipo: 'foto', momento: 'antes', data: 'x', equipamento_id: local }, 1);
    const trocada = trocarIdsLocais(foto, { [local]: 'eq-real' });
    expect(trocada).toMatchObject({ tipo: 'foto', equipamento_id: 'eq-real' });
    // não mexe no original
    expect((foto as { equipamento_id: string }).equipamento_id).toBe(local);
  });

  it('troca o id provisório do item na marcação do checklist', () => {
    const local = idItemLocal('abc12345');
    const marca = itemFila({ tipo: 'checklist_item', item_id: local, concluido: true, feito_em: t(1) }, 1);
    expect(trocarIdsLocais(marca, { [local]: 'item-real' })).toMatchObject({ item_id: 'item-real' });
  });

  it('sem id provisório ou sem correspondência: devolve null', () => {
    const foto = itemFila({ tipo: 'foto', momento: 'antes', data: 'x', equipamento_id: 'eq-real' }, 1);
    expect(trocarIdsLocais(foto, { [idEquipamentoLocal('x')]: 'y' })).toBeNull();
    const chegada = itemFila({ tipo: 'chegada', entrada_em: t(1) }, 2);
    expect(trocarIdsLocais(chegada, { a: 'b' })).toBeNull();
  });

  it('acha só os dependentes ainda não recusados', () => {
    const local = idEquipamentoLocal('abc12345');
    const f1 = itemFila({ tipo: 'foto', momento: 'antes', data: 'x', equipamento_id: local }, 1);
    const f2 = itemFila({ tipo: 'foto', momento: 'depois', data: 'x', equipamento_id: local, recusado: true }, 2);
    const f3 = itemFila({ tipo: 'foto', momento: 'depois', data: 'x' }, 3);
    expect(dependentesDeIdsLocais([f1, f2, f3], [local]).map((i) => i.id)).toEqual(['id-1']);
  });
});

describe('checklist com o que está na fila por cima', () => {
  it('item marcado sem sinal aparece marcado, com selo, e a hora do toque', () => {
    const fila = [itemFila({ tipo: 'checklist_item', item_id: 'i1', concluido: true, feito_em: t(5) }, 1)];
    const r = aplicarPendentesNoChecklist([item(), item({ id: 'i2' })], fila, { id: OS, tipo: 'preventiva' });
    expect(r[0]).toMatchObject({ concluido: true, concluido_em: t(5), pendente: true });
    expect(r[1].pendente).toBeUndefined();
    expect(r[1].concluido).toBe(false);
  });

  it('recarregar a OS (servidor ainda desmarcado) não desmarca o que está na fila', () => {
    const fila = [itemFila({ tipo: 'checklist_item', item_id: 'i1', concluido: true, feito_em: t(5) }, 1)];
    const doServidor = [item({ concluido: false })];
    expect(aplicarPendentesNoChecklist(doServidor, fila, { id: OS, tipo: 'preventiva' })[0].concluido).toBe(true);
  });

  it('item recusado não é aplicado: a tela volta ao que o servidor tem', () => {
    const fila = [itemFila({ tipo: 'checklist_item', item_id: 'i1', concluido: true, feito_em: t(5), recusado: true }, 1)];
    expect(aplicarPendentesNoChecklist([item()], fila, { id: OS, tipo: 'preventiva' })[0].concluido).toBe(false);
  });

  it('fila de outra OS não interfere', () => {
    const fila = [itemFila({ tipo: 'checklist_item', os_id: 'os-outra', item_id: 'i1', concluido: true, feito_em: t(5) }, 1)];
    expect(aplicarPendentesNoChecklist([item()], fila, { id: OS, tipo: 'preventiva' })[0].concluido).toBe(false);
  });

  it('item novo e equipamento novo aparecem na lista com selo e id provisório', () => {
    const fila = [
      itemFila({ tipo: 'checklist_novo', id: 'novo-1234', descricao: 'Ver boia', obrigatorio: false }, 1),
      itemFila({ tipo: 'equipamento', id: 'equip-1234', condominio_id: 'c1', corpo: { tipo: 'Bomba', identificacao: 'B1' } }, 2),
    ];
    const r = aplicarPendentesNoChecklist([], fila, { id: OS, tipo: 'preventiva' });
    expect(r[0]).toMatchObject({ id: idItemLocal('novo-1234'), descricao: 'Ver boia', obrigatorio: false, pendente: true });
    expect(r[1]).toMatchObject({
      id: idItemLocal('equip-1234'),
      equipamento_id: idEquipamentoLocal('equip-1234'),
      descricao: 'Inspecionar Bomba (B1)',
      obrigatorio: true,
      pendente: true,
    });
  });

  it('marcação do item provisório vale por cima do item provisório', () => {
    const fila = [
      itemFila({ tipo: 'checklist_novo', id: 'novo-1234', descricao: 'Ver boia', obrigatorio: true }, 1),
      itemFila({ tipo: 'checklist_item', item_id: idItemLocal('novo-1234'), concluido: true, feito_em: t(3) }, 2),
    ];
    const r = aplicarPendentesNoChecklist([], fila, { id: OS, tipo: 'preventiva' });
    expect(r).toHaveLength(1);
    expect(r[0].concluido).toBe(true);
  });

  it('item que o servidor já devolveu (reenvio) não aparece duas vezes', () => {
    const fila = [itemFila({ tipo: 'checklist_novo', id: 'novo-1234', descricao: 'Ver boia', obrigatorio: true }, 1)];
    const r = aplicarPendentesNoChecklist([item({ id: 'real', client_id: 'novo-1234', descricao: 'Ver boia' })], fila, { id: OS, tipo: 'preventiva' });
    expect(r).toHaveLength(1);
  });
});

describe('validação local da finalização (mesma regra do servidor)', () => {
  const osBase = { id: OS, tipo: 'preventiva' as const, assinatura_tecnico_url: undefined, assinatura_zelador_url: undefined, assinatura_zelador_nome: undefined };
  const assTec = itemFila({ tipo: 'assinatura', papel: 'tecnico', data: 'data:t' }, 1);
  const assZel = itemFila({ tipo: 'assinatura', papel: 'zelador', data: 'data:z', nome: 'Seu Zé' }, 2);

  it('tudo na fila conta como feito', () => {
    const fila = [assTec, assZel, itemFila({ tipo: 'checklist_item', item_id: 'i1', concluido: true, feito_em: t(3) }, 3)];
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [item()], fotos: [], fila })).toEqual([]);
  });

  it('item obrigatório sem marcar trava', () => {
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [item()], fotos: [], fila: [assTec, assZel] })).toEqual([
      '1 item(ns) obrigatório(s) do checklist pendente(s)',
    ]);
  });

  it('sem assinaturas trava; assinatura do zelador sem nome pede o nome', () => {
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [], fotos: [], fila: [] })).toEqual([
      'Falta assinatura do técnico',
      'Falta assinatura do zelador',
    ]);
    const semNome = itemFila({ tipo: 'assinatura', papel: 'zelador', data: 'data:z' }, 2);
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [], fotos: [], fila: [assTec, semNome] })).toEqual([
      'Falta o nome de quem assinou pelo condomínio',
    ]);
  });

  it('assinatura recusada não conta', () => {
    const recusada = { ...assZel, recusado: true } as ItemFila;
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [], fotos: [], fila: [assTec, recusada] })).toEqual([
      'Falta assinatura do zelador',
    ]);
  });

  it('corretiva: foto antes e depois guardadas no aparelho contam; recusada não', () => {
    const os = { ...osBase, tipo: 'corretiva' as const };
    const antes = itemFila({ tipo: 'foto', momento: 'antes', data: 'x' }, 3);
    const depois = itemFila({ tipo: 'foto', momento: 'depois', data: 'x' }, 4);
    expect(pendenciasFinalizacaoComFila({ os, checklist: [], fotos: [], fila: [assTec, assZel, antes, depois] })).toEqual([]);
    const depoisRecusada = { ...depois, recusado: true } as ItemFila;
    expect(pendenciasFinalizacaoComFila({ os, checklist: [], fotos: [], fila: [assTec, assZel, antes, depoisRecusada] })).toEqual([
      'Falta foto DEPOIS do serviço',
    ]);
  });

  it('equipamento cadastrado sem sinal entra no checklist e cobra a inspeção (preventiva)', () => {
    const equip = itemFila({ tipo: 'equipamento', id: 'equip-1234', condominio_id: 'c1', corpo: { tipo: 'Bomba' } }, 3);
    expect(pendenciasFinalizacaoComFila({ os: osBase, checklist: [], fotos: [], fila: [assTec, assZel, equip] })).toEqual([
      '1 item(ns) obrigatório(s) do checklist pendente(s)',
    ]);
  });
});
