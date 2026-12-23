import type { Condominio } from './db';

// Campos do condomínio que são de contrato/financeiro: só o escritório recebe
// (src/lib/auth.ts) e nunca ficam na cópia guardada no aparelho do gestor
// (mesma lista em public/sw.js, conferida em tests/offline-gestor.test.ts).
export const CAMPOS_CONTRATO: (keyof Condominio)[] = [
  'cnpj', 'razao_social', 'emails_cobranca', 'valor_mensal_centavos', 'dia_vencimento',
  'contrato_inicio', 'reajuste_indice', 'reajuste_percentual_fixo', 'responsavel_email',
  'observacoes', 'desativado_em',
];
