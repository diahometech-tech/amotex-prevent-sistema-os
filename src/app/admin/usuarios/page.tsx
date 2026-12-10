'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Modal, ModalHeader } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, Input, Select } from '@/components/ui/Form';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { ROLE_LABELS } from '@/lib/permissions';
import { PlantaoCard } from '@/components/equipe/PlantaoCard';
import { Paginacao } from '@/components/ui/Paginacao';
import { SeletorRegioes } from '@/components/equipe/SeletorRegioes';
import { usePaginacao } from '@/lib/usePaginacao';
import type { Condominio, Especialidade, UserRole } from '@/lib/db';

// Shape de src/app/api/users/route.ts `safe()` — User sem senha_hash.
interface UserRow {
  id: string;
  nome: string;
  login: string;
  papel: UserRole;
  condominio_id?: string;
  especialidade?: Especialidade;
  telegram_chat_id?: string;
  app_ativo?: boolean; // notificação do app ligada em algum aparelho
  de_plantao?: boolean;
  regioes_atuacao?: string[];
  ativo: boolean;
  criado_em: string;
}

const ESPECIALIDADE_LABEL: Record<Especialidade | '', string> = {
  '': 'Corretiva e preventiva',
  corretiva: 'Corretiva (urgências)',
  preventiva: 'Preventiva (rota mensal)',
};

const TELEGRAM_HINT =
  'Para receber aviso de corretiva. A pessoa abre o bot de avisos da Amotex no Telegram e envia /start; o bot responde com o número.';

const PAPEL_TONE: Record<UserRole, 'red' | 'info' | 'navy' | 'neutral'> = {
  admin: 'red',
  secretaria: 'neutral',
  tecnico: 'info',
  sindico: 'navy',
};

function UsuariosContent() {
  const user = useAmxUser();
  const [users, setUsers] = useState<UserRow[]>([]);
  const listaRef = useRef<HTMLDivElement>(null);
  const paginacao = usePaginacao(users, { chave: 'usuarios' });
  const [condominios, setCondominios] = useState<Condominio[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [msg, setMsg] = useState('');

  const [createForm, setCreateForm] = useState({
    nome: '',
    login: '',
    senha: '',
    papel: 'tecnico' as UserRole,
    condominio_id: '',
    especialidade: '' as Especialidade | '',
    regioes_atuacao: [] as string[],
    telegram_chat_id: '',
  });

  const [editTarget, setEditTarget] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState({
    papel: 'tecnico' as UserRole,
    condominio_id: '',
    especialidade: '' as Especialidade | '',
    regioes_atuacao: [] as string[],
    telegram_chat_id: '',
  });
  const [confirmandoPerfil, setConfirmandoPerfil] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [novaSenha, setNovaSenha] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  const [confirmandoReset, setConfirmandoReset] = useState(false);

  const condominioNome = (id?: string) => condominios.find((c) => c.id === id)?.nome;

  const load = async () => {
    try {
      const res = await fetch('/api/users', { cache: 'no-store' });
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users || []);
      }
    } catch {
      setMsg('Erro de conexão ao carregar usuários.');
    }
  };

  const loadCondominios = async () => {
    try {
      const res = await fetch('/api/condominios', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setCondominios(data.condominios || []);
      }
    } catch {
      // Só alimenta o seletor de síndico — falha aqui não impede o resto da tela.
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load()/loadCondominios() só fazem setState depois do primeiro await
    Promise.all([load(), loadCondominios()]).finally(() => setLoading(false));
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    if (createForm.papel === 'sindico' && !createForm.condominio_id) {
      setCreateError('Selecione o condomínio do síndico.');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: createForm.nome,
          login: createForm.login,
          senha: createForm.senha,
          papel: createForm.papel,
          condominio_id: createForm.papel === 'sindico' ? createForm.condominio_id : undefined,
          especialidade: createForm.papel === 'tecnico' ? createForm.especialidade : undefined,
          regioes_atuacao: createForm.papel === 'tecnico' ? createForm.regioes_atuacao : undefined,
          telegram_chat_id: createForm.telegram_chat_id || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg(`"${createForm.login}" criado.`);
        setCreateForm({ nome: '', login: '', senha: '', papel: 'tecnico', condominio_id: '', especialidade: '', regioes_atuacao: [], telegram_chat_id: '' });
        load();
      } else {
        setCreateError(data.error || 'Falha ao criar usuário.');
      }
    } catch {
      setCreateError('Erro de conexão.');
    } finally {
      setCreating(false);
    }
  };

  // O botão "Salvar" do formulário só abre a janela de confirmação; a API é
  // chamada em handleResetSenha, depois do "Gerar nova senha".
  const pedirConfirmacaoReset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !novaSenha) return;
    setConfirmandoReset(true);
  };

  const handleResetSenha = async () => {
    setConfirmandoReset(false);
    if (!resetTarget || !novaSenha) return;
    setResetting(true);
    setResetError('');
    try {
      const res = await fetch(`/api/users/${resetTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha: novaSenha }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg(`Senha de "${resetTarget.login}" redefinida.`);
        setResetTarget(null);
        setNovaSenha('');
      } else {
        setResetError(data.error || 'Falha ao redefinir senha.');
      }
    } catch {
      setResetError('Erro de conexão.');
    } finally {
      setResetting(false);
    }
  };

  const abrirEdicao = (u: UserRow) => {
    setEditTarget(u);
    setEditForm({
      papel: u.papel,
      condominio_id: u.condominio_id ?? '',
      especialidade: u.especialidade ?? '',
      regioes_atuacao: u.regioes_atuacao ?? [],
      telegram_chat_id: u.telegram_chat_id ?? '',
    });
    setEditError('');
  };

  const trocouPerfil = !!editTarget && editForm.papel !== editTarget.papel;

  // "Salvar": se o perfil mudou, confirma antes (muda o que a pessoa vê e faz).
  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError('');
    if (editForm.papel === 'sindico' && !editForm.condominio_id) {
      setEditError('Selecione o condomínio do síndico.');
      return;
    }
    if (trocouPerfil) {
      setConfirmandoPerfil(true);
      return;
    }
    const erro = await salvarEdicao();
    if (erro) setEditError(erro);
  };

  const salvarEdicao = async (): Promise<string | void> => {
    if (!editTarget) return;
    setEditing(true);
    try {
      const papel = editForm.papel;
      const res = await fetch(`/api/users/${editTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          papel,
          ...(papel === 'sindico' ? { condominio_id: editForm.condominio_id } : {}),
          ...(papel === 'tecnico' ? { especialidade: editForm.especialidade, regioes_atuacao: editForm.regioes_atuacao } : {}),
          ...(papel !== 'sindico' ? { telegram_chat_id: editForm.telegram_chat_id } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data.error || 'Falha ao salvar.';
      const base = data.perfil
        ? `"${editTarget.login}" agora é ${data.perfil}. Vale na próxima tela que a pessoa abrir.`
        : `"${editTarget.login}" atualizado.`;
      setMsg(data.aviso ? `${base} ${data.aviso}` : base);
      setConfirmandoPerfil(false);
      setEditTarget(null);
      load();
    } catch {
      return 'Erro de conexão.';
    } finally {
      setEditing(false);
    }
  };

  const handleToggleAtivo = async (u: UserRow) => {
    setMsg('');
    const res = await fetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ativo: !u.ativo }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setMsg(`"${u.login}" ${u.ativo ? 'desativado' : 'ativado'}.`);
      load();
    } else {
      setMsg(data.error || 'Falha ao atualizar status.');
    }
  };

  // Confirmação dentro do sistema (ConfirmDialog), não window.confirm.
  const [excluindo, setExcluindo] = useState<UserRow | null>(null);
  const handleDelete = (u: UserRow) => setExcluindo(u);
  const confirmarExclusao = async (): Promise<string | void> => {
    const u = excluindo;
    if (!u) return;
    setMsg('');
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return data.error || 'Falha ao excluir usuário.';
    setExcluindo(null);
    setMsg(`Acesso de "${u.login}" excluído.`);
    load();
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
        <EmptyState title="Acesso negado" description="Só o gestor gerencia usuários." />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-4 sm:px-8 pt-6 pb-4 border-b border-amx-line">
        <h1 className="text-white">Gestão de Usuários</h1>
        <p className="text-xs text-amx-muted mt-1">Crie e gerencie acessos de técnicos, síndicos e administradores.</p>
      </div>

      <div className="flex-1 overflow-auto px-4 sm:px-8 py-6 flex flex-col gap-6 max-w-4xl">
        {msg && <p className="text-xs font-semibold text-amx-blue-light bg-amx-blue/10 rounded-lg px-3 py-2">{msg}</p>}

        <Card className="p-5">
          <p className="font-heading text-[11px] text-amx-muted uppercase tracking-wider mb-4">Novo acesso</p>
          <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome" required>
              <Input
                value={createForm.nome}
                onChange={(e) => setCreateForm({ ...createForm, nome: e.target.value })}
                required
                placeholder="Nome completo"
              />
            </Field>
            <Field label="Login" required hint="Identificador único de acesso">
              <Input
                value={createForm.login}
                onChange={(e) => setCreateForm({ ...createForm, login: e.target.value })}
                required
                placeholder="ex.: maria.tecnica"
              />
            </Field>
            <Field label="Senha" required>
              <Input
                type="text"
                value={createForm.senha}
                onChange={(e) => setCreateForm({ ...createForm, senha: e.target.value })}
                required
                placeholder="senha inicial"
              />
            </Field>
            <Field label="Papel" required>
              <Select
                value={createForm.papel}
                onChange={(e) => setCreateForm({ ...createForm, papel: e.target.value as UserRole })}
              >
                {Object.entries(ROLE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            {createForm.papel === 'tecnico' && (
              <Field label="Especialidade" hint="Quem atende corretiva recebe os avisos de urgência; preventiva entra no planejamento mensal">
                <Select
                  id="novo-especialidade"
                  value={createForm.especialidade}
                  onChange={(e) => setCreateForm({ ...createForm, especialidade: e.target.value as Especialidade | '' })}
                >
                  {Object.entries(ESPECIALIDADE_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {createForm.papel === 'tecnico' && (
              <Field label="Regiões de atuação" hint="Onde este técnico atende. Sem nenhuma marcada, atende qualquer região. Usado em Rotas › Sugerir por região e no planejamento do mês">
                <SeletorRegioes idPrefix="novo-regiao" value={createForm.regioes_atuacao} onChange={(regioes_atuacao) => setCreateForm({ ...createForm, regioes_atuacao })} />
              </Field>
            )}
            {createForm.papel !== 'sindico' && (
              <Field label="ID do Telegram" hint={TELEGRAM_HINT}>
                <Input
                  id="novo-telegram"
                  inputMode="numeric"
                  value={createForm.telegram_chat_id}
                  onChange={(e) => setCreateForm({ ...createForm, telegram_chat_id: e.target.value })}
                  placeholder="ex.: 123456789"
                />
              </Field>
            )}
            {createForm.papel === 'sindico' && (
              <Field label="Condomínio" required hint="Síndico só enxerga o próprio condomínio" >
                <Select
                  value={createForm.condominio_id}
                  onChange={(e) => setCreateForm({ ...createForm, condominio_id: e.target.value })}
                  required
                >
                  <option value="">Selecione...</option>
                  {condominios.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="md:col-span-2 flex items-center justify-between gap-4">
              {createError && <span className="text-xs font-semibold text-amx-red-hover">{createError}</span>}
              <Button type="submit" disabled={creating} className="ml-auto">
                {creating ? 'Criando...' : '+ Criar acesso'}
              </Button>
            </div>
          </form>
        </Card>

        <PlantaoCard onChange={load} />

        {users.length === 0 ? (
          <EmptyState title="Nenhum usuário cadastrado" />
        ) : (
          <div ref={listaRef} className="flex flex-col gap-2">
            {paginacao.itensDaPagina.map((u) => (
              <Card key={u.id} className="p-4 flex items-center gap-3 flex-wrap">
                <div className="min-w-[11rem] flex-1">
                  <p className="text-sm font-semibold text-white">{u.nome}</p>
                  <p className="text-xs text-amx-muted">{u.login}</p>
                </div>
                <Badge tone={PAPEL_TONE[u.papel]}>{ROLE_LABELS[u.papel]}</Badge>
                {u.papel === 'tecnico' && (
                  <span className="text-xs text-amx-muted">{ESPECIALIDADE_LABEL[u.especialidade ?? '']}</span>
                )}
                {u.papel === 'tecnico' && (
                  <span className="text-xs text-amx-muted">
                    {u.regioes_atuacao && u.regioes_atuacao.length > 0 ? `Atua em: ${u.regioes_atuacao.join(', ')}` : 'Atua em qualquer região'}
                  </span>
                )}
                {u.papel === 'tecnico' && u.de_plantao && <Badge tone="success">De plantão</Badge>}
                {u.papel !== 'sindico' && (
                  <Badge tone={u.telegram_chat_id ? 'success' : u.app_ativo ? 'neutral' : 'warning'}>
                    {u.telegram_chat_id ? 'Telegram ok' : 'Sem Telegram'}
                  </Badge>
                )}
                {u.papel !== 'sindico' && u.app_ativo && <Badge tone="success">App</Badge>}
                {u.papel === 'sindico' && (
                  <span className="text-xs text-amx-muted">{condominioNome(u.condominio_id) || 'sem condomínio'}</span>
                )}
                <Badge tone={u.ativo ? 'success' : 'neutral'}>{u.ativo ? 'Ativo' : 'Inativo'}</Badge>
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <Button type="button" size="sm" variant="secondary" onClick={() => abrirEdicao(u)}>
                    Editar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setResetTarget(u);
                      setNovaSenha('');
                      setResetError('');
                    }}
                  >
                    Resetar senha
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => handleToggleAtivo(u)}>
                    {u.ativo ? 'Desativar' : 'Ativar'}
                  </Button>
                  <Button type="button" size="sm" variant="danger" onClick={() => handleDelete(u)}>
                    Excluir
                  </Button>
                </div>
              </Card>
            ))}
            <Paginacao p={paginacao} rotuloItens="usuários" alvoRolagem={listaRef} />
          </div>
        )}
      </div>

      <Modal open={!!editTarget} onClose={() => setEditTarget(null)} maxWidth="max-w-sm">
        <ModalHeader title={`Editar — ${editTarget?.nome ?? ''}`} onClose={() => setEditTarget(null)} />
        <form onSubmit={handleEdit} className="p-5 flex flex-col gap-4">
          <Field
            label="Perfil"
            hint={editTarget?.id === user?.id ? 'Você não pode trocar o próprio perfil.' : 'Define o que a pessoa vê e faz no sistema.'}
          >
            <Select
              id="editar-perfil"
              value={editForm.papel}
              disabled={editTarget?.id === user?.id}
              onChange={(e) => setEditForm({ ...editForm, papel: e.target.value as UserRole })}
            >
              {Object.entries(ROLE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          {editForm.papel === 'sindico' && (
            <Field label="Condomínio" required hint="Síndico só enxerga o próprio condomínio">
              <Select
                id="editar-condominio"
                value={editForm.condominio_id}
                onChange={(e) => setEditForm({ ...editForm, condominio_id: e.target.value })}
                required
              >
                <option value="">Selecione...</option>
                {condominios.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {editForm.papel === 'tecnico' && (
            <Field label="Especialidade">
              <Select
                id="editar-especialidade"
                value={editForm.especialidade}
                onChange={(e) => setEditForm({ ...editForm, especialidade: e.target.value as Especialidade | '' })}
              >
                {Object.entries(ESPECIALIDADE_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {editForm.papel === 'tecnico' && (
            <Field label="Regiões de atuação" hint="Sem nenhuma marcada, atende qualquer região">
              <SeletorRegioes idPrefix="editar-regiao" value={editForm.regioes_atuacao} onChange={(regioes_atuacao) => setEditForm({ ...editForm, regioes_atuacao })} />
            </Field>
          )}
          {editForm.papel !== 'sindico' && (
            <Field label="ID do Telegram" hint={TELEGRAM_HINT}>
              <Input
                id="editar-telegram"
                inputMode="numeric"
                value={editForm.telegram_chat_id}
                onChange={(e) => setEditForm({ ...editForm, telegram_chat_id: e.target.value })}
                placeholder="ex.: 123456789"
              />
            </Field>
          )}
          {editError && <p className="text-xs font-semibold text-amx-red-hover">{editError}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={editing}>
              {editing ? 'Salvando...' : 'Salvar'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmandoPerfil && !!editTarget}
        titulo="Trocar o perfil?"
        confirmarLabel="Trocar perfil"
        cancelarLabel="Voltar"
        onConfirm={salvarEdicao}
        onClose={() => setConfirmandoPerfil(false)}
      >
        {editTarget && (
          <>
            <p>
              <b className="text-white">{editTarget.nome}</b> passa de {ROLE_LABELS[editTarget.papel]} para{' '}
              <b className="text-white">{ROLE_LABELS[editForm.papel]}</b>. O que a pessoa vê e pode fazer muda na próxima
              tela que ela abrir.
            </p>
            {editTarget.papel === 'tecnico' && (
              <p>Ela sai do plantão e perde a especialidade. As OS em aberto continuam no nome dela até você passar para outro técnico.</p>
            )}
            {editTarget.papel === 'sindico' && <p>Ela deixa de ser ligada ao condomínio.</p>}
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!excluindo}
        titulo="Excluir este acesso?"
        confirmarLabel="Excluir acesso"
        perigo
        onConfirm={confirmarExclusao}
        onClose={() => setExcluindo(null)}
      >
        {excluindo && (
          <p>
            <b className="text-white">{excluindo.nome}</b> ({excluindo.login}) perde o acesso de vez. Não tem como desfazer.
          </p>
        )}
        <p>Se a pessoa só saiu da equipe, prefira &quot;Desativar&quot;: o nome continua nas OS que ela atendeu.</p>
      </ConfirmDialog>

      <Modal open={!!resetTarget} onClose={() => setResetTarget(null)} maxWidth="max-w-sm">
        <ModalHeader title={`Redefinir senha — ${resetTarget?.login ?? ''}`} onClose={() => setResetTarget(null)} />
        <form onSubmit={pedirConfirmacaoReset} className="p-5 flex flex-col gap-4">
          <Field label="Nova senha" required>
            <Input
              type="text"
              value={novaSenha}
              onChange={(e) => setNovaSenha(e.target.value)}
              required
              autoFocus
            />
          </Field>
          {resetError && <p className="text-xs font-semibold text-amx-red-hover">{resetError}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={resetting || !novaSenha}>
              {resetting ? 'Salvando...' : 'Salvar'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmandoReset}
        titulo="Gerar nova senha"
        confirmarLabel="Gerar nova senha"
        cancelarLabel="Cancelar"
        perigo
        onConfirm={handleResetSenha}
        onClose={() => setConfirmandoReset(false)}
      >
        <p>
          Gerar nova senha para <b className="text-white">{resetTarget?.nome.split(' ')[0]}</b>? A senha atual dele para de funcionar na hora.
        </p>
      </ConfirmDialog>
    </div>
  );
}

export default function UsuariosAdmin() {
  return (
    <AppShell>
      <UsuariosContent />
    </AppShell>
  );
}
