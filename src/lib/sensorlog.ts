// Leitura das mensagens do sensorlogbot nos canais do Telegram — funções puras.
// Formato observado em 22/12/2026 (canal de notificações de um condomínio):
//   linha 1: "<sensor>: <nível>% <símbolos>"   ex.: "Superior: -10.0% ⬇ ⚠"
//   linha 2: "O nível está abaixo da faixa normal e baixando."
// O aviso chega como foto com legenda, então quem chama passa a legenda (ou o
// texto). Nada é descartado em silêncio: o que não for reconhecido volta com
// evento null para ser gravado e mostrado a alguém.
import type { EventoAlerta } from './db';

export type MensagemSensor =
  | { tipo: 'evento'; sensor: string; evento: EventoAlerta | null; nivel: number | null; suspeita: boolean; descricao: string }
  | { tipo: 'leitura'; sensor: string };

const SIMBOLOS = /[\u2705\u26A0\u2B06\u2B07]/;

// Fora disto a leitura não é fisicamente plausível (sensor com defeito ou
// descalibrado). Pouco acima de 100% é normal numa caixa cheia.
export const NIVEL_MINIMO_PLAUSIVEL = 0;
export const NIVEL_MAXIMO_PLAUSIVEL = 110;

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function classificar(cabecalho: string, descricao: string): EventoAlerta | null {
  const d = semAcento(descricao);
  if (d.includes('indefinido') || d.includes('comunicacao')) return 'SEM_REPORTE';
  if (d.includes('dentro da faixa')) return 'RECUPEROU';
  if (d.includes('acima da faixa')) return 'NIVEL_ALTO';
  if (d.includes('muito baixo')) return 'NIVEL_MUITO_BAIXO';
  if (d.includes('critico')) return 'NIVEL_CRITICO';
  if (d.includes('abaixo da faixa') || d.includes('nivel baixo')) return 'NIVEL_BAIXO';
  if (!d && cabecalho.includes('\u2705')) return 'RECUPEROU';
  return null;
}

/** null = a mensagem não é de sensor (conversa comum no canal). */
export function lerMensagemSensor(texto: string): MensagemSensor | null {
  const linhas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (linhas.length === 0) return null;

  const leitura = linhas[0].match(/Nome:\s*"([^"]+)"/);
  if (leitura) return { tipo: 'leitura', sensor: leitura[1].trim() };

  const cabecalho = linhas[0].match(/^([^:]{1,80}):\s*(.+)$/);
  if (!cabecalho || !SIMBOLOS.test(cabecalho[2])) return null;

  const percentual = cabecalho[2].match(/(-?\d+(?:[.,]\d+)?)\s*%/);
  const nivel = percentual ? Number(percentual[1].replace(',', '.')) : null;
  const descricao = linhas.slice(1).join(' ');
  return {
    tipo: 'evento',
    sensor: cabecalho[1].trim(),
    evento: classificar(cabecalho[2], descricao),
    nivel,
    suspeita: nivel !== null && (nivel < NIVEL_MINIMO_PLAUSIVEL || nivel > NIVEL_MAXIMO_PLAUSIVEL),
    descricao,
  };
}

export const REPETICAO_AVISO_MS = 6 * 60 * 60_000;
export const QUEDA_QUE_REAVISA = 10; // pontos percentuais

/**
 * Avisa na mudança de estado. O mesmo estado repetido só volta a avisar depois
 * de 6h, ou antes se o nível baixo caiu mais 10 pontos; "recuperou" só avisa se
 * antes havia um problema.
 */
export function deveAvisar(
  evento: EventoAlerta,
  anterior: { evento: EventoAlerta; recebido_em: string; nivel?: number | null } | null,
  agora: number,
  nivel: number | null = null
): boolean {
  if (evento === 'RECUPEROU') return !!anterior && anterior.evento !== 'RECUPEROU';
  if (!anterior || anterior.evento !== evento) return true;
  if (evento !== 'NIVEL_ALTO' && nivel !== null && anterior.nivel != null && anterior.nivel - nivel >= QUEDA_QUE_REAVISA) return true;
  return agora - new Date(anterior.recebido_em).getTime() > REPETICAO_AVISO_MS;
}

export const ROTULO_EVENTO: Record<EventoAlerta, string> = {
  NIVEL_BAIXO: 'Nível baixo',
  NIVEL_CRITICO: 'Nível crítico',
  NIVEL_MUITO_BAIXO: 'Nível muito baixo',
  NIVEL_ALTO: 'Nível alto',
  TENDENCIA_QUEDA_MADRUGADA: 'Queda na madrugada',
  RECUPEROU: 'Recuperou',
  SEM_REPORTE: 'Sem reporte',
};

/** Id de canal do Telegram: número negativo (ex.: -1001234567890). */
export function canalValido(id: string): boolean {
  return /^-\d{6,20}$/.test(id);
}

export const chaveSensor = (nome: string) => nome.trim().toLowerCase();
