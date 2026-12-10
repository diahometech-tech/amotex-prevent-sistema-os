// Regras puras do monitor de erros (sem I/O). Usa `crypto` do Node para a
// assinatura, então NÃO pode ser importado por componente `'use client'` — o
// que o navegador precisa (filtro de ruído e limites) está em erros-ruido.ts.
import { createHash } from 'crypto';
import type { ErroOrigem, ErroSistema } from './db';
import { ROLE_LABELS } from './permissions';
import { cortar, ORIGEM_LABEL } from './erros-ruido';

export { ehRuidoDeTela, ehRuidoDeConexao, cortar, LIMITES_ERRO, ORIGEM_LABEL } from './erros-ruido';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// Segmento de rota que é identificador: UUID, número, ou id curto como
// "#80F4E3" / hexadecimal de 6+ caracteres. Hexadecimal só vale se tiver ao
// menos um dígito (ou o "#"), para uma palavra como "decade" não virar :id.
function segmentoEhId(seg: string): boolean {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return true;
  if (/^\d+$/.test(seg)) return true;
  if (/^#[0-9a-f]{6,}$/i.test(seg)) return true;
  return /^[0-9a-f]{6,}$/i.test(seg) && /\d/.test(seg);
}

/** Rota sem query/hash e com os ids trocados por `:id` (/os/123 e /os/456 são a mesma tela). */
export function normalizarRota(rota?: string): string {
  if (!rota) return '';
  const semQuery = rota.split('?')[0].split('#')[0];
  return semQuery
    .split('/')
    .map((seg) => {
      let s = seg;
      try { s = decodeURIComponent(seg); } catch { /* segmento malformado: usa como veio */ }
      return segmentoEhId(s) ? ':id' : seg;
    })
    .join('/');
}

/**
 * Mensagem sem o que muda a cada ocorrência (ids, números, textos entre
 * aspas), para a mesma falha cair sempre na mesma assinatura.
 */
export function normalizarMensagem(msg: string): string {
  return msg
    .toLowerCase()
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '?')
    .replace(UUID, ':id')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Identidade do erro: origem + rota (sem ids) + mensagem (sem números). 16 hex. */
export function assinaturaErro(origem: ErroOrigem, mensagem: string, rota?: string): string {
  return createHash('sha1')
    .update(`${origem}|${normalizarRota(rota)}|${normalizarMensagem(mensagem)}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * Regra do upsert, igual nos dois backends: repetiu → soma a ocorrência e
 * guarda os dados da última; estava resolvido → reabre (`aberto_em` volta a
 * ser agora) e conta como novo, para o aviso do n8n sair de novo.
 */
export function mesclarErro(
  existente: ErroSistema | undefined,
  novo: ErroSistema,
  agoraIso: string
): { registro: ErroSistema; novo: boolean } {
  if (!existente) {
    return {
      registro: {
        ...novo, ocorrencias: 1, primeira_em: agoraIso, ultima_em: agoraIso, aberto_em: agoraIso,
        resolvido_em: null, resolvido_por: null,
      },
      novo: true,
    };
  }
  const reabre = !!existente.resolvido_em;
  return {
    registro: {
      ...existente,
      mensagem: novo.mensagem,
      detalhe: novo.detalhe ?? existente.detalhe,
      rota: novo.rota ?? existente.rota,
      papel: novo.papel ?? existente.papel,
      usuario: novo.usuario ?? existente.usuario,
      navegador: novo.navegador ?? existente.navegador,
      ocorrencias: existente.ocorrencias + 1,
      ultima_em: agoraIso,
      ...(reabre ? { aberto_em: agoraIso, resolvido_em: null, resolvido_por: null } : {}),
    },
    novo: reabre,
  };
}

const MAX_LINHAS_ALERTA = 5;

/** Texto do aviso para o Telegram. Texto puro: sem Markdown, então nada precisa ser escapado. */
export function formatarAlertaErros(erros: ErroSistema[], abertos: number, link: string): string {
  const n = erros.length;
  const linhas = erros.slice(0, MAX_LINHAS_ALERTA).map((e) => {
    // "Tela (Técnico, /os/:id)", "Servidor (/api/os/:id)" ou só "Tela".
    const detalhes = [e.papel ? ROLE_LABELS[e.papel] ?? e.papel : '', e.rota ?? ''].filter(Boolean).join(', ');
    const quem = `${ORIGEM_LABEL[e.origem]}${detalhes ? ` (${detalhes})` : ''}`;
    return `• ${quem} — ${cortar(e.mensagem, 120)} — ${e.ocorrencias}x`;
  });
  if (n > MAX_LINHAS_ALERTA) linhas.push(`e mais ${n - MAX_LINHAS_ALERTA}`);
  return [
    `Sistema de OS: ${n} ${n === 1 ? 'erro novo' : 'erros novos'}`,
    ...linhas,
    `Abertos agora: ${abertos}. Ver em: ${link}`,
  ].join('\n');
}
