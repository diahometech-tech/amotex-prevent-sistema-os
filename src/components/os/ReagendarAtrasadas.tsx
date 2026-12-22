'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ModalHeader } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Form';
import { formatarDataCurta, hojeISO } from '@/lib/os-agenda';
import { mesesDestino } from '@/lib/reagendar-atrasadas';

interface Item {
  os_id: string;
  de: string;
  para?: string;
  acao: 'mover' | 'cancelar';
  acimaDaMeta?: boolean;
  condominio_nome: string;
  tecnico_nome: string;
}

const NOME_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (mes: string) => `${NOME_MES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

// "Reagendar atrasadas": preventivas abertas de um mês que já acabou mudam
// para o mês escolhido, sem apagar e planejar de novo. Prévia primeiro (nada
// gravado); o servidor recalcula ao aplicar. Regra em src/lib/reagendar-atrasadas.ts.
export function ReagendarAtrasadas({ onClose, onAplicado }: { onClose: () => void; onAplicado: () => void }) {
  const meses = mesesDestino(hojeISO());
  const [mes, setMes] = useState(meses[1]);
  const [previa, setPrevia] = useState<{ meta: number; iniciadas: number; itens: Item[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feito, setFeito] = useState<string | null>(null);
  // A tela de Rotas recria `onAplicado` a cada render: guardado em ref para a
  // prévia não recarregar em laço.
  const aplicadoRef = useRef(onAplicado);
  useEffect(() => {
    aplicadoRef.current = onAplicado;
  }, [onAplicado]);

  const chamar = useCallback(async (confirmar: boolean, mesEscolhido: string) => {
    setBusy(true);
    setError('');
    if (!confirmar) setPrevia(null);
    try {
      const res = await fetch('/api/os/preventivas/reagendar-atrasadas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mes: mesEscolhido, confirmar }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Falha ao reagendar.');
      } else if (confirmar) {
        const partes = [
          data.movidas ? `${data.movidas} preventiva${data.movidas !== 1 ? 's' : ''} reagendada${data.movidas !== 1 ? 's' : ''}` : '',
          data.canceladas ? `${data.canceladas} cancelada${data.canceladas !== 1 ? 's' : ''} por já ter preventiva no mês` : '',
        ].filter(Boolean);
        setFeito(partes.length ? `${partes.join(' e ')}.` : 'Nada a mudar.');
        aplicadoRef.current();
      } else {
        setPrevia(data);
      }
    } catch {
      setError('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    // A prévia só lê, não grava. O setState acontece depois do await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void chamar(false, mes);
  }, [mes, chamar]);

  const mover = previa?.itens.filter((i) => i.acao === 'mover') ?? [];
  const cancelar = previa?.itens.filter((i) => i.acao === 'cancelar') ?? [];

  return (
    <>
      <ModalHeader
        title="Reagendar preventivas atrasadas"
        subtitle="Preventivas abertas de meses que já acabaram mudam de data. As feitas e as iniciadas ficam como estão"
        onClose={onClose}
      />
      <div className="p-5 flex flex-col gap-4">
        {feito ? (
          <>
            <p className="text-sm font-semibold text-amx-green">{feito}</p>
            <div className="flex justify-end">
              <Button onClick={onClose}>Fechar</Button>
            </div>
          </>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-xs text-amx-muted">
              Mover para
              <Select value={mes} onChange={(e) => setMes(e.target.value)} disabled={busy}>
                {meses.map((m) => (
                  <option key={m} value={m}>{nomeMes(m)}</option>
                ))}
              </Select>
            </label>

            {!previa && !error && (
              <div className="flex justify-center py-6">
                <Spinner className="h-5 w-5" />
              </div>
            )}
            {previa && (
              <>
                <p className="text-sm text-white">
                  {previa.itens.length === 0 ? (
                    'Nenhuma preventiva atrasada de mês anterior.'
                  ) : (
                    <>
                      <b>{mover.length}</b> preventiva{mover.length !== 1 ? 's' : ''} muda{mover.length !== 1 ? 'm' : ''} para {nomeMes(mes)}, mesmo técnico,
                      até {previa.meta} por técnico por dia.
                      {cancelar.length > 0 && (
                        <> <b>{cancelar.length}</b> {cancelar.length !== 1 ? 'são canceladas' : 'é cancelada'} porque o condomínio já tem preventiva nesse mês (ficam no histórico).</>
                      )}
                    </>
                  )}
                </p>
                {previa.iniciadas > 0 && (
                  <p className="text-xs text-amx-muted">
                    {previa.iniciadas} preventiva{previa.iniciadas !== 1 ? 's' : ''} atrasada{previa.iniciadas !== 1 ? 's' : ''} já {previa.iniciadas !== 1 ? 'foram iniciadas' : 'foi iniciada'} pelo técnico e não muda{previa.iniciadas !== 1 ? 'm' : ''}.
                  </p>
                )}
                {mover.some((i) => i.acimaDaMeta) && (
                  <p className="text-xs text-amx-muted">Marcadas com *: não couberam na meta e ficam no último dia útil do mês.</p>
                )}
                {previa.itens.length > 0 && (
                  <div className="overflow-x-auto border border-amx-line rounded-lg max-h-72">
                    <table className="w-full text-xs">
                      <thead className="bg-amx-panel-2 text-amx-muted sticky top-0">
                        <tr>
                          <th className="text-left px-2 py-1.5">Condomínio</th>
                          <th className="text-left px-2 py-1.5">Técnico</th>
                          <th className="text-left px-2 py-1.5">Era</th>
                          <th className="text-left px-2 py-1.5">Fica</th>
                        </tr>
                      </thead>
                      <tbody>
                        {previa.itens.map((i) => (
                          <tr key={i.os_id} className="border-t border-amx-line text-white">
                            <td className="px-2 py-1.5 font-semibold">{i.condominio_nome}</td>
                            <td className="px-2 py-1.5">{i.tecnico_nome}</td>
                            <td className="px-2 py-1.5 text-amx-muted whitespace-nowrap">{formatarDataCurta(i.de)}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              {i.acao === 'mover' ? `${formatarDataCurta(i.para!)}${i.acimaDaMeta ? ' *' : ''}` : <span className="text-amx-amber">Cancelada</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {error && <p className="text-xs font-semibold text-amx-red-hover">{error}</p>}
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="button" onClick={() => chamar(true, mes)} disabled={busy || !previa || previa.itens.length === 0}>
                {busy && previa ? 'Aplicando...' : 'Aplicar'}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
