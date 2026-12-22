// Reagendar preventivas atrasadas em lote (22/12) — função pura, sem I/O.
//
// Pedido do Dm: as preventivas de um mês que já acabou e não foram feitas
// ficam com o prazo estourado (a reorganização diária nunca atravessa o mês,
// ver reorganizar-fila.ts). Em vez de apagar e planejar de novo, o escritório
// escolhe um mês de destino e elas mudam de data de uma vez.
//
// - Só preventiva aberta (sem chegada) com data num mês JÁ ENCERRADO. A feita,
//   a iniciada, a cancelada e a corretiva não mudam.
// - Mesmo técnico. Datas espalhadas pelos dias úteis do mês de destino sem
//   passar da meta do técnico por dia (contando o que ele já tem no dia); a
//   partir de amanhã se o destino é o mês atual. O que não cabe fica no último
//   dia útil, acima da meta. Feriados nacionais de data fixa ficam de fora.
// - Sem duplicar: se o condomínio já tem no mês de destino as preventivas que
//   o contrato pede (1, 2 ou 4), a atrasada é CANCELADA (fica no histórico)
//   em vez de virar uma segunda visita. Duas atrasadas do mesmo condomínio:
//   a mais recente é a que muda.
import type { OS } from './db';
import { diaUtilApartirDe, ehDiaUtil, somarDias, DIAS_UTEIS_PREVENTIVA } from './os-agenda';
import { preventivaAberta } from './reorganizar-fila';

export interface ItemReagendamento {
  os_id: string;
  condominio_id: string;
  tecnico_id?: string;
  de: string;
  acao: 'mover' | 'cancelar';
  para?: string;
  acimaDaMeta?: boolean;
}

type OsBase = Pick<OS, 'id' | 'tipo' | 'status' | 'data_programada' | 'tecnico_id' | 'entrada_em' | 'condominio_id'>;

// Feriados nacionais de data fixa (o sistema ainda não tem calendário de
// feriados; os móveis, como Carnaval e Sexta-feira Santa, não entram aqui).
const FERIADOS_FIXOS = new Set(['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']);
export const ehFeriadoFixo = (iso: string) => FERIADOS_FIXOS.has(iso.slice(5));

export function mesesDestino(hoje: string, quantidade = 3): string[] {
  const [a, m] = hoje.split('-').map(Number);
  return Array.from({ length: quantidade }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

function ultimoDiaDoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

export function preventivaAtrasadaDeMesEncerrado(os: OsBase, hoje: string): boolean {
  return preventivaAberta(os) && !!os.data_programada && os.data_programada < `${hoje.slice(0, 7)}-01`;
}

export function calcularReagendamento(params: {
  oss: OsBase[];
  hoje: string;
  mesDestino: string; // YYYY-MM
  meta: number;
  /** preventivas_por_mes de cada condomínio (ausente = 1). */
  frequencia: Map<string, number | undefined>;
  diasUteis?: readonly number[];
}): { itens: ItemReagendamento[]; erro?: string } {
  const { oss, hoje, mesDestino, meta, frequencia } = params;
  const diasUteis = params.diasUteis ?? DIAS_UTEIS_PREVENTIVA;
  if (mesDestino < hoje.slice(0, 7)) return { itens: [], erro: 'Escolha o mês atual ou um mês seguinte.' };

  const fim = ultimoDiaDoMes(mesDestino);
  const inicio = diaUtilApartirDe(mesDestino === hoje.slice(0, 7) ? somarDias(hoje, 1) : `${mesDestino}-01`, diasUteis);
  if (inicio > fim) return { itens: [], erro: 'Não sobra dia útil neste mês. Escolha o mês seguinte.' };
  const dias: string[] = [];
  for (let d = inicio; d <= fim; d = somarDias(d, 1)) if (ehDiaUtil(d, diasUteis) && !ehFeriadoFixo(d)) dias.push(d);
  if (dias.length === 0) return { itens: [], erro: 'Não sobra dia útil neste mês. Escolha o mês seguinte.' };

  const atrasadas = oss
    .filter((o) => preventivaAtrasadaDeMesEncerrado(o, hoje))
    .sort((a, b) => b.data_programada!.localeCompare(a.data_programada!) || a.id.localeCompare(b.id));
  const idsAtrasadas = new Set(atrasadas.map((o) => o.id));

  // O que já existe no mês de destino (fora as atrasadas): conta para o
  // contrato do condomínio e para a meta diária do técnico.
  const noDestino = oss.filter(
    (o) => o.tipo === 'preventiva' && o.status !== 'cancelada' && !idsAtrasadas.has(o.id) && o.data_programada?.startsWith(mesDestino)
  );
  const porCondominio = new Map<string, number>();
  const carga = new Map<string, number>(); // `${tecnico}|${dia}`
  for (const o of noDestino) {
    porCondominio.set(o.condominio_id, (porCondominio.get(o.condominio_id) ?? 0) + 1);
    if (o.tecnico_id) carga.set(`${o.tecnico_id}|${o.data_programada}`, (carga.get(`${o.tecnico_id}|${o.data_programada}`) ?? 0) + 1);
  }

  const itens: ItemReagendamento[] = [];
  for (const o of atrasadas) {
    const base = { os_id: o.id, condominio_id: o.condominio_id, tecnico_id: o.tecnico_id, de: o.data_programada! };
    const quer = frequencia.get(o.condominio_id) || 1;
    const tem = porCondominio.get(o.condominio_id) ?? 0;
    if (tem >= quer) {
      itens.push({ ...base, acao: 'cancelar' });
      continue;
    }
    porCondominio.set(o.condominio_id, tem + 1);
    const tec = o.tecnico_id ?? '';
    let para = dias.find((d) => (carga.get(`${tec}|${d}`) ?? 0) < meta);
    const acimaDaMeta = !para;
    para = para ?? dias[dias.length - 1];
    carga.set(`${tec}|${para}`, (carga.get(`${tec}|${para}`) ?? 0) + 1);
    itens.push({ ...base, acao: 'mover', para, ...(acimaDaMeta ? { acimaDaMeta } : {}) });
  }
  itens.sort((a, b) => a.acao.localeCompare(b.acao) * -1 || (a.para ?? '').localeCompare(b.para ?? '') || a.de.localeCompare(b.de));
  return { itens };
}
