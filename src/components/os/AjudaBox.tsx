'use client';

// Pedir ajuda e técnico de apoio, dentro da OS.
//  - Técnico responsável, OS em andamento: "Pedir ajuda" (motivo + observação
//    curta). Precisa de sinal: sem sinal mostra "Sem sinal — ligue para o
//    plantão" (não entra na fila offline, é urgência de gente).
//  - Gestor, secretária e plantonista: veem o pedido (aberto/atendido), chamam
//    o técnico de apoio ou marcam "resolvido".
//  - Técnico de apoio: vê que está de apoio e deixa nota; foto vai pela aba Fotos.
import React, { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Select, Textarea } from '@/components/ui/Form';
import { MOTIVOS_AJUDA, estadoPedidoAjuda, rotuloMotivoAjuda, type MotivoAjuda } from '@/lib/os-ajuda';
import { podeChamarApoio, tecnicoApoiaOS, tecnicoPodePedirAjuda } from '@/lib/roles';
import { quandoCurto } from '@/lib/os-historico';
import type { OS, UserRole } from '@/lib/db';

type Pessoa = { id: string; nome: string };

export function AjudaBox({
  os,
  usuario,
  tecnicos,
  apoio,
  onMudou,
}: {
  os: OS;
  usuario: { id: string; role: UserRole } | null | undefined;
  /** Técnicos que podem ser chamados (a lista de Usuários; técnico recebe só {id, nome}). */
  tecnicos: Pessoa[];
  /** Nomes de quem já está de apoio. */
  apoio: Pessoa[];
  onMudou: (os: OS) => void;
}) {
  const encerrada = os.status === 'finalizada' || os.status === 'cancelada';
  const ehTecnico = usuario?.role === 'tecnico';
  const [plantonistas, setPlantonistas] = useState<Pessoa[]>([]);
  const [formAberto, setFormAberto] = useState(false);
  const [motivo, setMotivo] = useState<MotivoAjuda | ''>('');
  const [obs, setObs] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [semSinal, setSemSinal] = useState(false);
  const [escolhido, setEscolhido] = useState('');
  const [nota, setNota] = useState('');
  const [aviso, setAviso] = useState('');

  const estado = estadoPedidoAjuda(os);
  const sou = usuario?.id ?? '';
  const souResponsavel = ehTecnico && tecnicoPodePedirAjuda(sou, { tecnico_id: os.tecnico_id, status: 'em_andamento' });
  const podePedir = ehTecnico && !encerrada && tecnicoPodePedirAjuda(sou, os);
  const souApoio = ehTecnico && tecnicoApoiaOS(sou, os);
  const souPlantonista = plantonistas.some((p) => p.id === sou);
  const podeChamar = !encerrada && podeChamarApoio(usuario?.role, souPlantonista);

  // Quem está de plantão agora: serve para o aviso "sem sinal" e para o técnico
  // plantonista chamar apoio. Falha em silêncio (sem sinal não há o que mostrar).
  const precisaDoPlantao = ehTecnico && (podePedir || (!encerrada && !souApoio));
  useEffect(() => {
    if (!precisaDoPlantao) return;
    let cancelado = false;
    fetch('/api/plantao', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelado && d?.agora?.plantonistas) setPlantonistas((d.agora.plantonistas as Pessoa[]).map((p) => ({ id: p.id, nome: p.nome })));
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, [precisaDoPlantao]);

  const mostrar = podePedir || podeChamar || souApoio || estado !== 'nenhum' || apoio.length > 0;
  if (!mostrar) return null;

  const pedir = async () => {
    if (!motivo) {
      setErro('Escolha o motivo.');
      return;
    }
    setEnviando(true);
    setErro('');
    setSemSinal(false);
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 15_000);
      let res: Response;
      try {
        res = await fetch(`/api/os/${os.id}/ajuda`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ motivo, observacao: obs }),
          signal: ctl.signal,
        });
      } finally {
        clearTimeout(t);
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.os) {
        onMudou(data.os);
        setFormAberto(false);
        setMotivo('');
        setObs('');
      } else {
        setErro(data.error || 'Não foi possível pedir ajuda.');
      }
    } catch {
      setSemSinal(true);
    } finally {
      setEnviando(false);
    }
  };

  const agir = async (corpo: Record<string, unknown>) => {
    setEnviando(true);
    setErro('');
    setAviso('');
    try {
      const res = await fetch(`/api/os/${os.id}/ajuda`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.os) {
        onMudou(data.os);
        setEscolhido('');
      } else {
        setErro(data.error || 'Não foi possível salvar.');
      }
    } catch {
      setErro('Sem conexão. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  };

  const enviarNota = async () => {
    if (nota.trim().length < 2) return;
    setEnviando(true);
    setErro('');
    setAviso('');
    try {
      const res = await fetch(`/api/os/${os.id}/apoio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto: nota.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNota('');
        setAviso('Nota registrada no histórico.');
      } else {
        setErro(data.error || 'Não foi possível registrar a nota.');
      }
    } catch {
      setErro('Sem conexão. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  };

  const candidatos = tecnicos.filter((t) => t.id !== os.tecnico_id && !(os.tecnicos_apoio ?? []).includes(t.id));
  const nomeDe = (id: string) => apoio.find((a) => a.id === id)?.nome ?? tecnicos.find((t) => t.id === id)?.nome ?? 'Técnico';

  return (
    <div className="rounded-lg border border-amx-line bg-amx-panel-2 px-3.5 py-3 flex flex-col gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-muted">AJUDA E APOIO</p>
        {estado === 'aberto' && <Badge tone="warning">Pedido aberto</Badge>}
        {estado === 'atendido' && <Badge tone="success">Pedido atendido</Badge>}
        {souApoio && <Badge tone="info">Você está de apoio</Badge>}
      </div>

      {estado !== 'nenhum' && (
        <p className="text-[13px] text-white">
          {rotuloMotivoAjuda(os.ajuda_motivo)}
          {os.ajuda_obs ? `: ${os.ajuda_obs}` : ''}
          <span className="block text-xs text-amx-muted">
            Pedido às {quandoCurto(os.ajuda_pedida_em ? new Date(os.ajuda_pedida_em).toISOString() : undefined)}
            {estado === 'atendido' && os.ajuda_atendida_por ? ` · atendido por ${os.ajuda_atendida_por}` : ''}
          </span>
        </p>
      )}

      {apoio.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-amx-muted">Técnicos de apoio</p>
          <ul className="flex flex-col gap-1.5">
            {(os.tecnicos_apoio ?? apoio.map((a) => a.id)).map((id) => (
              <li key={id} className="flex items-center justify-between gap-2 text-[13px] text-white">
                <span className="min-w-0 break-words">{nomeDe(id)}</span>
                {podeChamar && (
                  <Button size="sm" variant="secondary" disabled={enviando} onClick={() => agir({ acao: 'tirar_apoio', tecnico_id: id })} className="min-h-[40px]">
                    Tirar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {podePedir && estado !== 'aberto' && (
        formAberto ? (
          <div className="flex flex-col gap-3">
            <Field label="Do que você precisa?" required>
              <Select id="ajuda-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoAjuda | '')}>
                <option value="">Escolha...</option>
                {MOTIVOS_AJUDA.map((m) => (
                  <option key={m.valor} value={m.valor}>
                    {m.rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Observação curta" required={motivo === 'outro'}>
              <Textarea rows={2} maxLength={300} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: bomba de 5 cv, não consigo tirar sozinho." />
            </Field>
            {semSinal && (
              <div role="alert" className="rounded-lg border border-amx-red bg-amx-red/10 px-3 py-2.5 flex flex-col gap-1">
                <p className="text-[13px] font-semibold text-amx-red-hover">Sem sinal — ligue para o plantão.</p>
                <p className="text-xs text-white">
                  {plantonistas.length > 0 ? `De plantão agora: ${plantonistas.map((p) => p.nome).join(', ')}. ` : ''}
                  O pedido de ajuda precisa de internet e não fica guardado no aparelho.
                </p>
              </div>
            )}
            {erro && <p className="text-xs font-semibold text-amx-red-hover">{erro}</p>}
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" onClick={pedir} disabled={enviando} className="min-h-[44px]">
                {enviando ? 'Enviando...' : semSinal ? 'Tentar de novo' : 'Enviar pedido'}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setFormAberto(false)} disabled={enviando} className="min-h-[44px]">
                Voltar
              </Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setFormAberto(true)} className="w-fit min-h-[44px]">
            Pedir ajuda
          </Button>
        )
      )}
      {podePedir && estado === 'aberto' && <p className="text-xs text-amx-muted">Pedido enviado ao escritório e ao plantão. Aguarde o retorno.</p>}
      {souResponsavel && estado === 'atendido' && apoio.length === 0 && <p className="text-xs text-amx-muted">O escritório marcou o pedido como resolvido.</p>}

      {podeChamar && (
        <div className="flex flex-col gap-2">
          <Field label="Chamar técnico de apoio">
            <Select id="ajuda-apoio" value={escolhido} onChange={(e) => setEscolhido(e.target.value)} disabled={candidatos.length === 0}>
              <option value="">{candidatos.length === 0 ? 'Nenhum técnico livre' : 'Escolha o técnico...'}</option>
              {candidatos.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" disabled={!escolhido || enviando} onClick={() => agir({ acao: 'chamar_apoio', tecnico_id: escolhido })} className="min-h-[44px]">
              {enviando ? 'Enviando...' : 'Chamar apoio'}
            </Button>
            {estado === 'aberto' && (
              <Button size="sm" variant="secondary" disabled={enviando} onClick={() => agir({ acao: 'resolver' })} className="min-h-[44px]">
                Marcar como resolvido
              </Button>
            )}
          </div>
        </div>
      )}

      {souApoio && (
        <div className="flex flex-col gap-2">
          <Field label="Nota para a OS" hint="Vai para o histórico. Fotos: aba Fotos.">
            <Textarea rows={2} maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" disabled={nota.trim().length < 2 || enviando} onClick={enviarNota} className="w-fit min-h-[44px]">
            Registrar nota
          </Button>
        </div>
      )}

      {aviso && <p className="text-xs font-semibold text-amx-green">{aviso}</p>}
      {erro && !formAberto && <p className="text-xs font-semibold text-amx-red-hover">{erro}</p>}
    </div>
  );
}
