'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ModalHeader } from '@/components/ui/Modal';
import { Field, Input, Select } from '@/components/ui/Form';
import { EtiquetaRegiao, ResumoRegioes, AvisoRotaEspalhada } from '@/components/os/ResumoRegioes';
import { SeletorRegioes } from '@/components/equipe/SeletorRegioes';
import { formatarDataCurta, hojeISO, somarDias } from '@/lib/os-agenda';
import { avaliarRotasPorTecnicoDia } from '@/lib/rotas-regiao';
import type { LinhaDistribuicao, ResultadoDistribuicao } from '@/lib/distribuir-rotas';

const MOTIVO: Record<LinhaDistribuicao['motivo'], string> = {
  regiao_do_tecnico: 'Atende essa região',
  tecnico_sem_regiao: 'Técnico sem região definida',
  sem_tecnico_da_regiao: 'Ninguém atende essa região',
};

function diaDaSemana(iso: string): number {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

// "Sugerir por região": o gestor escolhe o período, vê a proposta de técnico e
// dia de cada preventiva (agrupando por região e respeitando as regiões de
// atuação e a meta por dia), troca o que quiser e só então confirma. Nada é
// gravado antes disso. Regra em src/lib/rotas-regiao.ts; o servidor confere
// tudo de novo ao confirmar.
export function SugerirPorRegiao({ onClose, onAplicado }: { onClose: () => void; onAplicado: () => void }) {
  const hoje = hojeISO();
  const [de, setDe] = useState(hoje);
  const [ate, setAte] = useState(() => somarDias(hoje, (7 - diaDaSemana(hoje)) % 7)); // até o domingo desta semana
  const [incluirAtribuidas, setIncluirAtribuidas] = useState(false);
  const [resultado, setResultado] = useState<ResultadoDistribuicao | null>(null);
  const [trocas, setTrocas] = useState<Record<string, string>>({}); // os_id → técnico escolhido à mão
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feito, setFeito] = useState<string | null>(null);
  const [salvandoRegioes, setSalvandoRegioes] = useState<string | null>(null);
  // Regiões ajustadas só para esta sugestão (id do técnico → regiões); só vão ao cálculo, nada grava.
  const [regioesLocais, setRegioesLocais] = useState<Record<string, string[]>>({});
  const [avisoRegioes, setAvisoRegioes] = useState('');

  const periodo = (a: string, b: string) => {
    setDe(a);
    setAte(b);
    setResultado(null);
  };

  const corpo = { de, ate, incluirAtribuidas, regioesTemporarias: regioesLocais };

  const verSugestao = async () => {
    setBusy(true);
    setError('');
    setAvisoRegioes('');
    try {
      const res = await fetch('/api/os/preventivas/distribuir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || 'Não foi possível montar a sugestão.');
      else {
        setResultado(data);
        setTrocas({});
      }
    } catch {
      setError('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  };

  const nomeTecnico = useMemo(() => {
    const m = new Map((resultado?.tecnicos ?? []).map((t) => [t.id, t.nome]));
    return (id: string) => m.get(id);
  }, [resultado]);

  const tecnicoDaLinha = (l: LinhaDistribuicao) => trocas[l.os_id] ?? l.tecnico_id;
  const mudou = (l: LinhaDistribuicao) => tecnicoDaLinha(l) !== (l.tecnico_atual ?? null) || l.data !== (l.data_atual ?? null);

  const linhas = resultado?.linhas ?? [];
  const aMudar = linhas.filter(mudou);

  // Avisos de rota espalhada com o que está na tela agora (inclui as trocas à mão).
  const avisos = useMemo(() => {
    if (!resultado) return [];
    return avaliarRotasPorTecnicoDia([
      ...resultado.fixas,
      ...resultado.linhas.map((l) => ({ tecnico_id: trocas[l.os_id] ?? l.tecnico_id, data: l.data, regiao: l.regiao, lat: l.lat, lng: l.lng })),
    ]);
  }, [resultado, trocas]);

  const aplicar = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/os/preventivas/distribuir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...corpo,
          confirmar: true,
          propostas: aMudar.map((l) => ({ os_id: l.os_id, tecnico_id: tecnicoDaLinha(l), data: l.data })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Não foi possível aplicar.');
      } else {
        setFeito(
          `${data.aplicadas} visita${data.aplicadas !== 1 ? 's' : ''} atualizada${data.aplicadas !== 1 ? 's' : ''}` +
            (data.ignoradas ? ` (${data.ignoradas} não ${data.ignoradas !== 1 ? 'valem' : 'vale'} mais e ficou${data.ignoradas !== 1 ? 'ram' : ''} como estava${data.ignoradas !== 1 ? 'm' : ''})` : '') +
            '.'
        );
        onAplicado();
      }
    } catch {
      setError('Erro de conexão.');
    } finally {
      setBusy(false);
    }
  };

  // Salva no cadastro do técnico as regiões que estão na tela (as mesmas de "Só para esta sugestão").
  const salvarRegioes = async (id: string, regioes: string[]) => {
    if (!resultado) return;
    setSalvandoRegioes(id);
    setAvisoRegioes('');
    try {
      const res = await fetch(`/api/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regioes_atuacao: regioes }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setAvisoRegioes(data.error || 'Não foi possível salvar as regiões.');
      } else {
        setResultado((r) => (r ? { ...r, tecnicos: r.tecnicos.map((t) => (t.id === id ? { ...t, regioes, regioesCadastro: regioes } : t)) } : r));
        setRegioesLocais((l) => {
          const { [id]: _salvo, ...resto } = l;
          return resto;
        });
        setAvisoRegioes('Regiões salvas no cadastro.');
      }
    } catch {
      setAvisoRegioes('Erro de conexão ao salvar as regiões.');
    } finally {
      setSalvandoRegioes(null);
    }
  };

  // Ajuste "só para esta sugestão": não grava; vale quando tocar em Ver sugestão de novo.
  const ajustarRegioes = (id: string, regioes: string[]) => {
    setRegioesLocais((l) => ({ ...l, [id]: regioes }));
    setAvisoRegioes('Ajuste só para esta sugestão (não grava no cadastro). Toque em "Ver sugestão" para refazer a proposta.');
  };

  const semRegioesCadastradas = !!resultado && resultado.tecnicos.every((t) => t.regioes.length === 0);

  return (
    <>
      <ModalHeader
        title="Sugerir por região"
        subtitle="Sugestão opcional: prefere o técnico que atende a região, sem misturar zonas distantes no mesmo dia. Você pode trocar tudo"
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
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => periodo(hoje, hoje)}>
                Só hoje
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => periodo(hoje, somarDias(hoje, (7 - diaDaSemana(hoje)) % 7))}>
                Esta semana
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const segunda = somarDias(hoje, ((8 - diaDaSemana(hoje)) % 7) || 7);
                  periodo(segunda, somarDias(segunda, 6));
                }}
              >
                Próxima semana
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="De">
                <Input id="sugerir-de" type="date" value={de} onChange={(e) => e.target.value && periodo(e.target.value, ate < e.target.value ? e.target.value : ate)} />
              </Field>
              <Field label="Até">
                <Input id="sugerir-ate" type="date" value={ate} min={de} onChange={(e) => e.target.value && periodo(de, e.target.value)} />
              </Field>
            </div>
            <label className="flex items-start gap-2 text-xs text-white">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={incluirAtribuidas}
                onChange={(e) => {
                  setIncluirAtribuidas(e.target.checked);
                  setResultado(null);
                }}
              />
              <span>
                Refazer também as visitas que já têm técnico
                <span className="block text-amx-muted">Desligado: só as preventivas sem técnico entram na sugestão.</span>
              </span>
            </label>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={verSugestao} disabled={busy || !de || !ate}>
                {busy && !resultado ? 'Calculando...' : 'Ver sugestão'}
              </Button>
              <span className="text-xs text-amx-muted">Nada é gravado até você confirmar.</span>
            </div>

            {error && <p className="text-xs font-semibold text-amx-red-hover">{error}</p>}

            {resultado && (
              <>
                {linhas.length === 0 ? (
                  <p className="text-sm text-white">
                    Nenhuma preventiva para distribuir neste período
                    {!incluirAtribuidas ? ' (só entram as que estão sem técnico).' : '.'}
                  </p>
                ) : (
                  <>
                    <p className="text-sm text-white">
                      <b>{linhas.length}</b> visita{linhas.length !== 1 ? 's' : ''} analisada{linhas.length !== 1 ? 's' : ''},{' '}
                      <b>{aMudar.length}</b> {aMudar.length !== 1 ? 'mudam' : 'muda'} · até {resultado.meta} visita{resultado.meta > 1 ? 's' : ''} por técnico por dia
                    </p>
                    <ResumoRegioes
                      tecnicoDe
                      nomeTecnico={nomeTecnico}
                      itens={linhas.map((l) => ({ regiao: l.regiao, tecnico_id: tecnicoDaLinha(l) }))}
                    />

                    {semRegioesCadastradas && (
                      <p className="text-xs font-semibold rounded-lg px-3 py-2 text-amx-amber bg-amx-amber/10">
                        Nenhum técnico tem região cadastrada, então a sugestão só equilibra a carga e junta o que fica perto. Marque
                        abaixo as regiões de cada um.
                      </p>
                    )}
                    {resultado.semTecnicoDaRegiao > 0 && (
                      <p className="text-xs font-semibold rounded-lg px-3 py-2 text-amx-amber bg-amx-amber/10">
                        {resultado.semTecnicoDaRegiao} visita{resultado.semTecnicoDaRegiao > 1 ? 's' : ''} em região que nenhum técnico atende.
                        Veja as regiões de cada técnico abaixo.
                      </p>
                    )}
                    {resultado.acimaDaMeta > 0 && (
                      <p className="text-xs font-semibold rounded-lg px-3 py-2 text-amx-amber bg-amx-amber/10">
                        {resultado.acimaDaMeta} visita{resultado.acimaDaMeta > 1 ? 's' : ''} passa{resultado.acimaDaMeta > 1 ? 'm' : ''} da meta de {resultado.meta} por dia: não coube no período.
                      </p>
                    )}
                    {resultado.semRegiao > 0 && (
                      <p className="text-xs text-amx-muted">
                        {resultado.semRegiao} condomínio{resultado.semRegiao > 1 ? 's' : ''} sem região no cadastro: {resultado.semRegiao > 1 ? 'entram' : 'entra'} onde houver vaga.
                      </p>
                    )}
                    {avisos.map((a) => (
                      <AvisoRotaEspalhada key={`${a.tecnico_id}|${a.data}`} texto={a.aviso.texto} detalhe={`${nomeTecnico(a.tecnico_id) ?? 'técnico'}, ${formatarDataCurta(a.data)}`} />
                    ))}

                    <ul className="flex flex-col gap-2" aria-label="Sugestão de técnico por visita">
                      {linhas.map((l) => {
                        const tecnico = tecnicoDaLinha(l);
                        const trocada = trocas[l.os_id] !== undefined && trocas[l.os_id] !== l.tecnico_id;
                        const mudaEsta = mudou(l);
                        return (
                          <li
                            key={l.os_id}
                            className={`rounded-lg border px-3 py-2.5 flex flex-col gap-2 ${mudaEsta ? 'border-amx-blue-light/60 bg-amx-panel-2' : 'border-amx-line bg-amx-panel-2/60'}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-white truncate">{l.condominio_nome || 'Condomínio'}</p>
                                <EtiquetaRegiao regiao={l.regiao} />
                              </div>
                              <p className="text-xs text-amx-muted whitespace-nowrap">
                                {formatarDataCurta(l.data)}
                                {l.data_atual && l.data_atual !== l.data ? ` (era ${formatarDataCurta(l.data_atual)})` : ''}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Select
                                aria-label={`Técnico de ${l.condominio_nome}`}
                                value={tecnico}
                                onChange={(e) => setTrocas((t) => ({ ...t, [l.os_id]: e.target.value }))}
                                className="py-1.5 text-xs w-auto min-w-0"
                              >
                                {resultado.tecnicos.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.nome}
                                  </option>
                                ))}
                              </Select>
                              <span className="text-[11px] text-amx-muted">
                                {trocada ? 'Trocado por você' : MOTIVO[l.motivo]}
                                {l.acimaDaMeta ? ' · acima da meta' : ''}
                                {!mudaEsta ? ' · sem mudança' : ''}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}

                <details className="rounded-lg border border-amx-line bg-amx-panel-2/60 px-3 py-2" open={semRegioesCadastradas}>
                  <summary className="cursor-pointer text-xs font-semibold text-white min-h-8 flex items-center">Regiões de cada técnico</summary>
                  <div className="flex flex-col gap-3 mt-2">
                    {resultado.tecnicos.map((t) => {
                      const efetivas = regioesLocais[t.id] ?? t.regioes;
                      const diferente = efetivas.join('|') !== t.regioesCadastro.join('|');
                      return (
                        <Field key={t.id} label={t.nome}>
                          <SeletorRegioes
                            idPrefix={`sugerir-${t.id}`}
                            value={efetivas}
                            disabled={salvandoRegioes === t.id}
                            onChange={(r) => ajustarRegioes(t.id, r)}
                          />
                          {diferente && (
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <span className="text-[11px] text-amx-muted">Só para esta sugestão.</span>
                              <Button type="button" size="sm" variant="secondary" className="min-h-9" disabled={salvandoRegioes === t.id} onClick={() => salvarRegioes(t.id, efetivas)}>
                                Salvar no cadastro
                              </Button>
                            </div>
                          )}
                        </Field>
                      );
                    })}
                    <p className="text-[11px] text-amx-muted">
                      As regiões são só uma preferência: o sistema prefere quem atende a região, mas você troca o técnico de qualquer visita. Sem nenhuma marcada, o técnico atende qualquer região.
                    </p>
                    {avisoRegioes && <p className="text-xs font-semibold text-amx-blue-light">{avisoRegioes}</p>}
                  </div>
                </details>
              </>
            )}

            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="button" onClick={aplicar} disabled={busy || !resultado || aMudar.length === 0}>
                {busy && resultado ? 'Aplicando...' : `Confirmar ${aMudar.length} mudança${aMudar.length !== 1 ? 's' : ''}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
