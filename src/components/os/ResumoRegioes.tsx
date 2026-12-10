'use client';

import { REGIOES, corDaRegiao } from '@/lib/regioes';

// Ponto colorido + nome da região. O nome sempre aparece escrito: a cor só
// ajuda a bater o olho (não é a única informação).
export function EtiquetaRegiao({ regiao, className = '' }: { regiao?: string | null; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold text-amx-muted ${className}`}>
      <span aria-hidden className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: corDaRegiao(regiao) }} />
      {regiao || 'Sem região'}
    </span>
  );
}

function Contagem({ cor, rotulo, n }: { cor?: string; rotulo: string; n: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-amx-line bg-amx-panel-2 px-2 py-1 text-[11px] text-white">
      {cor && <span aria-hidden className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: cor }} />}
      <span className="text-amx-muted">{rotulo}</span>
      <b className="tabular-nums">{n}</b>
    </span>
  );
}

// Totais por região (na ordem fixa das regiões; "Sem região" por último) e,
// se vier `tecnicoDe`, por técnico. `itens` = uma linha por visita.
export function ResumoRegioes({
  itens,
  tecnicoDe,
  nomeTecnico,
}: {
  itens: { regiao?: string | null; tecnico_id?: string | null }[];
  tecnicoDe?: boolean;
  nomeTecnico?: (id: string) => string | undefined;
}) {
  if (itens.length === 0) return null;
  const porRegiao = new Map<string, number>();
  for (const i of itens) porRegiao.set(i.regiao || '', (porRegiao.get(i.regiao || '') ?? 0) + 1);
  const regioes = [...REGIOES.filter((r) => porRegiao.has(r)), ...(porRegiao.has('') ? [''] : [])];
  // Região que não está na lista fixa (dado antigo) entra no fim, sem cor própria.
  const extras = [...porRegiao.keys()].filter((k) => k && !(REGIOES as readonly string[]).includes(k));

  const porTecnico = new Map<string, number>();
  if (tecnicoDe) for (const i of itens) porTecnico.set(i.tecnico_id || '', (porTecnico.get(i.tecnico_id || '') ?? 0) + 1);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" aria-label="Total por região">
        {[...regioes, ...extras].map((r) => (
          <Contagem key={r || 'sem'} cor={corDaRegiao(r)} rotulo={r || 'Sem região'} n={porRegiao.get(r) ?? 0} />
        ))}
      </div>
      {tecnicoDe && (
        <div className="flex flex-wrap gap-1.5" aria-label="Total por técnico">
          {[...porTecnico.entries()]
            .sort((a, b) => (nomeTecnico?.(a[0]) ?? 'zzz').localeCompare(nomeTecnico?.(b[0]) ?? 'zzz', 'pt-BR'))
            .map(([id, n]) => (
              <Contagem key={id || 'sem'} rotulo={id ? nomeTecnico?.(id) ?? 'Técnico' : 'Sem técnico'} n={n} />
            ))}
        </div>
      )}
    </div>
  );
}

// Aviso amarelo de rota espalhada (só aviso, não bloqueia nada).
export function AvisoRotaEspalhada({ texto, detalhe }: { texto: string; detalhe?: string }) {
  return (
    <p role="status" className="text-xs font-semibold rounded-lg px-3 py-2 text-amx-amber bg-amx-amber/10">
      {texto}
      {detalhe && <span className="font-normal text-amx-amber/90"> · {detalhe}</span>}
    </p>
  );
}
