// Captura de erros no servidor (monitor de erros). Duas fontes:
//  1. onRequestError (src/instrumentation.ts): erro NÃO tratado numa requisição.
//  2. console.error do próprio app: as rotas capturam a exceção, respondem 500 e
//     logam ("Erro ao finalizar OS:", e). Sem olhar o console esse erro nunca
//     chegaria ao gestor, porque o Next só avisa o que escapa da rota.
// Nada aqui pode lançar nem atrapalhar o log original: monitorar não pode
// derrubar o que está sendo monitorado.

import { ehRuidoDeConexao } from './erros-ruido';

export type RegistrarErro = (e: { mensagem: string; detalhe?: string; rota?: string }) => Promise<unknown>;

// Prefixos das mensagens do próprio app (ver `grep -rn console.error src`).
// Log de biblioteca ou do Next não entra: não é erro que a equipe consiga agir.
const PREFIXOS_DO_APP = ['Erro', 'Falha', 'Consulta', '['];
// Quando é o próprio banco local que falha, registrar de novo daria laço.
const IGNORADOS = ['Erro ao ler DB local', 'Erro ao gravar DB local'];

async function registrarPadrao(e: { mensagem: string; detalhe?: string; rota?: string }) {
  // Import tardio: o teste unitário usa um `registrar` falso e não carrega o banco.
  const { Database } = await import('./db');
  await Database.registrarErro({ origem: 'servidor', ...e });
}

/** Monta mensagem e detalhe a partir dos argumentos do console.error. `null` = não é do app. */
function lerArgumentos(args: unknown[]): { mensagem: string; detalhe?: string } | null {
  const primeiro = args[0];
  if (typeof primeiro !== 'string') return null;
  if (!PREFIXOS_DO_APP.some((p) => primeiro.startsWith(p))) return null;
  if (IGNORADOS.some((p) => primeiro.startsWith(p))) return null;

  const resto = args.slice(1);
  const erro = resto.find((a): a is Error => a instanceof Error);
  const texto = resto.find((a) => typeof a === 'string' || typeof a === 'number');
  const complemento = erro ? erro.message : texto !== undefined ? String(texto) : '';
  const base = primeiro.trimEnd().replace(/:$/, '');
  const codigo = (erro as (Error & { code?: unknown }) | undefined)?.code;
  // Celular que perdeu o sinal no meio do envio: não é erro do Sistema.
  if (ehRuidoDeConexao(`${base} ${complemento}`, erro?.stack, typeof codigo === 'string' ? codigo : undefined)) return null;
  return {
    mensagem: complemento ? `${base}: ${complemento}` : base,
    ...(erro?.stack ? { detalhe: erro.stack } : {}),
  };
}

const FLAG = '__amotexCapturaConsole';

/**
 * Envolve console.error para registrar as mensagens do app. Idempotente (o
 * `register` do Next pode rodar mais de uma vez em dev). Devolve uma função que
 * desfaz a instalação (usada nos testes).
 */
export function instalarCapturaConsole(registrar: RegistrarErro = registrarPadrao): () => void {
  const g = globalThis as Record<string, unknown>;
  if (g[FLAG]) return () => {};
  g[FLAG] = true;

  const original = console.error;
  console.error = (...args: unknown[]) => {
    // O log original sai SEMPRE primeiro e sem depender do registro.
    original.apply(console, args);
    try {
      const lido = lerArgumentos(args);
      if (lido) Promise.resolve(registrar(lido)).catch(() => {});
    } catch {
      // registrar é "melhor esforço"
    }
  };
  return () => {
    console.error = original;
    delete g[FLAG];
  };
}

export function registrarErroServidor({ erro, rota }: { erro: unknown; rota?: string }): void {
  try {
    const e = erro instanceof Error ? erro : new Error(typeof erro === 'string' ? erro : 'Erro desconhecido');
    const codigo = (e as Error & { code?: unknown }).code;
    if (ehRuidoDeConexao(e.message || e.name, e.stack, typeof codigo === 'string' ? codigo : undefined)) return;
    registrarPadrao({
      mensagem: e.message || e.name,
      ...(e.stack ? { detalhe: e.stack } : {}),
      ...(rota ? { rota } : {}),
    }).catch(() => {});
  } catch {
    // nunca lança
  }
}
