'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { Condominio, UserRole } from '@/lib/db';
import { isEscritorio } from '@/lib/roles';

// Faixa na página do condomínio cadastrado às pressas pelo técnico. Gestor e
// secretária completam/corrigem os dados e tocam "Revisado" (limpa a marca);
// os outros só veem que está aguardando revisão.
export function AvisoRevisaoCondominio({
  condominio,
  role,
  onRevisado,
}: {
  condominio: Pick<Condominio, 'id' | 'pendente_revisao' | 'cadastrado_por'>;
  role: UserRole;
  onRevisado: (c: Condominio) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  if (!condominio.pendente_revisao) return null;

  const revisar = async () => {
    setBusy(true);
    setErro('');
    try {
      const res = await fetch(`/api/condominios/${condominio.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisado: true }),
      });
      const dados = await res.json().catch(() => ({}));
      if (res.ok && dados.condominio) onRevisado(dados.condominio as Condominio);
      else setErro(dados.error || 'Não foi possível marcar como revisado.');
    } catch {
      setErro('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 rounded-lg border border-amx-amber/40 bg-amx-amber/10 p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="warning">Novo — revisar</Badge>
        <span className="text-xs text-amx-amber font-semibold">
          Cadastro rápido{condominio.cadastrado_por ? ` feito por ${condominio.cadastrado_por}` : ''}.
        </span>
      </div>
      {isEscritorio(role) ? (
        <>
          <p className="text-xs text-amx-muted">
            Confira o endereço e a localização, complete CNPJ, contrato e contatos e, quando estiver certo, toque em Revisado. Enquanto estiver pendente, não entra na carteira, nas cobranças nem no planejamento de preventivas.
          </p>
          <div>
            <Button size="sm" className="min-h-[44px]" onClick={revisar} disabled={busy}>
              {busy ? 'Salvando...' : 'Revisado'}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-amx-muted">Aguardando o escritório revisar. Você já pode abrir OS neste condomínio.</p>
      )}
      {erro && <p className="text-xs font-semibold text-amx-red-hover">{erro}</p>}
    </div>
  );
}
