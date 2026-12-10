'use client';

import { useEffect, useState } from 'react';
import { useAmxUser } from '@/components/layout/AppShell';
import { podeVerPausas } from '@/lib/roles';
import type { PausaEquipeItem } from '@/lib/pausa';

// Estado de pausa de cada técnico para o escritório (gestor e secretária),
// atualizado a cada minuto. Para os outros papéis não pede nada e devolve
// lista vazia. Alimenta a faixa "Pausas" das Rotas e o "(em pausa)" ao lado
// do nome do técnico nas telas de atribuição.
export function usePausasEquipe(): PausaEquipeItem[] {
  const user = useAmxUser();
  const ver = podeVerPausas(user?.role);
  const [itens, setItens] = useState<PausaEquipeItem[]>([]);
  useEffect(() => {
    if (!ver) return;
    let vivo = true;
    const carregar = () => {
      fetch('/api/pausas', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (vivo && d?.equipe) setItens(d.equipe as PausaEquipeItem[]);
        })
        .catch(() => {});
    };
    carregar();
    const t = setInterval(carregar, 60_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [ver]);
  return ver ? itens : [];
}

/** "(em pausa)" / "(pausa estourada)" para o nome do técnico nos seletores; vazio quando não está pausado. */
export function sufixoPausa(itens: PausaEquipeItem[], tecnicoId: string): string {
  const i = itens.find((x) => x.tecnico_id === tecnicoId);
  if (!i) return '';
  if (i.estado === 'estourada') return ' (pausa estourada)';
  if (i.estado === 'em_pausa') return ' (em pausa)';
  return '';
}
