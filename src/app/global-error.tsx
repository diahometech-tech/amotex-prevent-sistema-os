'use client';

import { useEffect } from 'react';
import { reportarErroTela } from '@/lib/reportar-erro';

// Último recurso: erro no próprio layout raiz. Como o layout não existe mais,
// a página traz <html>/<body> e estilos inline (nem o CSS do app é garantido).
export default function ErroGlobal({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportarErroTela({ mensagem: error.message, detalhe: error.stack, digest: error.digest });
  }, [error]);

  const botao = {
    font: 'inherit', fontWeight: 600, fontSize: 14, padding: '10px 16px', borderRadius: 8, cursor: 'pointer',
    textDecoration: 'none', display: 'inline-block',
  } as const;

  return (
    <html lang="pt-BR">
      <body style={{ margin: 0, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0B1E3A', color: '#fff', fontFamily: 'system-ui, sans-serif', padding: 16 }}>
        <div style={{ maxWidth: 420, width: '100%', textAlign: 'center', background: '#132A4D', border: '1px solid #22406B', borderRadius: 12, padding: 24 }}>
          <h1 style={{ fontSize: 20, margin: '0 0 12px' }}>Esta tela teve um problema</h1>
          <p style={{ fontSize: 14, color: '#9BAAC4', margin: '0 0 20px' }}>
            O erro já foi registrado para a equipe. Tente de novo; se continuar, avise o escritório.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            <button onClick={reset} style={{ ...botao, background: '#D6161F', color: '#fff', border: 0 }}>Tentar de novo</button>
            {/* <a> e não <Link>: o roteador do Next pode estar quebrado junto com o layout. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ ...botao, background: 'transparent', color: '#9BAAC4', border: '1px solid #22406B' }}>Voltar ao início</a>
          </div>
        </div>
      </body>
    </html>
  );
}
