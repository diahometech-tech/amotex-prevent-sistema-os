'use client';

import { useParams } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { CondominioDetalhe } from '@/components/cadastro/CondominioDetalhe';

export default function CondominioDetailPage() {
  const id = useParams()?.id as string;
  return (
    <AppShell>
      <CondominioDetalhe key={id} id={id} />
    </AppShell>
  );
}
