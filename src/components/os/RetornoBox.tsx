'use client';

// Retirada e reinstalação / aguardando peça, dentro da OS:
//  - na OS original: "Retorno: OS #xxxx (aguardando peça)";
//  - na OS de retorno: "Retorno da OS #yyyy", há quanto tempo espera, a
//    previsão e as fotos da visita anterior como referência;
//  - escritório: "Pronto para reinstalar — agendar" (tira a flag e, se já
//    escolheu, grava o dia e o técnico).
import React, { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/Form';
import { formatarDataCurta, hojeISO } from '@/lib/os-agenda';
import { ROTULO_AGUARDANDO, estaAguardando, previsaoVencida, tempoAguardando } from '@/lib/os-retorno';
import type { Foto, OS } from '@/lib/db';
import type { VinculosOS } from '@/lib/os-vinculos';

const curto = (id: string) => `#${id.slice(0, 6).toUpperCase()}`;

function Ligacao({ id, podeLinkar, children }: { id: string; podeLinkar: boolean; children: React.ReactNode }) {
  return podeLinkar ? (
    <a href={`/?os=${id}`} className="font-semibold text-amx-blue-light hover:text-white transition-colors underline-offset-2 hover:underline">
      {children}
    </a>
  ) : (
    <span className="font-semibold text-white">{children}</span>
  );
}

export function RetornoBox({
  os,
  vinculos,
  fotosOrigem,
  podeLinkar,
  podeAgendar,
  tecnicos,
  onMudou,
}: {
  os: OS;
  vinculos: VinculosOS | null;
  fotosOrigem: Foto[];
  podeLinkar: boolean;
  /** Escritório: marca "pronto para reinstalar". */
  podeAgendar: boolean;
  tecnicos: { id: string; nome: string }[];
  onMudou: (os: OS) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [dia, setDia] = useState('');
  const [tecnicoId, setTecnicoId] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const ehRetornoDestaOS = os.tipo_vinculo === 'retorno';
  const retornos = vinculos?.retornos ?? [];
  const aguardando = estaAguardando(os);
  if (!ehRetornoDestaOS && retornos.length === 0) return null;

  const confirmar = async () => {
    setSalvando(true);
    setErro('');
    try {
      const res = await fetch(`/api/os/${os.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pronto_reinstalar: true,
          ...(dia ? { data_programada: dia } : {}),
          ...(tecnicoId ? { tecnico_id: tecnicoId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.os) {
        onMudou(data.os);
        setAberto(false);
      } else {
        setErro(data.error || 'Não foi possível marcar como pronto.');
      }
    } catch {
      setErro('Sem conexão. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="rounded-lg border border-amx-amber/40 bg-amx-amber/5 px-3.5 py-3 flex flex-col gap-2.5">
      <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-amber">RETIRADA E REINSTALAÇÃO</p>

      {retornos.map((r) => (
        <p key={r.id} className="text-[13px] text-white">
          Retorno: <Ligacao id={r.id} podeLinkar={podeLinkar}>OS {curto(r.id)}</Ligacao>
          {r.aguardando && r.status !== 'finalizada' && r.status !== 'cancelada' ? ` (${ROTULO_AGUARDANDO[r.aguardando].toLowerCase()})` : ''}
          {r.status === 'finalizada' ? ' (reinstalada)' : r.status === 'cancelada' ? ' (cancelada)' : ''}
          {r.previsao_retorno && r.aguardando ? ` · previsão ${formatarDataCurta(r.previsao_retorno)}` : ''}
        </p>
      ))}

      {ehRetornoDestaOS && (
        <>
          {vinculos?.origem && (
            <p className="text-[13px] text-white">
              Retorno da <Ligacao id={vinculos.origem.id} podeLinkar={podeLinkar}>OS {curto(vinculos.origem.id)}</Ligacao>
            </p>
          )}
          {aguardando && os.aguardando ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="warning">{ROTULO_AGUARDANDO[os.aguardando]}</Badge>
              <span className="text-xs text-amx-muted">{tempoAguardando(os.aguardando_desde ?? os.criado_em)}</span>
              {os.previsao_retorno && (
                <span className={`text-xs font-semibold ${previsaoVencida(os.previsao_retorno, hojeISO()) ? 'text-amx-red-hover' : 'text-white'}`}>
                  Previsão: {formatarDataCurta(os.previsao_retorno)}
                  {previsaoVencida(os.previsao_retorno, hojeISO()) ? ' (vencida)' : ''}
                </span>
              )}
            </div>
          ) : (
            os.status !== 'finalizada' && os.status !== 'cancelada' && (
              <p className="text-xs text-amx-muted">Pronta para reinstalar{os.data_programada ? `: visita em ${formatarDataCurta(os.data_programada)}` : '. Falta marcar o dia da visita.'}</p>
            )
          )}

          {aguardando && podeAgendar && (
            aberto ? (
              <div className="flex flex-col gap-3 rounded-lg border border-amx-line bg-amx-panel-2 p-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Dia da visita" hint="Pode deixar em branco e marcar depois.">
                    <Input id="retorno-dia" type="date" value={dia} min={hojeISO()} onChange={(e) => setDia(e.target.value)} />
                  </Field>
                  <Field label="Técnico">
                    <Select id="retorno-tecnico" value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)}>
                      <option value="">Manter o atual</option>
                      {tecnicos.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nome}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {erro && <p className="text-xs font-semibold text-amx-red-hover">{erro}</p>}
                <div className="flex gap-2 flex-wrap">
                  <Button size="sm" onClick={confirmar} disabled={salvando} className="min-h-[44px]">
                    {salvando ? 'Salvando...' : 'Pronto, agendar'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setAberto(false)} disabled={salvando} className="min-h-[44px]">
                    Voltar
                  </Button>
                </div>
              </div>
            ) : (
              <Button size="sm" onClick={() => setAberto(true)} className="w-fit min-h-[44px]">
                Pronto para reinstalar — agendar
              </Button>
            )
          )}

          {fotosOrigem.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-amx-muted">Fotos da visita anterior (referência)</p>
              <div className="flex flex-wrap gap-2">
                {fotosOrigem.map((f) => (
                  <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer" className="relative block" aria-label={`Foto ${f.momento === 'antes' ? 'do antes' : 'do depois'} da visita anterior`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.url} alt="" className="h-20 w-20 object-cover rounded-lg border border-amx-line" loading="lazy" />
                    <span className="absolute bottom-0 left-0 right-0 text-center text-[10px] font-semibold bg-black/60 text-white rounded-b-lg">
                      {f.momento === 'antes' ? 'Antes' : 'Depois'}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
