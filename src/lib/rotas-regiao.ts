// Rotas por região e proximidade — funções puras, sem I/O, sem serviço externo
// de mapas (distância em linha reta, fórmula de haversine).
//
// Três usos (pedido do dono: não jogar um condomínio da Zona Sul e outro da
// Zona Norte no mesmo técnico no mesmo dia, porque gera deslocamento e atraso):
//  1. ordenarPorProximidade: ordem das visitas de um técnico no dia (vizinho
//     mais próximo; sem coordenada, agrupa por região e CEP).
//  2. avaliarRotaEspalhada: aviso (nunca bloqueio) quando o dia de um técnico
//     mistura regiões distantes ou tem um salto grande entre visitas.
//  3. sugerirPorRegiao: proposta de técnico (e dia) para cada preventiva,
//     respeitando as regiões de atuação, a meta por dia e a mistura de zonas.
import { compararGeografico, normalizarRegiao, type Regiao } from './regioes';

/** Salto entre duas visitas seguidas acima disso (km, linha reta) = rota espalhada. */
export const LIMITE_SALTO_KM = 15;

export interface PontoRota {
  lat?: number | null;
  lng?: number | null;
  regiao?: string | null;
  cep?: string | null;
  nome?: string;
}

export interface Coordenada {
  lat: number;
  lng: number;
}

export function temCoordenada(p: { lat?: number | null; lng?: number | null }): p is Coordenada {
  return (
    typeof p.lat === 'number' && typeof p.lng === 'number' &&
    Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0)
  );
}

/** Distância em linha reta entre dois pontos, em km (haversine). */
export function distanciaKm(a: Coordenada, b: Coordenada): number {
  const R = 6371;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Base da Amotex (Av. Washington Luís, 4832 — Santo Amaro/Chácara Flora, Zona
 * Sul de SP). É de onde os técnicos saem: a rota do dia começa pelo
 * condomínio mais perto daqui. Coordenada aproximada do trecho da avenida
 * (OpenStreetMap, CEP 04662); para trocar o endereço da base, mude aqui.
 */
export const BASE_AMOTEX = {
  nome: 'Base Amotex',
  endereco: 'Av. Washington Luís, 4832',
  regiao: 'Zona Sul',
  lat: -23.6518,
  lng: -46.6787,
} as const;

const comoGeografico = (p: PontoRota) => ({ nome: p.nome ?? '', regiao: p.regiao, cep: p.cep });

/**
 * Ordem das visitas de um dia: vizinho mais próximo. Começa pela primeira na
 * ordem geográfica (região, CEP, nome) e segue sempre para a mais perto que
 * falta. Quem não tem coordenada entra logo depois da última visita da mesma
 * região (ou no fim, por região e CEP, se não há ninguém dela). Sem nenhuma
 * coordenada, o resultado é só a ordem por região e CEP. Não muda a lista de
 * entrada; empate de distância = a ordem geográfica.
 */
export function ordenarPorProximidade<T extends PontoRota>(itens: readonly T[], inicio?: Coordenada): T[] {
  const base = [...itens].sort((a, b) => compararGeografico(comoGeografico(a), comoGeografico(b)));
  const comCoord = base.filter(temCoordenada);
  const semCoord = base.filter((p) => !temCoordenada(p));

  const rota: T[] = [];
  const restantes = [...comCoord];
  let atual: Coordenada | undefined = inicio;
  while (restantes.length > 0) {
    let melhor = 0;
    if (atual) {
      let menor = Infinity;
      restantes.forEach((p, i) => {
        const d = distanciaKm(atual!, p as Coordenada);
        if (d < menor - 1e-9) { menor = d; melhor = i; }
      });
    }
    const [escolhido] = restantes.splice(melhor, 1);
    rota.push(escolhido);
    atual = escolhido as Coordenada;
  }

  for (const p of semCoord) {
    const regiao = p.regiao ?? '';
    let pos = -1;
    if (regiao) rota.forEach((r, i) => { if ((r.regiao ?? '') === regiao) pos = i; });
    if (pos === -1) rota.push(p);
    else rota.splice(pos + 1, 0, p);
  }
  return rota;
}

/** Maior distância entre duas visitas seguidas (só as que têm coordenada), em km; undefined sem 2 coordenadas. */
export function maiorSaltoKm(ordenadas: readonly PontoRota[]): number | undefined {
  const pts = ordenadas.filter(temCoordenada);
  if (pts.length < 2) return undefined;
  let maior = 0;
  for (let i = 1; i < pts.length; i++) maior = Math.max(maior, distanciaKm(pts[i - 1], pts[i]));
  return maior;
}

// Regiões que ficam em pontas opostas da cidade: no mesmo dia do mesmo técnico
// é deslocamento e atraso. Grande SP não entra aqui de propósito (é grande
// demais para dizer só pelo nome); quando há coordenada, o salto em km cobre.
const PARES_DISTANTES: ReadonlyArray<readonly [Regiao, Regiao]> = [
  ['Zona Norte', 'Zona Sul'],
  ['Zona Leste', 'Zona Oeste'],
];

/** Regiões que não combinam no mesmo dia (Norte × Sul, Leste × Oeste; "Outra" = fora do estado, com qualquer outra). */
export function regioesDistantes(a?: string | null, b?: string | null): boolean {
  const ra = normalizarRegiao(a ?? '');
  const rb = normalizarRegiao(b ?? '');
  if (!ra || !rb || ra === rb) return false;
  if (ra === 'Outra' || rb === 'Outra') return true;
  return PARES_DISTANTES.some(([x, y]) => (ra === x && rb === y) || (ra === y && rb === x));
}

export interface AvisoRota {
  /** Regiões que entram em conflito, na ordem em que aparecem nas visitas. */
  regioes: string[];
  /** Maior salto entre visitas seguidas, em km (só com 2 ou mais coordenadas). */
  maiorSaltoKm?: number;
  /** Frase pronta para a tela: "Rota espalhada: Zona Sul e Zona Norte no mesmo dia". */
  texto: string;
}

function listaEmFrase(itens: string[]): string {
  if (itens.length <= 1) return itens.join('');
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

/**
 * Avalia as visitas de UM técnico em UM dia. Devolve o aviso (só aviso, nunca
 * bloqueia) ou null quando a rota está de boa. Espalhada = tem duas regiões
 * distantes no dia, ou um salto de mais de `limiteKm` entre visitas seguidas
 * na ordem de proximidade.
 */
export function avaliarRotaEspalhada(pontos: readonly PontoRota[], limiteKm: number = LIMITE_SALTO_KM): AvisoRota | null {
  if (pontos.length < 2) return null;
  const regioes = [...new Set(pontos.map((p) => normalizarRegiao(p.regiao ?? '')).filter((r): r is Regiao => !!r))];
  const emConflito = new Set<string>();
  for (let i = 0; i < regioes.length; i++) {
    for (let j = i + 1; j < regioes.length; j++) {
      if (regioesDistantes(regioes[i], regioes[j])) { emConflito.add(regioes[i]); emConflito.add(regioes[j]); }
    }
  }
  const salto = maiorSaltoKm(ordenarPorProximidade(pontos));
  const saltoGrande = salto !== undefined && salto > limiteKm;
  if (emConflito.size === 0 && !saltoGrande) return null;

  const conflito = [...emConflito];
  const km = salto !== undefined ? Math.round(salto) : undefined;
  const texto =
    conflito.length > 0
      ? `Rota espalhada: ${listaEmFrase(conflito)} no mesmo dia${saltoGrande ? ` (até ${km} km entre visitas)` : ''}`
      : `Rota espalhada: até ${km} km entre visitas no mesmo dia`;
  return { regioes: conflito, ...(salto !== undefined ? { maiorSaltoKm: salto } : {}), texto };
}

export interface VisitaDoDia extends PontoRota {
  tecnico_id?: string | null;
  data?: string | null;
}

/** Avalia cada técnico/dia de uma lista de visitas; devolve só os dias com aviso, por técnico e dia. */
export function avaliarRotasPorTecnicoDia(visitas: readonly VisitaDoDia[]): { tecnico_id: string; data: string; aviso: AvisoRota }[] {
  const grupos = new Map<string, { tecnico_id: string; data: string; pontos: VisitaDoDia[] }>();
  for (const v of visitas) {
    if (!v.tecnico_id || !v.data) continue;
    const k = `${v.tecnico_id}|${v.data}`;
    const g = grupos.get(k) ?? { tecnico_id: v.tecnico_id, data: v.data, pontos: [] };
    g.pontos.push(v);
    grupos.set(k, g);
  }
  const avisos: { tecnico_id: string; data: string; aviso: AvisoRota }[] = [];
  for (const g of grupos.values()) {
    const aviso = avaliarRotaEspalhada(g.pontos);
    if (aviso) avisos.push({ tecnico_id: g.tecnico_id, data: g.data, aviso });
  }
  return avisos.sort((a, b) => a.data.localeCompare(b.data) || a.tecnico_id.localeCompare(b.tecnico_id));
}

// ===== Sugerir por região =====

export interface TecnicoRegiao {
  id: string;
  nome?: string;
  /**
   * Regiões de atuação. Vazio = atende qualquer região. É só preferência: a
   * sugestão prefere quem atende a região, mas o gestor troca à vontade.
   */
  regioes: readonly string[];
  /** Ponto de saída padrão (casa cadastrada). Só desempata; nunca decide sozinho. */
  partida?: Coordenada | null;
  /** Ponto de saída em dias específicos (escolha do gestor em Rotas), por data. Vale mais que `partida`; null = sai da base (não desempata). */
  partidaPorDia?: Readonly<Record<string, Coordenada | null | undefined>>;
}

export interface ItemParaDistribuir extends PontoRota {
  os_id: string;
  /** Data hoje (ou null). A sugestão tenta manter; se o dia está cheio, procura o mais perto. */
  data_atual?: string | null;
  tecnico_atual?: string | null;
}

export type MotivoProposta = 'regiao_do_tecnico' | 'tecnico_sem_regiao' | 'sem_tecnico_da_regiao';

export interface PropostaRota {
  os_id: string;
  tecnico_id: string;
  data: string;
  muda_tecnico: boolean;
  muda_data: boolean;
  motivo: MotivoProposta;
  /** Passou da meta de visitas do técnico nesse dia (não coube em nenhum). */
  acimaDaMeta: boolean;
}

export interface ResultadoSugestao {
  propostas: PropostaRota[];
  acimaDaMeta: number;
  /** Itens com região cujo técnico escolhido não atende essa região. */
  semTecnicoDaRegiao: number;
}

/** Distância (km) que ainda conta no desempate; acima disso é tudo "longe". */
const TETO_DESEMPATE_KM = 100;

/**
 * Custo de DESEMPATE pela distância do ponto de saída do técnico até o
 * condomínio. É propositalmente minúsculo (no máximo 0,1, bem abaixo de qualquer
 * outro critério: região, meta, carga, mistura, dia): só decide entre opções que
 * já estavam empatadas. Sem ponto de saída ou sem localização do condomínio = 0.
 */
export function custoDesempatePartida(partida: Coordenada | null | undefined, item: PontoRota): number {
  if (!partida || !temCoordenada(partida) || !temCoordenada(item)) return 0;
  return (Math.min(distanciaKm(partida, item), TETO_DESEMPATE_KM) / TETO_DESEMPATE_KM) * 0.1;
}

function diasEntre(a: string, b: string): number {
  const t = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round(Math.abs(t(a) - t(b)) / 86_400_000);
}

/**
 * Propõe técnico e dia para cada item (preventiva), sem gravar nada.
 *
 * Regras, em ordem de peso:
 *  - o técnico atende a região do condomínio (região de atuação) — técnico sem
 *    regiões cadastradas atende qualquer uma, mas perde para quem atende a região;
 *  - nunca mistura regiões distantes (ou visitas a mais de 15 km) no mesmo dia
 *    do mesmo técnico se há outra saída;
 *  - respeita a meta de visitas por técnico/dia (acima dela só se não couber em lugar nenhum);
 *  - prefere juntar com o que já está no dia (mesma região, mais perto);
 *  - mantém o dia de hoje da OS; se está cheio, o dia útil mais perto;
 *  - equilibra a carga entre os técnicos;
 *  - por último, e só para desempatar, prefere quem sai mais perto (casa ou ponto do dia).
 * As regiões de atuação são preferência, não regra fixa: o gestor troca à vontade.
 * `dias` são os dias úteis do período (em ordem). `fixas` são as visitas que já
 * estão marcadas e não entram na redistribuição (ocupam vaga e região do dia).
 * Determinística: mesma entrada, mesma resposta.
 */
export function sugerirPorRegiao({
  itens,
  tecnicos,
  dias,
  meta,
  fixas = [],
}: {
  itens: readonly ItemParaDistribuir[];
  tecnicos: readonly TecnicoRegiao[];
  dias: readonly string[];
  meta: number;
  fixas?: readonly (PontoRota & { tecnico_id: string; data: string })[];
}): ResultadoSugestao {
  const vazio: ResultadoSugestao = { propostas: [], acimaDaMeta: 0, semTecnicoDaRegiao: 0 };
  if (itens.length === 0 || tecnicos.length === 0 || dias.length === 0) return vazio;
  const capacidade = Math.max(1, Math.floor(meta));
  const listaTecnicos = [...tecnicos].sort((a, b) => a.id.localeCompare(b.id));

  const noDia = new Map<string, PontoRota[]>(); // `${tecnico}|${dia}` → visitas já ocupando
  const chave = (t: string, d: string) => `${t}|${d}`;
  const ocupar = (t: string, d: string, p: PontoRota) => noDia.set(chave(t, d), [...(noDia.get(chave(t, d)) ?? []), p]);
  const totalDoTecnico = new Map<string, number>();
  for (const f of fixas) {
    if (!dias.includes(f.data)) continue;
    ocupar(f.tecnico_id, f.data, f);
    totalDoTecnico.set(f.tecnico_id, (totalDoTecnico.get(f.tecnico_id) ?? 0) + 1);
  }

  // Quem tem região entra primeiro (agrupa por região e CEP); sem região por último.
  const ordem = [...itens].sort(
    (a, b) => compararGeografico(comoGeografico(a), comoGeografico(b)) || a.os_id.localeCompare(b.os_id)
  );

  const propostas: PropostaRota[] = [];
  let acimaDaMeta = 0;
  let semTecnicoDaRegiao = 0;

  for (const item of ordem) {
    const regiao = normalizarRegiao(item.regiao ?? '') ?? '';
    const desejado = item.data_atual && dias.includes(item.data_atual) ? item.data_atual : null;

    let melhor: { t: TecnicoRegiao; d: string; custo: number; cheio: boolean; atende: boolean } | null = null;
    for (const t of listaTecnicos) {
      const atende = !regiao || t.regioes.length === 0 || t.regioes.some((r) => normalizarRegiao(r) === regiao);
      const especifico = !!regiao && t.regioes.some((r) => normalizarRegiao(r) === regiao);
      for (const d of dias) {
        const ocupados = noDia.get(chave(t.id, d)) ?? [];
        let custo = 0;
        // Região de atuação.
        if (regiao) custo += especifico ? 0 : atende ? 100 : 1000;
        // Mistura no dia.
        for (const o of ocupados) {
          if (regioesDistantes(regiao, o.regiao)) custo += 800;
          else if (regiao && o.regiao && normalizarRegiao(o.regiao) !== regiao) custo += 30;
        }
        if (regiao && ocupados.some((o) => normalizarRegiao(o.regiao ?? '') === regiao)) custo -= 50;
        if (temCoordenada(item)) {
          let perto = Infinity;
          for (const o of ocupados) if (temCoordenada(o)) perto = Math.min(perto, distanciaKm(item, o));
          if (perto !== Infinity) custo += Math.min(perto, 40) * 3 + (perto > LIMITE_SALTO_KM ? 300 : 0);
        }
        // Meta do dia e equilíbrio.
        const cheio = ocupados.length >= capacidade;
        if (cheio) custo += 5000 + (ocupados.length - capacidade) * 100;
        custo += ocupados.length * 10 + (totalDoTecnico.get(t.id) ?? 0) * 2;
        // Dia: perto do que já era; sem data, o mais cedo.
        custo += desejado ? diasEntre(d, desejado) * 15 : dias.indexOf(d) * 0.5;
        // Estabilidade: não troca de técnico à toa.
        if (item.tecnico_atual === t.id) custo -= 20;
        // Desempate: quem sai mais perto do condomínio (casa cadastrada ou ponto do dia).
        custo += custoDesempatePartida(t.partidaPorDia && d in t.partidaPorDia ? t.partidaPorDia[d] : t.partida, item);

        if (!melhor || custo < melhor.custo - 1e-9) melhor = { t, d, custo, cheio, atende };
      }
    }
    if (!melhor) continue;
    ocupar(melhor.t.id, melhor.d, item);
    totalDoTecnico.set(melhor.t.id, (totalDoTecnico.get(melhor.t.id) ?? 0) + 1);

    const especificoEscolhido = !!regiao && melhor.t.regioes.some((r) => normalizarRegiao(r) === regiao);
    const motivo: MotivoProposta = !regiao
      ? 'tecnico_sem_regiao'
      : especificoEscolhido
        ? 'regiao_do_tecnico'
        : melhor.atende
          ? 'tecnico_sem_regiao'
          : 'sem_tecnico_da_regiao';
    if (motivo === 'sem_tecnico_da_regiao') semTecnicoDaRegiao++;
    if (melhor.cheio) acimaDaMeta++;
    propostas.push({
      os_id: item.os_id,
      tecnico_id: melhor.t.id,
      data: melhor.d,
      muda_tecnico: (item.tecnico_atual ?? null) !== melhor.t.id,
      muda_data: (item.data_atual ?? null) !== melhor.d,
      motivo,
      acimaDaMeta: melhor.cheio,
    });
  }
  return { propostas, acimaDaMeta, semTecnicoDaRegiao };
}
