// Cadastro rápido de condomínio pelo técnico (10/12) — regras PURAS, sem I/O,
// usadas pela rota POST /api/condominios (servidor) e pelo formulário (tela).
//
// O técnico chega num condomínio que não está no sistema e cadastra o mínimo
// para não parar o atendimento. O registro entra marcado "pendente de revisão"
// e o gestor/secretária completam. Por isso:
//  - o servidor só aceita os campos de CAMPOS_CADASTRO_TECNICO (nada de CNPJ,
//    valor, contrato ou situação: `filtrarCorpoCadastroTecnico`);
//  - antes de salvar, procura condomínios parecidos (`acharParecidos`) para o
//    técnico escolher o que já existe em vez de duplicar.
import type { Condominio } from './db';
import { normalizarBusca } from './busca-texto';
import { telefoneDiscavel } from './endereco';
import { validarCadastro } from './financeiro/cadastro';
import { regiaoPorCep } from './regioes';
import { coordenadaValida } from './rastreio';

/** Único conjunto de campos que o técnico pode enviar ao cadastrar. */
export const CAMPOS_CADASTRO_TECNICO = [
  'nome', 'endereco', 'numero', 'bairro', 'cep', 'cidade', 'uf', 'regiao',
  'zelador_nome', 'zelador_telefone', 'lat', 'lng', 'observacoes', 'confirmar_novo',
] as const;

export const OBSERVACAO_TECNICO_MAX = 500;

/** Corpo já sem o que o técnico não pode mandar (CNPJ, contrato, financeiro, `pendente_revisao`...). */
export function filtrarCorpoCadastroTecnico(bruto: unknown): Record<string, unknown> {
  const origem = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  return Object.fromEntries(CAMPOS_CADASTRO_TECNICO.filter((k) => origem[k] !== undefined).map((k) => [k, origem[k]]));
}

const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** "Rua das Flores" + "123" -> "Rua das Flores, 123" (sem repetir o número se já estiver no fim). */
export function montarEnderecoComNumero(endereco: string, numero: string): string {
  const e = endereco.trim();
  const n = numero.trim();
  if (!n) return e;
  const termina = new RegExp(`(^|[\\s,])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  return termina.test(e) ? e : `${e}, ${n}`;
}

export interface CadastroTecnicoPronto {
  /** Campos do condomínio a gravar (já validados e normalizados). */
  dados: Partial<Condominio>;
  zelador?: { nome: string; telefone: string };
  /** O técnico confirmou que não é nenhum dos parecidos. */
  confirmarNovo: boolean;
}

/**
 * Valida o corpo do técnico e monta o que vai ser gravado. `nomeTecnico` e
 * `agora` entram no registro (quem cadastrou, quando a localização foi pega).
 * Devolve o primeiro erro em texto para o técnico.
 */
export function prepararCadastroTecnico(
  corpo: Record<string, unknown>,
  nomeTecnico: string,
  agora: string
): { ok: true; valor: CadastroTecnicoPronto } | { ok: false; erro: string } {
  const f = filtrarCorpoCadastroTecnico(corpo);
  const nome = txt(f.nome);
  const endereco = txt(f.endereco);
  const numero = txt(f.numero);
  const bairro = txt(f.bairro);
  if (nome.length < 3) return { ok: false, erro: 'Informe o nome do condomínio.' };
  if (!endereco) return { ok: false, erro: 'Informe o endereço (rua ou avenida).' };
  if (!numero) return { ok: false, erro: 'Informe o número (ou s/n).' };
  if (!bairro) return { ok: false, erro: 'Informe o bairro.' };

  const cep = txt(f.cep);
  const regiaoInformada = txt(f.regiao);
  const entrada: Record<string, unknown> = {
    nome,
    endereco: montarEnderecoComNumero(endereco, numero),
    bairro,
    cidade: txt(f.cidade) || 'São Paulo',
    uf: txt(f.uf) || 'SP',
  };
  if (cep) entrada.cep = cep;
  // Região: a que ele escolheu; senão a sugerida pelo CEP (só vale para a capital e arredores).
  const regiao = regiaoInformada || (cep ? regiaoPorCep(cep) : undefined);
  if (regiao) entrada.regiao = regiao;
  const obs = txt(f.observacoes);
  if (obs) entrada.observacoes = `Cadastro rápido pelo técnico: ${obs}`.slice(0, OBSERVACAO_TECNICO_MAX);

  const { dados, erro } = validarCadastro(entrada);
  if (erro) return { ok: false, erro };

  const resultado: Partial<Condominio> = { ...dados, pendente_revisao: true, cadastrado_por: nomeTecnico };

  // Localização do aparelho: só vale com os dois números; vai com origem 'tecnico'.
  const lat = typeof f.lat === 'string' ? Number(f.lat.replace(',', '.')) : f.lat;
  const lng = typeof f.lng === 'string' ? Number(f.lng.replace(',', '.')) : f.lng;
  if (f.lat !== undefined || f.lng !== undefined) {
    if (!coordenadaValida(lat, lng)) return { ok: false, erro: 'Localização inválida. Toque de novo em "Usar minha localização atual".' };
    Object.assign(resultado, { lat, lng, localizacao_origem: 'tecnico' as const, localizacao_em: agora });
  }

  const zeladorNome = txt(f.zelador_nome);
  const zeladorTel = txt(f.zelador_telefone);
  let zelador: CadastroTecnicoPronto['zelador'];
  if (zeladorNome || zeladorTel) {
    if (zeladorNome.length < 2) return { ok: false, erro: 'Informe o nome do zelador ou deixe o telefone em branco também.' };
    if (!telefoneDiscavel(zeladorTel)) return { ok: false, erro: 'Telefone do zelador inválido. Informe o DDD e o número.' };
    zelador = { nome: zeladorNome, telefone: zeladorTel };
  }

  return { ok: true, valor: { dados: resultado, zelador, confirmarNovo: f.confirmar_novo === true } };
}

// ---------- condomínios parecidos ----------

type Buscavel = Pick<Condominio, 'id' | 'nome'> & Partial<Pick<Condominio, 'endereco' | 'bairro'>>;

export interface Parecido {
  id: string;
  nome: string;
  endereco?: string;
  bairro?: string;
  /** 'forte' bloqueia o cadastro até o técnico confirmar que é outro; 'possivel' só aparece na lista. */
  forca: 'forte' | 'possivel';
  motivo: string;
}

const PALAVRAS_NOME = new Set(['condominio', 'cond', 'edificio', 'edif', 'ed', 'residencial', 'res', 'conjunto', 'conj', 'de', 'da', 'do', 'das', 'dos', 'e']);
const PALAVRAS_RUA = new Set(['rua', 'r', 'avenida', 'av', 'alameda', 'al', 'travessa', 'tv', 'praca', 'pca', 'estrada', 'est', 'rodovia', 'rod', 'largo', 'de', 'da', 'do', 'das', 'dos']);

function palavras(s: string | undefined | null, ignorar: Set<string>): string[] {
  const todas = normalizarBusca(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
  const uteis = todas.filter((p) => !ignorar.has(p));
  return uteis.length > 0 ? uteis : todas;
}

/** Nome da rua sem o número: tudo antes da primeira palavra só de dígitos. */
function ruaDe(endereco: string | undefined | null): string[] {
  const todas = normalizarBusca(endereco).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
  const i = todas.findIndex((p) => /^\d+$/.test(p));
  return (i === -1 ? todas : todas.slice(0, i)).filter((p) => !PALAVRAS_RUA.has(p));
}

function numeroDe(endereco: string | undefined | null): string | null {
  const m = normalizarBusca(endereco).match(/(?:^|[\s,])(\d{1,6})(?=$|[\s,\-/])/);
  return m ? m[1] : null;
}

/** Distância de edição (Levenshtein) entre duas palavras curtas. */
function distancia(a: string, b: string): number {
  if (a === b) return 0;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) {
      atual[j] = Math.min(ant[j] + 1, atual[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    ant = atual;
  }
  return ant[b.length];
}

/**
 * Mesma palavra, tolerando erro de digitação (18/12: "Reneta" x "Renata"
 * passou como condomínio novo). Número só vale igual; palavra curta (até 3
 * letras) também; de 4 a 6 letras aceita 1 letra trocada; de 7 em diante, 2.
 */
export function palavraParecida(a: string, b: string): boolean {
  if (a === b) return true;
  if (/^\d+$/.test(a) || /^\d+$/.test(b)) return false;
  const menor = Math.min(a.length, b.length);
  if (menor < 4) return false;
  return distancia(a, b) <= (menor >= 7 ? 2 : 1);
}

/** Quantas palavras do menor conjunto aparecem no outro (0 a 1), com tolerância a erro de digitação. */
function contencao(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const A = [...new Set(a)];
  const B = [...new Set(b)];
  const [menor, maior] = A.length <= B.length ? [A, B] : [B, A];
  const comuns = menor.filter((p) => maior.some((q) => palavraParecida(p, q))).length;
  return comuns / menor.length;
}

/**
 * Condomínios já cadastrados que podem ser o mesmo que o técnico está
 * cadastrando, ignorando acento, maiúscula e palavras como "Condomínio" e
 * "Edifício". Nome igual em bairro diferente NÃO é duplicado (há "Panorama" em
 * mais de um lugar): aparece como "possível", sem bloquear.
 */
export function acharParecidos(
  candidato: { nome: string; endereco?: string; bairro?: string },
  existentes: Buscavel[],
  limite = 6
): Parecido[] {
  const nomeC = palavras(candidato.nome, PALAVRAS_NOME);
  const ruaC = ruaDe(candidato.endereco);
  const numC = numeroDe(candidato.endereco);
  const bairroC = normalizarBusca(candidato.bairro);
  if (nomeC.length === 0 && ruaC.length === 0) return [];

  const achados: (Parecido & { pontos: number })[] = [];
  for (const e of existentes) {
    const nomeScore = contencao(nomeC, palavras(e.nome, PALAVRAS_NOME));
    const ruaE = ruaDe(e.endereco);
    const mesmaRua = ruaC.length > 0 && ruaE.length > 0 && contencao(ruaC, ruaE) >= 0.75;
    const numE = numeroDe(e.endereco);
    const mesmoNumero = !!numC && !!numE && numC === numE;
    const bairroE = normalizarBusca(e.bairro);
    const mesmoBairro = !!bairroC && !!bairroE && bairroC === bairroE;
    const bairroDifere = !!bairroC && !!bairroE && bairroC !== bairroE;
    const faltaLocal = (!bairroC || !bairroE) && !(ruaC.length > 0 && ruaE.length > 0);

    let forca: Parecido['forca'] | null = null;
    let motivo = '';
    if (mesmaRua && mesmoNumero) {
      forca = 'forte';
      motivo = 'Mesmo endereço';
    } else if (nomeScore >= 0.8 && (!bairroDifere || mesmaRua) && (mesmoBairro || mesmaRua || faltaLocal)) {
      forca = 'forte';
      motivo = mesmaRua ? 'Mesmo nome e mesma rua' : mesmoBairro ? 'Mesmo nome e mesmo bairro' : 'Mesmo nome';
    } else if (nomeScore >= 0.5) {
      forca = 'possivel';
      motivo = bairroDifere ? 'Nome parecido, em outro bairro' : 'Nome parecido';
    } else if (mesmaRua) {
      forca = 'possivel';
      motivo = 'Mesma rua';
    }
    if (!forca) continue;
    achados.push({
      id: e.id, nome: e.nome, endereco: e.endereco, bairro: e.bairro, forca, motivo,
      pontos: (forca === 'forte' ? 10 : 0) + nomeScore * 3 + (mesmaRua ? 2 : 0) + (mesmoNumero ? 2 : 0) + (mesmoBairro ? 1 : 0),
    });
  }
  return achados
    .sort((a, b) => b.pontos - a.pontos || a.nome.localeCompare(b.nome, 'pt-BR'))
    .slice(0, limite)
    .map(({ pontos: _p, ...resto }) => resto); // eslint-disable-line @typescript-eslint/no-unused-vars
}

/**
 * O que o cadastro do técnico pode fazer diante dos parecidos (18/12, trava
 * contra duplicado). Regra única da tela e do servidor:
 *  - 'bloqueado': há um muito parecido (mesmo endereço ou mesmo nome no mesmo
 *    lugar). O técnico escolhe o existente; se for mesmo outro, quem cadastra
 *    é o escritório.
 *  - 'confirmar': só parecidos possíveis; ele tem de marcar "Não é nenhum destes".
 *  - 'livre': nada parecido, ou já confirmou.
 */
export function avaliarDuplicado(parecidos: Pick<Parecido, 'forca'>[], confirmouNovo: boolean): 'bloqueado' | 'confirmar' | 'livre' {
  if (parecidos.some((p) => p.forca === 'forte')) return 'bloqueado';
  if (parecidos.length > 0 && !confirmouNovo) return 'confirmar';
  return 'livre';
}

export const MSG_DUPLICADO_BLOQUEADO =
  'Este condomínio já está cadastrado. Toque em "É este" para usar o que já existe. Se tiver certeza de que é outro, peça ao escritório para cadastrar.';
export const MSG_DUPLICADO_CONFIRMAR =
  'Confira os parecidos acima. Se for um deles, toque em "É este". Se for outro condomínio, marque "Não é nenhum destes".';
