import type { Condominio } from './db';

// Dados que o escritório precisa ter de cada condomínio ativo (17/12).
// Operação: sem endereço/região/mapa a rota e a chegada do técnico ficam
// erradas; sem responsável ninguém sabe com quem falar. Contrato: sem estes,
// a cobrança mensal não sai certa. Condomínio desativado não entra.
type CampoCadastro = {
  rotulo: string;
  grupo: 'operacao' | 'contrato';
  falta: (c: Condominio) => boolean;
};

const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

const CAMPOS: CampoCadastro[] = [
  { rotulo: 'Endereço', grupo: 'operacao', falta: (c) => vazio(c.endereco) },
  { rotulo: 'Bairro', grupo: 'operacao', falta: (c) => vazio(c.bairro) },
  { rotulo: 'Região', grupo: 'operacao', falta: (c) => vazio(c.regiao) },
  { rotulo: 'Localização no mapa', grupo: 'operacao', falta: (c) => vazio(c.lat) || vazio(c.lng) },
  { rotulo: 'Nome do responsável', grupo: 'operacao', falta: (c) => vazio(c.responsavel_nome) },
  { rotulo: 'Telefone do responsável', grupo: 'operacao', falta: (c) => vazio(c.responsavel_telefone) },
  { rotulo: 'CNPJ', grupo: 'contrato', falta: (c) => vazio(c.cnpj) },
  { rotulo: 'Valor mensal', grupo: 'contrato', falta: (c) => vazio(c.valor_mensal_centavos) || Number(c.valor_mensal_centavos) <= 0 },
  { rotulo: 'Dia de vencimento', grupo: 'contrato', falta: (c) => vazio(c.dia_vencimento) },
  { rotulo: 'Início do contrato', grupo: 'contrato', falta: (c) => vazio(c.contrato_inicio) },
  { rotulo: 'E-mail de cobrança', grupo: 'contrato', falta: (c) => vazio(c.emails_cobranca) },
];

// Rótulos do que falta, na ordem do formulário. Lista vazia = cadastro completo
// (ou condomínio desativado, que não precisa de alerta).
export function camposFaltando(c: Condominio): string[] {
  if (c.ativo === false) return [];
  return CAMPOS.filter((campo) => campo.falta(c)).map((campo) => campo.rotulo);
}

export function cadastroIncompleto(c: Condominio): boolean {
  return camposFaltando(c).length > 0;
}

export function contarIncompletos(lista: Condominio[]): number {
  return lista.filter(cadastroIncompleto).length;
}
