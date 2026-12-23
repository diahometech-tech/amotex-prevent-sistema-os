'use client';

import { AvisoDadosSalvos } from '@/components/os/AvisoDadosSalvos';
import { comPendentes } from '@/lib/cadastros-da-fila';
import { useCadastrosPendentes } from '@/lib/useCadastrosPendentes';
import { buscarCondominiosAtualizados, repetirAteAtualizar, salvoEm } from '@/lib/offline-cache';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell, useAmxUser } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, Spinner } from '@/components/ui/EmptyState';
import { Input, Select } from '@/components/ui/Form';
import { OSModal } from '@/components/os/OSModal';
import { PausaTecnico } from '@/components/os/PausaTecnico';
import { PausasDaEquipe } from '@/components/os/PausasDaEquipe';
import { PlanejarPreventivas } from '@/components/os/PlanejarPreventivas';
import { PainelPreventivasMes } from '@/components/os/PainelPreventivasMes';
import { ReorganizarRotas } from '@/components/os/ReorganizarRotas';
import { ReagendarAtrasadas } from '@/components/os/ReagendarAtrasadas';
import { SugerirPorRegiao } from '@/components/os/SugerirPorRegiao';
import { PartidaDaRota } from '@/components/os/PartidaDaRota';
import { AvisoRotaEspalhada, EtiquetaRegiao, ResumoRegioes } from '@/components/os/ResumoRegioes';
import { Modal } from '@/components/ui/Modal';
import { podeGerirRotaDoDia, podeOperarCampo, podePlanejarPreventivas, podeVerRotaDeTodos } from '@/lib/roles';
import { computeOsPrioridade, resumoRotasPorCondominio, OS_STATUS_LABELS, type RotaCondominio } from '@/lib/os-priority';
import { ehDiaUtil, formatarDataCurta, hojeISO, montarRotaDoDia, somarDias } from '@/lib/os-agenda';
import { slaChegada, textoChegada } from '@/lib/os-sla';
import { ehApoioDoTecnico } from '@/lib/os-ajuda';
import { ehRetorno } from '@/lib/os-retorno';
import { preventivaAberta } from '@/lib/reorganizar-fila';
import { enfileirar, ouvirFila } from '@/lib/fila-envio';
import { useFilaEnvio } from '@/lib/useFilaEnvio';
import { useTick } from '@/lib/useTick';
import { BotaoLigar, BotoesMapa } from '@/components/os/LocalDoCondominio';
import { enderecoCompleto, linkMapa, linkWaze, type TelefoneLocal } from '@/lib/endereco';
import type { Condominio, OS, RotaDia } from '@/lib/db';
import { Icon } from '@/components/ui/Icon';
import { corDaRegiao, REGIOES } from '@/lib/regioes';
import { avaliarRotasPorTecnicoDia, BASE_AMOTEX, ordenarPorProximidade, temCoordenada, type Coordenada } from '@/lib/rotas-regiao';
import { aplicarOrdemManual, escolherPontoPartida, moverParada, type PartidaTipo } from '@/lib/rota-dia';

// GET /api/condominios devolve também o telefone pra ligar ao chegar.
type CondominioRota = Condominio & { contato_local?: TelefoneLocal | null };

interface TecnicoLite {
  id: string;
  nome: string;
}

// Filtro de técnico: '' = todos; SEM_TECNICO = só as não atribuídas; senão o id.
const SEM_TECNICO = 'sem_tecnico';
// Filtro de região (só escritório): '' = todas; SEM_REGIAO = condomínio sem região; senão a região.
const SEM_REGIAO = 'sem_regiao';

type GrupoNomeado = RotaCondominio & { nome: string };

// Rota do técnico no dia (de onde sai e ordem manual) e o ponto de saída "de casa" de cada técnico.
interface RotaDiaCarregada {
  data: string;
  rotas: RotaDia[];
  casas: { tecnico_id: string; rotulo: string; lat: number; lng: number }[];
}
// Botões de subir/descer uma parada (só o escritório, com um técnico escolhido).
interface EdicaoOrdem {
  subir: () => void;
  descer: () => void;
  primeiro: boolean;
  ultimo: boolean;
}

function RotasContent() {
  const user = useAmxUser();
  useTick(); // prazo de chegada das corretivas anda sozinho na rota

  // Do servidor + o que foi cadastrado sem sinal e ainda está na fila.
  const pendentes = useCadastrosPendentes();
  const [ossServidor, setOss] = useState<OS[]>([]);
  const [condominiosServidor, setCondominios] = useState<CondominioRota[]>([]);
  const oss = useMemo(() => comPendentes(ossServidor, pendentes.oss), [ossServidor, pendentes]);
  const condominios = useMemo(() => comPendentes<CondominioRota>(condominiosServidor, pendentes.condominios), [condominiosServidor, pendentes]);
  const [tecnicos, setTecnicos] = useState<TecnicoLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [dadosSalvosEm, setDadosSalvosEm] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [visitando, setVisitando] = useState<string | null>(null);
  // Chegadas registradas sem sinal, ainda na fila do aparelho.
  const fila = useFilaEnvio();
  const chegadaPendente = (osId: string) => fila.flatMap((i) => (i.tipo === 'chegada' && i.os_id === osId && !i.recusado ? [i] : []))[0];
  const [selectedOsId, setSelectedOsId] = useState<string | null>(null);
  const [showPlanejar, setShowPlanejar] = useState(false);
  const [showReorganizar, setShowReorganizar] = useState(false);
  const [showReagendar, setShowReagendar] = useState(false);
  const [showSugerir, setShowSugerir] = useState(false);
  const [rotaDia, setRotaDia] = useState<RotaDiaCarregada | null>(null);
  // Ordem em edição (ainda não salva), amarrada ao técnico e ao dia em que foi feita.
  const [rascunho, setRascunho] = useState<{ chave: string; ids: string[] } | null>(null);
  const [painelOcupado, setPainelOcupado] = useState(false);
  const [painelErro, setPainelErro] = useState('');

  const hoje = hojeISO();
  const [dia, setDia] = useState(hoje);
  // Escritório vê a equipe toda e filtra por técnico; técnico só tem a própria rota. (O AppShell
  // só monta esta tela depois de carregar o usuário, então `user` já existe.)
  const [filtroTecnico, setFiltroTecnico] = useState('');
  const [filtroRegiao, setFiltroRegiao] = useState('');

  const condominioNome = useMemo(() => {
    const map = new Map(condominios.map((c) => [c.id, c.nome]));
    return (id: string) => map.get(id) || 'Condomínio desconhecido';
  }, [condominios]);
  const condominioPorId = useMemo(() => new Map(condominios.map((c) => [c.id, c])), [condominios]);

  const tecnicoNome = useMemo(() => {
    const map = new Map(tecnicos.map((t) => [t.id, t.nome]));
    return (id?: string) => (id ? map.get(id) : undefined);
  }, [tecnicos]);

  const load = async () => {
    try {
      const [osRes, condRes, userRes] = await Promise.all([
        fetch('/api/os', { cache: 'no-store' }),
        fetch('/api/condominios', { cache: 'no-store' }),
        fetch('/api/users', { cache: 'no-store' }).catch(() => null),
      ]);
      if (osRes.ok) {
        const data = await osRes.json();
        setOss(data.oss ?? []);
        setDadosSalvosEm(salvoEm(osRes));
      } else {
        const data = await osRes.json().catch(() => ({}));
        setError(data.error || 'Não foi possível carregar as rotas.');
      }
      if (condRes.ok) {
        setCondominios((await condRes.json()).condominios ?? []);
        // Cópia guardada (internet lenta): busca de novo para não faltar nome de condomínio novo.
        if (salvoEm(condRes)) {
          repetirAteAtualizar(async () => {
            const lista = await buscarCondominiosAtualizados<Condominio>();
            if (lista) setCondominios(lista);
            return !!lista;
          });
        }
      }
      if (userRes?.ok) {
        const data = await userRes.json();
        const users: { id: string; nome: string; papel?: string }[] = data.users || [];
        // GET /api/users devolve dois formatos: admin recebe a lista completa
        // (com `papel`), técnico recebe um payload reduzido `{id, nome}` que
        // JÁ vem só com técnicos ativos. Filtrar por `papel === 'tecnico'`
        // zerava a lista inteira pro técnico (o campo nem existe no payload
        // dele) — daí aceitar também quem chega sem `papel`.
        setTecnicos(users.filter((u) => u.papel === undefined || u.papel === 'tecnico'));
      }
    } catch {
      setError('Erro de conexão ao carregar as rotas.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Mesmo padrão de src/app/page.tsx: load() só faz setState depois do
    // primeiro await, mas o lint não segue a função até lá.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  // Chegada que subiu da fila entra na lista sem recarregar.
  useEffect(
    () =>
      ouvirFila((e) => {
        if (e.tipo === 'os_nova_enviada') setOss((prev) => [e.os, ...prev.filter((o) => o.id !== e.os.id)]);
        if (e.tipo === 'condominio_enviado') setCondominios((prev) => [...prev.filter((c) => c.id !== e.condominio.id), e.condominio]);
        if (e.tipo === 'chegada_enviada') setOss((prev) => prev.map((o) => (o.id === e.os.id ? e.os : o)));
      }),
    []
  );

  const verTodos = podeVerRotaDeTodos(user?.role);

  const doTecnico = useMemo(() => {
    // Técnico só tem a própria rota: a lista dele traz também corretivas sem
    // técnico (pra assumir), que ficam na tela de OS, não aqui.
    // Inclui as OS em que ele é técnico de APOIO (selo "Apoio" no cartão).
    if (!verTodos) return oss.filter((o) => o.tecnico_id === user?.id || ehApoioDoTecnico(o, user?.id));
    let lista = oss;
    if (filtroTecnico) {
      lista = filtroTecnico === SEM_TECNICO
        ? lista.filter((o) => !o.tecnico_id)
        : lista.filter((o) => o.tecnico_id === filtroTecnico || ehApoioDoTecnico(o, filtroTecnico));
    }
    if (filtroRegiao) {
      const regiaoDe = (o: OS) => condominioPorId.get(o.condominio_id)?.regiao ?? '';
      lista = lista.filter((o) => (filtroRegiao === SEM_REGIAO ? !regiaoDe(o) : regiaoDe(o) === filtroRegiao));
    }
    return lista;
  }, [oss, filtroTecnico, filtroRegiao, condominioPorId, verTodos, user?.id]);

  const rota = useMemo(() => montarRotaDoDia(doTecnico, dia, hoje), [doTecnico, dia, hoje]);

  // Rota de UM técnico (a dele, ou o filtro do escritório): só aí há ponto de
  // saída e ordem manual. Em "todos os técnicos" vale a base, como sempre.
  const tecnicoDaRota = !verTodos ? user?.id : filtroTecnico && filtroTecnico !== SEM_TECNICO ? filtroTecnico : undefined;
  const chavePainel = `${tecnicoDaRota ?? ''}|${dia}`;
  const rotasDoDia = rotaDia?.data === dia ? rotaDia : null; // resposta atrasada de outro dia não vale
  const rotaDoTecnico = tecnicoDaRota ? rotasDoDia?.rotas.find((r) => r.tecnico_id === tecnicoDaRota) : undefined;
  const casaDoTecnico = tecnicoDaRota ? rotasDoDia?.casas.find((c) => c.tecnico_id === tecnicoDaRota) : undefined;
  const partida = useMemo(
    () =>
      escolherPontoPartida({
        tipo: tecnicoDaRota ? rotaDoTecnico?.partida_tipo : 'base',
        condominio: rotaDoTecnico?.partida_condominio_id ? condominioPorId.get(rotaDoTecnico.partida_condominio_id) : null,
        casa: casaDoTecnico ?? null,
      }),
    [tecnicoDaRota, rotaDoTecnico, casaDoTecnico, condominioPorId]
  );

  // Atrasadas entram junto na rota do dia (é trabalho pra hoje), marcadas
  // na linha. Contagem e ordem saem de resumoRotasPorCondominio — a mesma
  // função dos badges (ver o aviso em src/lib/os-priority.ts).
  // A rota sai por proximidade a partir do ponto de saída do técnico (base, casa
  // ou um condomínio, à escolha do gestor); só o chamado urgente sobe pro topo:
  // tem prazo de 3h. A ordem manual salva (se houver) vale por cima disso.
  const gruposAuto = useMemo(
    () => ordenarPorRegiao(nomear(resumoRotasPorCondominio([...rota.doDia, ...rota.atrasadas]), condominioNome), condominioPorId, partida),
    [rota, condominioNome, condominioPorId, partida]
  );
  const gruposDoDia = useMemo(() => {
    if (!tecnicoDaRota) return gruposAuto;
    const ordem = rascunho?.chave === chavePainel ? rascunho.ids : rotaDoTecnico?.ordem_manual;
    return aplicarOrdemManual(gruposAuto, ordem, (g) => g.condominio_id, (g) => g.urgentes > 0);
  }, [gruposAuto, tecnicoDaRota, rascunho, chavePainel, rotaDoTecnico]);
  const gruposSemData = useMemo(
    () => ordenarPorRegiao(nomear(resumoRotasPorCondominio(rota.semData), condominioNome), condominioPorId),
    [rota, condominioNome, condominioPorId]
  );

  // "X de Y feitas": só quando a rota é de UM técnico (a dele, ou o filtro do
  // escritório). Y = visitas agendadas pro dia, X = as finalizadas.
  const progresso = useMemo(() => {
    if (!tecnicoDaRota) return null;
    const doDia = oss.filter((o) => o.tecnico_id === tecnicoDaRota && o.data_programada === dia && o.status !== 'cancelada');
    return { feitas: doDia.filter((o) => o.status === 'finalizada').length, total: doDia.length };
  }, [oss, tecnicoDaRota, dia]);

  // Terminou tudo (técnico, dia útil, tinha visita hoje e fez todas): as 3
  // próximas preventivas dele, só do mês corrente, pra adiantar. Fim de semana
  // (plantão) e dia sem visita não oferecem.
  const terminouTudo =
    !verTodos && dia === hoje && ehDiaUtil(hoje) && rota.doDia.length === 0 && rota.atrasadas.length === 0 &&
    !!progresso && progresso.total > 0 && progresso.feitas === progresso.total;
  const gruposAdiantar = useMemo(() => {
    if (!terminouTudo) return [];
    const proximas = doTecnico
      .filter((o) => preventivaAberta(o) && !!o.data_programada && o.data_programada > hoje && o.data_programada.slice(0, 7) === hoje.slice(0, 7))
      .sort((a, b) => a.data_programada!.localeCompare(b.data_programada!) || a.id.localeCompare(b.id))
      .slice(0, 3);
    return ordenarPorRegiao(nomear(resumoRotasPorCondominio(proximas), condominioNome), condominioPorId);
  }, [terminouTudo, doTecnico, hoje, condominioNome, condominioPorId]);

  const totalDoDia = rota.doDia.length + rota.atrasadas.length;
  const totalUrgentes = gruposDoDia.reduce((acc, g) => acc + g.urgentes, 0);

  // Total por região e por técnico (a rota do dia, atrasadas incluídas) e aviso de
  // rota espalhada: o dia de um técnico que mistura regiões distantes ou tem salto
  // grande entre visitas. Só aviso; não bloqueia nada.
  const visitasDoDia = useMemo(
    () =>
      [...rota.doDia, ...rota.atrasadas].map((o) => {
        const c = condominioPorId.get(o.condominio_id);
        return { tecnico_id: o.tecnico_id, data: dia, regiao: c?.regiao, lat: c?.lat, lng: c?.lng };
      }),
    [rota, dia, condominioPorId]
  );
  const avisosRota = useMemo(() => avaliarRotasPorTecnicoDia(visitasDoDia), [visitasDoDia]);

  const carregarRotaDia = useCallback(async (d: string) => {
    try {
      const res = await fetch(`/api/rotas/dia?data=${d}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setRotaDia({ data: d, rotas: data.rotas ?? [], casas: data.casas ?? [] });
    } catch {
      /* sem sinal: segue com a base e a ordem calculada */
    }
  }, []);

  useEffect(() => {
    // Mesmo padrão do load(): só faz setState depois do await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregarRotaDia(dia);
  }, [dia, carregarRotaDia]);

  // Grava no servidor a escolha do gestor para este técnico e dia e recarrega.
  const gravarRota = async (url: string, corpo: Record<string, unknown>): Promise<boolean> => {
    setPainelOcupado(true);
    setPainelErro('');
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPainelErro(data.error || 'Não foi possível salvar.');
        return false;
      }
      await carregarRotaDia(dia);
      return true;
    } catch {
      setPainelErro('Erro de conexão.');
      return false;
    } finally {
      setPainelOcupado(false);
    }
  };
  const salvarRota = (corpo: Record<string, unknown>) => gravarRota('/api/rotas/dia', { tecnico_id: tecnicoDaRota, data: dia, ...corpo });
  const escolherPartida = (tipo: PartidaTipo, condominioId?: string) =>
    void salvarRota({ acao: 'partida', partida_tipo: tipo, partida_condominio_id: condominioId });
  const gerarDeNovo = async () => {
    if (await salvarRota({ acao: 'gerar' })) setRascunho(null);
  };
  const salvarOrdem = async () => {
    if (await salvarRota({ acao: 'ordem', ordem: gruposDoDia.map((g) => g.condominio_id) })) setRascunho(null);
  };
  const casaDoTecnicoPor = (corpo: Record<string, unknown>) => void gravarRota(`/api/users/${tecnicoDaRota}/partida`, corpo);
  const moverGrupo = (id: string, direcao: -1 | 1) =>
    setRascunho({ chave: chavePainel, ids: moverParada(gruposDoDia.map((g) => g.condominio_id), id, direcao) });

  const marcarVisitado = async (os: OS) => {
    setVisitando(os.id);
    // Limpa o erro da tentativa anterior: sem isso o banner de "Falha ao
    // marcar visita" continuava na tela mesmo depois de um retry que deu certo.
    setError('');
    // O servidor grava a hora da chegada; só sem sinal vai a hora do aparelho, pela fila.
    const horaDoToque = new Date().toISOString();
    try {
      const res = await fetch(`/api/os/${os.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'em_andamento' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.os) {
        setOss((prev) => prev.map((o) => (o.id === data.os.id ? data.os : o)));
      } else {
        setError(data.error || 'Falha ao registrar a chegada.');
      }
    } catch {
      try {
        await enfileirar({ tipo: 'chegada', os_id: os.id, entrada_em: horaDoToque });
      } catch {
        setError('Não foi possível registrar a chegada. Tente de novo.');
      }
    } finally {
      setVisitando(null);
    }
  };

  if (!user) return null;

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const minhaRota = !verTodos;
  const listaCondominios = condominios
    .map((c) => ({ id: c.id, nome: c.nome, temLocalizacao: temCoordenada(c) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const tituloDia = dia === hoje ? 'hoje' : formatarDataCurta(dia);

  const renderGrupo = (g: GrupoNomeado, posicao?: number, edicao?: EdicaoOrdem) => {
    const cond = condominioPorId.get(g.condominio_id);
    const local = cond
      ? { endereco: enderecoCompleto(cond), mapa: linkMapa(cond), waze: linkWaze(cond), ligar: cond.contato_local ?? null }
      : null;
    return (
    <Card key={g.condominio_id} className="p-3 sm:p-4" style={{ borderLeft: `3px solid ${corDaRegiao(cond?.regiao)}` }}>
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">
            {posicao !== undefined && (
              <span className="inline-flex items-center justify-center h-5 min-w-5 px-1 mr-2 rounded-full bg-amx-blue/30 text-[11px] font-bold text-amx-blue-light tabular-nums" aria-label={`Visita ${posicao}`}>
                {posicao}
              </span>
            )}
            {g.nome}
          </p>
          {cond?.regiao && (
            <p className="flex flex-wrap items-center gap-x-1">
              <EtiquetaRegiao regiao={cond.regiao} />
              {cond.cep && <span className="text-[11px] text-amx-muted">· CEP {cond.cep}</span>}
            </p>
          )}
          {local?.endereco && <p className="text-xs text-amx-muted select-text">{local.endereco}</p>}
          {(local?.mapa || local?.ligar) && (
            <div className="flex flex-wrap gap-2 mt-2">
              <BotoesMapa google={local.mapa} waze={local.waze} />
              {local.ligar && <BotaoLigar item={local.ligar} />}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Badge tone="neutral">{g.total} OS</Badge>
          {g.urgentes > 0 && <Badge tone="red">{g.urgentes} urgente{g.urgentes > 1 ? 's' : ''}</Badge>}
          {g.altas > 0 && <Badge tone="warning">{g.altas} alta{g.altas > 1 ? 's' : ''}</Badge>}
        </div>
      </div>
      {edicao && (
        <div className="flex gap-2 mb-3">
          <Button type="button" variant="secondary" className="min-h-11 flex-1 sm:flex-none sm:min-w-28" disabled={edicao.primeiro} onClick={edicao.subir} aria-label={`Subir ${g.nome}`}>
            ↑ Subir
          </Button>
          <Button type="button" variant="secondary" className="min-h-11 flex-1 sm:flex-none sm:min-w-28" disabled={edicao.ultimo} onClick={edicao.descer} aria-label={`Descer ${g.nome}`}>
            ↓ Descer
          </Button>
        </div>
      )}
      <div className="space-y-2">
        {g.oss.map((os) => {
          const prioridade = computeOsPrioridade(os);
          const atrasada = os.tipo === 'preventiva' && !!os.data_programada && os.data_programada < dia;
          const sla = slaChegada(os);
          // Apoio vê a OS na rota, mas quem registra a chegada é o responsável.
          const souApoio = user?.role === 'tecnico' && os.tecnico_id !== user.id && ehApoioDoTecnico(os, user.id);
          return (
            <div
              key={os.id}
              className="flex items-center gap-3 bg-amx-panel-2 border border-amx-line rounded-lg px-3 py-2.5 flex-wrap"
            >
              <button
                type="button"
                onClick={() => setSelectedOsId(os.id)}
                className="flex items-center gap-3 flex-1 basis-60 min-w-0 text-left"
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${prioridade.nivel === 'urgente' || prioridade.nivel === 'alta' ? 'bg-amx-red' : 'bg-amx-blue'}`}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white truncate">
                    {os.tipo === 'preventiva' ? 'Preventiva' : ehRetorno(os) ? 'Retorno' : 'Corretiva'}
                    {(os.descricao_problema || os.observacao) && ` · ${os.descricao_problema || os.observacao}`}
                  </p>
                  <p className="text-[11px] text-amx-muted truncate">
                    {OS_STATUS_LABELS[os.status]} · aberta há {prioridade.elapsedLabel}
                    {/* Sem cair pro id: o fallback anterior passava o
                        UUID do técnico pela função de iniciais e
                        exibia uma letra sem sentido na tela. */}
                    {os.tecnico_id ? ` · ${tecnicoNome(os.tecnico_id) ?? 'técnico atribuído'}` : ' · não atribuído'}
                  </p>
                  {sla && sla.situacao !== 'cumprido' && (
                    <p className={`text-[11px] font-semibold ${sla.tone === 'red' ? 'text-amx-red-hover' : 'text-amx-amber'}`}>
                      <span className="inline-flex items-center gap-1"><Icon name="relogio" size={12} />{sla.label}</span>
                    </p>
                  )}
                  {os.data_programada && os.data_programada > dia && (
                    <p className="text-[11px] font-semibold text-amx-blue">
                      Programada para {formatarDataCurta(os.data_programada)} · pode adiantar
                    </p>
                  )}
                  {atrasada && (
                    <p className="text-[11px] font-semibold text-amx-amber">
                      Atrasada · era para {formatarDataCurta(os.data_programada!)}
                    </p>
                  )}
                </div>
                {souApoio && <Badge tone="info">Apoio</Badge>}
                <Badge tone={prioridade.nivel === 'urgente' ? 'red' : prioridade.nivel === 'alta' ? 'warning' : 'info'}>
                  {prioridade.label}
                </Badge>
              </button>
              {os.entrada_em ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amx-green">
                  <Icon name="check" size={14} />
                  {textoChegada(os.entrada_em)}
                </span>
              ) : chegadaPendente(os.id) ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amx-amber">
                  <Icon name="nuvemEnvio" size={14} />
                  {textoChegada(chegadaPendente(os.id)!.entrada_em)} (aguardando envio)
                </span>
              ) : podeOperarCampo(user?.role) && !souApoio ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={visitando === os.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    marcarVisitado(os);
                  }}
                >
                  <Icon name="mapa" size={14} />
                  {visitando === os.id ? 'Registrando...' : 'Cheguei no local'}
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-4 sm:px-8 pt-6 pb-4 border-b border-amx-line">
        <h1 className="text-[22px] font-semibold text-white normal-case tracking-normal">
          {minhaRota ? `Minha rota de ${tituloDia}` : `Rota de ${tituloDia}`}
        </h1>
        <p className="text-[13px] text-amx-muted mt-1">
          {totalDoDia} OS em {gruposDoDia.length} condomínio{gruposDoDia.length !== 1 ? 's' : ''}
          {rota.atrasadas.length > 0 ? ` · ${rota.atrasadas.length} atrasada${rota.atrasadas.length > 1 ? 's' : ''}` : ''}
          {totalUrgentes > 0 ? ` · ${totalUrgentes} urgente${totalUrgentes > 1 ? 's' : ''}` : ''}
          {progresso && progresso.total > 0 ? ` · ${progresso.feitas} de ${progresso.total} feitas${dia === hoje ? ' hoje' : ''}` : ''}
        </p>
        <p className="text-[12px] text-amx-muted mt-0.5">
          {tecnicoDaRota
            ? `${partida.texto}${rotaDoTecnico?.ordem_manual?.length ? ' · ordem ajustada pelo gestor' : ''}`
            : `Ordem a partir da base: ${BASE_AMOTEX.endereco}`}
        </p>
        {verTodos && !tecnicoDaRota && podeGerirRotaDoDia(user.role) && (
          <p className="text-[12px] text-amx-muted mt-0.5">
            Escolha um técnico no filtro para definir de onde a rota dele sai e ajustar a ordem das paradas.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Button variant="secondary" size="sm" onClick={() => setDia(somarDias(dia, -1))} aria-label="Dia anterior">
            ‹
          </Button>
          <Input
            id="rota-dia"
            type="date"
            value={dia}
            onChange={(e) => e.target.value && setDia(e.target.value)}
            className="w-auto max-w-full min-w-0 py-1.5 text-xs"
          />
          <Button variant="secondary" size="sm" onClick={() => setDia(somarDias(dia, 1))} aria-label="Próximo dia">
            ›
          </Button>
          {dia !== hoje && (
            <Button variant="secondary" size="sm" onClick={() => setDia(hoje)}>
              Hoje
            </Button>
          )}
          {verTodos && (
            <Select
              id="rota-tecnico"
              value={filtroTecnico}
              onChange={(e) => setFiltroTecnico(e.target.value)}
              className="w-auto max-w-full min-w-0 py-1.5 text-xs"
            >
              <option value="">Todos os técnicos</option>
              {tecnicos.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
              <option value={SEM_TECNICO}>Não atribuídas</option>
            </Select>
          )}
          {verTodos && (
            <Select
              id="rota-regiao"
              aria-label="Filtrar por região"
              value={filtroRegiao}
              onChange={(e) => setFiltroRegiao(e.target.value)}
              className="w-auto max-w-full min-w-0 py-1.5 text-xs"
            >
              <option value="">Todas as regiões</option>
              {REGIOES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
              <option value={SEM_REGIAO}>Sem região</option>
            </Select>
          )}
          {podePlanejarPreventivas(user.role) && (
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              <Button size="sm" variant="secondary" onClick={() => setShowSugerir(true)}>
                Sugerir por região
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setShowReorganizar(true)}>
                Reorganizar agora
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setShowReagendar(true)}>
                Reagendar atrasadas
              </Button>
              <Button size="sm" onClick={() => setShowPlanejar(true)}>
                Planejar preventivas do mês
              </Button>
            </div>
          )}
        </div>
      </div>

      {minhaRota && <PausaTecnico />}
      {verTodos && <PausasDaEquipe />}

      <div className="flex-1 overflow-auto px-4 sm:px-8 py-6">
        <AvisoDadosSalvos em={dadosSalvosEm} onAtualizar={() => void load()} />
      {error && (
          <p className="text-xs font-semibold text-amx-red-hover bg-amx-red/10 rounded-lg px-3 py-2 mb-4">{error}</p>
        )}

        {podePlanejarPreventivas(user.role) && <PainelPreventivasMes oss={oss} tecnicoNome={tecnicoNome} hoje={hoje} ehGestor={user.role === 'admin'} />}

        {verTodos && tecnicoDaRota && podeGerirRotaDoDia(user.role) && (
          <PartidaDaRota
            key={chavePainel}
            tecnicoNome={tecnicoNome(tecnicoDaRota) ?? 'técnico'}
            tituloDia={tituloDia}
            partidaTipo={rotaDoTecnico?.partida_tipo ?? 'base'}
            partidaCondominioId={rotaDoTecnico?.partida_condominio_id ?? null}
            casaRotulo={casaDoTecnico?.rotulo ?? ''}
            temCasa={!!casaDoTecnico}
            partida={partida}
            condominios={listaCondominios}
            ordemManualSalva={!!rotaDoTecnico?.ordem_manual?.length}
            rascunho={rascunho?.chave === chavePainel}
            onEscolherPartida={escolherPartida}
            onGerar={gerarDeNovo}
            onSalvarOrdem={salvarOrdem}
            onDescartarOrdem={() => setRascunho(null)}
            onCasaIgualCondominio={(id) => casaDoTecnicoPor({ acao: 'condominio', condominio_id: id })}
            onLimparCasa={() => casaDoTecnicoPor({ acao: 'limpar' })}
            ocupado={painelOcupado}
            erro={painelErro}
          />
        )}

        {visitasDoDia.length > 0 && (
          <div className="mb-5 flex flex-col gap-2">
            <ResumoRegioes tecnicoDe={verTodos} nomeTecnico={tecnicoNome} itens={visitasDoDia} />
            {avisosRota.map((a) => (
              <AvisoRotaEspalhada
                key={`${a.tecnico_id}|${a.data}`}
                texto={a.aviso.texto}
                detalhe={verTodos ? (tecnicoNome(a.tecnico_id) ?? 'técnico') : undefined}
              />
            ))}
          </div>
        )}

        {gruposDoDia.length === 0 ? (
          progresso && progresso.total > 0 ? (
            <EmptyState
              title={`Tudo feito para ${tituloDia}`}
              description={`${progresso.feitas} de ${progresso.total} visita${progresso.total > 1 ? 's' : ''} concluída${progresso.feitas > 1 ? 's' : ''}.`}
            />
          ) : (
            <EmptyState
              title={`Nenhuma visita para ${tituloDia}`}
              description="Agende OS para este dia pelo campo 'Data da visita', na criação ou no detalhe da OS."
            />
          )
        ) : (
          <div className="space-y-5">
            {gruposDoDia.map((g, i) =>
              renderGrupo(
                g,
                minhaRota || tecnicoDaRota ? i + 1 : undefined,
                verTodos && tecnicoDaRota && podeGerirRotaDoDia(user.role) && gruposDoDia.length > 1
                  ? {
                      subir: () => moverGrupo(g.condominio_id, -1),
                      descer: () => moverGrupo(g.condominio_id, 1),
                      primeiro: i === 0,
                      ultimo: i === gruposDoDia.length - 1,
                    }
                  : undefined
              )
            )}
          </div>
        )}

        {gruposAdiantar.length > 0 && (
          <div className="mt-8">
            <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-muted mb-3">
              ADIANTAR: PRÓXIMAS VISITAS · pode abrir e fazer; ao chegar, a visita passa a ser de hoje
            </p>
            <div className="space-y-5">{gruposAdiantar.map((g) => renderGrupo(g))}</div>
          </div>
        )}

        {gruposSemData.length > 0 && (
          <div className="mt-8">
            <p className="font-heading text-[11px] font-semibold tracking-wider text-amx-muted mb-3">
              SEM DATA DE VISITA · {rota.semData.length} OS · abra a OS e defina o dia
            </p>
            <div className="space-y-5">{gruposSemData.map((g) => renderGrupo(g))}</div>
          </div>
        )}
      </div>

      <Modal open={showPlanejar} onClose={() => setShowPlanejar(false)} maxWidth="max-w-2xl">
        {showPlanejar && <PlanejarPreventivas onClose={() => setShowPlanejar(false)} onCriado={load} />}
      </Modal>

      <Modal open={showSugerir} onClose={() => setShowSugerir(false)} maxWidth="max-w-2xl">
        {showSugerir && <SugerirPorRegiao onClose={() => setShowSugerir(false)} onAplicado={load} />}
      </Modal>

      <Modal open={showReorganizar} onClose={() => setShowReorganizar(false)} maxWidth="max-w-2xl">
        {showReorganizar && <ReorganizarRotas onClose={() => setShowReorganizar(false)} onAplicado={load} />}
      </Modal>
      <Modal open={showReagendar} onClose={() => setShowReagendar(false)} maxWidth="max-w-2xl">
        {showReagendar && <ReagendarAtrasadas onClose={() => setShowReagendar(false)} onAplicado={load} />}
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

function nomear(grupos: RotaCondominio[], condominioNome: (id: string) => string): GrupoNomeado[] {
  return grupos.map((g) => ({ ...g, nome: condominioNome(g.condominio_id) }));
}

// Ordem da rota: chamado urgente (corretiva, 3h para chegar) primeiro; o resto
// por proximidade (vizinho mais próximo). Tudo parte do ponto de saída (por
// padrão a base da Amotex, BASE_AMOTEX; o gestor pode trocar por casa do técnico
// ou um condomínio): as urgentes saem dele, e as demais continuam a partir da
// última urgente (ou da base, se não há urgente com localização). Sem
// coordenada, cai para região e CEP (sem região no fim) — o mesmo de antes.
function ordenarPorRegiao(grupos: GrupoNomeado[], condominios: Map<string, CondominioRota>, saida?: Coordenada): GrupoNomeado[] {
  const ponto = (g: GrupoNomeado) => {
    const c = condominios.get(g.condominio_id);
    return { g, nome: g.nome, regiao: c?.regiao, cep: c?.cep, lat: c?.lat, lng: c?.lng };
  };
  const pontos = grupos.map(ponto);
  const base = saida ? { lat: saida.lat, lng: saida.lng } : { lat: BASE_AMOTEX.lat, lng: BASE_AMOTEX.lng };
  const urgentes = ordenarPorProximidade(pontos.filter((p) => p.g.urgentes > 0), base);
  const demais = pontos.filter((p) => p.g.urgentes === 0);
  const ultima = [...urgentes].reverse().find(temCoordenada);
  const inicio = ultima && temCoordenada(ultima) ? { lat: ultima.lat, lng: ultima.lng } : base;
  return [...urgentes, ...ordenarPorProximidade(demais, inicio)].map((p) => p.g);
}

export default function RotasPage() {
  return (
    <AppShell>
      <RotasContent />
    </AppShell>
  );
}
