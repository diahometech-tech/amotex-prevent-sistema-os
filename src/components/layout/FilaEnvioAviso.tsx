'use client';

import { useEffect, useState } from 'react';
import { confirmarCondominioNovo, descartarItem, iniciarSincronizacao, ouvirFila, processarFila, usarCondominioExistente, type ItemFila } from '@/lib/fila-envio';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useFilaEnvio } from '@/lib/useFilaEnvio';
import { Icon } from '@/components/ui/Icon';
import { dependentes, rotuloItemFila } from '@/lib/fila-regras';

// Faixa no topo de todas as telas enquanto houver envio guardado no aparelho
// (fila offline — src/lib/fila-envio.ts). Também liga o reenvio automático.
export function FilaEnvioAviso() {
  const itens = useFilaEnvio();
  const [online, setOnline] = useState(true);
  const [sessaoExpirada, setSessaoExpirada] = useState(false);
  const [tentando, setTentando] = useState(false);
  const [aberta, setAberta] = useState(false);
  const [descartando, setDescartando] = useState<ItemFila | null>(null);
  const perdidos = descartando ? dependentes(descartando, itens) : [];
  const descartar = (i: ItemFila) => (dependentes(i, itens).length > 0 ? setDescartando(i) : void descartarItem(i.id));

  useEffect(() => {
    const parar = iniciarSincronizacao();
    const atualizarRede = () => setOnline(navigator.onLine !== false);
    atualizarRede();
    window.addEventListener('online', atualizarRede);
    window.addEventListener('offline', atualizarRede);
    const sair = ouvirFila((e) => {
      if (e.tipo === 'sessao_expirada') setSessaoExpirada(true);
      if (e.tipo.endsWith('_enviada') || e.tipo.endsWith('_enviado')) setSessaoExpirada(false);
    });
    return () => {
      parar();
      sair();
      window.removeEventListener('online', atualizarRede);
      window.removeEventListener('offline', atualizarRede);
    };
  }, []);

  const aguardando = itens.filter((i) => !i.recusado);
  const recusados = itens.filter((i) => i.recusado);
  if (itens.length === 0 && online) return null;

  const total = aguardando.length;
  const resumo = total === 1 ? '1 envio aguardando sinal' : `${total} envios aguardando sinal`;

  const tentarAgora = async () => {
    setTentando(true);
    try {
      await processarFila();
    } finally {
      setTentando(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5 px-4 py-2.5 border-b border-amx-amber/40 bg-amx-amber/10 text-amx-amber text-xs font-semibold">
      {total > 0 ? (
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setAberta((v) => !v)}
            aria-expanded={aberta}
            className="inline-flex items-start gap-1.5 text-left min-h-[44px] items-center"
          >
            <Icon name="nuvemEnvio" size={16} className="shrink-0 mt-px" />
            <span>
              {resumo}.{' '}
              {sessaoExpirada
                ? 'Sua sessão expirou: entre de novo para enviar.'
                : online
                  ? 'Enviando…'
                  : 'Sem sinal — vai sozinho quando a rede voltar. Não precisa refazer.'}{' '}
              <u>{aberta ? 'Esconder lista' : 'Ver lista'}</u>
            </span>
          </button>
          {online && !sessaoExpirada && (
            <button
              type="button"
              onClick={tentarAgora}
              disabled={tentando}
              className="underline underline-offset-2 hover:text-white disabled:opacity-50 min-h-[44px] px-2 inline-flex items-center"
            >
              Tentar agora
            </button>
          )}
        </div>
      ) : (
        !online && (
          <span className="inline-flex items-center gap-1.5">
            <Icon name="semSinal" size={16} />
            Sem sinal. O que você fizer fica guardado no aparelho e sobe sozinho quando a rede voltar.
          </span>
        )
      )}
      {aberta && itens.length > 0 && (
        <ul className="flex flex-col gap-1 pl-1">
          {itens.map((i) => (
            <li key={i.id} className={i.recusado ? 'text-amx-red-hover' : ''}>
              {rotuloItemFila(i)} — {i.recusado ? `não aceito: ${i.erro ?? ''}` : i.erro ? `aguardando (${i.erro})` : 'aguardando'}
            </li>
          ))}
        </ul>
      )}
      {recusados.map((i) => (
        <div key={i.id} className="flex items-center gap-3 flex-wrap text-amx-red-hover">
          <span className="inline-flex items-start gap-1.5">
            <Icon name="alerta" size={16} className="shrink-0 mt-px" />
            <span>
              {rotuloItemFila(i)} não foi aceito: {i.erro}
            </span>
          </span>
          {i.tipo === 'condominio' &&
            i.parecidos?.map((p) => (
              <button key={p.id} type="button" onClick={() => usarCondominioExistente(i.id, p.id)} className="underline underline-offset-2 hover:text-white min-h-[44px] px-2 inline-flex items-center text-left">
                É este: {p.nome}
              </button>
            ))}
          {i.tipo === 'condominio' && i.parecidos && !i.bloqueado && (
            <button type="button" onClick={() => confirmarCondominioNovo(i.id)} className="underline underline-offset-2 hover:text-white min-h-[44px] px-2 inline-flex items-center">
              É outro, enviar
            </button>
          )}
          <button type="button" onClick={() => descartar(i)} className="underline underline-offset-2 hover:text-white min-h-[44px] px-2 inline-flex items-center">
            Descartar
          </button>
        </div>
      ))}
      <ConfirmDialog
        open={!!descartando}
        titulo="Descartar este envio?"
        confirmarLabel="Descartar tudo"
        perigo
        onConfirm={async () => {
          if (descartando) await descartarItem(descartando.id);
          setDescartando(null);
        }}
        onClose={() => setDescartando(null)}
      >
        <p>Junto com ele você perde o que foi feito nele sem sinal:</p>
        <ul className="list-disc pl-5">
          {perdidos.map((p) => (
            <li key={p.id}>{rotuloItemFila(p)}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
