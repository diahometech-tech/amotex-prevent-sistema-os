'use client';

import { AvisoDadosSalvos } from '@/components/os/AvisoDadosSalvos';
import { buscarCondominiosAtualizados, repetirAteAtualizar, salvoEm } from '@/lib/offline-cache';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { Modal, ModalHeader } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { OSModal } from '@/components/os/OSModal';
import { PausaTecnico } from '@/components/os/PausaTecnico';
import { CadastroRapidoCondominio } from '@/components/cadastro/CadastroRapidoCondominio';
import { sufixoPausa, usePausasEquipe } from '@/lib/usePausasEquipe';
import { CondominioSelect } from '@/components/cadastro/CondominioSelect';
import { isEscritorio, podeAbrirOS, podeCadastrarCondominioRapido } from '@/lib/roles';
import { compararPorPrioridade, computeOsPrioridade, OS_STATUS_LABELS, type OsPrioridade } from '@/lib/os-priority';
import { formatarDataCurta, hojeISO } from '@/lib/os-agenda';
import { slaChegada } from '@/lib/os-sla';
import { textoAviso, type ResultadoAviso } from '@/lib/aviso';
import { useTick } from '@/lib/useTick';
import { usePaginacao } from '@/lib/usePaginacao';
import { Paginacao } from '@/components/ui/Paginacao';
import { enderecoCompleto, enderecoCurto } from '@/lib/endereco';
import type { Condominio, OS, OsStatus, OsTipo } from '@/lib/db';
import { contarIncompletos } from '@/lib/cadastro-incompleto';
import { cadastrarOS } from '@/lib/cadastro-sem-sinal';
import { comPendentes } from '@/lib/cadastros-da-fila';
import { useCadastrosPendentes } from '@/lib/useCadastrosPendentes';
import { ouvirFila } from '@/lib/fila-envio';
import { SeloAguardandoEnvio } from '@/components/ui/SeloAguardandoEnvio';
import { Icon } from '@/components/ui/Icon';
import { NovidadesCard } from '@/components/layout/NovidadesCard';
import { ROTULO_AGUARDANDO, ehRetorno, estaAguardando, ordenarAguardando, previsaoVencida, tempoAguardando } from '@/lib/os-retorno';
import { ajudaAbertaNaOS, ehApoioDoTecnico } from '@/lib/os-ajuda';

// Os 3 níveis do campo manual os.prioridade (distinto de OsPrioridade, a
// escala visual de 4 níveis calculada em src/lib/os-priority.ts).
type OsPrioridadeManual = NonNullable<OS['prioridade']>;

// 'aguardando' = retornos esperando peça/conserto; 'ajuda' = pedidos de ajuda abertos
// (os dois são do gestor/secretária, mas o técnico também pode olhar).
type StatusFiltro = 'ativas' | OsStatus | 'todas' | 'aguardando' | 'ajuda';

function passaSituacao(os: OS, filtro: StatusFiltro): boolean {
  const encerrada = os.status === 'finalizada' || os.status === 'cancelada';
  if (filtro === 'todas') return true;
  if (filtro === 'ativas') return !encerrada;
  if (filtro === 'aguardando') return estaAguardando(os);
  if (filtro === 'ajuda') return ajudaAbertaNaOS(os);
  return os.status === filtro;
}
// Só para o técnico (25/11): ele vê todas as OS e filtra as dele ou as livres.
type ResponsavelFiltro = 'todas' | 'minhas' | 'sem_tecnico';

interface TecnicoLite {
  id: string;
  nome: string;
}

// Grade de 7 colunas só a partir de md: no celular (onde o técnico usa) ela
// espremia a coluna do condomínio a zero — a linha vira flex com quebra.
const ROW_GRID = 'md:grid-cols-[28px_2.2fr_1.1fr_1fr_1.1fr_100px_20px]';
const AVATAR_TONES = ['bg-amx-blue', 'bg-amx-red', 'bg-amx-green', 'bg-amx-amber'];

function initials(nome: string): string {
  const parts = nome.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

function avatarTone(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

function OsListContent() {
  const user = useAmxUser();
  useTick(); // prazo de chegada das corretivas anda sozinho na lista
  const ehTecnico = user?.role === 'tecnico';
  // Do servidor + o que foi cadastrado sem sinal e ainda está na fila.
  const pendentes = useCadastrosPendentes();
  const [ossServidor, setOss] = useState<OS[]>([]);
  const [condominiosServidor, setCondominios] = useState<Condominio[]>([]);
  const oss = useMemo(() => comPendentes(ossServidor, pendentes.oss), [ossServidor, pendentes]);
  const condominios = useMemo(() => comPendentes(condominiosServidor, pendentes.condominios), [condominiosServidor, pendentes]);
  const [tecnicos, setTecnicos] = useState<TecnicoLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [dadosSalvosEm, setDadosSalvosEm] = useState<string | null>(null);
  const [error, setError] = useState('');

  const [busca, setBusca] = useState('');
  const [statusFiltro, setStatusFiltro] = useState<StatusFiltro>('ativas');
  const [tipoFiltro, setTipoFiltro] = useState<OsTipo | 'todos'>('todos');
  const [condominioFiltro, setCondominioFiltro] = useState<string>('todos');
  const [responsavelFiltro, setResponsavelFiltro] = useState<ResponsavelFiltro>('todas');

  const [showCreate, setShowCreate] = useState(false);
  // ?os=<id> abre a OS direto — é o link que vai no aviso do Telegram.
  const [selectedOsId, setSelectedOsId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('os')
  );
  const [avisoCriacao, setAvisoCriacao] = useState<{ texto: string; ok: boolean } | null>(null);

  const condominioNome = useMemo(() => {
    const map = new Map(condominios.map((c) => [c.id, c.nome]));
    return (id: string) => map.get(id) || 'Condomínio desconhecido';
  }, [condominios]);
  // Endereço curto (rua + bairro) e completo (pra busca) por condomínio.
  const enderecos = useMemo(
    () => new Map(condominios.map((c) => [c.id, { curto: enderecoCurto(c), completo: enderecoCompleto(c) }])),
    [condominios]
  );

  const tecnicoNome = useMemo(() => {
    const map = new Map(tecnicos.map((t) => [t.id, t.nome]));
    return (id?: string) => (id ? map.get(id) : undefined);
  }, [tecnicos]);

  // Lista de condomínios sempre da rede. No celular do técnico, com internet
  // lenta, o app pode entregar a cópia guardada (modo sem sinal); aí a lista
  // fica sem os condomínios cadastrados depois e eles "somem" da Nova OS.
  // Devolve true quando veio a lista atualizada.
  const atualizarCondominios = async (): Promise<boolean> => {
    const lista = await buscarCondominiosAtualizados<Condominio>();
    if (lista) setCondominios(lista);
    return !!lista;
  };

  const abrirNovaOS = () => {
    setShowCreate(true);
    void atualizarCondominios();
  };

  const load = async () => {
    try {
      const [osRes, condRes, userRes] = await Promise.all([
        fetch('/api/os', { cache: 'no-store' }),
        fetch('/api/condominios', { cache: 'no-store' }),
        // Diretório de técnicos — só pra resolver nome/avatar na lista, uma
        // falha aqui não impede o resto da tela (cai no fallback "—").
        fetch('/api/users', { cache: 'no-store' }).catch(() => null),
      ]);
      if (osRes.ok) {
        const data = await osRes.json();
        setOss(data.oss || []);
        setDadosSalvosEm(salvoEm(osRes));
      } else {
        const data = await osRes.json().catch(() => ({}));
        setError(data.error || 'Não foi possível carregar as ordens de serviço.');
      }
      if (condRes.ok) {
        const data = await condRes.json();
        setCondominios(data.condominios || []);
        // Veio a cópia guardada: tenta de novo quando a rede responder.
        if (salvoEm(condRes)) repetirAteAtualizar(atualizarCondominios);
      }
      if (userRes?.ok) {
        const data = await userRes.json();
        const users: { id: string; nome: string; papel?: string }[] = data.users || [];
        // Admin recebe a lista completa (com `papel`); técnico recebe um
        // payload reduzido `{id, nome}` que já vem só com técnicos ativos —
        // filtrar por `papel === 'tecnico'` zerava a lista pro técnico, que
        // ficava sem nome/avatar de responsável e com o seletor de "Nova OS"
        // vazio (ver o comentário do GET em src/app/api/users/route.ts).
        setTecnicos(users.filter((u) => u.papel === undefined || u.papel === 'tecnico'));
      }
    } catch {
      setError('Erro de conexão ao carregar as ordens de serviço.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // load() só faz setState depois do primeiro await (busca de OS/condomínios) —
    // o lint ainda assim marca a chamada por não seguir a função até lá.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  // OS ou condomínio guardado que acabou de subir: entra na lista de verdade.
  useEffect(
    () =>
      ouvirFila((e) => {
        if (e.tipo === 'os_nova_enviada') setOss((prev) => [e.os, ...prev.filter((o) => o.id !== e.os.id)]);
        // Chegada, a caminho ou finalização que estava guardada: a linha muda sem recarregar.
        if (e.tipo === 'chegada_enviada' || e.tipo === 'a_caminho_enviado' || e.tipo === 'finalizar_enviado') {
          setOss((prev) => prev.map((o) => (o.id === e.os.id ? { ...o, ...e.os } : o)));
        }
        if (e.tipo === 'condominio_enviado') setCondominios((prev) => [...prev.filter((c) => c.id !== e.condominio.id), e.condominio]);
      }),
    []
  );

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return oss.filter((os) => {
      if (!passaSituacao(os, statusFiltro)) return false;
      if (tipoFiltro !== 'todos' && os.tipo !== tipoFiltro) return false;
      if (condominioFiltro !== 'todos' && os.condominio_id !== condominioFiltro) return false;
      if (ehTecnico && responsavelFiltro === 'minhas' && os.tecnico_id !== user?.id && !ehApoioDoTecnico(os, user?.id)) return false;
      if (ehTecnico && responsavelFiltro === 'sem_tecnico' && os.tecnico_id) return false;
      if (termo) {
        const alvo = `${condominioNome(os.condominio_id)} ${enderecos.get(os.condominio_id)?.completo || ''} ${tecnicoNome(os.tecnico_id) || ''} ${os.observacao || ''}`.toLowerCase();
        if (!alvo.includes(termo)) return false;
      }
      return true;
    });
  }, [oss, statusFiltro, tipoFiltro, condominioFiltro, responsavelFiltro, ehTecnico, user?.id, busca, condominioNome, enderecos, tecnicoNome]);

  // Aguardando peça/conserto: quem espera há mais tempo primeiro. O resto, por prioridade.
  const ordenadas = useMemo(
    () => (statusFiltro === 'aguardando' ? ordenarAguardando(filtradas) : [...filtradas].sort(compararPorPrioridade)),
    [filtradas, statusFiltro]
  );
  const totalAguardando = useMemo(() => oss.filter((o) => estaAguardando(o)).length, [oss]);
  const totalAjuda = useMemo(() => oss.filter((o) => ajudaAbertaNaOS(o)).length, [oss]);
  const listaRef = useRef<HTMLDivElement>(null);
  const paginacao = usePaginacao(ordenadas, {
    chave: 'os',
    redefinirQuando: [statusFiltro, tipoFiltro, condominioFiltro, responsavelFiltro, busca].join('|'),
  });
  const totalAbertas = useMemo(() => oss.filter((o) => o.status !== 'finalizada' && o.status !== 'cancelada').length, [oss]);
  const totalPrioridadeAlta = useMemo(
    () =>
      oss.filter((o) => {
        const p = computeOsPrioridade(o).nivel;
        return (p === 'alta' || p === 'urgente') && o.status !== 'finalizada' && o.status !== 'cancelada';
      }).length,
    [oss]
  );

  // O contador de cada tipo segue o filtro de situação escolhido ("Em aberto",
  // "Finalizadas"...): é recalculado da própria lista, então muda sozinho ao
  // criar, assumir, mudar o status ou finalizar uma OS, sem recarregar a página.
  const doFiltroDeSituacao = oss.filter((o) =>
    (!ehTecnico || responsavelFiltro === 'todas' ||
      (responsavelFiltro === 'minhas' ? o.tecnico_id === user?.id || ehApoioDoTecnico(o, user?.id) : !o.tecnico_id)) &&
    passaSituacao(o, statusFiltro)
  );
  const FILTROS_TIPO: { value: OsTipo | 'todos'; label: string; count: number }[] = [
    { value: 'todos', label: 'Todas', count: doFiltroDeSituacao.length },
    { value: 'preventiva', label: 'Preventiva', count: doFiltroDeSituacao.filter((o) => o.tipo === 'preventiva').length },
    { value: 'corretiva', label: 'Corretiva', count: doFiltroDeSituacao.filter((o) => o.tipo === 'corretiva').length },
  ];

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <NovidadesCard />
      <PausaTecnico />
      {/* TOPBAR */}
      <div className="px-4 sm:px-8 pt-6 pb-4 border-b border-amx-line">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[22px] font-semibold text-white normal-case tracking-normal">Ordens de Serviço</h1>
            <p className="text-[13px] text-amx-muted mt-1">
              {totalAbertas} abertas{totalPrioridadeAlta > 0 ? ` · ${totalPrioridadeAlta} com prioridade alta` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap w-full sm:w-auto">
            <div className="flex items-center gap-2 bg-amx-panel border border-amx-line rounded-lg px-3.5 py-2 flex-1 min-w-0 sm:flex-none sm:w-60">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-amx-muted)" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="M21 21l-4.3-4.3" />
              </svg>
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar condomínio, técnico..."
                className="bg-transparent outline-none text-[13px] text-white placeholder:text-amx-muted flex-1 min-w-0"
              />
            </div>
            {user && podeAbrirOS(user.role) && (
              <Button onClick={abrirNovaOS}>+ Nova OS</Button>
            )}
          </div>
        </div>

        {ehTecnico && (
          <div className="flex flex-wrap gap-2 mt-4" role="group" aria-label="Responsável">
            {(
              [
                ['todas', 'Todas'],
                ['minhas', 'Minhas'],
                ['sem_tecnico', 'Sem técnico'],
              ] as [ResponsavelFiltro, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={responsavelFiltro === value}
                onClick={() => setResponsavelFiltro(value)}
                className={`font-heading text-[11px] font-semibold tracking-wider uppercase px-3.5 py-1.5 rounded-full transition-colors ${
                  responsavelFiltro === value ? 'bg-amx-blue text-white' : 'border border-amx-line text-amx-muted hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-2 mt-4">
          {FILTROS_TIPO.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setTipoFiltro(f.value)}
              className={`font-heading text-[11px] font-semibold tracking-wider uppercase px-3.5 py-1.5 rounded-full transition-colors ${
                tipoFiltro === f.value ? 'bg-amx-red text-white' : 'border border-amx-line text-amx-muted hover:text-white'
              }`}
            >
              {f.label} · {f.count}
            </button>
          ))}
          {condominios.length > 1 && (
            <Select value={condominioFiltro} onChange={(e) => setCondominioFiltro(e.target.value)} className="w-full min-w-0 sm:w-auto sm:max-w-xs py-1.5 text-xs">
              <option value="todos">Todos os condomínios</option>
              {condominios.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </Select>
          )}
          <div className="flex items-center gap-1 ml-auto">
            {(
              [
                ['ativas', 'Em aberto'],
                // Retornos esperando peça/conserto e pedidos de ajuda só aparecem quando há algum
                // (ou quando já está nesse filtro, para não sumir o botão na hora).
                ...(totalAguardando > 0 || statusFiltro === 'aguardando' ? [['aguardando', `Aguardando peça · ${totalAguardando}`] as [StatusFiltro, string]] : []),
                ...(totalAjuda > 0 || statusFiltro === 'ajuda' ? [['ajuda', `Pediram ajuda · ${totalAjuda}`] as [StatusFiltro, string]] : []),
                ['finalizada', 'Finalizadas'],
                ['cancelada', 'Canceladas'],
                ['todas', 'Todas'],
              ] as [StatusFiltro, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFiltro(value)}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full transition-colors ${
                  statusFiltro === value ? 'bg-amx-panel-2 text-white border border-amx-line' : 'text-amx-muted hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <AvisoDadosSalvos em={dadosSalvosEm} onAtualizar={() => void load()} />
      {error && (
        <p className="text-xs font-semibold text-amx-red-hover bg-amx-red/10 mx-8 mt-4 rounded-lg px-3 py-2">{error}</p>
      )}
      {isEscritorio(user?.role) && !dadosSalvosEm && contarIncompletos(condominiosServidor) > 0 && (
        <Link
          href="/condominios?filtro=incompletos"
          className="block text-xs font-semibold mx-8 mt-4 rounded-lg px-3 py-2 min-h-[44px] text-amx-amber bg-amx-amber/10 border border-amx-amber/40"
        >
          {contarIncompletos(condominiosServidor) === 1
            ? '1 condomínio está com dados faltando no cadastro.'
            : `${contarIncompletos(condominiosServidor)} condomínios estão com dados faltando no cadastro.`}{' '}
          Toque para completar.
        </Link>
      )}
      {avisoCriacao && (
        <p
          className={`text-xs font-semibold mx-8 mt-4 rounded-lg px-3 py-2 ${
            avisoCriacao.ok ? 'text-amx-green bg-amx-green/10' : 'text-amx-amber bg-amx-amber/10'
          }`}
        >
          {avisoCriacao.texto}
        </p>
      )}

      {ordenadas.length === 0 ? (
        <EmptyState
          title="Nenhuma OS encontrada"
          description="Ajuste os filtros acima ou crie uma nova ordem de serviço."
          action={
            user && podeAbrirOS(user.role) ? (
              <Button onClick={abrirNovaOS}>+ Nova OS</Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* LIST HEADER */}
          <div className={`hidden md:grid ${ROW_GRID} gap-4 px-8 pt-4 pb-2 font-heading text-[11px] tracking-wider text-amx-muted`}>
            <div />
            <div>CONDOMÍNIO</div>
            <div>STATUS</div>
            <div>PRIORIDADE</div>
            <div>TÉCNICO</div>
            <div>ABERTA HÁ</div>
            <div />
          </div>

          <div ref={listaRef} className="flex-1 overflow-auto px-4 sm:px-8 pb-6 flex flex-col gap-2">
            {paginacao.itensDaPagina.map((os) => (
              <OsRow
                key={os.id}
                os={os}
                condominioNome={condominioNome(os.condominio_id)}
                endereco={enderecos.get(os.condominio_id)?.curto}
                tecnicoNome={tecnicoNome(os.tecnico_id)}
                pendente={pendentes.ids.has(os.id)}
                souApoio={ehTecnico && os.tecnico_id !== user?.id && ehApoioDoTecnico(os, user?.id)}
                onClick={() => setSelectedOsId(os.id)}
              />
            ))}
            <Paginacao p={paginacao} rotuloItens="OS" alvoRolagem={listaRef} />
          </div>
        </>
      )}

      <Modal open={showCreate} onClose={() => setShowCreate(false)} maxWidth="max-w-md">
        <NovaOsForm
          condominios={condominios}
          tecnicos={tecnicos}
          onClose={() => setShowCreate(false)}
          onCondominioCriado={(c, pendente) => {
            if (!pendente) setCondominios((prev) => [...prev, c]);
          }}
          onAtualizarCondominios={atualizarCondominios}
          onCreated={(os, aviso, pendente) => {
            setShowCreate(false);
            if (!pendente) setOss((prev) => [os, ...prev]);
            setAvisoCriacao(
              pendente
                ? { ok: false, texto: `OS guardada no aparelho. Sobe sozinha quando o sinal voltar${os.tipo === 'corretiva' ? ', e só então os técnicos recebem o aviso: se for urgente, ligue' : ''}.` }
                : aviso && isEscritorio(user?.role)
                  ? textoAviso(aviso)
                  : null
            );
          }}
        />
      </Modal>

      {selectedOsId && (
        <OSModal
          key={selectedOsId}
          osId={selectedOsId}
          condominioNome={oss.find((o) => o.id === selectedOsId) ? condominioNome(oss.find((o) => o.id === selectedOsId)!.condominio_id) : ''}
          onClose={() => setSelectedOsId(null)}
          onChanged={(updated) => {
            setOss((prev) => prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)));
          }}
          onDeleted={(id) => setOss((prev) => prev.filter((o) => o.id !== id))}
        />
      )}
    </div>
  );
}

const TIPO_ICON: Record<OsTipo, React.ReactNode> = {
  // Chave inglesa — corretiva (equipamento já com problema)
  corretiva: (
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  ),
  // Prancheta com check — preventiva (rotina programada)
  preventiva: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <path d="M9 16l2 2 4-4" />
    </>
  ),
};
const TIPO_ICON_COLOR: Record<OsTipo, string> = { preventiva: 'var(--color-amx-blue)', corretiva: 'var(--color-amx-red)' };
const TIPO_BORDA: Record<OsTipo, string> = { preventiva: 'border-l-amx-blue', corretiva: 'border-l-amx-red' };
const STATUS_TONE: Record<OsStatus, BadgeTone> = {
  aberta: 'info',
  em_andamento: 'warning',
  finalizada: 'success',
  cancelada: 'neutral',
};
const PRIORIDADE_DOT: Record<OsPrioridade, string> = {
  urgente: 'bg-amx-red',
  alta: 'bg-amx-red',
  normal: 'bg-amx-blue',
  baixa: 'bg-amx-blue',
};

function OsRow({
  os,
  condominioNome,
  endereco,
  tecnicoNome,
  souApoio,
  pendente,
  onClick,
}: {
  os: OS;
  condominioNome: string;
  endereco?: string;
  tecnicoNome?: string;
  souApoio?: boolean;
  /** Aberta sem sinal, ainda na fila de envio. */
  pendente?: boolean;
  onClick: () => void;
}) {
  const prioridade = computeOsPrioridade(os);
  const encerrada = os.status === 'finalizada' || os.status === 'cancelada';
  const sla = encerrada ? null : slaChegada(os);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onClick();
      }}
      className={`flex flex-wrap md:grid ${ROW_GRID} gap-x-4 gap-y-2 items-center bg-amx-panel border border-amx-line border-l-[3px] ${TIPO_BORDA[os.tipo]} rounded-[10px] py-3.5 px-3 pl-4 cursor-pointer hover:border-amx-muted transition-colors ${
        encerrada ? 'opacity-75' : ''
      }`}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={TIPO_ICON_COLOR[os.tipo]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {TIPO_ICON[os.tipo]}
      </svg>

      <div className="min-w-0 flex-1 basis-[calc(100%-48px)] md:basis-auto">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-semibold text-white truncate">{condominioNome}</p>
          {os.origem === 'hermes_automatica' && <Badge tone="navy"><span className="inline-flex items-center gap-1"><Icon name="sensor" size={12} />Automática</span></Badge>}
          {pendente && <SeloAguardandoEnvio />}
          {ehRetorno(os) && <Badge tone="info">Retorno</Badge>}
          {souApoio && <Badge tone="info">Apoio</Badge>}
          {ajudaAbertaNaOS(os) && <Badge tone="warning">Pediu ajuda</Badge>}
        </div>
        {estaAguardando(os) && os.aguardando && (
          <p className={`text-[11px] mt-0.5 font-semibold ${previsaoVencida(os.previsao_retorno, hojeISO()) ? 'text-amx-red-hover' : 'text-amx-amber'}`}>
            {ROTULO_AGUARDANDO[os.aguardando]} {tempoAguardando(os.aguardando_desde ?? os.criado_em)}
            {os.previsao_retorno ? ` · previsão ${formatarDataCurta(os.previsao_retorno)}${previsaoVencida(os.previsao_retorno, hojeISO()) ? ' (vencida)' : ''}` : ''}
          </p>
        )}
        {endereco && <p className="text-xs text-amx-muted truncate mt-0.5">{endereco}</p>}
        {(os.descricao_problema || os.observacao) && (
          <p className="text-xs text-amx-muted truncate mt-0.5">{os.descricao_problema || os.observacao}</p>
        )}
        {sla && sla.situacao !== 'cumprido' && (
          <p className={`text-[11px] mt-0.5 font-semibold ${sla.tone === 'red' ? 'text-amx-red-hover' : 'text-amx-amber'}`}>
            <span className="inline-flex items-center gap-1"><Icon name="relogio" size={12} />{sla.label}</span>
          </p>
        )}
        {os.data_programada && !encerrada && os.tipo === 'preventiva' && (
          <p className={`text-[11px] mt-0.5 ${os.data_programada < hojeISO() ? 'text-amx-amber font-semibold' : 'text-amx-muted'}`}>
            Visita: {formatarDataCurta(os.data_programada)}
            {os.data_programada < hojeISO() ? ' · atrasada' : ''}
          </p>
        )}
      </div>

      <div>
        <Badge tone={STATUS_TONE[os.status]}>{OS_STATUS_LABELS[os.status]}</Badge>
      </div>

      {/* Um selo só de situação: OS encerrada já mostra "Finalizada"/"Cancelada" acima. */}
      <div className="flex items-center gap-1.5">
        {!encerrada && (
          <>
            <span className={`w-2 h-2 rounded-full shrink-0 ${PRIORIDADE_DOT[prioridade.nivel]}`} aria-hidden />
            <span className="text-xs text-white">{prioridade.label}</span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2 min-w-0">
        {os.tecnico_id ? (
          <>
            <span
              className={`w-[26px] h-[26px] rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold text-white ${avatarTone(os.tecnico_id)}`}
            >
              {tecnicoNome ? initials(tecnicoNome) : '?'}
            </span>
            <span className="text-xs text-white truncate">{tecnicoNome || 'Técnico'}</span>
          </>
        ) : (
          <span className="text-xs text-amx-muted">Sem técnico</span>
        )}
      </div>

      <div className="text-xs text-amx-muted">{prioridade.elapsedLabel}</div>

      <svg className="hidden md:block" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-amx-muted)" strokeWidth="2" strokeLinecap="round">
        <path d="M9 18l6-6-6-6" />
      </svg>
    </div>
  );
}

function NovaOsForm({
  condominios,
  tecnicos,
  onClose,
  onCreated,
  onCondominioCriado,
  onAtualizarCondominios,
}: {
  condominios: Condominio[];
  tecnicos: TecnicoLite[];
  onClose: () => void;
  onCreated: (os: OS, aviso?: ResultadoAviso, pendente?: boolean) => void;
  /** Técnico cadastrou um condomínio novo aqui: a lista da tela entra o novo. */
  onCondominioCriado?: (c: Condominio, pendente: boolean) => void;
  /** Busca a lista de condomínios de novo (botão "Atualizar lista" quando a busca não acha). */
  onAtualizarCondominios?: () => Promise<boolean>;
}) {
  const user = useAmxUser();
  const pausasEquipe = usePausasEquipe();
  const ehTecnico = user?.role === 'tecnico';
  const [condominioId, setCondominioId] = useState(condominios[0]?.id || '');
  const [tipo, setTipo] = useState<OsTipo>('preventiva');
  // Vazio = deixa o backend aplicar o padrão por tipo (corretiva nasce alta,
  // preventiva média — ver Database.createOS em src/lib/db.ts).
  const [prioridade, setPrioridade] = useState<'' | OsPrioridadeManual>('');
  // Técnico abrindo chamado na rua já nasce como responsável por ele.
  const [tecnicoId, setTecnicoId] = useState(user?.role === 'tecnico' ? user.id : '');
  const [dataProgramada, setDataProgramada] = useState(hojeISO());
  const [observacao, setObservacao] = useState('');
  const [solicitanteNome, setSolicitanteNome] = useState('');
  const [solicitanteTelefone, setSolicitanteTelefone] = useState('');
  const [descricaoProblema, setDescricaoProblema] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Técnico: "Não achou? Cadastrar condomínio" troca o formulário pelo cadastro rápido.
  const [cadastrando, setCadastrando] = useState(false);
  const [nomeBuscado, setNomeBuscado] = useState('');
  const podeCadastrar = podeCadastrarCondominioRapido(user?.role);
  const abrirCadastro = (termo: string) => {
    setNomeBuscado(termo);
    setCadastrando(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!condominioId) {
      setError('Selecione um condomínio.');
      return;
    }
    if (tipo === 'corretiva' && !descricaoProblema.trim()) {
      setError('Descreva o problema relatado no chamado.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await cadastrarOS(user?.role, condominioId, {
          tipo,
          prioridade: prioridade || undefined,
          tecnico_id: tecnicoId || undefined,
          // Técnico não agenda: a visita é de hoje (o servidor também ignora a data dele).
          ...(ehTecnico ? {} : { data_programada: dataProgramada || null }),
          observacao: observacao || undefined,
          ...(tipo === 'corretiva'
            ? {
                solicitante_nome: solicitanteNome || undefined,
                solicitante_telefone: solicitanteTelefone || undefined,
                descricao_problema: descricaoProblema || undefined,
              }
            : {}),
      });
      if (r.ok) onCreated(r.dado, r.aviso, r.pendente);
      else setError(r.erro);
    } finally {
      setBusy(false);
    }
  };

  if (cadastrando) {
    return (
      <>
        <ModalHeader title="Cadastrar condomínio novo" onClose={() => setCadastrando(false)} />
        <div className="p-5">
          <CadastroRapidoCondominio
            existentes={condominios}
            nomeInicial={nomeBuscado}
            onCancelar={() => setCadastrando(false)}
            onEscolherExistente={(id) => {
              setCondominioId(id);
              setCadastrando(false);
            }}
            onCriado={(c, pendente) => {
              onCondominioCriado?.(c, pendente);
              setCondominioId(c.id);
              setCadastrando(false);
            }}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <ModalHeader title="Nova Ordem de Serviço" onClose={onClose} />
      {ehTecnico && condominios.length === 0 ? (
        // O técnico só abre OS em condomínio onde já tem OS; sem nenhum, o
        // seletor ficaria vazio sem explicação.
        <div className="p-5 flex flex-col gap-4">
          <p className="text-[13px] text-amx-muted">
            Você ainda não tem OS em nenhum condomínio. Peça ao escritório para abrir a OS.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            {podeCadastrar && (
              <Button type="button" onClick={() => abrirCadastro('')}>
                Cadastrar condomínio novo
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          </div>
        </div>
      ) : (
      <form onSubmit={handleSubmit} className="p-5 flex flex-col gap-4">
        <Field label="Condomínio" required>
          <CondominioSelect
            condominios={condominios}
            valor={condominioId}
            onChange={setCondominioId}
            onCadastrarNovo={podeCadastrar ? abrirCadastro : undefined}
            onAtualizar={onAtualizarCondominios}
          />
        </Field>
        <Field label="Tipo" required>
          <Select value={tipo} onChange={(e) => setTipo(e.target.value as OsTipo)}>
            <option value="preventiva">Preventiva</option>
            <option value="corretiva">Corretiva</option>
          </Select>
        </Field>
        {tipo === 'corretiva' ? (
          <p className="text-xs font-semibold text-amx-red-hover">
            Corretiva é sempre urgente: o técnico tem até 3h para chegar. Técnicos de corretiva, gestores e secretária recebem aviso no Telegram.
          </p>
        ) : (
          <Field label="Prioridade" hint="Preventiva atrasada 48h ou mais além do dia da visita sobe para Alta.">
            <Select value={prioridade} onChange={(e) => setPrioridade(e.target.value as '' | OsPrioridadeManual)}>
              <option value="">Média (padrão)</option>
              <option value="alta">Alta</option>
              <option value="media">Média</option>
              <option value="baixa">Baixa</option>
            </Select>
          </Field>
        )}
        {tipo === 'corretiva' && (
          <div className="flex flex-col gap-4 rounded-lg border border-amx-red/40 bg-amx-red/5 p-3">
            <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-red-hover">CHAMADO</p>
            <Field label="Problema relatado" required>
              <Textarea
                id="nova-os-problema"
                rows={2}
                value={descricaoProblema}
                onChange={(e) => setDescricaoProblema(e.target.value)}
                placeholder="Ex.: bomba 2 não liga, caixa superior em 20%"
              />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Quem chamou">
                <Input id="nova-os-solicitante" value={solicitanteNome} onChange={(e) => setSolicitanteNome(e.target.value)} placeholder="Sr. José (zelador)" />
              </Field>
              <Field label="Telefone">
                <Input id="nova-os-telefone" type="tel" value={solicitanteTelefone} onChange={(e) => setSolicitanteTelefone(e.target.value)} placeholder="(11) 90000-0000" />
              </Field>
            </div>
          </div>
        )}
        {!ehTecnico && (
          <Field label="Data da visita" hint="Define em qual dia a OS aparece na rota do técnico">
            <Input id="nova-os-data" type="date" value={dataProgramada} onChange={(e) => setDataProgramada(e.target.value)} />
          </Field>
        )}
        {/* Técnico abre a OS já como responsável (tecnicoId inicial): se escolhesse
            outro colega, ou ninguém, a OS sumiria da lista dele. */}
        {!ehTecnico && (
          <Field label="Técnico responsável" hint="Opcional — pode ser atribuído depois">
            <Select value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)}>
              <option value="">Não atribuído</option>
              {tecnicos.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}{sufixoPausa(pausasEquipe, t.id)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Observação" hint="Opcional — contexto inicial do serviço">
          <Textarea rows={3} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </Field>
        {error && <p className="text-xs font-semibold text-amx-red-hover">{error}</p>}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Criando...' : 'Criar OS'}
          </Button>
        </div>
      </form>
      )}
    </>
  );
}

export default function Home() {
  return (
    <AppShell>
      <OsListContent />
    </AppShell>
  );
}
