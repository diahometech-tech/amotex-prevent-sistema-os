// Aviso de rota espalhada para o escritório ao atribuir/reagendar uma OS à mão.
// Servidor (lê o banco); a regra é pura, em rotas-regiao.ts. Só aviso: nunca
// impede a atribuição.
import { Database, type OS } from './db';
import { avaliarRotaEspalhada } from './rotas-regiao';

/**
 * Texto do aviso se o dia do técnico dessa OS ficou espalhado (regiões
 * distantes no mesmo dia ou salto de mais de 15 km entre visitas); null se está
 * tudo bem ou se a OS não tem técnico e dia. Considera todas as OS do técnico
 * no dia, menos as canceladas.
 */
export async function avisoRotaEspalhada(os: Pick<OS, 'id' | 'tecnico_id' | 'data_programada' | 'status'>): Promise<string | null> {
  if (!os.tecnico_id || !os.data_programada || os.status === 'cancelada') return null;
  const [oss, condominios] = await Promise.all([Database.getOSs(), Database.getCondominios()]);
  const condo = new Map(condominios.map((c) => [c.id, c]));
  const doDia = oss.filter(
    (o) => o.tecnico_id === os.tecnico_id && o.data_programada === os.data_programada && o.status !== 'cancelada'
  );
  const aviso = avaliarRotaEspalhada(
    doDia.map((o) => {
      const c = condo.get(o.condominio_id);
      return { regiao: c?.regiao, cep: c?.cep, lat: c?.lat, lng: c?.lng, nome: c?.nome };
    })
  );
  return aviso?.texto ?? null;
}
