'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { ROLE_LABELS } from '@/lib/permissions';
import { ORIGEM_LABEL } from '@/lib/erros-ruido';
import type { ErroSistema } from '@/lib/db';

type Aba = 'abertos' | 'resolvidos';

function haQuanto(iso: string): string {
  return formatDistanceToNow(new Date(iso), { locale: ptBR, addSuffix: true });
}

function CartaoErro({ erro, onResolver, resolvendo }: { erro: ErroSistema; onResolver?: () => void; resolvendo: boolean }) {
  const [aberto, setAberto] = useState(false);
  const vezes = erro.ocorrencias === 1 ? '1 vez' : `${erro.ocorrencias} vezes`;
  return (
    <Card className="p-4 flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={erro.origem === 'servidor' ? 'red' : 'info'}>{ORIGEM_LABEL[erro.origem]}</Badge>
        <span className="text-xs text-amx-muted">
          {vezes} · última {haQuanto(erro.ultima_em)}
        </span>
      </div>

      {/* break-words: mensagem e rota longas quebram em vez de estourar a largura em 375px. */}
      <p className="text-sm font-semibold text-white break-words [overflow-wrap:anywhere]">{erro.mensagem}</p>

      <dl className="text-xs text-amx-muted flex flex-col gap-0.5 min-w-0">
        {erro.rota && (
          <div className="break-words [overflow-wrap:anywhere]">
            <dt className="inline">Tela ou rota: </dt>
            <dd className="inline text-white">{erro.rota}</dd>
          </div>
        )}
        {(erro.papel || erro.usuario) && (
          <div className="break-words">
            <dt className="inline">Última pessoa: </dt>
            <dd className="inline text-white">
              {[erro.usuario, erro.papel ? ROLE_LABELS[erro.papel] : ''].filter(Boolean).join(' · ')}
            </dd>
          </div>
        )}
        <div>
          <dt className="inline">Primeira vez: </dt>
          <dd className="inline text-white">{format(new Date(erro.primeira_em), 'dd/MM HH:mm')}</dd>
        </div>
        {erro.resolvido_em && (
          <div className="break-words">
            <dt className="inline">Resolvido: </dt>
            <dd className="inline text-white">
              {format(new Date(erro.resolvido_em), 'dd/MM HH:mm')}
              {erro.resolvido_por ? ` por ${erro.resolvido_por}` : ''}
            </dd>
          </div>
        )}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        {erro.detalhe && (
          <Button variant="secondary" size="sm" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}>
            {aberto ? 'Esconder detalhes' : 'Ver detalhes'}
          </Button>
        )}
        {onResolver && (
          <Button size="sm" onClick={onResolver} disabled={resolvendo}>
            {resolvendo ? 'Marcando...' : 'Marcar como resolvido'}
          </Button>
        )}
      </div>

      {aberto && erro.detalhe && (
        <pre className="text-[11px] leading-relaxed text-amx-muted bg-amx-panel-2 border border-amx-line rounded-lg p-3 overflow-x-auto max-w-full whitespace-pre">
          {erro.detalhe}
        </pre>
      )}
    </Card>
  );
}

function ErrosContent() {
  const user = useAmxUser();
  const [erros, setErros] = useState<ErroSistema[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [msg, setMsg] = useState('');
  const [aba, setAba] = useState<Aba>('abertos');
  const [resolvendoId, setResolvendoId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/erros', { cache: 'no-store' });
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setErros(data.erros || []);
        setMsg('');
      } else {
        setMsg('Não foi possível carregar os erros agora.');
      }
    } catch {
      setMsg('Erro de conexão ao carregar os erros.');
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() só faz setState depois do primeiro await
    load().finally(() => setLoading(false));
  }, [load]);

  const resolver = async (e: ErroSistema) => {
    setResolvendoId(e.id);
    setMsg('');
    try {
      const res = await fetch(`/api/erros/${e.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolvido: true }),
      });
      if (res.ok) await load();
      else setMsg('Não foi possível marcar como resolvido.');
    } catch {
      setMsg('Erro de conexão. Tente de novo.');
    } finally {
      setResolvendoId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (denied || (user && user.role !== 'admin')) {
    return (
      <div className="flex-1 flex items-center justify-center px-4">
        <EmptyState title="Acesso negado" description="Só o gestor vê os erros do sistema." />
      </div>
    );
  }

  const abertos = erros.filter((e) => !e.resolvido_em);
  const resolvidos = erros.filter((e) => e.resolvido_em);
  const lista = aba === 'abertos' ? abertos : resolvidos;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-4 sm:px-8 pt-6 pb-4 border-b border-amx-line">
        <h1 className="text-white">Erros do sistema</h1>
        <p className="text-xs text-amx-muted mt-1">
          Erros do servidor e das telas dos últimos 30 dias. Quando um erro resolvido acontece de novo, ele volta para Abertos.
        </p>
      </div>

      <div className="flex-1 overflow-auto px-4 sm:px-8 py-6 flex flex-col gap-4 max-w-4xl min-w-0">
        {msg && <p className="text-xs font-semibold text-amx-blue-light bg-amx-blue/10 rounded-lg px-3 py-2">{msg}</p>}

        <div role="tablist" aria-label="Situação dos erros" className="flex gap-2">
          {([
            ['abertos', `Abertos (${abertos.length})`],
            ['resolvidos', `Resolvidos (${resolvidos.length})`],
          ] as [Aba, string][]).map(([id, rotulo]) => (
            <button
              key={id}
              role="tab"
              aria-selected={aba === id}
              onClick={() => setAba(id)}
              className={`text-sm font-semibold px-4 py-2 rounded-lg border transition-colors ${
                aba === id
                  ? 'bg-amx-panel border-amx-muted text-white'
                  : 'bg-transparent border-amx-line text-amx-muted hover:text-white'
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        {lista.length === 0 ? (
          <Card>
            <EmptyState
              title={aba === 'abertos' && erros.length > 0 ? 'Nenhum erro aberto.' : 'Nenhum erro nos últimos 30 dias.'}
              description={aba === 'resolvidos' && erros.length > 0 ? 'Quando você marcar um erro como resolvido, ele aparece aqui.' : undefined}
            />
          </Card>
        ) : (
          lista.map((e) => (
            <CartaoErro
              key={e.id}
              erro={e}
              resolvendo={resolvendoId === e.id}
              onResolver={aba === 'abertos' ? () => resolver(e) : undefined}
            />
          ))
        )}
      </div>
    </div>
  );
}

export default function ErrosAdmin() {
  return (
    <AppShell>
      <ErrosContent />
    </AppShell>
  );
}
