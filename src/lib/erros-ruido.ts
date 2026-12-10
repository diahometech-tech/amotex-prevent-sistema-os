import type { ErroOrigem } from './db';

export const ORIGEM_LABEL: Record<ErroOrigem, string> = { servidor: 'Servidor', tela: 'Tela' };

// Filtro de ruído das telas. Fica num arquivo próprio, sem `crypto`, porque o
// MESMO filtro roda nos dois lados: o navegador não envia o que é ruído
// (src/lib/reportar-erro.ts) e o servidor filtra de novo (POST /api/erros) —
// quem chama a API na mão ou um navegador desatualizado não polui o registro.

// Trechos que, quando aparecem na mensagem ou no detalhe, indicam que o erro
// não é do Sistema:
//  - ResizeObserver/Script error: avisos do navegador, sem ação possível.
//  - Falha de rede e cancelamento (Failed to fetch, Load failed, NetworkError,
//    AbortError...): celular sem sinal. O app já tem fila de envio para foto e
//    assinatura, então isso não é defeito do Sistema.
//  - Extensões do navegador (tradutor, bloqueador de anúncio etc.): o código é
//    delas, não nosso.
const TRECHOS_DE_RUIDO = [
  'resizeobserver loop',
  'script error',
  'failed to fetch',
  'load failed',
  'networkerror',
  'aborterror',
  'the operation was aborted',
  'the user aborted',
  'chrome-extension://',
  'moz-extension://',
  'safari-extension://',
  'safari-web-extension://',
];

export function ehRuidoDeTela(mensagem: string, detalhe?: string): boolean {
  const texto = `${mensagem}\n${detalhe ?? ''}`.toLowerCase();
  return TRECHOS_DE_RUIDO.some((t) => texto.includes(t));
}

// Ruído do SERVIDOR: o cliente (celular) perdeu a conexão no meio de uma
// requisição — "aborted" ao ler o corpo, ECONNRESET, "socket hang up",
// ERR_STREAM_PREMATURE_CLOSE. É falha de rede do aparelho, não defeito do
// Sistema, e a fila offline/novo envio resolve. Não vai para o monitor.
const PADROES_CONEXAO_PERDIDA = [
  /\baborted\b/i,
  /\beconnreset\b/i,
  /\beconnaborted\b/i,
  /socket hang up/i,
  /err_stream_premature_close/i,
  /premature close/i,
];

export function ehRuidoDeConexao(mensagem: string, detalhe?: string, codigo?: string): boolean {
  const texto = `${mensagem}\n${detalhe ?? ''}\n${codigo ?? ''}`;
  return PADROES_CONEXAO_PERDIDA.some((p) => p.test(texto));
}

// Limites de tamanho dos campos gravados. O corte vale para quem registra (um
// stack de 200 linhas não pode lotar a tabela) e para o que chega pela API.
export const LIMITES_ERRO = { mensagem: 500, detalhe: 4000, navegador: 200, rota: 200 } as const;

export function cortar(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}
