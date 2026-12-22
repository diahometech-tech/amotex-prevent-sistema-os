import { NextRequest, NextResponse } from 'next/server';
import { Database, type Contato } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/auth';
import { podeEditarCondominio } from '@/lib/roles';
import { gerarCsvCondominios } from '@/lib/exportacao-condominios';

// GET /api/condominios/exportar — todos os condomínios (ativos e inativos) em
// CSV, nas colunas do modelo de importação + colunas de conferência. Só admin,
// mesma regra da importação (tem valor de contrato e e-mails de cobrança).
export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !podeEditarCondominio(session.role)) {
    return NextResponse.json({ error: 'Apenas administradores podem exportar condomínios.' }, { status: 403 });
  }
  try {
    const [condominios, contatos, oss] = await Promise.all([
      Database.getCondominios(),
      Database.getContatosAtivos(),
      Database.getOSs(),
    ]);
    const contatosPor = new Map<string, Contato[]>();
    for (const c of contatos) contatosPor.set(c.condominio_id, [...(contatosPor.get(c.condominio_id) ?? []), c]);
    const osPor = new Map<string, number>();
    for (const o of oss) osPor.set(o.condominio_id, (osPor.get(o.condominio_id) ?? 0) + 1);

    const csv = gerarCsvCondominios(condominios, contatosPor, osPor);
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    await Database.createAuditLog({
      entidade: 'condominio', acao: 'EXPORTACAO_PLANILHA', ator: session.name, detalhe: { total: condominios.length },
    });
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="condominios-${hoje}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    console.error('Erro ao exportar condomínios:', e);
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 });
  }
}
