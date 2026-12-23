'use client';

import { useEffect, useState } from 'react';
import { horaCurta, prepararModoSemSinal, type PreparoSemSinal } from '@/lib/offline-cache';

// Só para quem vai a campo (técnico e gestor no celular): com sinal, guarda no aparelho todas as OS abertas e mostra
// se já dá para descer para a casa de bombas sem rede.
export function ProntoSemSinal() {
  const [preparo, setPreparo] = useState<PreparoSemSinal | null>(null);

  useEffect(() => {
    let vivo = true;
    const preparar = () =>
      void prepararModoSemSinal().then((r) => {
        if (vivo) setPreparo(r);
      });
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') preparar();
    };
    preparar();
    window.addEventListener('online', preparar);
    document.addEventListener('visibilitychange', aoVoltar);
    const t = window.setInterval(preparar, 60_000);
    return () => {
      vivo = false;
      window.removeEventListener('online', preparar);
      document.removeEventListener('visibilitychange', aoVoltar);
      window.clearInterval(t);
    };
  }, []);

  if (!preparo) return null;
  const completo = preparo.guardadas === preparo.total;
  return (
    <p className={`px-4 py-1.5 text-xs font-semibold ${completo ? 'text-amx-muted' : 'text-amx-amber'}`}>
      {completo
        ? `Pronto para usar sem sinal: ${preparo.total} OS guardadas às ${horaCurta(preparo.em)}.`
        : `Só ${preparo.guardadas} de ${preparo.total} OS guardadas para usar sem sinal. Fique com o app aberto onde há sinal.`}
    </p>
  );
}
