'use client';

import { useEffect } from 'react';
import { reportarErroTela } from '@/lib/reportar-erro';

// Pega o que escapa de qualquer tela: erro de script e promessa rejeitada sem
// tratamento. (Erro de renderização React cai em src/app/error.tsx.) Não
// desenha nada.
export function CapturaErros() {
  useEffect(() => {
    const aoErrar = (ev: ErrorEvent) => {
      const erro = ev.error;
      reportarErroTela({
        mensagem: erro instanceof Error ? erro.message : ev.message,
        detalhe: erro instanceof Error ? erro.stack : undefined,
      });
    };
    const aoRejeitar = (ev: PromiseRejectionEvent) => {
      const motivo = ev.reason;
      reportarErroTela({
        mensagem: motivo instanceof Error ? motivo.message : typeof motivo === 'string' ? motivo : 'Promessa rejeitada sem tratamento',
        detalhe: motivo instanceof Error ? motivo.stack : undefined,
      });
    };
    window.addEventListener('error', aoErrar);
    window.addEventListener('unhandledrejection', aoRejeitar);
    return () => {
      window.removeEventListener('error', aoErrar);
      window.removeEventListener('unhandledrejection', aoRejeitar);
    };
  }, []);
  return null;
}
