'use client';

import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { Condominio, UserRole } from '@/lib/db';
import { camposFaltando } from '@/lib/cadastro-incompleto';
import { isEscritorio } from '@/lib/roles';

// Faixa na página do condomínio quando falta algum dado do cadastro (17/12).
// Só gestor e secretária veem: são eles que completam.
export function AvisoCadastroIncompleto({
  condominio,
  role,
  onCompletar,
}: {
  condominio: Condominio;
  role: UserRole;
  onCompletar?: () => void;
}) {
  if (!isEscritorio(role)) return null;
  const faltando = camposFaltando(condominio);
  if (faltando.length === 0) return null;

  return (
    <div className="mb-6 rounded-lg border border-amx-amber/40 bg-amx-amber/10 p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="warning">Faltam dados</Badge>
        <span className="text-xs text-amx-amber font-semibold">
          {faltando.length === 1 ? 'Falta 1 dado no cadastro.' : `Faltam ${faltando.length} dados no cadastro.`}
        </span>
      </div>
      <p className="text-xs text-amx-muted">{faltando.join(' · ')}</p>
      {onCompletar && (
        <div>
          <Button size="sm" className="min-h-[44px]" onClick={onCompletar}>
            Completar cadastro
          </Button>
        </div>
      )}
    </div>
  );
}
