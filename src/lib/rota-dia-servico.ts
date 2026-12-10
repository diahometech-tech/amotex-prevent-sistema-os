// Rota flexível — lado do servidor: grava a escolha de partida/ordem por técnico
// e dia e o ponto de saída "de casa" do técnico. As regras puras estão em
// rota-dia.ts. Quem chama já conferiu o papel da sessão; aqui se confere o resto.
import { Database, type RotaDia } from './db';
import { lerCoordenada, normalizarOrdemManual, normalizarRotuloPartida, type PartidaTipo } from './rota-dia';
import { temCoordenada } from './rotas-regiao';

export type Resultado<T> = { ok: true; valor: T } | { ok: false; erro: string; status: number };
const falha = (erro: string, status = 400) => ({ ok: false as const, erro, status });

async function tecnicoAtivo(id: string) {
  const u = await Database.getUserById(id);
  return u && u.papel === 'tecnico' && u.ativo ? u : null;
}

/** Rota gravada do técnico no dia (ou um padrão "base, sem ordem manual", que não é gravado). */
async function atual(tecnicoId: string, data: string, ator: string): Promise<Omit<RotaDia, 'id' | 'atualizado_em'>> {
  const [existente] = (await Database.getRotasDia(data, data)).filter((r) => r.tecnico_id === tecnicoId);
  return existente
    ? { tecnico_id: tecnicoId, data, partida_tipo: existente.partida_tipo, partida_condominio_id: existente.partida_condominio_id ?? null, ordem_manual: existente.ordem_manual ?? null, atualizado_por: ator }
    : { tecnico_id: tecnicoId, data, partida_tipo: 'base', partida_condominio_id: null, ordem_manual: null, atualizado_por: ator };
}

/** "Casa" (ponto de saída do técnico) ou "a partir do condomínio X" (ou base) para um dia. */
export async function salvarPartidaDoDia(args: {
  ator: string; tecnicoId: string; data: string; tipo: PartidaTipo; condominioId?: unknown;
}): Promise<Resultado<RotaDia>> {
  const { ator, tecnicoId, data, tipo } = args;
  const tecnico = await tecnicoAtivo(tecnicoId);
  if (!tecnico) return falha('Técnico não encontrado.', 404);
  let condominioId: string | null = null;
  if (tipo === 'casa' && !temCoordenada({ lat: tecnico.partida_lat, lng: tecnico.partida_lng })) {
    return falha(`${tecnico.nome} ainda não cadastrou o ponto de saída de casa. Peça para ele usar "Meu ponto de saída" no menu, ou escolha um condomínio.`);
  }
  if (tipo === 'condominio') {
    if (typeof args.condominioId !== 'string' || !args.condominioId) return falha('Escolha o condomínio de onde a rota parte.');
    const c = await Database.getCondominioById(args.condominioId);
    if (!c) return falha('Condomínio não encontrado.', 404);
    if (!lerCoordenada(c.lat, c.lng)) return falha('Esse condomínio ainda não tem localização no mapa. Escolha outro ou cadastre a localização dele.');
    condominioId = c.id;
  }
  const base = await atual(tecnicoId, data, ator);
  const rota = await Database.salvarRotaDia({ ...base, partida_tipo: tipo, partida_condominio_id: condominioId });
  await Database.createAuditLog({
    entidade: 'rota_dia', entidade_id: rota.id, acao: 'PARTIDA_ESCOLHIDA', ator,
    detalhe: { tecnico_id: tecnicoId, data, partida_tipo: tipo, partida_condominio_id: condominioId },
  });
  return { ok: true, valor: rota };
}

/** Grava a ordem manual das paradas (ids de condomínio) do técnico no dia. */
export async function salvarOrdemDoDia(args: { ator: string; tecnicoId: string; data: string; ordem: unknown }): Promise<Resultado<RotaDia>> {
  const ordem = normalizarOrdemManual(args.ordem);
  if (!ordem || ordem.length === 0) return falha('Ordem inválida.');
  if (!(await tecnicoAtivo(args.tecnicoId))) return falha('Técnico não encontrado.', 404);
  const base = await atual(args.tecnicoId, args.data, args.ator);
  const rota = await Database.salvarRotaDia({ ...base, ordem_manual: ordem });
  await Database.createAuditLog({
    entidade: 'rota_dia', entidade_id: rota.id, acao: 'ORDEM_MANUAL_SALVA', ator: args.ator,
    detalhe: { tecnico_id: args.tecnicoId, data: args.data, paradas: ordem.length },
  });
  return { ok: true, valor: rota };
}

/** "Gerar rota de novo": apaga a ordem manual; volta a valer a ordem por proximidade. */
export async function gerarRotaDeNovo(args: { ator: string; tecnicoId: string; data: string }): Promise<Resultado<RotaDia>> {
  if (!(await tecnicoAtivo(args.tecnicoId))) return falha('Técnico não encontrado.', 404);
  const base = await atual(args.tecnicoId, args.data, args.ator);
  const rota = await Database.salvarRotaDia({ ...base, ordem_manual: null });
  await Database.createAuditLog({
    entidade: 'rota_dia', entidade_id: rota.id, acao: 'ROTA_GERADA_DE_NOVO', ator: args.ator,
    detalhe: { tecnico_id: args.tecnicoId, data: args.data },
  });
  return { ok: true, valor: rota };
}

/** Ponto de saída "de casa" do técnico: GPS do celular, cópia de um condomínio ou limpar. */
export async function definirPontoDeSaida(args: {
  ator: string; tecnicoId: string; acao: unknown; lat?: unknown; lng?: unknown; rotulo?: unknown; condominioId?: unknown; porGpsDoProprio: boolean;
}): Promise<Resultado<{ rotulo: string | null; definido: boolean }>> {
  const tecnico = await tecnicoAtivo(args.tecnicoId);
  if (!tecnico) return falha('Técnico não encontrado.', 404);
  let updates: { partida_rotulo: string | null; partida_lat: number | null; partida_lng: number | null };
  if (args.acao === 'limpar') {
    updates = { partida_rotulo: null, partida_lat: null, partida_lng: null };
  } else if (args.acao === 'gps') {
    if (!args.porGpsDoProprio) return falha('Só o próprio técnico grava o ponto de saída pelo GPS do celular.', 403);
    const c = lerCoordenada(args.lat, args.lng);
    if (!c) return falha('Não consegui ler a localização do celular. Tente de novo com o GPS ligado.');
    const rotulo = normalizarRotuloPartida(args.rotulo);
    if (rotulo === undefined) return falha('Escreva o bairro com até 40 letras.');
    updates = { partida_rotulo: rotulo, partida_lat: c.lat, partida_lng: c.lng };
  } else if (args.acao === 'condominio') {
    if (typeof args.condominioId !== 'string' || !args.condominioId) return falha('Escolha o condomínio.');
    const cond = await Database.getCondominioById(args.condominioId);
    if (!cond) return falha('Condomínio não encontrado.', 404);
    const c = lerCoordenada(cond.lat, cond.lng);
    if (!c) return falha('Esse condomínio ainda não tem localização no mapa.');
    updates = { partida_rotulo: (cond.bairro || cond.nome || '').trim().slice(0, 40) || null, partida_lat: c.lat, partida_lng: c.lng };
  } else {
    return falha('Ação inválida.');
  }
  await Database.updateUser(args.tecnicoId, updates);
  await Database.createAuditLog({
    entidade: 'usuario', entidade_id: args.tecnicoId, acao: 'PONTO_DE_SAIDA_DEFINIDO', ator: args.ator,
    detalhe: { origem: args.acao },
  });
  return { ok: true, valor: { rotulo: updates.partida_rotulo, definido: updates.partida_lat !== null } };
}
