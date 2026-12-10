// Alerta de corretiva com o app aberto: o service worker (public/sw.js) manda
// uma mensagem para a página quando chega um aviso urgente; a página mostra a
// tela vermelha e toca um bipe até a pessoa tocar em "Ver OS" ou "Ciente".
// Aqui só a parte pura (ler a mensagem e o ritmo do bipe) — o som e a tela
// ficam em src/components/layout/AlertaCorretiva.tsx.

export interface AlertaCorretivaMsg {
  titulo: string;
  corpo: string;
  /** Caminho dentro do app, ex.: `/?os=<id>`. */
  url: string;
  /** Mesma tag = mesma OS: o aviso novo substitui o anterior. */
  tag: string;
}

// Só aceita o formato que o sw.js manda e só caminho do próprio app ("/..."),
// nunca endereço externo nem "//outro-site".
export function lerMensagemAlerta(data: unknown): AlertaCorretivaMsg | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.tipo !== 'corretiva_urgente') return null;
  const titulo = typeof d.titulo === 'string' && d.titulo.trim() ? d.titulo.trim().slice(0, 200) : 'Corretiva urgente';
  const corpo = typeof d.corpo === 'string' ? d.corpo.slice(0, 600) : '';
  const url = typeof d.url === 'string' && d.url.startsWith('/') && !d.url.startsWith('//') && !d.url.includes('\\') ? d.url : '/';
  const tag = typeof d.tag === 'string' && d.tag ? d.tag.slice(0, 120) : 'corretiva';
  return { titulo, corpo, url, tag };
}

// Fila de alertas na tela: a OS repetida substitui a anterior (vai para o fim,
// como a mais recente); o que a pessoa já dispensou não volta sozinho.
export function adicionarAlerta(fila: AlertaCorretivaMsg[], novo: AlertaCorretivaMsg): AlertaCorretivaMsg[] {
  return [...fila.filter((a) => a.tag !== novo.tag), novo];
}

// Ritmo do alarme: dois bipes curtos (agudo e mais agudo ainda) a cada 1,5 s.
export const INTERVALO_ALARME_MS = 1500;
export const BIPES: { frequencia: number; inicioS: number; duracaoS: number }[] = [
  { frequencia: 880, inicioS: 0, duracaoS: 0.25 },
  { frequencia: 1175, inicioS: 0.35, duracaoS: 0.25 },
];
export const VIBRACAO_ALARME = [800, 300, 800, 300, 800];
