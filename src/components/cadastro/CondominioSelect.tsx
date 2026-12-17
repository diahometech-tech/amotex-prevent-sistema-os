'use client';

import { useId, useMemo, useState } from 'react';
import { CampoBusca } from '@/components/ui/CampoBusca';
import { filtrarCondominios } from '@/lib/busca-texto';
import { enderecoCurto } from '@/lib/endereco';
import type { Condominio } from '@/lib/db';

type Item = Pick<Condominio, 'id' | 'nome'> & Partial<Pick<Condominio, 'endereco' | 'bairro' | 'cidade' | 'regiao'>>;

// Escolha de condomínio com busca (ignora acento e maiúscula) e lista que
// filtra enquanto digita. Substitui o <select> quando há dezenas de condomínios.
// `valor` é o id escolhido ('' = nenhum; com `opcaoTodos`, '' = "todos").
export function CondominioSelect({
  condominios,
  valor,
  onChange,
  opcaoTodos,
  id,
  onCadastrarNovo,
  onAtualizar,
}: {
  condominios: Item[];
  valor: string;
  onChange: (id: string) => void;
  opcaoTodos?: string;
  id?: string;
  /** Só para quem pode (técnico): mostra "Não achou? Cadastrar condomínio" quando a busca não acha nada. */
  onCadastrarNovo?: (termoBuscado: string) => void;
  /** Busca a lista no servidor de novo: condomínio cadastrado agora pode não ter chegado neste aparelho. */
  onAtualizar?: () => Promise<boolean>;
}) {
  const [termo, setTermo] = useState('');
  const [atualizando, setAtualizando] = useState(false);
  const [avisoAtualizar, setAvisoAtualizar] = useState('');
  const atualizar = async () => {
    if (!onAtualizar) return;
    setAtualizando(true);
    setAvisoAtualizar('');
    const ok = await onAtualizar();
    setAtualizando(false);
    setAvisoAtualizar(ok ? 'Lista atualizada.' : 'Sem conexão para atualizar. Tente de novo com sinal.');
  };
  const listaId = useId();
  const escolhido = condominios.find((c) => c.id === valor);
  const filtrados = useMemo(() => filtrarCondominios(condominios, termo), [condominios, termo]);

  return (
    <div className="flex flex-col gap-2">
      <CampoBusca id={id} valor={termo} onChange={setTermo} placeholder="Buscar condomínio (nome, rua, bairro...)" rotulo="Buscar condomínio" />
      <p className="text-xs text-amx-muted" aria-live="polite">
        {escolhido ? (
          <>
            Escolhido: <span className="font-semibold text-white">{escolhido.nome}</span>
          </>
        ) : opcaoTodos && !valor ? (
          opcaoTodos
        ) : (
          'Nenhum condomínio escolhido.'
        )}
      </p>
      <ul id={listaId} role="listbox" aria-label="Condomínios" className="max-h-52 overflow-y-auto rounded-lg border border-amx-line bg-amx-panel-2 divide-y divide-amx-line">
        {opcaoTodos && !termo.trim() && (
          <li role="option" aria-selected={!valor}>
            <button
              type="button"
              onClick={() => onChange('')}
              className={`w-full text-left px-3 py-2.5 text-sm hover:bg-amx-panel ${!valor ? 'text-white font-semibold' : 'text-amx-muted'}`}
            >
              {opcaoTodos}
            </button>
          </li>
        )}
        {filtrados.map((c) => (
          <li key={c.id} role="option" aria-selected={c.id === valor}>
            <button
              type="button"
              onClick={() => onChange(c.id)}
              className={`w-full text-left px-3 py-2.5 text-sm hover:bg-amx-panel ${c.id === valor ? 'bg-amx-panel text-white font-semibold' : 'text-white'}`}
            >
              <span className="block break-words">{c.nome}</span>
              {enderecoCurto(c) && <span className="block text-[11px] text-amx-muted break-words">{enderecoCurto(c)}</span>}
            </button>
          </li>
        ))}
        {filtrados.length === 0 && (
          <li className="px-3 py-3 text-sm text-amx-muted flex flex-col gap-2">
            <span>Nenhum condomínio encontrado para &lsquo;{termo.trim()}&rsquo;</span>
            {onAtualizar && (
              <button
                type="button"
                onClick={atualizar}
                disabled={atualizando}
                className="self-start min-h-[44px] rounded-lg border border-amx-line px-3 text-sm font-semibold text-white hover:bg-amx-panel disabled:opacity-60"
              >
                {atualizando ? 'Atualizando...' : 'Atualizar lista'}
              </button>
            )}
            {avisoAtualizar && <span className="text-xs" aria-live="polite">{avisoAtualizar}</span>}
            {onCadastrarNovo && (
              <button
                type="button"
                onClick={() => onCadastrarNovo(termo.trim())}
                className="self-start min-h-[44px] rounded-lg border border-amx-blue px-3 text-sm font-semibold text-amx-blue-light hover:text-white hover:bg-amx-blue/20"
              >
                Não achou? Cadastrar condomínio
              </button>
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
