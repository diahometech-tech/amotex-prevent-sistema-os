'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { reportarErroTela } from '@/lib/reportar-erro';

// Erro de renderização em qualquer tela. O erro já vai para o gestor
// (/admin/erros); aqui a pessoa só precisa saber o que fazer.
export default function Erro({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportarErroTela({ mensagem: error.message, detalhe: error.stack, digest: error.digest });
  }, [error]);

  return (
    <div className="flex-1 flex items-center justify-center px-4 py-12">
      <Card className="p-6 max-w-md w-full text-center flex flex-col gap-3">
        <h1 className="text-white text-xl">Esta tela teve um problema</h1>
        <p className="text-sm text-amx-muted">
          O erro já foi registrado para a equipe. Tente de novo; se continuar, avise o escritório.
        </p>
        <div className="flex flex-col sm:flex-row gap-2 justify-center mt-2">
          <Button onClick={reset}>Tentar de novo</Button>
          <Link
            href="/"
            className="inline-flex items-center justify-center font-semibold transition-colors bg-transparent border border-amx-line text-amx-muted hover:text-white hover:border-amx-muted text-sm px-4 py-2.5 rounded-lg"
          >
            Voltar ao início
          </Link>
        </div>
      </Card>
    </div>
  );
}
