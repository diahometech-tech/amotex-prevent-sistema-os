// Ponte entre a página e o service worker (public/sw.js) para o modo sem sinal.
// Só no navegador.
import type { Condominio, Equipamento } from './db';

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

export interface PreparoSemSinal {
  em: string;
  total: number;
  guardadas: number;
}

/**
 * Quem trabalha sem sinal: técnico e gestor. Secretária fica no escritório: não
 * guarda dados no aparelho.
 */
export const podeSemSinal = (role?: string): boolean => role === 'tecnico' || role === 'admin';

/** Celular ou tablet. O gestor no computador do escritório não guarda nada. */
export function ehCelular(): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? '') || (/Macintosh/.test(navigator.userAgent ?? '') && navigator.maxTouchPoints > 1);
}

const INTERVALO_PREPARO_MS = 10 * 60_000;
const INTERVALO_MUITAS_OS_MS = 30 * 60_000; // gestor: a lista é a da empresa toda
const MUITAS_OS = 40;
const PEDIDOS_JUNTOS = 4;
const MAX_OS_GUARDADAS = 150;

let ultimoPreparo: PreparoSemSinal | null = null;
let preparando: Promise<PreparoSemSinal | null> | null = null;

/**
 * No primeiro acesso o service worker ainda não "assumiu" a página: o que for
 * pedido antes disso não passa por ele e não fica guardado.
 */
async function aguardarControle(ms = 15_000): Promise<boolean> {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!sw) return false;
  if (sw.controller) return true;
  return new Promise((resolve) => {
    const fim = (ok: boolean) => {
      clearTimeout(t);
      sw.removeEventListener('controllerchange', aoAssumir);
      resolve(ok);
    };
    const aoAssumir = () => fim(true);
    const t = setTimeout(() => fim(!!sw.controller), ms);
    sw.addEventListener('controllerchange', aoAssumir);
  });
}

async function preparar(): Promise<PreparoSemSinal | null> {
  if (!(await aguardarControle())) return null;
  try {
    // Sem a cópia de /api/auth/me o app nem abre sem sinal.
    const celular = ehCelular();
    const me = await fetch('/api/auth/me', { cache: 'no-store', ...(celular ? { headers: { 'X-Amx-Campo': '1' } } : {}) });
    if (!me.ok || salvoEm(me)) return null;
    const role = (await me.json()).user?.role;
    if (role !== 'tecnico' && !(role === 'admin' && celular)) return null;

    const lista = await fetch('/api/os', { cache: 'no-store' });
    if (!lista.ok || salvoEm(lista)) return null;
    const oss: { id: string; condominio_id: string; status: string; data_programada?: string }[] = (await lista.json()).oss ?? [];
    const abertas = oss
      .filter((o) => o.status !== 'finalizada' && o.status !== 'cancelada')
      .sort((a, b) => (a.data_programada ?? '').localeCompare(b.data_programada ?? ''))
      .slice(0, MAX_OS_GUARDADAS);

    const reg = await navigator.serviceWorker.getRegistration();
    reg?.active?.postMessage({ tipo: 'aquecer', urls: ['/', '/rotas', '/condominios', '/condominios/ver'] });
    // Pede ao aparelho para não apagar os dados quando faltar espaço.
    void navigator.storage?.persist?.().catch(() => {});

    const guardar = async (url: string) => {
      const r = await fetch(url, { cache: 'no-store' });
      return r.ok && !salvoEm(r);
    };
    const condominios = await fetch('/api/condominios', { cache: 'no-store' });
    await guardar('/api/users');
    let guardadas = 0;
    const equipamentos = new Set<string>();
    const espera = [...abertas];
    const trabalhar = async () => {
      for (let o = espera.shift(); o; o = espera.shift()) {
        if (await guardar(`/api/os/${o.id}`)) guardadas++;
        if (equipamentos.has(o.condominio_id)) continue;
        equipamentos.add(o.condominio_id);
        await guardar(`/api/condominios/${o.condominio_id}/equipamentos`);
        // Página do condomínio com os contatos.
        await guardar(`/api/condominios/${o.condominio_id}`);
      }
    };
    await Promise.all(Array.from({ length: PEDIDOS_JUNTOS }, trabalhar));
    // Os outros condomínios (contatos e equipamentos) vêm depois, sem segurar o "Pronto".
    if (condominios.ok && !salvoEm(condominios)) {
      const ids = (((await condominios.json()).condominios as { id: string }[] | undefined) ?? []).map((c) => c.id);
      void guardarOutrosCondominios(ids.filter((id) => !equipamentos.has(id)));
    }
    return { em: new Date().toISOString(), total: abertas.length, guardadas };
  } catch {
    return null; // perdeu o sinal: tenta de novo na próxima
  }
}

const VALIDADE_CONDOMINIO_MS = 6 * 60 * 60_000;

/** Página de cada condomínio sem OS aberta: de novo só quando a cópia passa de 6 horas. */
async function guardarOutrosCondominios(ids: string[]): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open('amx-api-v1'); // C_API de public/sw.js
    const espera = [...ids];
    const trabalhar = async () => {
      for (let id = espera.shift(); id; id = espera.shift()) {
        const url = `/api/condominios/${id}`;
        const copia = await cache.match(url);
        const em = copia ? Date.parse(salvoEm(copia) ?? '') : NaN;
        if (Date.now() - em < VALIDADE_CONDOMINIO_MS) continue;
        const r = await fetch(url, { cache: 'no-store' });
        if (salvoEm(r)) return; // perdeu o sinal
      }
    };
    await Promise.all(Array.from({ length: PEDIDOS_JUNTOS }, trabalhar));
  } catch {
    // perdeu o sinal: continua no próximo preparo
  }
}

/**
 * Com sinal, guarda no aparelho tudo o que o técnico (ou o gestor em campo) precisa para trabalhar sem
 * rede: quem ele é, a lista, TODAS as OS abertas (de qualquer data, mesmo sem
 * ter aberto cada uma) e os equipamentos. Repete no máximo a cada 10 minutos.
 * Devolve o último preparo que deu certo, ou null.
 */
export function prepararModoSemSinal(): Promise<PreparoSemSinal | null> {
  if (preparando) return preparando;
  if (typeof navigator === 'undefined' || navigator.onLine === false) return Promise.resolve(ultimoPreparo);
  const completo = ultimoPreparo && ultimoPreparo.guardadas === ultimoPreparo.total;
  const intervalo = ultimoPreparo && ultimoPreparo.total > MUITAS_OS ? INTERVALO_MUITAS_OS_MS : INTERVALO_PREPARO_MS;
  if (completo && Date.now() - Date.parse(ultimoPreparo!.em) < intervalo) return Promise.resolve(ultimoPreparo);
  preparando = preparar()
    .then((r) => (r ? (ultimoPreparo = r) : ultimoPreparo))
    .finally(() => {
      preparando = null;
    });
  return preparando;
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

/** Condomínio nunca aberto neste aparelho: sai da lista e dos equipamentos guardados. */
export async function condominioDaListaGuardada(
  id: string
): Promise<{ condominio: Condominio; equipamentos: Equipamento[]; em: string | null } | null> {
  try {
    const lista = await fetch('/api/condominios', { cache: 'no-store' });
    if (!lista.ok) return null;
    const condominio = ((await lista.json()).condominios as Condominio[] | undefined)?.find((c) => c.id === id);
    if (!condominio) return null;
    const eq = await fetch(`/api/condominios/${id}/equipamentos`, { cache: 'no-store' }).catch(() => null);
    const equipamentos = eq?.ok ? (((await eq.json()).equipamentos as Equipamento[] | undefined) ?? []) : [];
    return { condominio, equipamentos, em: salvoEm(lista) ?? new Date().toISOString() };
  } catch {
    return null;
  }
}
