'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Form';
import { Modal, ModalHeader } from '@/components/ui/Modal';
import { obterLocalizacao } from '@/lib/localizacao-cliente';
import { hojeISO } from '@/lib/os-agenda';

// O técnico grava de onde costuma sair de casa (GPS do celular). O gestor usa esse
// ponto em Rotas > "Casa do técnico". Só o bairro/apelido aparece; a coordenada não.
export function MeuPontoDeSaidaModal({ open, onClose, userId }: { open: boolean; onClose: () => void; userId: string }) {
  const [rotuloAtual, setRotuloAtual] = useState<string | null>(null); // null = sem ponto cadastrado
  const [carregado, setCarregado] = useState(false);
  const [bairro, setBairro] = useState('');
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(`/api/rotas/dia?data=${hojeISO()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      const minha = (data.casas ?? []).find((c: { tecnico_id: string }) => c.tecnico_id === userId);
      setRotuloAtual(minha ? (minha.rotulo as string) : null);
      if (minha) setBairro(minha.rotulo ?? '');
    } catch {
      /* sem sinal: mostra como "não cadastrado" e deixa tentar gravar */
    } finally {
      setCarregado(true);
    }
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void carregar();
  }, [open, carregar]);

  const gravar = async () => {
    setErro('');
    setOk('');
    setBusy(true);
    // Pede o GPS direto do toque (vários celulares ignoram o pedido fora do gesto).
    const loc = await obterLocalizacao();
    if (!loc) {
      setBusy(false);
      return setErro('Não consegui pegar a localização. Ligue o GPS do celular, permita o acesso e tente de novo.');
    }
    const res = await fetch(`/api/users/${userId}/partida`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: 'gps', lat: loc.lat, lng: loc.lng, rotulo: bairro.trim() }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setErro(data.error || 'Erro de conexão.');
    setRotuloAtual(data.rotulo ?? '');
    setOk('Pronto. O gestor já pode montar a rota saindo da sua casa.');
  };

  const limpar = async () => {
    setErro('');
    setOk('');
    setBusy(true);
    const res = await fetch(`/api/users/${userId}/partida`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: 'limpar' }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setErro('Não foi possível apagar. Tente de novo.');
    setRotuloAtual(null);
    setBairro('');
    setOk('Ponto de saída apagado.');
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="max-w-sm">
      <ModalHeader title="Meu ponto de saída" subtitle="De onde você costuma sair para a primeira visita" onClose={onClose} />
      <div className="p-5 space-y-4">
        <p className="text-sm text-white">
          {!carregado
            ? 'Carregando...'
            : rotuloAtual === null
              ? 'Ainda não cadastrado. Quando o gestor escolher "Casa do técnico", a rota sai daqui.'
              : `Cadastrado: casa${rotuloAtual ? ` (${rotuloAtual})` : ''}.`}
        </p>
        <Field label="Bairro ou apelido do lugar" hint="Opcional. Aparece na rota, por exemplo: Saindo de: casa (Jabaquara).">
          <Input value={bairro} maxLength={40} onChange={(e) => setBairro(e.target.value)} placeholder="Ex.: Jabaquara" />
        </Field>
        <p className="text-[12px] text-amx-muted">Fique no lugar de onde sai e toque no botão. O celular pede permissão para usar o GPS.</p>
        <Button type="button" className="w-full min-h-11" disabled={busy} onClick={gravar}>
          {busy ? 'Gravando...' : 'Usar minha localização atual como casa/ponto de saída'}
        </Button>
        {rotuloAtual !== null && (
          <Button type="button" variant="secondary" className="w-full min-h-11" disabled={busy} onClick={limpar}>
            Apagar meu ponto de saída
          </Button>
        )}
        {erro && <p className="text-xs font-semibold text-amx-red-hover">{erro}</p>}
        {ok && <p className="text-xs font-semibold text-amx-green">{ok}</p>}
      </div>
    </Modal>
  );
}
