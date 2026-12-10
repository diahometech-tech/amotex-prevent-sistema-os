'use client';

// Tela vermelha de corretiva urgente, com o app aberto. O bipe é gerado na hora
// (WebAudio, sem arquivo de áudio) e repete até a pessoa tocar em "Ver OS" ou
// "Ciente". Limites do navegador: não toca com o celular no silencioso e o
// som pode ficar bloqueado até o primeiro toque na tela (política de
// autoplay) — nesse caso o alerta continua visível e vibrando, sem erro.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import {
  adicionarAlerta,
  BIPES,
  INTERVALO_ALARME_MS,
  lerMensagemAlerta,
  VIBRACAO_ALARME,
  type AlertaCorretivaMsg,
} from '@/lib/alerta-corretiva';

type ContextoAudio = AudioContext;

function criarContexto(): ContextoAudio | null {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
}

function tocarBipes(ctx: ContextoAudio) {
  try {
    const base = ctx.currentTime;
    for (const b of BIPES) {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = b.frequencia;
      const ini = base + b.inicioS;
      ganho.gain.setValueAtTime(0.0001, ini);
      ganho.gain.exponentialRampToValueAtTime(0.35, ini + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, ini + b.duracaoS);
      osc.connect(ganho).connect(ctx.destination);
      osc.start(ini);
      osc.stop(ini + b.duracaoS + 0.05);
    }
  } catch {
    // sem som: o alerta continua na tela
  }
}

function vibrar() {
  try {
    navigator.vibrate?.(VIBRACAO_ALARME);
  } catch {
    // vibração é um extra
  }
}

// Fecha a notificação da barra do celular (a pessoa já viu o alerta aqui).
async function fecharNotificacao(tag: string) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const lista = await reg?.getNotifications({ tag });
    lista?.forEach((n) => n.close());
  } catch {
    // sem permissão ou sem service worker: nada a fechar
  }
}

export function AlertaCorretiva() {
  const [fila, setFila] = useState<AlertaCorretivaMsg[]>([]);
  const [somBloqueado, setSomBloqueado] = useState(false);
  const ctxRef = useRef<ContextoAudio | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const aoReceber = (e: MessageEvent) => {
      const alerta = lerMensagemAlerta(e.data);
      if (alerta) setFila((f) => adicionarAlerta(f, alerta));
    };
    navigator.serviceWorker.addEventListener('message', aoReceber);
    return () => navigator.serviceWorker.removeEventListener('message', aoReceber);
  }, []);

  const alerta = fila.length > 0 ? fila[fila.length - 1] : null;
  const temAlerta = alerta !== null;

  // Alarme: roda enquanto houver alerta na tela.
  useEffect(() => {
    if (!temAlerta) return;
    const ctx = ctxRef.current ?? criarContexto();
    ctxRef.current = ctx;

    const tentar = () => {
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().then(
          () => setSomBloqueado(false),
          () => setSomBloqueado(true)
        );
      }
      // Suspenso por autoplay, o bipe agendado só soa depois do resume.
      tocarBipes(ctx);
      vibrar();
    };
    tentar();
    if (ctx && ctx.state === 'suspended') setSomBloqueado(true);
    const timer = window.setInterval(tentar, INTERVALO_ALARME_MS);

    // Primeiro toque na tela libera o som, se o navegador bloqueou.
    const liberar = () => {
      ctx?.resume().then(() => setSomBloqueado(false), () => {});
    };
    window.addEventListener('pointerdown', liberar);
    window.addEventListener('keydown', liberar);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', liberar);
      window.removeEventListener('keydown', liberar);
      try {
        navigator.vibrate?.(0);
      } catch {
        // ignora
      }
    };
  }, [temAlerta]);

  // Libera o áudio quando não há mais alerta.
  useEffect(() => {
    if (temAlerta) return;
    const ctx = ctxRef.current;
    ctxRef.current = null;
    ctx?.close().catch(() => {});
  }, [temAlerta]);

  const dispensar = useCallback((a: AlertaCorretivaMsg) => {
    setFila((f) => f.filter((x) => x.tag !== a.tag));
    void fecharNotificacao(a.tag);
  }, []);

  if (!alerta) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="alerta-corretiva-titulo"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-amx-red p-5 overflow-y-auto"
    >
      <div className="w-full max-w-md flex flex-col gap-5 text-white text-center">
        <Icon name="alerta" size={56} className="mx-auto" />
        <p className="font-heading text-xs font-semibold tracking-widest">CORRETIVA URGENTE</p>
        <h2 id="alerta-corretiva-titulo" className="text-2xl font-bold break-words">
          {alerta.titulo}
        </h2>
        {alerta.corpo && <p className="text-base whitespace-pre-line break-words">{alerta.corpo}</p>}
        {fila.length > 1 && <p className="text-sm font-semibold">Há mais {fila.length - 1} chamado(s) urgente(s) esperando.</p>}
        {somBloqueado && <p className="text-xs">O som está bloqueado pelo celular. Toque em qualquer lugar da tela para ligar.</p>}
        <div className="flex flex-col gap-3">
          <a
            href={alerta.url}
            onClick={() => dispensar(alerta)}
            className="inline-flex items-center justify-center rounded-lg bg-white text-amx-red font-bold text-base px-4 py-4 min-h-[52px]"
          >
            Ver OS
          </a>
          <Button type="button" variant="secondary" onClick={() => dispensar(alerta)} className="py-4 min-h-[52px] text-base">
            Ciente
          </Button>
        </div>
      </div>
    </div>
  );
}
