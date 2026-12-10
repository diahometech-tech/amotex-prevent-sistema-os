// "Sugerir por região": monta a proposta de técnico/dia das preventivas de um
// período e, só depois de confirmada pelo gestor, grava. Servidor (lê e grava
// no banco); a regra de distribuição é pura, em rotas-regiao.ts.
import { Database } from './db';
import { hojeISO, normalizarDataProgramada, somarDias, ehDiaUtil } from './os-agenda';
import { lerDiasUteisPreventiva, lerMetaVisitas } from './meta-visitas';
import { tecnicosDePreventiva } from './planejamento-preventiva';
import { preventivaAberta } from './reorganizar-fila';
import { sugerirPorRegiao, temCoordenada, type Coordenada, type MotivoProposta, type TecnicoRegiao } from './rotas-regiao';
import { escolherPontoPartida } from './rota-dia';

/** Período máximo analisado de uma vez (dias de calendário). */
export const MAX_DIAS_DISTRIBUICAO = 31;

export interface EscopoDistribuicao {
  de: string; // YYYY-MM-DD
  ate: string; // YYYY-MM-DD
  /** Inclui também as preventivas que já têm técnico (por padrão só as sem técnico). */
  incluirAtribuidas: boolean;
}

export interface LinhaDistribuicao {
  os_id: string;
  condominio_id: string;
  condominio_nome: string;
  regiao: string;
  lat?: number | null;
  lng?: number | null;
  tecnico_atual: string | null;
  data_atual: string | null;
  tecnico_id: string;
  data: string;
  motivo: MotivoProposta;
  acimaDaMeta: boolean;
}

export interface FixaDistribuicao {
  tecnico_id: string;
  data: string;
  regiao: string;
  lat?: number | null;
  lng?: number | null;
}

export interface ResultadoDistribuicao {
  meta: number;
  dias: string[];
  /** `regioes` = as que valeram nesta sugestão; `regioesCadastro` = as gravadas no cadastro do técnico. */
  tecnicos: { id: string; nome: string; regioes: string[]; regioesCadastro: string[] }[];
  linhas: LinhaDistribuicao[];
  /** Visitas que já estão marcadas no período e não entram na redistribuição (para os avisos de rota espalhada). */
  fixas: FixaDistribuicao[];
  acimaDaMeta: number;
  semTecnicoDaRegiao: number;
  /** Preventivas abertas do período sem condomínio com região cadastrada. */
  semRegiao: number;
}

export function escopoValido(de: unknown, ate: unknown): { de: string; ate: string } | string {
  const d = normalizarDataProgramada(de);
  const a = normalizarDataProgramada(ate);
  if (!d || !a) return 'Informe o período (datas de início e fim).';
  if (a < d) return 'A data final não pode ser antes da inicial.';
  let dias = 0;
  for (let x = d; x < a && dias <= MAX_DIAS_DISTRIBUICAO; x = somarDias(x, 1)) dias++;
  if (dias >= MAX_DIAS_DISTRIBUICAO) return `Escolha no máximo ${MAX_DIAS_DISTRIBUICAO} dias por vez.`;
  return { de: d, ate: a };
}

async function diasDoPeriodo(escopo: EscopoDistribuicao, hoje: string): Promise<string[]> {
  const diasUteis = await lerDiasUteisPreventiva();
  const dias: string[] = [];
  for (let d = escopo.de < hoje ? hoje : escopo.de; d <= escopo.ate; d = somarDias(d, 1)) {
    if (ehDiaUtil(d, diasUteis)) dias.push(d);
  }
  return dias;
}

/**
 * `regioesTemporarias` (id do técnico → regiões) troca as regiões de atuação SÓ
 * nesta sugestão, sem tocar no cadastro. As regiões de atuação são preferência,
 * não regra fixa.
 */
export async function calcularDistribuicao(
  escopo: EscopoDistribuicao,
  hoje: string = hojeISO(),
  regioesTemporarias: Readonly<Record<string, readonly string[]>> = {}
): Promise<ResultadoDistribuicao> {
  const [oss, condominios, users, meta, dias] = await Promise.all([
    Database.getOSs(), Database.getCondominios(), Database.getUsers(), lerMetaVisitas(), diasDoPeriodo(escopo, hoje),
  ]);
  const rotasDia = dias.length > 0 ? await Database.getRotasDia(dias[0], dias[dias.length - 1]) : [];
  const tecnicos = tecnicosDePreventiva(users);
  const regioesDe = (t: (typeof tecnicos)[number]): string[] => [...(regioesTemporarias[t.id] ?? t.regioes_atuacao ?? [])];
  const tecnicosInfo = tecnicos.map((t) => ({ id: t.id, nome: t.nome, regioes: regioesDe(t), regioesCadastro: t.regioes_atuacao ?? [] }));
  const condo = new Map(condominios.map((c) => [c.id, c]));

  // O que entra: preventiva aberta (sem chegada) do período — ou sem data —, só
  // as sem técnico, a menos que o gestor peça as já atribuídas também.
  const emEscopo = (o: (typeof oss)[number]) =>
    preventivaAberta(o) &&
    (!o.data_programada || (o.data_programada >= escopo.de && o.data_programada <= escopo.ate)) &&
    (escopo.incluirAtribuidas || !o.tecnico_id);
  const entram = oss.filter(emEscopo);
  const idsEntram = new Set(entram.map((o) => o.id));

  const fixas: FixaDistribuicao[] = oss
    .filter((o) => !idsEntram.has(o.id) && o.tipo === 'preventiva' && o.status !== 'cancelada' && !!o.tecnico_id && !!o.data_programada && dias.includes(o.data_programada))
    .map((o) => {
      const c = condo.get(o.condominio_id);
      return { tecnico_id: o.tecnico_id!, data: o.data_programada!, regiao: c?.regiao ?? '', lat: c?.lat, lng: c?.lng };
    });

  const itens = entram.map((o) => {
    const c = condo.get(o.condominio_id);
    return {
      os_id: o.id, nome: c?.nome ?? '', regiao: c?.regiao ?? '', cep: c?.cep, lat: c?.lat, lng: c?.lng,
      data_atual: o.data_programada ?? null, tecnico_atual: o.tecnico_id ?? null,
    };
  });
  // Ponto de saída de cada técnico: a casa cadastrada vale como padrão e a escolha
  // do gestor para um dia vale naquele dia. Só serve de desempate na sugestão.
  const regiaoTecnicos: TecnicoRegiao[] = tecnicos.map((t) => {
    const casa = { rotulo: t.partida_rotulo, lat: t.partida_lat, lng: t.partida_lng };
    const partida: Coordenada | null = temCoordenada(casa) ? { lat: casa.lat, lng: casa.lng } : null;
    const partidaPorDia: Record<string, Coordenada | null> = {};
    for (const r of rotasDia) {
      if (r.tecnico_id !== t.id) continue;
      const p = escolherPontoPartida({ tipo: r.partida_tipo, casa, condominio: r.partida_condominio_id ? condo.get(r.partida_condominio_id) : null });
      partidaPorDia[r.data] = p.tipo === 'base' ? null : { lat: p.lat, lng: p.lng };
    }
    return { id: t.id, nome: t.nome, regioes: regioesDe(t), partida, partidaPorDia };
  });
  const r = sugerirPorRegiao({ itens, tecnicos: regiaoTecnicos, dias, meta, fixas });

  const porOs = new Map(itens.map((i) => [i.os_id, i]));
  const osPorId = new Map(entram.map((o) => [o.id, o]));
  const linhas: LinhaDistribuicao[] = r.propostas
    .map((p) => {
      const i = porOs.get(p.os_id)!;
      return {
        os_id: p.os_id, condominio_id: osPorId.get(p.os_id)!.condominio_id, condominio_nome: i.nome, regiao: i.regiao,
        lat: i.lat, lng: i.lng, tecnico_atual: i.tecnico_atual, data_atual: i.data_atual,
        tecnico_id: p.tecnico_id, data: p.data, motivo: p.motivo, acimaDaMeta: p.acimaDaMeta,
      };
    })
    .sort((a, b) => a.data.localeCompare(b.data) || a.tecnico_id.localeCompare(b.tecnico_id) || a.condominio_nome.localeCompare(b.condominio_nome, 'pt-BR'));

  return {
    meta, dias, tecnicos: tecnicosInfo, linhas, fixas,
    acimaDaMeta: r.acimaDaMeta, semTecnicoDaRegiao: r.semTecnicoDaRegiao,
    semRegiao: itens.filter((i) => !i.regiao).length,
  };
}

export interface PropostaConfirmada {
  os_id: string;
  tecnico_id: string;
  data: string;
}

/**
 * Grava o que o gestor confirmou (inclusive trocas feitas à mão na tela). Cada
 * item é conferido de novo: a OS ainda tem que ser preventiva aberta, o
 * técnico tem que ser de preventiva, o dia tem que estar no período. Quem não
 * passa é ignorado (e contado), nunca grava pela metade.
 */
export async function aplicarDistribuicao(
  ator: string,
  escopo: EscopoDistribuicao,
  propostas: PropostaConfirmada[],
  hoje: string = hojeISO()
): Promise<{ aplicadas: number; ignoradas: number }> {
  const [users, dias] = await Promise.all([Database.getUsers(), diasDoPeriodo(escopo, hoje)]);
  const tecnicosOk = new Set(tecnicosDePreventiva(users).map((t) => t.id));
  let aplicadas = 0;
  let ignoradas = 0;
  const vistas = new Set<string>();
  for (const p of propostas) {
    const atual = typeof p?.os_id === 'string' && !vistas.has(p.os_id) ? await Database.getOSById(p.os_id) : null;
    vistas.add(String(p?.os_id));
    if (!atual || !preventivaAberta(atual) || !tecnicosOk.has(p.tecnico_id) || !dias.includes(p.data)) {
      ignoradas++;
      continue;
    }
    const mudaTecnico = (atual.tecnico_id ?? null) !== p.tecnico_id;
    const mudaData = (atual.data_programada ?? null) !== p.data;
    if (!mudaTecnico && !mudaData) continue;
    await Database.updateOS(p.os_id, { tecnico_id: p.tecnico_id, data_programada: p.data });
    await Database.createAuditLog({
      entidade: 'os', entidade_id: p.os_id, acao: 'REDISTRIBUIDA_POR_REGIAO', ator,
      detalhe: {
        tecnico_de: atual.tecnico_id ?? null, tecnico_para: p.tecnico_id,
        data_de: atual.data_programada ?? null, data_para: p.data,
      },
    });
    aplicadas++;
  }
  return { aplicadas, ignoradas };
}
