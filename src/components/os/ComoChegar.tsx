'use client';

// "Como chegar": dica em texto livre sobre o acesso ao condomínio (entrada pela
// rua de trás, portão cinza, o Waze leva para a portaria errada...). Fica em
// destaque junto do endereço e dos botões de mapa. Quem vai ao local (técnico)
// e o escritório podem corrigir; o servidor só aceita este campo do técnico.
import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Form';
import { COMO_CHEGAR_MAX } from '@/lib/financeiro/cadastro';

export function ComoChegar({
  condominioId,
  texto,
  podeEditar,
  onSalvo,
}: {
  condominioId: string;
  texto?: string | null;
  podeEditar: boolean;
  onSalvo: (novo: string | undefined) => void;
}) {
  const [editando, setEditando] = useState(false);
  const [rascunho, setRascunho] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const atual = (texto ?? '').trim();

  if (!atual && !podeEditar) return null;

  const abrir = () => {
    setRascunho(atual);
    setErro('');
    setEditando(true);
  };

  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      const res = await fetch(`/api/condominios/${condominioId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ como_chegar: rascunho.trim() }),
      });
      const data: { condominio?: { como_chegar?: string | null }; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(data.error || 'Não foi possível salvar. Tente de novo.');
        return;
      }
      onSalvo(rascunho.trim() || undefined);
      setEditando(false);
    } catch {
      setErro('Sem conexão. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  if (editando) {
    return (
      <div className="rounded-lg border border-amx-amber/50 bg-amx-amber/10 px-3 py-2.5 flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
        <label htmlFor={`como-chegar-${condominioId}`} className="font-heading text-[11px] font-semibold tracking-wider text-amx-amber">
          COMO CHEGAR
        </label>
        <Textarea
          id={`como-chegar-${condominioId}`}
          rows={3}
          maxLength={COMO_CHEGAR_MAX}
          value={rascunho}
          onChange={(e) => setRascunho(e.target.value)}
          placeholder="ex.: entrada pela rua de trás, portão cinza. O Waze leva para a portaria errada."
          disabled={salvando}
        />
        <span className="text-[11px] text-amx-muted">
          {rascunho.length}/{COMO_CHEGAR_MAX}
        </span>
        {erro && (
          <p className="text-xs font-semibold text-amx-red-hover" role="alert">
            {erro}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={salvar} disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar'}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setEditando(false)} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-amx-amber/50 bg-amx-amber/10 px-3 py-2.5 flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-amber">COMO CHEGAR</p>
        {podeEditar && (
          <Button type="button" size="sm" variant="secondary" onClick={abrir}>
            {atual ? 'Editar' : 'Adicionar'}
          </Button>
        )}
      </div>
      {atual ? (
        <p className="text-sm text-white whitespace-pre-line break-words select-text">{atual}</p>
      ) : (
        <p className="text-[13px] text-amx-muted">Ninguém escreveu dica de acesso ainda. Se o GPS leva ao lugar errado, avise aqui.</p>
      )}
    </div>
  );
}
