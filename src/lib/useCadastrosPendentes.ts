'use client';

import { useMemo } from 'react';
import { cadastrosDaFila } from './cadastros-da-fila';
import { useFilaEnvio } from './useFilaEnvio';

/** OS, condomínios, contatos e equipamentos cadastrados sem sinal que ainda não subiram. */
export function useCadastrosPendentes() {
  const fila = useFilaEnvio();
  return useMemo(() => {
    const c = cadastrosDaFila(fila);
    return { ...c, ids: new Set([...c.oss, ...c.condominios, ...c.contatos, ...c.equipamentos].map((x) => x.id)) };
  }, [fila]);
}
