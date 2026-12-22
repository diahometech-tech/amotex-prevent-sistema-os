import { describe, expect, it } from 'vitest';
import type { Condominio, Contato } from '../src/lib/db';
import { CABECALHO_EXPORTACAO, gerarCsvCondominios } from '../src/lib/exportacao-condominios';
import { lerPlanilhaCondominios, parseCsv } from '../src/lib/importacao-condominios';

const cond = (x: Partial<Condominio>): Condominio => ({ id: 'id', nome: 'X', monitoramento_ativo: false, criado_em: '2026-12-01T10:00:00Z', ...x });
const contato = (x: Partial<Contato>): Contato => ({
  id: 'k', condominio_id: 'a', papel: 'zelador', nome: 'Zé', canal_preferencial: 'whatsapp', identificador_canal: '11999990000', nivel_escalonamento: 1, ativo: true, ...x,
});

describe('exportação de condomínios (22/12)', () => {
  const condominios = [
    cond({
      id: 'b', nome: 'Edifício Gaivotas', cnpj: '11222333000181', endereco: 'Av. Macuco, 372', cep: '04523-000', valor_mensal_centavos: 155000,
      dia_vencimento: 10, emails_cobranca: 'a@x.com;b@x.com', contrato_inicio: '2024-03-15', reajuste_indice: 'igpm', preventivas_por_mes: 2,
      observacoes: 'portão "azul"; entrada lateral',
    }),
    cond({ id: 'a', nome: 'Condomínio Ana Laura', pendente_revisao: true, cadastrado_por: 'Técnico', ativo: false, lat: -23.5, lng: -46.6 }),
  ];
  const csv = gerarCsvCondominios(condominios, new Map([['a', [contato({}), contato({ papel: 'sindico', nome: 'Maria', identificador_canal: '11988880000', nivel_escalonamento: 2 })]]]), new Map([['a', 3]]));

  it('tem BOM, cabeçalho e uma linha por condomínio, em ordem de nome', () => {
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const linhas = csv.trim().split('\r\n');
    expect(linhas[0].replace('\uFEFF', '')).toBe(CABECALHO_EXPORTACAO.join(';'));
    expect(linhas).toHaveLength(3);
    expect(linhas[1]).toContain('Condomínio Ana Laura');
    expect(linhas[1]).toContain(';inativo;sim;Técnico;01/12/2026;sim;3;a');
  });

  it('a planilha exportada volta pela importação sem erro', () => {
    const leitura = lerPlanilhaCondominios(parseCsv(csv.replace('\uFEFF', '')));
    expect(leitura.erroArquivo).toBeUndefined();
    expect(leitura.erros).toEqual([]);
    const gaivotas = leitura.linhas.find((l) => l.cadastro.nome === 'Edifício Gaivotas')!;
    expect(gaivotas.cadastro).toMatchObject({ valor_mensal_centavos: 155000, dia_vencimento: 10, contrato_inicio: '2024-03-15', reajuste_indice: 'igpm', preventivas_por_mes: 2 });
    expect(gaivotas.cadastro.observacoes).toBe('portão "azul"; entrada lateral');
    const ana = leitura.linhas.find((l) => l.cadastro.nome === 'Condomínio Ana Laura')!;
    expect(ana.zelador_telefone).toBe('11999990000');
    expect(ana.sindico_nome).toBe('Maria');
  });
});

describe('exportação com os tipos do banco de produção', () => {
  it('aceita criado_em como Date (o Postgres não devolve texto) e usa o dia de São Paulo', () => {
    // 01/12 às 01h UTC ainda é 30/11 em São Paulo.
    const c = cond({ nome: 'Do Postgres', criado_em: new Date('2026-12-01T01:00:00Z') as unknown as string });
    expect(gerarCsvCondominios([c], new Map(), new Map())).toContain(';30/11/2026;');
  });
});
