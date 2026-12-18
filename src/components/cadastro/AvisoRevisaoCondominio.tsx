'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { Condominio, UserRole } from '@/lib/db';
import { isEscritorio } from '@/lib/roles';
import { acharParecidos, type Parecido } from '@/lib/cadastro-tecnico';

// Faixa na página do condomínio cadastrado às pressas pelo técnico. Gestor e
// secretária completam/corrigem os dados e tocam "Revisado" (limpa a marca);
// os outros só veem que está aguardando revisão.
export function AvisoRevisaoCondominio({
  condominio,
  role,
  onRevisado,
}: {
  condominio: Pick<Condominio, 'id' | 'nome' | 'endereco' | 'bairro' | 'pendente_revisao' | 'cadastrado_por'>;
  role: UserRole;
  onRevisado: (c: Condominio) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  // 18/12: na revisão, mostra ao escritório se o cadastro do técnico parece
  // repetido de um que já existia (para apagar o novo e usar o antigo).
  const [repetidos, setRepetidos] = useState<Parecido[]>([]);
  const pendente = !!condominio.pendente_revisao;
  const escritorio = isEscritorio(role);
  useEffect(() => {
    if (!pendente || !escritorio) return;
    let vivo = true;
    fetch('/api/condominios', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { condominios?: Condominio[] } | null) => {
        if (!vivo || !d?.condominios) return;
        const outros = d.condominios.filter((c) => c.id !== condominio.id);
        setRepetidos(acharParecidos({ nome: condominio.nome, endereco: condominio.endereco, bairro: condominio.bairro }, outros, 3));
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [pendente, escritorio, condominio.id, condominio.nome, condominio.endereco, condominio.bairro]);
  if (!pendente) return null;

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
      {escritorio && repetidos.length > 0 && (
        <div className="rounded-md border border-amx-red/40 bg-amx-red/10 px-3 py-2 flex flex-col gap-1">
          <p className="text-xs font-semibold text-amx-red-hover">Pode ser repetido de um condomínio que já existe:</p>
          <ul className="flex flex-col gap-1">
            {repetidos.map((p) => (
              <li key={p.id} className="text-xs">
                <Link href={`/condominios/${p.id}`} className="font-semibold text-white underline break-words">
                  {p.nome}
                </Link>
                <span className="text-amx-muted"> · {[p.endereco, p.motivo].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-amx-muted">Se for o mesmo, apague este cadastro novo (Apagar condomínio, no fim da página). Atenção: apagar leva junto as OS abertas nele; se tiver OS, finalize ou reabra no condomínio antigo antes.</p>
        </div>
      )}
      {escritorio ? (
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
