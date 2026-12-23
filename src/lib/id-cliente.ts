// Id criado no aparelho (cadastro sem sinal): OS, condomínio e contato já
// nascem com o id definitivo. O reenvio traz o mesmo id e a rota devolve o que
// já foi gravado em vez de duplicar.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** undefined = não veio (o servidor cria); null = veio inválido. */
export function idDoCliente(v: unknown): string | undefined | null {
  if (v === undefined || v === null || v === '') return undefined;
  return typeof v === 'string' && UUID.test(v) ? v : null;
}

/** Dois envios do mesmo id ao mesmo tempo: a chave primária do Postgres barra o segundo. */
export const ehIdRepetido = (e: unknown): boolean => (e as { code?: string } | null)?.code === '23505';
