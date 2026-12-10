// Service worker do app Amotex Prevent: SÓ trata aviso (push) e o toque na
// notificação. NÃO guarda página, script nem resposta de API em cache: um
// service worker com cache já serviu versão velha depois de deploy neste
// sistema. O `fetch` abaixo existe só porque alguns navegadores exigem um
// ouvinte para oferecer "Instalar o app"; ele não responde nada, então toda
// requisição segue direto para a rede, como se o service worker não existisse.
// Não mexe na fila offline de foto/assinatura (src/lib/fila-envio.ts): ela
// roda na página, com IndexedDB.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {});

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
