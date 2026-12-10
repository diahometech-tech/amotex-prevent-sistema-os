// Parte de servidor do retorno (retirada/reinstalação): cria a OS de retorno a
// partir da OS finalizada e marca "pronto para reinstalar". As regras puras
// estão em src/lib/os-retorno.ts. Idempotente: finalizar de novo (fila
// offline) nunca cria uma segunda OS de retorno.
import { Database, type OS } from './db';
import { criarChecklistInicial } from './os-checklist-inicial';
import { notifyN8n } from './notify';
import { enviarPushUsuarios } from './push';
import { ROTULO_AGUARDANDO, ehRetorno, montarOSRetorno, type PrecisaVoltar } from './os-retorno';

/** Retorno ainda ativo (não cancelado) já aberto a partir desta OS, se houver. */
export async function retornoExistente(origem: Pick<OS, 'id' | 'condominio_id'>): Promise<OS | null> {
  const doCondominio = await Database.getOSsByCondominio(origem.condominio_id);
  return doCondominio.find((o) => o.os_origem_id === origem.id && ehRetorno(o) && o.status !== 'cancelada') ?? null;
}

export interface ResultadoRetorno {
  os: OS;
  /** false = já existia (repetição da finalização): nada foi criado nem avisado. */
  criada: boolean;
}

export async function criarOSRetorno(original: OS, dados: PrecisaVoltar, ator: string): Promise<ResultadoRetorno> {
  const existente = await retornoExistente(original);
  if (existente) return { os: existente, criada: false };

  let os: OS;
  try {
    os = await Database.createOS(montarOSRetorno(original, dados, new Date().toISOString()), ator);
  } catch (e) {
    // Duas finalizações ao mesmo tempo: o índice único do Postgres barra a segunda.
    const depois = await retornoExistente(original);
    if (depois) return { os: depois, criada: false };
    throw e;
  }
  await criarChecklistInicial(os);
  await Database.createAuditLog({
    entidade: 'os', entidade_id: original.id, acao: 'PRECISA_VOLTAR', ator,
    detalhe: { retorno_id: os.id, motivo: dados.motivo, previsao: dados.previsao ?? null, equipamentos: dados.equipamentos },
  });
  await avisarRetornoCriado(os, original, ator);
  return { os, criada: true };
}

// Aviso comum (sem tela vermelha, sem plantão): gestores e secretária sabem que
// há um retorno esperando. O n8n recebe o evento próprio, não o de corretiva.
async function avisarRetornoCriado(os: OS, original: OS, ator: string): Promise<void> {
  try {
    const [condominio, usuarios] = await Promise.all([Database.getCondominioById(os.condominio_id), Database.getUsers()]);
    const nome = condominio?.nome ?? 'condomínio';
    const motivo = os.aguardando ? ROTULO_AGUARDANDO[os.aguardando] : 'Retorno';
    notifyN8n('os_retorno_criada', os, { origem_id: original.id, motivo, condominio: { nome }, tecnico_nome: ator });
    const escritorio = usuarios.filter((u) => u.ativo !== false && (u.papel === 'admin' || u.papel === 'secretaria')).map((u) => u.id);
    await enviarPushUsuarios(escritorio, {
      titulo: `Retorno a agendar — ${nome}`,
      corpo: `${ator}: ${motivo}. Agende a volta quando estiver pronto.`,
      url: `/?os=${os.id}`,
      tag: `retorno-${os.id}`,
    });
  } catch (e) {
    console.error('[retorno] erro ao avisar:', (e as Error)?.message);
  }
}
