import { Icon } from '@/components/ui/Icon';
import { horaCurta } from '@/lib/offline-cache';

// Faixa pequena quando a tela está mostrando a cópia guardada no aparelho
// (sem sinal), não o que está no servidor agora.
export function AvisoDadosSalvos({ em, onAtualizar }: { em: string | null; onAtualizar?: () => void }) {
  if (!em) return null;
  const hora = horaCurta(em);
  return (
    <div className="flex items-center gap-2 flex-wrap rounded-lg border border-amx-amber/40 bg-amx-amber/10 px-3 py-2 text-xs font-semibold text-amx-amber">
      <Icon name="semSinal" size={16} />
      <span>Sem sinal — mostrando dados salvos{hora ? ` às ${hora}` : ''}.</span>
      {onAtualizar && (
        <button type="button" onClick={onAtualizar} className="underline underline-offset-2 hover:text-white min-h-[44px] px-2">
          Atualizar
        </button>
      )}
    </div>
  );
}
