'use client';

import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { usePausasEquipe } from '@/lib/usePausasEquipe';

// Gestor e secretária: quem está em pausa agora, quem estourou e quanto cada
// técnico já usou hoje. Só aparece se alguém pausou hoje.
export function PausasDaEquipe() {
  const itens = usePausasEquipe().filter((i) => i.estado !== 'livre' || i.usado_min > 0);
  if (itens.length === 0) return null;
  // Estourada primeiro, depois em pausa, depois quem só usou parte.
  const ordem = { estourada: 0, em_pausa: 1, livre: 2 } as const;
  const lista = [...itens].sort((a, b) => ordem[a.estado] - ordem[b.estado] || a.nome.localeCompare(b.nome, 'pt-BR'));
  return (
    <div className="px-4 sm:px-8 pt-4">
      <Card className="p-3 sm:p-4">
        <p className="font-heading text-[11px] text-amx-muted uppercase tracking-wider mb-2">Pausas dos técnicos hoje</p>
        <ul className="flex flex-col gap-2">
          {lista.map((i) => (
            <li key={i.tecnico_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-white">{i.nome}</span>
              {i.estado === 'estourada' ? (
                <Badge tone="red">Pausa estourada +{i.estouro_min} min</Badge>
              ) : i.estado === 'em_pausa' ? (
                <Badge tone="warning">Em pausa</Badge>
              ) : (
                <Badge tone="neutral">Voltou</Badge>
              )}
              <span className="text-xs text-amx-muted">
                {i.estado === 'livre' ? `Usou ${i.usado_min} de ${i.saldo_min} min` : `${i.texto} · usou ${i.usado_min} de ${i.saldo_min} min`}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
