// Ponte entre a página e o service worker (public/sw.js) para o modo sem sinal.
// Só no navegador.

/** Resposta vinda da cópia guardada (sem rede)? Devolve a hora em que foi guardada (ISO) ou null. */
export function salvoEm(res: Response): string | null {
  if (res.headers.get('X-Offline-Cache') !== '1') return null;
  return res.headers.get('X-Offline-Salvo-Em') || new Date(0).toISOString();
}

export function horaCurta(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function registrarServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}

/** Apaga os dados guardados (logout). Espera o service worker confirmar, até 1,5 s. */
export async function limparDadosOffline(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const alvo = reg?.active;
    if (!alvo) return;
    await new Promise<void>((resolve) => {
      const canal = new MessageChannel();
      const t = setTimeout(resolve, 1500);
      canal.port1.onmessage = () => {
        clearTimeout(t);
        resolve();
      };
      alvo.postMessage({ tipo: 'limpar' }, [canal.port2]);
    });
  } catch {
    // sem service worker: nada guardado
  }
}

let ultimaPreCarga = 0;

/**
 * Com sinal, guarda no aparelho o detalhe e os equipamentos das OS do técnico de
 * hoje e de amanhã (e atrasadas), mais as telas principais, para abrirem sem rede.
 * Em segundo plano; falha não incomoda ninguém. No máximo uma vez a cada 10 min.
 */
export async function preCarregarOS(
  oss: { id: string; condominio_id: string; tecnico_id?: string; status: string; data_programada?: string }[],
  tecnicoId: string
): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine === false) return;
  if (Date.now() - ultimaPreCarga < 10 * 60_000) return;
  ultimaPreCarga = Date.now();
  const amanha = new Date(Date.now() + 86_400_000);
  const limite = `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, '0')}-${String(amanha.getDate()).padStart(2, '0')}`;
  const alvo = oss
    .filter((o) => o.tecnico_id === tecnicoId && o.status !== 'finalizada' && o.status !== 'cancelada' && (!o.data_programada || o.data_programada <= limite))
    .slice(0, 25);
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.active?.postMessage({ tipo: 'aquecer', urls: ['/', '/rotas'] });
  } catch {
    // segue
  }
  const urls = new Set<string>();
  for (const o of alvo) {
    urls.add(`/api/os/${o.id}`);
    urls.add(`/api/condominios/${o.condominio_id}/equipamentos`);
  }
  for (const u of urls) {
    try {
      await fetch(u, { cache: 'no-store' });
    } catch {
      return; // perdeu o sinal: para
    }
  }
}

/**
 * Lista de condomínios direto da rede. Devolve null quando não deu ou quando o
 * service worker entregou a cópia guardada (internet lenta no celular do
 * técnico): nesse caso a lista pode estar sem os condomínios cadastrados depois.
 */
export async function buscarCondominiosAtualizados<T = unknown>(): Promise<T[] | null> {
  try {
    const res = await fetch('/api/condominios', { cache: 'no-store' });
    if (!res.ok || salvoEm(res)) return null;
    const data = await res.json();
    return (data.condominios ?? []) as T[];
  } catch {
    return null;
  }
}

/** Tenta de novo em segundo plano (5 s, 15 s, 30 s) até `tentar` devolver true. */
export function repetirAteAtualizar(tentar: () => Promise<boolean>): void {
  void (async () => {
    for (const espera of [5000, 15000, 30000]) {
      await new Promise((r) => setTimeout(r, espera));
      if (await tentar()) return;
    }
  })();
}
