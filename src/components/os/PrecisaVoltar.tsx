'use client';

// "Precisa voltar" na finalização (retirada e reinstalação / aguardando peça).
// O técnico retira a bomba hoje, leva para a oficina e reinstala outro dia:
// marca aqui, escolhe o motivo e o equipamento, e o servidor abre sozinho a OS
// de retorno. Só o formulário; a regra de validação é lerPrecisaVoltar.
import React from 'react';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { MOTIVOS_RETORNO, type PrecisaVoltar as DadosPrecisaVoltar } from '@/lib/os-retorno';

export interface EstadoPrecisaVoltar {
  ativo: boolean;
  motivo: DadosPrecisaVoltar['motivo'] | '';
  observacao: string;
  previsao: string;
  equipamentos: string[];
}

export const PRECISA_VOLTAR_VAZIO: EstadoPrecisaVoltar = { ativo: false, motivo: '', observacao: '', previsao: '', equipamentos: [] };

/** Corpo para lerPrecisaVoltar (motivo vazio vira undefined: "Escolha o motivo"). */
export function corpoDoEstado(e: EstadoPrecisaVoltar): Record<string, unknown> {
  return {
    motivo: e.motivo || undefined,
    observacao: e.observacao,
    previsao: e.previsao || undefined,
    equipamentos: e.equipamentos,
  };
}

export function PrecisaVoltar({
  estado,
  onChange,
  equipamentos,
  erro,
  disabled,
}: {
  estado: EstadoPrecisaVoltar;
  onChange: (e: EstadoPrecisaVoltar) => void;
  /** Equipamentos da lista da OS (checklist). */
  equipamentos: { id: string; nome: string }[];
  erro?: string | null;
  disabled?: boolean;
}) {
  const alternar = (id: string) =>
    onChange({
      ...estado,
      equipamentos: estado.equipamentos.includes(id) ? estado.equipamentos.filter((e) => e !== id) : [...estado.equipamentos, id],
    });

  return (
    <div className="rounded-lg border border-amx-line bg-amx-panel-2 px-3.5 py-3 flex flex-col gap-3">
      <label className="flex items-start gap-2.5 cursor-pointer min-h-[44px]">
        <input
          type="checkbox"
          checked={estado.ativo}
          disabled={disabled}
          onChange={(e) => onChange({ ...estado, ativo: e.target.checked })}
          className="mt-0.5 h-5 w-5 shrink-0 accent-amx-red"
        />
        <span className="flex flex-col">
          <span className="text-[13px] font-semibold text-white">Precisa voltar</span>
          <span className="text-xs text-amx-muted">Retirei o equipamento ou estou aguardando peça. O sistema abre a OS de retorno sozinho.</span>
        </span>
      </label>

      {estado.ativo && (
        <div className="flex flex-col gap-3">
          <Field label="Motivo" required>
            <Select
              id="voltar-motivo"
              value={estado.motivo}
              disabled={disabled}
              onChange={(e) => onChange({ ...estado, motivo: e.target.value as EstadoPrecisaVoltar['motivo'] })}
            >
              <option value="">Escolha...</option>
              {MOTIVOS_RETORNO.map((m) => (
                <option key={m.valor} value={m.valor}>
                  {m.rotulo}
                </option>
              ))}
            </Select>
          </Field>

          {equipamentos.length > 0 && (
            <fieldset className="flex flex-col gap-1.5 min-w-0">
              <legend className="font-heading text-[11px] font-semibold text-amx-muted uppercase tracking-wider mb-1">Equipamento</legend>
              {equipamentos.map((eq) => (
                <label key={eq.id} className="flex items-center gap-2.5 min-h-[40px] cursor-pointer text-[13px] text-white">
                  <input
                    type="checkbox"
                    checked={estado.equipamentos.includes(eq.id)}
                    disabled={disabled}
                    onChange={() => alternar(eq.id)}
                    className="h-5 w-5 shrink-0 accent-amx-red"
                  />
                  <span className="min-w-0 break-words">{eq.nome}</span>
                </label>
              ))}
            </fieldset>
          )}

          <Field label="Observação" required={estado.motivo === 'outro'} hint="Ex.: bomba 2 foi para a oficina do seu João.">
            <Textarea
              rows={2}
              maxLength={500}
              value={estado.observacao}
              disabled={disabled}
              onChange={(e) => onChange({ ...estado, observacao: e.target.value })}
            />
          </Field>

          <Field label="Previsão de volta (opcional)">
            <Input
              id="voltar-previsao"
              type="date"
              value={estado.previsao}
              disabled={disabled}
              onChange={(e) => onChange({ ...estado, previsao: e.target.value })}
            />
          </Field>
          {erro && <p className="text-xs font-semibold text-amx-amber">{erro}</p>}
        </div>
      )}
    </div>
  );
}
