'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Modal, ModalHeader } from '@/components/ui/Modal';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { CondominioForm, type CondominioFormData } from '@/components/cadastro/CondominioForm';
import { ImportarCondominios } from '@/components/cadastro/ImportarCondominios';
import { podeEditarCondominio } from '@/lib/roles';
import { Paginacao } from '@/components/ui/Paginacao';
import { usePaginacao } from '@/lib/usePaginacao';
import { CampoBusca } from '@/components/ui/CampoBusca';
import { filtrarCondominios } from '@/lib/busca-texto';
import type { Condominio } from '@/lib/db';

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
  const [condominios, setCondominios] = useState<Condominio[]>([]);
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
  // Filtra antes de paginar; a página volta para 1 quando o termo muda.
  const filtrados = useMemo(() => filtrarCondominios(condominios, busca), [condominios, busca]);
  const paginacao = usePaginacao(filtrados, { chave: 'condominios', redefinirQuando: busca });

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
      } catch {
        setError('Erro ao carregar condomínios');
        setCondominios([]);
      } finally {
        setLoading(false);
      }
    };

    loadCondominios();
  }, [recarregar]);

  const handleCreateCondominio = async (data: CondominioFormData) => {
    try {
      setSubmitting(true);
      setSubmitError(null);

      const response = await fetch('/api/condominios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      const result: { condominio?: Condominio; error?: string } =
        await response.json();

      if (!response.ok || result.error) {
        setSubmitError(result.error || 'Erro ao criar condomínio');
        return;
      }

      setCondominios([...condominios, result.condominio!]);
      setShowForm(false);
    } catch {
      setSubmitError('Erro ao criar condomínio');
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
        {podeEditarCondominio(user.role) && (
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <Button variant="secondary" onClick={() => setShowImport(true)}>
              Importar planilha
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
            podeEditarCondominio(user.role) ? (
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
          {filtrados.length === 0 && (
            <p className="py-8 text-center text-sm text-amx-muted">
              Nenhum condomínio encontrado para &lsquo;{busca.trim()}&rsquo;
            </p>
          )}
          {paginacao.itensDaPagina.map((condominio) => (
            <Link
              key={condominio.id}
              href={`/condominios/${condominio.id}`}
              className="block"
            >
              <Card className="cursor-pointer hover:border-amx-muted transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="flex-1">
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
              </Card>
            </Link>
          ))}
          <Paginacao p={paginacao} rotuloItens="condomínios" alvoRolagem={listaRef} />
        </div>
      )}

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
