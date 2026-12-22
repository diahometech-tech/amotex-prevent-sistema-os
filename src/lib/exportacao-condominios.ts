// Exportação dos condomínios em CSV (22/12). Mesmas colunas do modelo de
// importação (CABECALHO_MODELO), então a planilha baixada pode ser corrigida
// e subida de volta pelo "Importar planilha": quem tem CNPJ é atualizado.
// As colunas extras (bairro, situação, OS...) servem para conferir a
// carteira e achar duplicados; a importação ignora as que não conhece.
import type { Condominio, Contato } from './db';
import { CABECALHO_MODELO } from './importacao-condominios';
import { formatarCnpj } from './financeiro/cnpj';

export const COLUNAS_EXTRAS = [
  'bairro', 'cidade', 'uf', 'situacao', 'aguardando_revisao', 'cadastrado_por', 'cadastrado_em', 'tem_localizacao', 'total_os', 'id_sistema',
] as const;

export const CABECALHO_EXPORTACAO = [...CABECALHO_MODELO, ...COLUNAS_EXTRAS];

const INDICE: Record<string, string> = { igpm: 'IGP-M', ipca: 'IPCA', inpc: 'INPC', fixo: 'fixo' };
const FREQUENCIA: Record<number, string> = { 1: 'mensal', 2: 'quinzenal', 4: 'semanal' };

function celula(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reais(centavos?: number): string {
  if (centavos === null || centavos === undefined) return '';
  return (centavos / 100).toFixed(2).replace('.', ',');
}

// Coluna DATE chega como texto "AAAA-MM-DD"; TIMESTAMPTZ (criado_em) chega
// como Date no Postgres e como texto ISO no backend JSON.
function dataBr(valor?: string | Date): string {
  if (!valor) return '';
  const soData = typeof valor === 'string' ? valor.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (soData) return `${soData[3]}/${soData[2]}/${soData[1]}`;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/** Primeiro contato ativo do papel (o de menor nível). */
function contato(lista: Contato[], papel: Contato['papel']): Contato | undefined {
  return lista
    .filter((c) => c.papel === papel && c.ativo !== false)
    .sort((a, b) => a.nivel_escalonamento - b.nivel_escalonamento)[0];
}

export function linhaExportacao(c: Condominio, contatos: Contato[], totalOs: number): string[] {
  const zelador = contato(contatos, 'zelador');
  const sindico = contato(contatos, 'sindico');
  const telefone = (k?: Contato) => (k && k.canal_preferencial !== 'email' ? k.identificador_canal : '');
  const valores: Record<string, unknown> = {
    nome: c.nome,
    cnpj: c.cnpj ? formatarCnpj(c.cnpj) : '',
    endereco: c.endereco,
    cep: c.cep,
    regiao: c.regiao,
    administradora: c.administradora,
    valor_mensal: reais(c.valor_mensal_centavos),
    dia_vencimento: c.dia_vencimento,
    emails_cobranca: c.emails_cobranca,
    responsavel_nome: c.responsavel_nome,
    responsavel_telefone: c.responsavel_telefone,
    responsavel_email: c.responsavel_email,
    contrato_inicio: dataBr(c.contrato_inicio),
    reajuste_indice: c.reajuste_indice ? INDICE[c.reajuste_indice] ?? c.reajuste_indice : '',
    reajuste_percentual_fixo: c.reajuste_percentual_fixo !== undefined && c.reajuste_percentual_fixo !== null
      ? String(c.reajuste_percentual_fixo).replace('.', ',') : '',
    preventivas_por_mes: c.preventivas_por_mes ? FREQUENCIA[c.preventivas_por_mes] ?? c.preventivas_por_mes : '',
    zelador_nome: zelador?.nome,
    zelador_telefone: telefone(zelador),
    sindico_nome: sindico?.nome,
    sindico_telefone: telefone(sindico),
    observacoes: c.observacoes,
    bairro: c.bairro,
    cidade: c.cidade,
    uf: c.uf,
    situacao: c.ativo === false ? 'inativo' : 'ativo',
    aguardando_revisao: c.pendente_revisao ? 'sim' : '',
    cadastrado_por: c.cadastrado_por,
    cadastrado_em: dataBr(c.criado_em),
    tem_localizacao: typeof c.lat === 'number' && typeof c.lng === 'number' ? 'sim' : 'não',
    total_os: totalOs,
    id_sistema: c.id,
  };
  return CABECALHO_EXPORTACAO.map((k) => celula(valores[k]));
}

/** CSV com ";" e BOM (o Excel em português abre direto, com acentos). */
export function gerarCsvCondominios(
  condominios: Condominio[],
  contatosPorCondominio: Map<string, Contato[]>,
  osPorCondominio: Map<string, number>
): string {
  const ordenados = [...condominios].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const linhas = [
    CABECALHO_EXPORTACAO.join(';'),
    ...ordenados.map((c) => linhaExportacao(c, contatosPorCondominio.get(c.id) ?? [], osPorCondominio.get(c.id) ?? 0).join(';')),
  ];
  return `\uFEFF${linhas.join('\r\n')}\r\n`;
}
