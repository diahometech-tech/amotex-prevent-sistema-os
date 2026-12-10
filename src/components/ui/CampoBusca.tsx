'use client';

import React from 'react';
import { Icon } from '@/components/ui/Icon';

// Campo de busca com lupa (lista de condomínios etc.). O filtro em si fica na
// tela (src/lib/busca-texto.ts); aqui é só o visual.
export function CampoBusca({
  valor,
  onChange,
  placeholder,
  rotulo,
  id,
  className = '',
}: {
  valor: string;
  onChange: (v: string) => void;
  placeholder: string;
  rotulo: string;
  id?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Icon name="lupa" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-amx-muted pointer-events-none" />
      <input
        id={id}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={rotulo}
        className="w-full min-w-0 text-sm bg-amx-panel-2 border border-amx-line rounded-lg py-2.5 pl-9 pr-3 text-white placeholder:text-amx-muted outline-none focus:border-amx-red"
      />
    </div>
  );
}
