// Formato do item "Inspecionar …" do checklist de um equipamento. Sem
// dependência de banco: serve ao servidor (src/lib/os-checklist-inicial.ts) e
// ao celular, que mostra o item provisório de um equipamento cadastrado sem
// sinal (src/lib/fila-regras.ts) idêntico ao que o servidor vai criar.
import type { Equipamento, OS } from './db';

/** "Inspecionar Bomba (B1 · Modelo X)": identificação primeiro, para distinguir bombas iguais. */
export function descricaoInspecao(eq: Pick<Equipamento, 'tipo' | 'identificacao' | 'modelo'>): string {
  const detalhe = [eq.identificacao, eq.modelo].filter(Boolean).join(' · ');
  return `Inspecionar ${eq.tipo}${detalhe ? ` (${detalhe})` : ''}`;
}

// Padrão (o gestor muda por tipo de OS em src/lib/inspecao-equipamento.ts):
// preventiva — a vistoria é o serviço — obrigatória; corretiva, opcional.
export const INSPECAO_OBRIGATORIA_PADRAO: Record<OS['tipo'], boolean> = { preventiva: true, corretiva: false };
