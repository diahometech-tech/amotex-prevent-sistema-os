import type { Instrumentation } from 'next';

// Monitor de erros do servidor. Só no runtime Node (o banco e o `fs` não existem
// no Edge). O import é dinâmico para o código do banco não entrar no bundle do Edge.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    (await import('./lib/erros-servidor')).instalarCapturaConsole();
  }
}

// O Next chama este gancho para erro não tratado em rota, página ou ação.
export const onRequestError: Instrumentation.onRequestError = async (err, request) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  (await import('./lib/erros-servidor')).registrarErroServidor({ erro: err, rota: request.path });
};
