'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Field, Input, Select, Textarea } from '@/components/ui/Form';
import { MSG_DUPLICADO_BLOQUEADO, MSG_DUPLICADO_CONFIRMAR, acharParecidos, avaliarDuplicado, montarEnderecoComNumero, OBSERVACAO_TECNICO_MAX, prepararCadastroTecnico, type Parecido } from '@/lib/cadastro-tecnico';
import { obterLocalizacao } from '@/lib/localizacao-cliente';
import { REGIOES, regiaoPorCep } from '@/lib/regioes';
import type { Condominio } from '@/lib/db';
import { cadastrarCondominio } from '@/lib/cadastro-sem-sinal';
import { useAmxUser } from '@/components/layout/AppShell';

type Existente = Pick<Condominio, 'id' | 'nome'> & Partial<Pick<Condominio, 'endereco' | 'bairro'>>;

// Cadastro rápido de condomínio pelo técnico, no local (10/12): campos mínimos,
// "Usar minha localização atual" e a lista "Parecidos já cadastrados" para ele
// escolher o que já existe antes de criar outro. O condomínio entra "pendente
// de revisão" e o escritório completa depois. Regras em src/lib/cadastro-tecnico.ts;
// servidor em POST /api/condominios (campos filtrados lá também).
export function CadastroRapidoCondominio({
  existentes,
  nomeInicial = '',
  onCriado,
  onEscolherExistente,
  onCancelar,
}: {
  existentes: Existente[];
  nomeInicial?: string;
  /** `pendente`: sem sinal, ficou guardado no aparelho (já aparece nas listas pela fila). */
  onCriado: (condominio: Condominio, pendente: boolean) => void;
  /** O técnico viu que o condomínio já estava cadastrado e escolheu o existente. */
  onEscolherExistente: (id: string) => void;
  onCancelar: () => void;
}) {
  const user = useAmxUser();
  const [f, setF] = useState({
    nome: nomeInicial, endereco: '', numero: '', bairro: '', cep: '', regiao: '', cidade: 'São Paulo',
    zelador_nome: '', zelador_telefone: '', observacoes: '',
  });
  const [regiaoSugerida, setRegiaoSugerida] = useState('');
  const [loc, setLoc] = useState<{ lat: number; lng: number; precisao_m?: number } | null>(null);
  const [pegandoLoc, setPegandoLoc] = useState(false);
  const [locAviso, setLocAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const [doServidor, setDoServidor] = useState<Parecido[]>([]);
  const [confirmaNovo, setConfirmaNovo] = useState(false);

  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  // Mesmo comportamento do cadastro do gestor: o CEP sugere a região, sem desfazer escolha feita à mão.
  const mudarCep = (cep: string) => {
    const sugestao = regiaoPorCep(cep) ?? '';
    setF((x) => ({ ...x, cep, regiao: x.regiao === '' || x.regiao === regiaoSugerida ? sugestao : x.regiao }));
    setRegiaoSugerida(sugestao);
  };

  const parecidos = useMemo(() => {
    if (f.nome.trim().length < 3 && !f.endereco.trim()) return doServidor;
    const locais = acharParecidos(
      { nome: f.nome, endereco: f.endereco.trim() ? montarEnderecoComNumero(f.endereco, f.numero) : undefined, bairro: f.bairro },
      existentes
    );
    const ids = new Set(locais.map((p) => p.id));
    return [...locais, ...doServidor.filter((p) => !ids.has(p.id))];
  }, [f.nome, f.endereco, f.numero, f.bairro, existentes, doServidor]);
  // Trava de duplicado (18/12): mesma regra do servidor.
  const situacao = avaliarDuplicado(parecidos, confirmaNovo);
  // Só o nome bate e o endereço ainda não foi preenchido: não é trava definitiva,
  // o endereço decide (outro endereço vira "parecido" e ele confirma que é outro).
  const travaSoPeloNome =
    situacao === 'bloqueado' && parecidos.filter((p) => p.forca === 'forte').every((p) => p.motivo === 'Mesmo nome');

  const usarLocalizacao = async () => {
    setPegandoLoc(true);
    setLocAviso('');
    const l = await obterLocalizacao();
    setPegandoLoc(false);
    if (!l) {
      setLocAviso('Não foi possível pegar a localização. Libere o acesso à localização do celular e tente de novo, ou cadastre sem ela.');
      return;
    }
    setLoc(l);
    setLocAviso(`Localização pega${l.precisao_m !== undefined ? ` (±${l.precisao_m} m)` : ''}. Confira se você está mesmo no condomínio.`);
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    if (situacao !== 'livre') {
      setErro(situacao === 'bloqueado' ? MSG_DUPLICADO_BLOQUEADO : MSG_DUPLICADO_CONFIRMAR);
      return;
    }
    setBusy(true);
    try {
      const corpo = {
        ...f,
        ...(loc ? { lat: loc.lat, lng: loc.lng } : {}),
        ...(confirmaNovo ? { confirmar_novo: true } : {}),
      };
      // Sem sinal o servidor não confere nada na hora: valida aqui com a mesma regra.
      const prep = prepararCadastroTecnico(corpo, '', new Date().toISOString());
      if (!prep.ok) return setErro(prep.erro);
      const r = await cadastrarCondominio(user?.role, corpo);
      if (r.ok) return onCriado(r.dado, r.pendente);
      if (Array.isArray(r.resposta.parecidos)) setDoServidor(r.resposta.parecidos as Parecido[]);
      setErro(r.erro);
    } finally {
      setBusy(false);
    }
  };

  const input = (k: keyof typeof f, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Input id={`cr-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)} disabled={busy} {...props} />
  );

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <p className="text-xs text-amx-muted">
        Preencha o básico para não parar o atendimento. O escritório completa o resto depois (CNPJ, contrato, contatos).
      </p>

      <Field label="Nome do condomínio" required>
        {input('nome', { placeholder: 'ex.: Edifício Gaivotas', required: true, autoComplete: 'off' })}
      </Field>

      {parecidos.length > 0 && (
        <div className="rounded-lg border border-amx-amber/40 bg-amx-amber/10 p-3 flex flex-col gap-2" role="region" aria-label="Parecidos já cadastrados">
          <p className="text-xs font-semibold text-amx-amber">Parecidos já cadastrados. É um destes?</p>
          <ul className="flex flex-col gap-2">
            {parecidos.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-amx-panel-2 border border-amx-line px-3 py-2">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-sm font-semibold text-white break-words">{p.nome}</p>
                  <p className="text-[11px] text-amx-muted break-words">
                    {[p.endereco, p.bairro].filter(Boolean).join(' · ')}
                    {p.endereco || p.bairro ? ' · ' : ''}
                    {p.motivo}
                  </p>
                </div>
                {p.forca === 'forte' && <Badge tone="warning">Muito parecido</Badge>}
                <Button type="button" variant="secondary" size="sm" className="min-h-[44px]" onClick={() => onEscolherExistente(p.id)}>
                  É este
                </Button>
              </li>
            ))}
          </ul>
          {situacao === 'bloqueado' ? (
            <p className="text-xs font-semibold text-amx-amber">
              {travaSoPeloNome
                ? 'Já tem um condomínio com esse nome. Se for ele, toque em É este. Se não for, preencha rua, número e bairro abaixo: com endereço diferente você confirma que é outro.'
                : 'Já está cadastrado no mesmo lugar. Use o que existe (É este). Se tiver certeza de que é outro, peça ao escritório para cadastrar.'}
            </p>
          ) : (
            <label className="flex items-start gap-2 text-xs text-white min-h-[44px] cursor-pointer">
              <input type="checkbox" checked={confirmaNovo} onChange={(e) => setConfirmaNovo(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0" />
              <span>Não é nenhum destes, é outro condomínio.</span>
            </label>
          )}
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2"><Field label="Rua ou avenida" required>{input('endereco', { placeholder: 'Rua das Flores' })}</Field></div>
        <Field label="Número" required>{input('numero', { placeholder: '123', inputMode: 'text' })}</Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Bairro" required>{input('bairro')}</Field>
        <Field label="CEP">{input('cep', { inputMode: 'numeric', placeholder: '00000-000', onChange: (e) => mudarCep(e.target.value) })}</Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Região" hint="Sugerida pelo CEP; pode trocar.">
          <Select id="cr-regiao" value={f.regiao} onChange={(e) => set('regiao', e.target.value)} disabled={busy}>
            <option value="">Sem região</option>
            {REGIOES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cidade">{input('cidade')}</Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Zelador ou contato" hint="Opcional">{input('zelador_nome', { placeholder: 'Nome' })}</Field>
        <Field label="Telefone do zelador" hint="Com DDD">{input('zelador_telefone', { type: 'tel', placeholder: '(11) 90000-0000' })}</Field>
      </div>

      <Field label="Localização no mapa" hint="Toque quando estiver na frente do condomínio. Ajuda o Waze, a rota e a estimativa de chegada.">
        <div className="flex flex-col gap-2">
          <Button type="button" variant="secondary" className="min-h-[44px] w-full sm:w-auto sm:self-start" onClick={usarLocalizacao} disabled={busy || pegandoLoc}>
            {pegandoLoc ? 'Pegando a localização...' : loc ? 'Pegar de novo' : 'Usar minha localização atual'}
          </Button>
          {locAviso && <p className={`text-xs font-semibold ${loc ? 'text-amx-green' : 'text-amx-amber'}`}>{locAviso}</p>}
        </div>
      </Field>

      <Field label="Observação" hint={`Até ${OBSERVACAO_TECNICO_MAX} letras. Ex.: portão, horário, quem recebeu.`}>
        <Textarea id="cr-observacoes" rows={2} maxLength={OBSERVACAO_TECNICO_MAX} value={f.observacoes} onChange={(e) => set('observacoes', e.target.value)} disabled={busy} />
      </Field>

      {erro && <p className="text-xs font-semibold text-amx-red-hover bg-amx-red/10 rounded-lg px-3 py-2">{erro}</p>}

      <div className="flex flex-wrap gap-3 pt-1">
        <Button type="button" variant="secondary" className="min-h-[44px]" onClick={onCancelar} disabled={busy}>
          Cancelar
        </Button>
        <Button type="submit" className="min-h-[44px] flex-1 sm:flex-none" disabled={busy || situacao === 'bloqueado'}>
          {busy ? 'Cadastrando...' : 'Cadastrar condomínio'}
        </Button>
      </div>
    </form>
  );
}
