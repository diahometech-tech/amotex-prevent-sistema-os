// Envio de erro de tela para o monitor (POST /api/erros). Roda no navegador:
// nada de `crypto` nem de servidor aqui. Nunca lança — reportar não pode
// causar outro erro na tela que já está com problema.
import { ehRuidoDeTela, cortar, LIMITES_ERRO } from './erros-ruido';

const MAX_POR_CARGA = 10;
// Por carga de página: a mesma mensagem só vai uma vez, e no máximo 10 no total
// (uma tela quebrada que repete o erro a cada render não pode inundar a API).
const jaEnviadas = new Set<string>();

export function reportarErroTela({ mensagem, detalhe, digest }: { mensagem: string; detalhe?: string; digest?: string }): void {
  try {
    if (typeof window === 'undefined' || !mensagem) return;
    if (ehRuidoDeTela(mensagem, detalhe)) return;
    if (jaEnviadas.has(mensagem) || jaEnviadas.size >= MAX_POR_CARGA) return;
    jaEnviadas.add(mensagem);

    // O digest liga o erro da tela ao registro do servidor (o Next esconde a
    // mensagem real de erro de servidor no navegador).
    const completo = [detalhe, digest ? `digest: ${digest}` : ''].filter(Boolean).join('\n');
    fetch('/api/erros', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mensagem: cortar(mensagem, LIMITES_ERRO.mensagem),
        detalhe: completo ? cortar(completo, LIMITES_ERRO.detalhe) : undefined,
        rota: cortar(window.location.pathname, LIMITES_ERRO.rota),
        navegador: cortar(navigator.userAgent, LIMITES_ERRO.navegador),
      }),
    }).catch(() => {});
  } catch {
    // melhor esforço
  }
}
