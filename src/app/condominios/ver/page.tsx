'use client';

import { useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { CondominioDetalhe } from '@/components/cadastro/CondominioDetalhe';

// Mesma tela de /condominios/[id], com o id na busca (?id=). Sem sinal, o
// service worker manda para cá quem abre um condomínio nunca visitado: esta
// página é uma só e já fica guardada no aparelho.
export default function VerCondominioPage() {
  return (
    <AppShell>
      <Conteudo />
    </AppShell>
  );
}

function Conteudo() {
  const [id] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('id') ?? ''));
  return <CondominioDetalhe id={id} />;
}
