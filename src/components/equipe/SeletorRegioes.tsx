'use client';

import { REGIOES, corDaRegiao } from '@/lib/regioes';

// Escolha das regiões de atuação do técnico: botões que ligam e desligam.
// Nenhuma marcada = o técnico atende qualquer região. Usado em Usuários e na
// janela "Sugerir por região".
export function SeletorRegioes({
  value,
  onChange,
  idPrefix,
  disabled,
}: {
  value: string[];
  onChange: (regioes: string[]) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  // Ao ligar, mantém a ordem da lista fixa de regiões.
  const alternar = (r: string) =>
    onChange(value.includes(r) ? value.filter((x) => x !== r) : REGIOES.filter((x) => x === r || value.includes(x)));
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Regiões de atuação">
      {REGIOES.map((r) => {
        const ligada = value.includes(r);
        return (
          <button
            key={r}
            id={`${idPrefix}-${r}`}
            type="button"
            aria-pressed={ligada}
            disabled={disabled}
            onClick={() => alternar(r)}
            className={`inline-flex items-center gap-2 min-h-10 px-3 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 ${
              ligada ? 'border-amx-blue-light bg-amx-blue/30 text-white' : 'border-amx-line bg-amx-panel-2 text-amx-muted hover:text-white'
            }`}
          >
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: corDaRegiao(r) }} />
            {r}
          </button>
        );
      })}
    </div>
  );
}
