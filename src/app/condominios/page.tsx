'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Modal, ModalHeader } from '@/components/ui/Modal';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { CondominioForm, type CondominioFormData } from '@/components/cadastro/CondominioForm';
import { ImportarCondominios } from '@/components/cadastro/ImportarCondominios';
import { CadastroRapidoCondominio } from '@/components/cadastro/CadastroRapidoCondominio';
import { isEscritorio, podeCadastrarCondominioRapido, podeEditarCondominio } from '@/lib/roles';
import { Paginacao } from '@/components/ui/Paginacao';
import { usePaginacao } from '@/lib/usePaginacao';
import { CampoBusca } from '@/components/ui/CampoBusca';
import { filtrarCondominios } from '@/lib/busca-texto';
import type { Condominio } from '@/lib/db';
import { cadastroIncompleto } from '@/lib/cadastro-incompleto';
import { AvisoDadosSalvos } from '@/components/os/AvisoDadosSalvos';
import { SeloAguardandoEnvio } from '@/components/ui/SeloAguardandoEnvio';
import { cadastrarCondominio } from '@/lib/cadastro-sem-sinal';
import { comPendentes } from '@/lib/cadastros-da-fila';
import { ouvirFila } from '@/lib/fila-envio';
import { salvoEm } from '@/lib/offline-cache';
import { useCadastrosPendentes } from '@/lib/useCadastrosPendentes';

interface CondominiosResponse {
  condominios?: Condominio[];
  error?: string;
}

export default function CondominiosPage() {
  return (
    <AppShell>
      <CondominiosContent />
    </AppShell>
  );
}

function CondominiosContent() {
  const user = useAmxUser();
  const router = useRouter();
  // Do servidor + o que foi cadastrado sem sinal e ainda está na fila.
  const pendentes = useCadastrosPendentes();
  const [doServidor, setCondominios] = useState<Condominio[]>([]);
  const condominios = useMemo(() => comPendentes(doServidor, pendentes.condominios), [doServidor, pendentes]);
  const [dadosSalvosEm, setDadosSalvosEm] = useState<string | null>(null);
  // A cópia do aparelho não tem CNPJ nem contrato: não dá para dizer o que falta.
  const incompleto = (c: Condominio) => !dadosSalvosEm && !pendentes.ids.has(c.id) && cadastroIncompleto(c);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  // Incrementa pra recarregar a lista depois de uma importação em lote.
  const [recarregar, setRecarregar] = useState(0);
  const listaRef = useRef<HTMLDivElement>(null);
  const [busca, setBusca] = useState('');
  // Cadastro rápido do técnico (10/12) e filtro "Para revisar" do escritório.
  const [showRapido, setShowRapido] = useState(false);
  // 'incompletos' (17/12): condomínio ativo com algum dado faltando (src/lib/cadastro-incompleto.ts).
  // Link do aviso do Início abre já filtrado: /condominios?filtro=incompletos
  const [filtro, setFiltro] = useState<'todos' | 'revisar' | 'incompletos'>(() => {
    const f = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('filtro');
    return f === 'incompletos' || f === 'revisar' ? f : 'todos';
  });
  const totalRevisar = useMemo(() => condominios.filter((c) => c.pendente_revisao).length, [condominios]);
  const totalIncompletos = useMemo(() => (dadosSalvosEm ? 0 : doServidor.filter(cadastroIncompleto).length), [doServidor, dadosSalvosEm]);
  // Filtra antes de paginar; a página volta para 1 quando o termo muda.
  const filtrados = useMemo(() => {
    const base =
      filtro === 'revisar'
        ? condominios.filter((c) => c.pendente_revisao)
        : filtro === 'incompletos'
          ? doServidor.filter(cadastroIncompleto)
          : condominios;
    return filtrarCondominios(base, busca);
  }, [condominios, doServidor, busca, filtro]);
  const paginacao = usePaginacao(filtrados, { chave: 'condominios', redefinirQuando: `${busca}|${filtro}` });

  useEffect(() => {
    const loadCondominios = async () => {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch('/api/condominios');
        const data: CondominiosResponse = await response.json();

        if (!response.ok || data.error) {
          setError(data.error || 'Erro ao carregar condomínios');
          setCondominios([]);
          return;
        }

        setCondominios(data.condominios ?? []);
        setDadosSalvosEm(salvoEm(response));
      } catch {
        setError('Erro ao carregar condomínios');
        setCondominios([]);
      } finally {
        setLoading(false);
      }
    };

    loadCondominios();
  }, [recarregar]);

  // Cadastro guardado que acabou de subir: entra na lista de verdade.
  useEffect(
    () =>
      ouvirFila((e) => {
        if (e.tipo === 'condominio_enviado') setCondominios((prev) => [...prev.filter((c) => c.id !== e.condominio.id), e.condominio]);
      }),
    []
  );

  const handleCreateCondominio = async (data: CondominioFormData) => {
    try {
      setSubmitting(true);
      setSubmitError(null);

      const r = await cadastrarCondominio(user?.role, { ...data });
      if (!r.ok) {
        setSubmitError(r.erro);
        return;
      }
      // Guardado no aparelho aparece pela fila, com o selo "Aguardando envio".
      if (!r.pendente) setCondominios((prev) => [...prev, r.dado]);
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return null;
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-6">
        <h1 className="text-white">Condomínios</h1>
        {podeCadastrarCondominioRapido(user.role) && (
          <Button className="min-h-[44px]" onClick={() => setShowRapido(true)}>
            + Cadastrar condomínio novo
          </Button>
        )}
        {podeEditarCondominio(user.role) && (
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <Button variant="secondary" onClick={() => setShowImport(true)}>
              Importar planilha
            </Button>
            <Button variant="secondary" onClick={() => { window.location.href = '/api/condominios/exportar'; }}>
              Exportar planilha
            </Button>
            <Button
              onClick={() => {
                setShowForm(true);
                setSubmitError(null);
              }}
            >
              + Novo Condomínio
            </Button>
          </div>
        )}
      </div>

      <div className="mb-4 empty:hidden">
        <AvisoDadosSalvos em={dadosSalvosEm} onAtualizar={() => setRecarregar((n) => n + 1)} />
      </div>
      {error && (
        <div className="mb-4 p-3 bg-amx-red/12 border border-amx-red/30 rounded-lg text-amx-red-hover text-xs font-semibold">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : condominios.length === 0 ? (
        <EmptyState
          title={podeEditarCondominio(user.role) ? 'Nenhum condomínio cadastrado' : 'Nenhum condomínio por aqui'}
          description={
            podeEditarCondominio(user.role)
              ? 'Comece a criar um novo condomínio para gerenciar as OS'
              : user.role === 'tecnico'
                ? 'Nenhum condomínio cadastrado ainda.'
                : 'Peça ao gestor para cadastrar os condomínios.'
          }
          action={
            podeCadastrarCondominioRapido(user.role) ? (
              <Button variant="primary" className="min-h-[44px]" onClick={() => setShowRapido(true)}>
                + Cadastrar condomínio novo
              </Button>
            ) : podeEditarCondominio(user.role) ? (
              <Button
                variant="primary"
                onClick={() => {
                  setShowForm(true);
                  setSubmitError(null);
                }}
              >
                + Novo Condomínio
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div ref={listaRef} className="space-y-3">
          <CampoBusca
            valor={busca}
            onChange={setBusca}
            placeholder="Buscar por nome, endereço, bairro, cidade ou região"
            rotulo="Buscar condomínio"
          />
          {isEscritorio(user.role) && totalIncompletos > 0 && filtro !== 'incompletos' && (
            <button
              type="button"
              onClick={() => setFiltro('incompletos')}
              className="w-full text-left rounded-lg border border-amx-amber/40 bg-amx-amber/10 px-3 py-2 min-h-[44px] text-xs font-semibold text-amx-amber"
            >
              {totalIncompletos === 1 ? '1 condomínio está com dados faltando.' : `${totalIncompletos} condomínios estão com dados faltando.`} Toque para ver quais.
            </button>
          )}
          {isEscritorio(user.role) && (totalRevisar > 0 || totalIncompletos > 0 || filtro !== 'todos') && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtro da lista">
              {([
                ['todos', 'Todos'],
                ...(totalRevisar > 0 || filtro === 'revisar' ? [['revisar', `Para revisar (${totalRevisar})`]] : []),
                ...(totalIncompletos > 0 || filtro === 'incompletos' ? [['incompletos', `Faltam dados (${totalIncompletos})`]] : []),
              ] as ['todos' | 'revisar' | 'incompletos', string][]).map(([valor, rotulo]) => (
                <button
                  key={valor}
                  type="button"
                  aria-pressed={filtro === valor}
                  onClick={() => setFiltro(valor)}
                  className={`font-heading text-[11px] font-semibold tracking-wider uppercase px-3.5 py-2 min-h-[44px] rounded-full transition-colors ${
                    filtro === valor ? 'bg-amx-blue text-white' : 'border border-amx-line text-amx-muted hover:text-white'
                  }`}
                >
                  {rotulo}
                </button>
              ))}
            </div>
          )}
          {filtrados.length === 0 && (
            <div className="py-8 flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-amx-muted">
                {filtro !== 'todos' && !busca.trim() ? (filtro === 'revisar' ? 'Nenhum condomínio para revisar.' : 'Nenhum condomínio com dados faltando.') : <>Nenhum condomínio encontrado para &lsquo;{busca.trim()}&rsquo;</>}
              </p>
              {podeCadastrarCondominioRapido(user.role) && (
                <Button variant="secondary" className="min-h-[44px]" onClick={() => setShowRapido(true)}>
                  Não achou? Cadastrar condomínio
                </Button>
              )}
            </div>
          )}
          {paginacao.itensDaPagina.map((condominio) => (
            <Link
              key={condominio.id}
              href={`/condominios/${condominio.id}`}
              className="block"
            >
              <Card className="cursor-pointer hover:border-amx-muted transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  {/* basis-48: o nome guarda ~12rem; sem espaço, os selos descem para a linha de baixo (18/12). */}
                  <div className="flex-1 min-w-0 basis-48 break-words">
                    <h3 className="font-semibold text-white mb-1">
                      {condominio.nome}
                    </h3>
                    {condominio.endereco && (
                      <p className="text-sm text-amx-muted mb-1">
                        {condominio.endereco}
                      </p>
                    )}
                    {condominio.administradora && (
                      <p className="text-xs text-amx-muted">
                        {condominio.administradora}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {pendentes.ids.has(condominio.id) && <SeloAguardandoEnvio />}
                    {condominio.pendente_revisao && (
                      <Badge tone="warning">{isEscritorio(user.role) ? 'Novo — revisar' : 'Aguardando revisão'}</Badge>
                    )}
                    {isEscritorio(user.role) && incompleto(condominio) && <Badge tone="warning">Faltam dados</Badge>}
                    <Badge
                      tone={
                        condominio.monitoramento_ativo ? 'success' : 'neutral'
                      }
                    >
                      {condominio.monitoramento_ativo
                        ? 'Monitorado'
                        : 'Sem monitoramento'}
                    </Badge>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
          <Paginacao p={paginacao} rotuloItens="condomínios" alvoRolagem={listaRef} />
        </div>
      )}

      <Modal open={showRapido} onClose={() => setShowRapido(false)} maxWidth="max-w-2xl">
        {showRapido && (
          <>
            <ModalHeader title="Cadastrar condomínio novo" onClose={() => setShowRapido(false)} />
            <div className="p-5">
              <CadastroRapidoCondominio
                existentes={condominios}
                nomeInicial={busca.trim()}
                onCancelar={() => setShowRapido(false)}
                onEscolherExistente={(id) => {
                  setShowRapido(false);
                  router.push(`/condominios/${id}`);
                }}
                onCriado={(c, pendente) => {
                  // Abre o condomínio novo na aba Contatos (padrão do técnico) para já
                  // cadastrar síndico, zelador ou quem mais responder lá (18/12).
                  if (!pendente) setCondominios((prev) => [c, ...prev]);
                  setShowRapido(false);
                  setBusca('');
                  router.push(`/condominios/${c.id}?novo=1`);
                }}
              />
            </div>
          </>
        )}
      </Modal>

      <Modal open={showImport} onClose={() => setShowImport(false)} maxWidth="max-w-2xl">
        {showImport && (
          <ImportarCondominios onClose={() => setShowImport(false)} onImported={() => setRecarregar((n) => n + 1)} />
        )}
      </Modal>

      <Modal
        open={showForm}
        onClose={() => {
          setShowForm(false);
          setSubmitError(null);
        }}
        maxWidth="max-w-2xl"
      >
        <ModalHeader
          title="Novo Condomínio"
          onClose={() => {
            setShowForm(false);
            setSubmitError(null);
          }}
        />
        <div className="p-5">
          {submitError && (
            <div className="mb-4 p-3 bg-amx-red/12 border border-amx-red/30 rounded text-amx-red-hover text-xs font-semibold">
              {submitError}
            </div>
          )}
          <CondominioForm
            onSubmit={handleCreateCondominio}
            onCancel={() => {
              setShowForm(false);
              setSubmitError(null);
            }}
            busy={submitting}
          />
        </div>
      </Modal>
    </div>
  );
}
