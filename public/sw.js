// Service worker do app Amotex Prevent: (1) aviso (push) e toque na
// notificação; (2) abrir o app e ver a OS SEM SINAL (casa de bombas, subsolo).
//
// REGRA DO CACHE (por que isto NÃO repete o bug antigo de "versão velha depois
// do deploy"): quando a rede responde, a resposta da rede SEMPRE vence; o cache
// só é lido quando a rede falha (ou passa de alguns segundos sem responder).
//  - Páginas (navegação): rede primeiro; guarda uma cópia; sem rede, serve a
//    cópia daquela página (ou a tela inicial/rota do dia).
//  - /_next/static/*: cache primeiro, porque o nome do arquivo tem hash e o
//    conteúdo nunca muda — não existe "versão velha" de um arquivo com hash.
//  - GET de dados da OS (lista, detalhe, equipamentos, quem sou eu): rede
//    primeiro, cópia só sem rede, com o cabeçalho X-Offline-Cache: 1 e a hora em
//    que foi guardada (X-Offline-Salvo-Em) — a tela avisa "mostrando dados salvos".
//    SÓ para quem vai a campo (papel lido de /api/auth/me): o técnico, e o gestor
//    quando usa o celular (a página avisa com o cabeçalho X-Amx-Campo). Do gestor
//    não ficam guardados contrato, valor, CNPJ nem login de usuários. Secretária e
//    síndico: nada fica guardado.
//  - POST/PATCH/DELETE nunca passam por aqui: sem rede falham e a página os põe
//    na fila (src/lib/fila-envio.ts).
// `cache: 'no-store'` do fetch da página só desliga o cache HTTP do navegador;
// o service worker intercepta do mesmo jeito (por isso vale a regra acima).
// Logout ou troca de usuário apagam os dados guardados (mensagem 'limpar').
// Versão nova do sw.js apaga os caches da versão antiga no `activate`.

const VERSAO = 'v1';
const C_ESTATICO = 'amx-estatico-' + VERSAO;
const C_PAGINAS = 'amx-paginas-' + VERSAO;
const C_API = 'amx-api-' + VERSAO;
const C_META = 'amx-meta-' + VERSAO;
const META_URL = '/__amx_meta';
const ESPERA_REDE_MS = 4000;
const MAX_ESTATICOS = 400;
const PAGINAS_BASE = ['/', '/rotas', '/condominios', '/condominios/ver'];
// Mesmos campos de CAMPOS_CONTRATO (src/lib/auth.ts), mais os de usuário.
const CAMPOS_NAO_GUARDAR = new Set([
  'cnpj', 'razao_social', 'emails_cobranca', 'valor_mensal_centavos', 'dia_vencimento',
  'contrato_inicio', 'reajuste_indice', 'reajuste_percentual_fixo', 'responsavel_email',
  'observacoes', 'desativado_em', 'login', 'telegram_chat_id',
]);

const vaiACampo = (meta) => !!meta && (meta.role === 'tecnico' || (meta.role === 'admin' && meta.campo === true));

async function semDadosDoEscritorio(resposta) {
  const texto = await resposta.clone().text();
  const limpo = JSON.stringify(JSON.parse(texto, (k, v) => (CAMPOS_NAO_GUARDAR.has(k) ? undefined : v)));
  return new Response(limpo, { status: resposta.status, headers: { 'Content-Type': 'application/json' } });
}

self.addEventListener('install', (event) => {
  // Guarda as telas principais (melhor esforço; falha de rede não impede instalar).
  event.waitUntil(
    aquecerPaginas(PAGINAS_BASE).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const manter = [C_ESTATICO, C_PAGINAS, C_API, C_META];
      for (const nome of await caches.keys()) {
        if (nome.startsWith('amx-') && !manter.includes(nome)) await caches.delete(nome);
      }
      await self.clients.claim();
    })()
  );
});

function comEspera(promessa, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('demorou')), ms);
    promessa.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

async function papelAtual() {
  try {
    const c = await caches.open(C_META);
    const r = await c.match(META_URL);
    return r ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

async function limparDados() {
  await caches.delete(C_API);
  await caches.delete(C_PAGINAS);
  await caches.delete(C_META);
}

// Guarda quem está logado. Usuário diferente do anterior: apaga o que era do outro.
async function registrarUsuario(resposta, emCampo) {
  try {
    const dados = await resposta.clone().json();
    const u = dados && dados.user;
    if (!u) return;
    const antes = await papelAtual();
    if (antes && antes.id !== u.id) await limparDados();
    const meta = await caches.open(C_META);
    const novo = { id: u.id, role: u.role, campo: emCampo || (!!antes && antes.id === u.id && antes.campo === true) };
    await meta.put(META_URL, new Response(JSON.stringify(novo)));
    if (!vaiACampo(novo)) await caches.delete(C_API);
  } catch (e) {
    // sem JSON: ignora
  }
}

function comMarca(resposta) {
  const h = new Headers(resposta.headers);
  h.set('X-Offline-Salvo-Em', new Date().toISOString());
  return new Response(resposta.clone().body, { status: resposta.status, statusText: resposta.statusText, headers: h });
}

function doCache(resposta) {
  const h = new Headers(resposta.headers);
  h.set('X-Offline-Cache', '1');
  return new Response(resposta.body, { status: resposta.status, statusText: resposta.statusText, headers: h });
}

// O que de /api pode ficar guardado: só leituras do fluxo da OS.
function apiGuardavel(caminho) {
  return (
    caminho === '/api/os' ||
    caminho === '/api/auth/me' ||
    caminho === '/api/condominios' ||
    caminho === '/api/users' ||
    /^\/api\/os\/[^/]+$/.test(caminho) ||
    (/^\/api\/condominios\/[^/]+$/.test(caminho) && caminho !== '/api/condominios/exportar') ||
    /^\/api\/condominios\/[^/]+\/equipamentos$/.test(caminho)
  );
}

async function aquecerPaginas(urls) {
  const cache = await caches.open(C_PAGINAS);
  for (const url of urls) {
    try {
      const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok || r.redirected) continue;
      await cache.put(url, r.clone());
      // As telas só funcionam sem rede se os arquivos delas também estiverem guardados.
      const html = await r.text();
      const achados = html.match(/\/_next\/static\/[^"'\s\\)<>]+\.(?:js|css)/g) || [];
      const estaticos = await caches.open(C_ESTATICO);
      for (const a of new Set(achados)) {
        if (await estaticos.match(a)) continue;
        try {
          const ar = await fetch(a);
          if (ar.ok) await estaticos.put(a, ar);
        } catch (e) { /* segue */ }
      }
    } catch (e) { /* sem rede: segue */ }
  }
}

async function enxugarEstaticos(cache) {
  const chaves = await cache.keys();
  if (chaves.length > MAX_ESTATICOS) {
    for (const k of chaves.slice(0, chaves.length - MAX_ESTATICOS)) await cache.delete(k);
  }
}

async function paginaDeReserva(url) {
  const cache = await caches.open(C_PAGINAS);
  const exata = (await cache.match(url.pathname + url.search)) || (await cache.match(url.pathname, { ignoreSearch: true }));
  if (exata) return exata;
  // Condomínio nunca aberto neste aparelho: a tela genérica lê o id do endereço.
  const m = url.pathname.match(/^\/condominios\/([0-9a-f-]{36})$/);
  if (m && (await cache.match('/condominios/ver'))) {
    const novo = url.searchParams.get('novo') === '1' ? '&novo=1' : '';
    return Response.redirect(`/condominios/ver?id=${m[1]}${novo}`, 302);
  }
  return (
    (await cache.match('/')) ||
    (await cache.match('/rotas'))
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const caminho = url.pathname;

  // Navegação: rede primeiro (4 s), cópia só se a rede falhar.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const rede = fetch(req);
        try {
          const r = await comEspera(rede, ESPERA_REDE_MS);
          if (r.ok && r.type === 'basic' && !r.redirected) {
            event.waitUntil(caches.open(C_PAGINAS).then((c) => c.put(url.pathname + url.search, r.clone())));
          }
          return r;
        } catch (e) {
          const guardada = await paginaDeReserva(url);
          if (guardada) {
            // Rede lenta (não caída): se ela responder depois, guarda para a próxima.
            event.waitUntil(
              rede.then((r) => (r.ok && !r.redirected ? caches.open(C_PAGINAS).then((c) => c.put(url.pathname + url.search, r)) : null)).catch(() => {})
            );
            return guardada;
          }
          return rede;
        }
      })()
    );
    return;
  }

  // Arquivos com hash: cache primeiro.
  if (caminho.startsWith('/_next/static/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(C_ESTATICO);
        const achou = await cache.match(req);
        if (achou) return achou;
        const r = await fetch(req);
        if (r.ok) {
          event.waitUntil(cache.put(req, r.clone()).then(() => enxugarEstaticos(cache)));
        }
        return r;
      })()
    );
    return;
  }

  // Imagens/ícones do próprio app: rede primeiro, cópia sem rede.
  if (caminho.startsWith('/_next/image') || caminho.startsWith('/brand/') || /^\/(icon|apple-touch-icon)/.test(caminho)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(C_ESTATICO);
        try {
          const r = await comEspera(fetch(req), ESPERA_REDE_MS);
          if (r.ok) event.waitUntil(cache.put(req, r.clone()));
          return r;
        } catch (e) {
          return (await cache.match(req)) || Response.error();
        }
      })()
    );
    return;
  }

  // Dados da OS: rede primeiro, cópia (só de quem vai a campo) sem rede.
  if (caminho.startsWith('/api/') && apiGuardavel(caminho)) {
    event.respondWith(
      (async () => {
        const rede = fetch(req);
        const guardar = async (r) => {
          if (!r.ok) return;
          if (caminho === '/api/auth/me') await registrarUsuario(r, req.headers.get('X-Amx-Campo') === '1');
          const meta = await papelAtual();
          if (!vaiACampo(meta)) return;
          const cache = await caches.open(C_API);
          await cache.put(url.pathname + url.search, comMarca(meta.role === 'tecnico' || caminho === '/api/auth/me' ? r : await semDadosDoEscritorio(r)));
        };
        try {
          const r = await comEspera(rede, ESPERA_REDE_MS + 1500);
          const gravacao = guardar(r.clone()).catch(() => {});
          // Quem é a pessoa precisa estar registrado ANTES dos próximos pedidos,
          // senão as OS pedidas em seguida não são guardadas.
          if (caminho === '/api/auth/me') await gravacao;
          else event.waitUntil(gravacao);
          return r;
        } catch (e) {
          const cache = await caches.open(C_API);
          const guardada = await cache.match(url.pathname + url.search);
          if (guardada) {
            // Rede lenta que responde depois: atualiza a cópia.
            event.waitUntil(rede.then((r) => guardar(r.clone())).catch(() => {}));
            return doCache(guardada);
          }
          return rede;
        }
      })()
    );
  }
});

// Mensagens da página: apagar dados guardados (logout) e guardar telas.
self.addEventListener('message', (event) => {
  const d = event.data || {};
  if (d.tipo === 'limpar') {
    event.waitUntil(
      limparDados().then(() => {
        if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: true });
      })
    );
  } else if (d.tipo === 'aquecer' && Array.isArray(d.urls)) {
    event.waitUntil(aquecerPaginas(d.urls.filter((u) => typeof u === 'string' && u.startsWith('/'))));
  }
});

// Aviso de corretiva (dados.urgente): fica na tela até a pessoa tocar, vibra
// forte e repete o alerta a cada nova notificação da mesma OS. O navegador NÃO
// toca com o celular no silencioso nem faz o aparelho "tocar como ligação":
// por isso o app também mostra a tela vermelha com som quando está aberto.
const VIBRACAO_URGENTE = [800, 300, 800, 300, 800, 300, 1500];

self.addEventListener('push', (event) => {
  let dados = {};
  try {
    if (event.data) dados = event.data.json();
  } catch (e) {
    dados = { corpo: event.data ? event.data.text() : '' };
  }
  const titulo = dados.titulo || 'Amotex Prevent';
  const urgente = dados.urgente === true;
  const opcoes = urgente
    ? {
        body: dados.corpo || '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        // renotify exige tag: sem ela o navegador recusa a notificação.
        tag: dados.tag || 'corretiva',
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: VIBRACAO_URGENTE,
        actions: [{ action: 'abrir', title: 'Abrir OS' }],
        data: { url: dados.url || '/', urgente: true },
      }
    : {
        body: dados.corpo || '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: dados.tag || undefined,
        renotify: !!dados.tag,
        data: { url: dados.url || '/' },
      };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(titulo, opcoes);
      if (!urgente) return;
      // Com o app aberto, a página mostra o alerta em tela cheia com som.
      const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const janela of janelas) {
        janela.postMessage({
          tipo: 'corretiva_urgente',
          titulo,
          corpo: dados.corpo || '',
          url: dados.url || '/',
          tag: opcoes.tag,
        });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const alvo = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  event.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const janela of janelas) {
        if (new URL(janela.url).origin !== alvo.origin) continue;
        // Com o app aberto: leva essa janela para a OS e traz para frente.
        if ('navigate' in janela) {
          try {
            await janela.navigate(alvo.href);
          } catch (e) {
            // sem permissão para navegar: só foca
          }
        }
        if ('focus' in janela) return janela.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(alvo.href);
    })()
  );
});
