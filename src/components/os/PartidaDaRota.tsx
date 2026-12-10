'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field, Select } from '@/components/ui/Form';
import { BASE_AMOTEX } from '@/lib/rotas-regiao';
import type { PartidaResolvida, PartidaTipo } from '@/lib/rota-dia';

export interface CondominioDaLista {
  id: string;
  nome: string;
  temLocalizacao: boolean;
}

// Painel do escritório (Rotas, com um técnico escolhido): de onde a rota dele sai
// naquele dia, "Gerar rota de novo" e salvar a ordem ajustada à mão. A rota não é
// fixa: o gestor muda quando quiser. Quem grava é a página (PUT /api/rotas/dia).
export function PartidaDaRota({
  tecnicoNome,
  tituloDia,
  partidaTipo,
  partidaCondominioId,
  casaRotulo,
  temCasa,
  partida,
  condominios,
  ordemManualSalva,
  rascunho,
  onEscolherPartida,
  onGerar,
  onSalvarOrdem,
  onDescartarOrdem,
  onCasaIgualCondominio,
  onLimparCasa,
  ocupado,
  erro,
}: {
  tecnicoNome: string;
  tituloDia: string;
  partidaTipo: PartidaTipo;
  partidaCondominioId: string | null;
  casaRotulo: string;
  temCasa: boolean;
  partida: PartidaResolvida;
  condominios: CondominioDaLista[];
  ordemManualSalva: boolean;
  rascunho: boolean;
  onEscolherPartida: (tipo: PartidaTipo, condominioId?: string) => void;
  onGerar: () => void;
  onSalvarOrdem: () => void;
  onDescartarOrdem: () => void;
  onCasaIgualCondominio: (condominioId: string) => void;
  onLimparCasa: () => void;
  ocupado: boolean;
  erro: string;
}) {
  // "A partir de um condomínio" fica escolhido na tela até o gestor apontar qual.
  const [esperaCondominio, setEsperaCondominio] = useState(false);
  const [casaDe, setCasaDe] = useState('');
  const tipoNaTela: PartidaTipo = esperaCondominio ? 'condominio' : partidaTipo;
  const comLocal = condominios.filter((c) => c.temLocalizacao);

  const trocarTipo = (tipo: PartidaTipo) => {
    if (tipo === 'condominio') {
      setEsperaCondominio(true);
      if (partidaCondominioId) onEscolherPartida('condominio', partidaCondominioId);
      return;
    }
    setEsperaCondominio(false);
    onEscolherPartida(tipo);
  };

  return (
    <Card className="p-3 sm:p-4 mb-5">
      <p className="text-sm font-semibold text-white">De onde a rota de {tecnicoNome} sai {tituloDia}</p>
      <p className="text-[12px] text-amx-muted mt-0.5">A rota não é fixa: escolha o ponto de saída e, se quiser, ajuste a ordem das paradas.</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
        <Field label="Ponto de saída">
          <Select
            id="rota-partida-tipo"
            value={tipoNaTela}
            disabled={ocupado}
            onChange={(e) => trocarTipo(e.target.value as PartidaTipo)}
            className="min-h-11"
          >
            <option value="base">Base Amotex ({BASE_AMOTEX.endereco})</option>
            <option value="casa" disabled={!temCasa}>
              {temCasa ? `Casa do técnico${casaRotulo ? ` (${casaRotulo})` : ''}` : 'Casa do técnico (ainda não cadastrada)'}
            </option>
            <option value="condominio">A partir de um condomínio</option>
          </Select>
        </Field>
        {tipoNaTela === 'condominio' && (
          <Field label="Condomínio de saída" hint={comLocal.length < condominios.length ? 'Só aparecem condomínios com localização no mapa.' : undefined}>
            <Select
              id="rota-partida-condominio"
              value={partidaTipo === 'condominio' ? (partidaCondominioId ?? '') : ''}
              disabled={ocupado}
              onChange={(e) => e.target.value && onEscolherPartida('condominio', e.target.value)}
              className="min-h-11"
            >
              <option value="">Escolha o condomínio</option>
              {comLocal.map((c) => (
                <option key={c.id} value={c.id}>{c.nome}</option>
              ))}
            </Select>
          </Field>
        )}
      </div>

      <p className="text-xs font-semibold text-white mt-3">{partida.texto}</p>
      {partida.aviso && <p className="text-xs font-semibold text-amx-amber mt-1">{partida.aviso}</p>}
      {ordemManualSalva && !rascunho && (
        <p className="text-[12px] text-amx-muted mt-1">Ordem ajustada à mão. Vale até você clicar em Gerar rota de novo.</p>
      )}
      {rascunho && (
        <p className="text-[12px] font-semibold text-amx-blue-light mt-1">Você mudou a ordem. Ainda não foi salva.</p>
      )}

      <div className="flex flex-wrap gap-2 mt-3">
        <Button type="button" variant="secondary" className="min-h-11" disabled={ocupado} onClick={onGerar}>
          Gerar rota de novo
        </Button>
        {rascunho && (
          <>
            <Button type="button" className="min-h-11" disabled={ocupado} onClick={onSalvarOrdem}>
              Salvar ordem
            </Button>
            <Button type="button" variant="secondary" className="min-h-11" disabled={ocupado} onClick={onDescartarOrdem}>
              Descartar mudança
            </Button>
          </>
        )}
      </div>
      <p className="text-[11px] text-amx-muted mt-2">
        Gerar rota de novo apaga a ordem manual e recalcula por proximidade a partir do ponto de saída. O chamado urgente continua no topo.
      </p>
      {erro && <p className="text-xs font-semibold text-amx-red-hover mt-2">{erro}</p>}

      <details className="mt-3 rounded-lg border border-amx-line bg-amx-panel-2/60 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-white min-h-8 flex items-center">Casa do técnico (ponto de saída cadastrado)</summary>
        <div className="flex flex-col gap-2 mt-2">
          <p className="text-[12px] text-amx-muted">
            {temCasa
              ? `Cadastrado: casa${casaRotulo ? ` (${casaRotulo})` : ''}.`
              : `${tecnicoNome} ainda não cadastrou. Ele mesmo grava em "Meu ponto de saída", no menu do celular, ou você aponta um condomínio perto da casa dele.`}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Igual ao condomínio">
              <Select id="rota-casa-condominio" value={casaDe} onChange={(e) => setCasaDe(e.target.value)} className="min-h-11" disabled={ocupado}>
                <option value="">Escolha o condomínio</option>
                {comLocal.map((c) => (
                  <option key={c.id} value={c.id}>{c.nome}</option>
                ))}
              </Select>
            </Field>
            <Button type="button" variant="secondary" className="min-h-11" disabled={ocupado || !casaDe} onClick={() => onCasaIgualCondominio(casaDe)}>
              Usar como casa
            </Button>
            {temCasa && (
              <Button type="button" variant="secondary" className="min-h-11" disabled={ocupado} onClick={onLimparCasa}>
                Limpar casa
              </Button>
            )}
          </div>
        </div>
      </details>
    </Card>
  );
}
