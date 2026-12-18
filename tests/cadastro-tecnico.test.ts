import { describe, expect, it } from 'vitest';
import {
  acharParecidos,
  avaliarDuplicado,
  palavraParecida,
  filtrarCorpoCadastroTecnico,
  montarEnderecoComNumero,
  prepararCadastroTecnico,
} from '../src/lib/cadastro-tecnico';

const agora = '2026-12-10T15:00:00.000Z';
const base = { nome: 'Edifício Gaivotas', endereco: 'Rua das Flores', numero: '123', bairro: 'Mooca', cep: '03101-000' };

describe('campos que o técnico pode enviar', () => {
  it('descarta CNPJ, contrato, financeiro e as marcas do sistema', () => {
    const f = filtrarCorpoCadastroTecnico({
      ...base,
      cnpj: '11222333000181',
      valor_mensal: '1500,00',
      valor_mensal_centavos: 150000,
      dia_vencimento: 5,
      contrato_inicio: '2026-01-01',
      reajuste_indice: 'igpm',
      emails_cobranca: 'a@b.com',
      razao_social: 'X',
      ativo: false,
      pendente_revisao: false,
      cadastrado_por: 'Outro',
      id: 'abc',
      monitoramento_ativo: true,
      preventivas_por_mes: 4,
    });
    expect(Object.keys(f).sort()).toEqual(['bairro', 'cep', 'endereco', 'nome', 'numero']);
  });

  it('corpo que não é objeto vira vazio', () => {
    expect(filtrarCorpoCadastroTecnico(null)).toEqual({});
    expect(filtrarCorpoCadastroTecnico('texto')).toEqual({});
  });
});

describe('endereço com número', () => {
  it('junta rua e número sem repetir', () => {
    expect(montarEnderecoComNumero('Rua das Flores', '123')).toBe('Rua das Flores, 123');
    expect(montarEnderecoComNumero('Rua das Flores, 123', '123')).toBe('Rua das Flores, 123');
    expect(montarEnderecoComNumero('Rua das Flores', 's/n')).toBe('Rua das Flores, s/n');
  });
});

describe('preparar o cadastro rápido', () => {
  const ok = (corpo: Record<string, unknown>) => {
    const r = prepararCadastroTecnico(corpo, 'Mateus', agora);
    if (!r.ok) throw new Error(r.erro);
    return r.valor;
  };
  const erro = (corpo: Record<string, unknown>) => {
    const r = prepararCadastroTecnico(corpo, 'Mateus', agora);
    return r.ok ? null : r.erro;
  };

  it('monta o condomínio pendente, com quem cadastrou, cidade padrão e região pelo CEP', () => {
    const v = ok(base);
    expect(v.dados).toMatchObject({
      nome: 'Edifício Gaivotas',
      endereco: 'Rua das Flores, 123',
      bairro: 'Mooca',
      cidade: 'São Paulo',
      uf: 'SP',
      cep: '03101-000',
      regiao: 'Zona Leste',
      pendente_revisao: true,
      cadastrado_por: 'Mateus',
    });
    expect(v.zelador).toBeUndefined();
    expect(v.confirmarNovo).toBe(false);
  });

  it('o corpo não consegue desligar a marca de pendente nem trocar quem cadastrou', () => {
    const v = ok({ ...base, pendente_revisao: false, cadastrado_por: 'Chefe', ativo: false, cnpj: '11222333000181' });
    expect(v.dados.pendente_revisao).toBe(true);
    expect(v.dados.cadastrado_por).toBe('Mateus');
    expect(v.dados.cnpj).toBeUndefined();
    expect(v.dados.ativo).toBeUndefined();
  });

  it('a região escolhida vale mais que a do CEP', () => {
    expect(ok({ ...base, regiao: 'Zona Sul' }).dados.regiao).toBe('Zona Sul');
  });

  it('sem CEP, fica sem região (o escritório define)', () => {
    const { cep: _cep, ...semCep } = base; // eslint-disable-line @typescript-eslint/no-unused-vars
    expect(ok(semCep).dados.regiao).toBeUndefined();
  });

  it('cobra nome, rua, número e bairro', () => {
    expect(erro({ ...base, nome: 'a' })).toMatch(/nome/i);
    expect(erro({ ...base, endereco: '' })).toMatch(/endereço/i);
    expect(erro({ ...base, numero: '' })).toMatch(/número/i);
    expect(erro({ ...base, bairro: '' })).toMatch(/bairro/i);
  });

  it('CEP e região inválidos são recusados', () => {
    expect(erro({ ...base, cep: '123' })).toMatch(/CEP/);
    expect(erro({ ...base, regiao: 'Lua' })).toMatch(/Região/);
  });

  it('localização do aparelho: grava com origem "tecnico"', () => {
    const v = ok({ ...base, lat: -23.55, lng: '-46,63' });
    expect(v.dados).toMatchObject({ lat: -23.55, lng: -46.63, localizacao_origem: 'tecnico', localizacao_em: agora });
  });

  it('localização pela metade ou fora do mundo é recusada', () => {
    expect(erro({ ...base, lat: -23.55 })).toMatch(/Localização/);
    expect(erro({ ...base, lat: 200, lng: 10 })).toMatch(/Localização/);
  });

  it('zelador: nome e telefone juntos, telefone com DDD', () => {
    expect(ok({ ...base, zelador_nome: 'Seu José', zelador_telefone: '(11) 91234-5678' }).zelador).toEqual({ nome: 'Seu José', telefone: '(11) 91234-5678' });
    expect(erro({ ...base, zelador_nome: 'Seu José', zelador_telefone: '1234' })).toMatch(/Telefone do zelador/);
    expect(erro({ ...base, zelador_nome: '', zelador_telefone: '11912345678' })).toMatch(/nome do zelador/);
  });

  it('observação vai marcada como do técnico e cortada no limite', () => {
    expect(ok({ ...base, observacoes: 'portão azul' }).dados.observacoes).toBe('Cadastro rápido pelo técnico: portão azul');
    expect(ok({ ...base, observacoes: 'x'.repeat(900) }).dados.observacoes).toHaveLength(500);
  });

  it('confirmar_novo só vale como true de verdade', () => {
    expect(ok({ ...base, confirmar_novo: true }).confirmarNovo).toBe(true);
    expect(ok({ ...base, confirmar_novo: 'true' }).confirmarNovo).toBe(false);
  });
});

describe('condomínios parecidos', () => {
  const lista = [
    { id: '1', nome: 'Condomínio Edifício Gaivotas', endereco: 'Rua das Flores, 123', bairro: 'Mooca' },
    { id: '2', nome: 'Panorama', endereco: 'Av. Brasil, 500', bairro: 'Tatuapé' },
    { id: '3', nome: 'Residencial Aurora', endereco: 'Rua Augusta, 900', bairro: 'Consolação' },
    { id: '4', nome: 'Torre Sol', endereco: 'Rua Verde, 10', bairro: 'Pinheiros' },
  ];

  it('mesmo nome ignorando acento, maiúscula e "Condomínio/Edifício"', () => {
    const r = acharParecidos({ nome: 'ED. GAIVOTAS', endereco: 'Rua das Flores, 123', bairro: 'Mooca' }, lista);
    expect(r[0]).toMatchObject({ id: '1', forca: 'forte' });
  });

  it('nome igual em outro bairro NÃO bloqueia: aparece só como possível', () => {
    const r = acharParecidos({ nome: 'Panorama', endereco: 'Rua Verde, 77', bairro: 'Vila Mariana' }, lista);
    expect(r.find((p) => p.id === '2')).toMatchObject({ forca: 'possivel' });
    expect(r.some((p) => p.forca === 'forte')).toBe(false);
  });

  it('mesmo nome no mesmo bairro é forte', () => {
    const r = acharParecidos({ nome: 'Panorama', endereco: 'Rua Verde, 77', bairro: 'tatuape' }, lista);
    expect(r.find((p) => p.id === '2')?.forca).toBe('forte');
  });

  it('mesmo endereço com nome diferente é forte', () => {
    const r = acharParecidos({ nome: 'Residencial Jardim das Flores', endereco: 'R. das Flores 123', bairro: 'Mooca' }, lista);
    expect(r.find((p) => p.id === '1')).toMatchObject({ forca: 'forte', motivo: 'Mesmo endereço' });
  });

  it('mesma rua com outro número e outro nome é só possível', () => {
    const r = acharParecidos({ nome: 'Edifício Lua', endereco: 'Rua das Flores, 900', bairro: 'Mooca' }, lista);
    expect(r.find((p) => p.id === '1')).toMatchObject({ forca: 'possivel', motivo: 'Mesma rua' });
  });

  it('sem nada parecido, devolve vazio', () => {
    expect(acharParecidos({ nome: 'Edifício Lua Nova', endereco: 'Rua Zeta, 5', bairro: 'Penha' }, lista)).toEqual([]);
  });

  it('nome vazio e sem rua não acha nada; respeita o limite', () => {
    expect(acharParecidos({ nome: '' }, lista)).toEqual([]);
    const muitos = Array.from({ length: 20 }, (_, i) => ({ id: String(i), nome: 'Gaivotas', endereco: 'Rua A, 1', bairro: 'Mooca' }));
    expect(acharParecidos({ nome: 'Gaivotas', endereco: 'Rua A, 1', bairro: 'Mooca' }, muitos, 3)).toHaveLength(3);
  });
});

describe('trava de duplicado (18/12)', () => {
  const lista = [
    { id: 'r', nome: 'Condomínio Renata', endereco: 'Rua Arnaldo Bandeira, 75', bairro: 'Vila Prudente' },
    { id: 'g', nome: 'Edifício Gaivotas', endereco: 'Rua das Flores, 123', bairro: 'Mooca' },
  ];

  it('erro de digitação no nome ainda acha o existente', () => {
    const r = acharParecidos({ nome: 'Condominio Reneta', endereco: 'Rua Arnoldo Bandeira, 75', bairro: 'Vila Prudente' }, lista);
    expect(r[0]).toMatchObject({ id: 'r', forca: 'forte' });
  });

  it('rua digitada com erro e mesmo número é o mesmo endereço', () => {
    const r = acharParecidos({ nome: 'Residencial Sol', endereco: 'R. Arnoldo Bandera 75', bairro: 'Vila Prudente' }, lista);
    expect(r.find((p) => p.id === 'r')).toMatchObject({ forca: 'forte', motivo: 'Mesmo endereço' });
  });

  it('tolerância não junta palavras diferentes de verdade nem números', () => {
    expect(palavraParecida('renata', 'reneta')).toBe(true);
    expect(palavraParecida('flores', 'flora')).toBe(false);
    expect(palavraParecida('sol', 'sul')).toBe(false);
    expect(palavraParecida('75', '76')).toBe(false);
    expect(palavraParecida('bandeira', 'bandiera')).toBe(true);
  });

  it('muito parecido trava mesmo confirmando; parecido pede confirmação', () => {
    expect(avaliarDuplicado([{ forca: 'forte' }], true)).toBe('bloqueado');
    expect(avaliarDuplicado([{ forca: 'possivel' }], false)).toBe('confirmar');
    expect(avaliarDuplicado([{ forca: 'possivel' }], true)).toBe('livre');
    expect(avaliarDuplicado([], false)).toBe('livre');
  });
});
