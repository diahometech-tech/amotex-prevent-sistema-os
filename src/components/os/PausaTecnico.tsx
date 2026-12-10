'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAmxUser } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { enfileirar, ouvirFila } from '@/lib/fila-envio';
import { useFilaEnvio } from '@/lib/useFilaEnvio';
import { useTick } from '@/lib/useTick';
import { podePausar } from '@/lib/roles';
import {
  aplicarPendentesNasPausas,
  calcularStatusPausa,
  horaCurta,
  minutosCima,
  MSG_OS_EM_ANDAMENTO,
  SALDO_PAUSA_MIN,
  type EstadoPausaApi,
} from '@/lib/pausa';

const TEMPO_PEDIDO_MS = 12_000;

// Faixa da pausa de almoço do técnico, no topo da tela inicial e da "Minha
// rota". Saldo de 60 min por dia, dividido em quantas pausas quiser; ao zerar,
// a pausa NÃO fecha sozinha: fica "estourada" até ele voltar (o gestor vê).
// Sem sinal, o toque fica guardado no aparelho e sobe depois (fila offline).
// Regras em src/lib/pausa.ts; servidor em src/app/api/pausas.
export function PausaTecnico() {
  const user = useAmxUser();
  if (!user || !podePausar(user.role)) return null;
  return <Faixa usuarioId={user.id} />;
}

function Faixa({ usuarioId }: { usuarioId: string }) {
  const chave = `amx-pausa-${usuarioId}`;
  const [estado, setEstado] = useState<EstadoPausaApi | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const agora = useTick(15_000);
  const fila = useFilaEnvio();
  const avisadoRef = useRef<string | null>(null);

  const guardar = useCallback(
    (e: EstadoPausaApi) => {
      setEstado(e);
      try {
        localStorage.setItem(chave, JSON.stringify(e));
      } catch {
        // sem espaço: segue sem cache
      }
    },
    [chave]
  );

  const carregar = useCallback(async () => {
    try {
      const res = await fetch('/api/pausas', { cache: 'no-store' });
      if (res.ok) guardar(await res.json());
    } catch {
      // sem sinal: fica o que já está na tela
    }
  }, [guardar]);

  useEffect(() => {
    try {
      const salvo = localStorage.getItem(chave);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- lê o cache do aparelho uma vez ao montar
      if (salvo) setEstado(JSON.parse(salvo) as EstadoPausaApi);
    } catch {
      // cache ilegível: ignora
    }
    void carregar();
    return ouvirFila((e) => {
      if (e.tipo === 'pausa_enviada') guardar(e.estado);
    });
  }, [chave, carregar, guardar]);

  const pausas = useMemo(() => aplicarPendentesNasPausas(estado?.pausas ?? [], fila), [estado, fila]);
  const saldoMin = estado?.saldo_min ?? SALDO_PAUSA_MIN;
  const status = useMemo(() => calcularStatusPausa(pausas, agora, saldoMin), [pausas, agora, saldoMin]);
  const aguardandoEnvio = pausas.some((p) => p.pendente);

  // OS com chegada registrada e ainda aberta: do servidor, ou guardada na fila (chegada sem finalização).
  const osNaFila = new Set(fila.filter((i) => i.tipo === 'chegada' && !i.recusado).map((i) => i.os_id));
  for (const i of fila) if (i.tipo === 'finalizar' && !i.recusado) osNaFila.delete(i.os_id);
  const comOsEmAndamento = !!estado?.os_em_andamento || osNaFila.size > 0;

  // Passou do saldo com a pausa aberta: avisa o servidor (que manda o aviso ao
  // celular) uma vez por pausa. O servidor também tem o próprio temporizador.
  useEffect(() => {
    if (status.estado === 'estourada' && status.aberta_desde && avisadoRef.current !== status.aberta_desde) {
      avisadoRef.current = status.aberta_desde;
      void carregar();
    }
  }, [status.estado, status.aberta_desde, carregar]);

  const tocar = async (acao: 'iniciar' | 'encerrar') => {
    setErro('');
    setOcupado(true);
    const em = new Date().toISOString();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TEMPO_PEDIDO_MS);
    try {
      const res = await fetch('/api/pausas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao, em }),
        signal: ctl.signal,
      });
      const dados = await res.json().catch(() => ({}));
      if (res.ok && dados.pausas) guardar(dados);
      else if (res.status >= 500) await enfileirar({ tipo: 'pausa', acao, em });
      else setErro(dados.error || 'Não foi possível registrar a pausa.');
    } catch {
      // Sem sinal (ou o pedido pendurou): guarda a hora do toque e sobe depois.
      try {
        await enfileirar({ tipo: 'pausa', acao, em });
      } catch {
        setErro('Não foi possível registrar a pausa. Tente de novo.');
      }
    } finally {
      clearTimeout(timer);
      setOcupado(false);
    }
  };

  const aberta = status.estado !== 'livre';
  const estourada = status.estado === 'estourada';
  const borda = estourada ? 'border-amx-red/50 bg-amx-red/10' : aberta ? 'border-amx-amber/40 bg-amx-amber/10' : 'border-amx-line bg-amx-panel';

  return (
    <div className="px-4 sm:px-8 pt-4">
      <div className={`rounded-[var(--radius-amx)] border p-3 sm:p-4 ${borda}`} aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-56">
            <p className={`text-sm font-semibold inline-flex items-center gap-1.5 ${estourada ? 'text-amx-red-hover' : aberta ? 'text-amx-amber' : 'text-white'}`}>
              <Icon name="relogio" size={16} className="shrink-0" />
              {estourada
                ? `Pausa estourada (+${minutosCima(status.estouro_ms)} min)`
                : aberta
                  ? `Em pausa — faltam ${minutosCima(status.restante_ms)} min`
                  : 'Pausa de almoço'}
            </p>
            <p className="text-xs text-amx-muted mt-0.5">
              {estourada
                ? 'Sua pausa acabou. Toque em Voltar ao trabalho; o gestor vê o tempo a mais.'
                : aberta
                  ? `Começou às ${horaCurta(status.aberta_desde as string)}${status.previsto_fim ? ` · acaba por volta de ${horaCurta(status.previsto_fim)}` : ''}.`
                  : status.esgotado
                    ? `Você já usou os ${saldoMin} min de hoje. Se pausar de novo, o tempo a mais aparece para o gestor.`
                    : status.usado_ms > 0
                      ? `Hoje você usou ${minutosCima(status.usado_ms)} de ${saldoMin} min. Pode dividir em mais de uma pausa.`
                      : `Você tem ${saldoMin} min por dia. Pode dividir em mais de uma pausa.`}
              {aguardandoEnvio && <span className="text-amx-amber"> · aguardando envio (sem sinal)</span>}
            </p>
          </div>
          {aberta ? (
            <Button className="min-h-[44px] w-full sm:w-auto" disabled={ocupado} onClick={() => void tocar('encerrar')}>
              {ocupado ? 'Voltando...' : 'Voltar ao trabalho'}
            </Button>
          ) : (
            <Button variant="secondary" className="min-h-[44px] w-full sm:w-auto" disabled={ocupado || comOsEmAndamento} onClick={() => void tocar('iniciar')}>
              {ocupado ? 'Pausando...' : 'Pausar (almoço)'}
            </Button>
          )}
        </div>
        {!aberta && comOsEmAndamento && <p className="text-xs font-semibold text-amx-amber mt-2">{MSG_OS_EM_ANDAMENTO}</p>}
        {erro && <p className="text-xs font-semibold text-amx-red-hover mt-2">{erro}</p>}
      </div>
    </div>
  );
}
