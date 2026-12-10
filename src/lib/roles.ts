// Predicados de papel — fonte única de verdade do RBAC, sem I/O e sem
// dependência de servidor.
//
// Existe porque as regras precisam ser conhecidas nos DOIS lados: o servidor
// decide de verdade (src/lib/auth.ts + rotas em src/app/api/*), e a interface
// precisa das mesmas regras pra não mostrar um botão que vai tomar 403 no
// submit. Como src/lib/auth.ts importa `crypto`/`bcryptjs`/`NextRequest`, ele
// não pode ser importado por um componente `'use client'` — antes disso, a
// regra acabava duplicada em auth.ts e permissions.ts, com o risco real de uma
// mudar e a outra não. Este arquivo é o denominador comum: nada aqui pode
// importar nada de servidor.
//
// Regra de visibilidade (Dm, 18/11): cada papel só VÊ os módulos dele. O que
// não é do papel não aparece no menu nem na tela (nem desabilitado), e a API
// recusa. O gestor (admin) vê tudo. Matriz em "Amotex Prevent - Melhorias
// para o Fable" (Obsidian, 19/11):
//
//   Módulo          admin  secretaria                 tecnico                  sindico
//   Dashboard       sim    sim (sem financeiro)       não                      não
//   OS              todas  todas: abrir, atribuir,    vê todas; mexe só nas   não (vê no Painel)
//                          reagendar, cancelar        dele; assume as livres
//   Plantão         sim    sim (monta a escala)       só vê quem está de       não
//                                                     plantão e a própria escala
//   Rotas           sim    sim + planejar             só a própria             não
//   Mapa ao vivo    sim    sim                        não                      não
//   Condomínios     sim    ver; editar contatos;      todos (equipamentos e    não
//                          contrato só leitura        contatos, sem contrato)
//   Painel síndico  todos  todos                      não                      só o dele
//   Financeiro      tudo   só Cobranças (gerar,       não                      não
//                          enviada, pagamento)
//   Usuários        sim    não                        não                      não
//   Erros do sistema sim   não                        não                      não
//   Ajuda           todos  o dela                     o dele                   o dele
import type { OS, UserRole } from './db';

export const PAPEIS: UserRole[] = ['admin', 'secretaria', 'tecnico', 'sindico'];

export function isPapelValido(p: unknown): p is UserRole {
  return typeof p === 'string' && (PAPEIS as string[]).includes(p);
}

// ===== Papéis =====

// Administração de usuários e trilhas de auditoria. Gestor = admin.
export function isAdmin(role?: UserRole): boolean {
  return role === 'admin';
}

export function isSecretaria(role?: UserRole): boolean {
  return role === 'secretaria';
}

export function isTecnico(role?: UserRole): boolean {
  return role === 'tecnico';
}

// Escritório: quem enxerga a operação inteira (todas as OS, todos os
// condomínios, todas as rotas). Gestor e secretária.
export function isEscritorio(role?: UserRole): boolean {
  return role === 'admin' || role === 'secretaria';
}

// Operação de campo: checklist, fotos, assinaturas, chegada, finalizar e
// cadastro de equipamento na visita. Gestor e técnico (a secretária não vai
// a campo).
export function isAdminOrTecnico(role?: UserRole): boolean {
  return role === 'admin' || role === 'tecnico';
}

// Síndico é escopado ao próprio condomínio — quem chama precisa cruzar com o
// condominio_id do usuário (ver canAccessCondominio em src/lib/auth.ts).
export function isScopedToOwnCondominio(role?: UserRole): boolean {
  return role === 'sindico';
}

// ===== Módulos (menu + tela + API) =====

export type Modulo =
  | 'dashboard'
  | 'plantao'
  | 'os'
  | 'rotas'
  | 'mapa'
  | 'condominios'
  | 'painel'
  | 'financeiro'
  | 'usuarios'
  | 'erros'
  | 'ajuda';

const MODULOS: Record<Modulo, UserRole[]> = {
  dashboard: ['admin', 'secretaria'],
  plantao: ['admin', 'secretaria', 'tecnico'],
  os: ['admin', 'secretaria', 'tecnico'],
  rotas: ['admin', 'secretaria', 'tecnico'],
  mapa: ['admin', 'secretaria'],
  condominios: ['admin', 'secretaria', 'tecnico'],
  painel: ['admin', 'secretaria', 'sindico'],
  financeiro: ['admin', 'secretaria'],
  usuarios: ['admin'],
  erros: ['admin'],
  ajuda: ['admin', 'secretaria', 'tecnico', 'sindico'],
};

export function podeVerModulo(role: UserRole | undefined, modulo: Modulo): boolean {
  return !!role && MODULOS[modulo].includes(role);
}

// Primeira tela depois do login (e destino de quem abre pela URL uma tela que
// não é do seu papel).
export function telaInicial(role?: UserRole): string {
  if (role === 'sindico') return '/painel';
  return '/';
}

// Rota da interface → módulo. Usado pelo AppShell para esconder a tela de
// quem não é do papel. Ordem importa: prefixo mais específico primeiro.
export function moduloDaRota(pathname: string): Modulo | null {
  if (pathname === '/') return 'os';
  const prefixos: [string, Modulo][] = [
    ['/dashboard', 'dashboard'],
    ['/plantao', 'plantao'],
    ['/rotas', 'rotas'],
    ['/mapa', 'mapa'],
    ['/condominios', 'condominios'],
    ['/painel', 'painel'],
    ['/financeiro', 'financeiro'],
    ['/admin/usuarios', 'usuarios'],
    ['/admin/erros', 'erros'],
    ['/ajuda', 'ajuda'],
  ];
  for (const [p, m] of prefixos) {
    if (pathname === p || pathname.startsWith(p + '/')) return m;
  }
  return null;
}

// ===== Ações =====

// Abrir OS (Nova OS e corretiva de dentro da preventiva).
export function podeAbrirOS(role?: UserRole): boolean {
  return role === 'admin' || role === 'secretaria' || role === 'tecnico';
}

// Chamado de corretiva aberto pelo Painel do Condomínio (síndico/zelador/
// gerente do condomínio): só corretiva, só do próprio condomínio, sem escolher
// técnico, data nem prioridade. E cancelar o próprio chamado dentro da regra
// de src/lib/os-cancelamento.ts.
export function podeAbrirChamado(role?: UserRole): boolean {
  return role === 'sindico';
}
export function podeCancelarChamado(role?: UserRole): boolean {
  return role === 'sindico';
}

// "Estou a caminho": o técnico da OS (o servidor confere que a OS é dele) e o
// escritório, quando marca por ele.
export function podeMarcarACaminho(role?: UserRole): boolean {
  return isEscritorio(role) || role === 'tecnico';
}

// Pausa de almoço (10/12): o técnico pausa e volta; gestor e secretária veem o
// estado de cada técnico (Rotas) e o excesso, sem poder pausar por ele.
export function podePausar(role?: UserRole): boolean {
  return role === 'tecnico';
}
export function podeVerPausas(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Localização de chegada/finalização: só o escritório vê as coordenadas.
export function podeVerLocalizacao(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Atribuir técnico, reagendar, mudar prioridade e dados do chamado.
// O técnico ainda pode (até a P2 "Técnico com permissão demais nas OS"),
// mas só nas OS que ele vê.
export function podeAgendarOS(role?: UserRole): boolean {
  return role === 'admin' || role === 'secretaria' || role === 'tecnico';
}

// Trabalho de campo na OS: chegada/iniciar, checklist, fotos, assinaturas,
// finalizar. Secretária não.
export function podeOperarCampo(role?: UserRole): boolean {
  return isAdminOrTecnico(role);
}

// Cancelar OS (com confirmação). Apagar é só do gestor.
export function podeCancelarOS(role?: UserRole): boolean {
  return isEscritorio(role);
}
export function podeApagarOS(role?: UserRole): boolean {
  return isAdmin(role);
}

// Planejar as preventivas do mês (prévia + confirmação).
export function podePlanejarPreventivas(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Marcar quem está de plantão e montar a escala (o técnico só consulta).
export function podeGerirPlantao(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Rota flexível: escolher de onde a rota de um técnico parte em cada dia, gerar
// de novo e ajustar a ordem das paradas. Quem já gere rotas e plantão.
export function podeGerirRotaDoDia(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Ponto de saída "de casa": o técnico grava o próprio (GPS do celular). O
// escritório só aponta "igual ao condomínio X" ou limpa, nunca grava GPS por
// outra pessoa. Ver src/lib/rota-dia-servico.ts.
export function podeDefinirPontoDeSaida(role: UserRole | undefined, alvoId: string, sessaoId: string): boolean {
  return isEscritorio(role) || (role === 'tecnico' && alvoId === sessaoId);
}

// Definir em que regiões cada técnico atua (usado por "Sugerir por região").
// O gestor edita em Usuários; a secretária também pode, pois monta as rotas.
export function podeDefinirRegioesAtuacao(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Ver a rota de qualquer técnico (o técnico só vê a própria).
export function podeVerRotaDeTodos(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Condomínio: cadastro/contrato/reservatórios/apagar = gestor; contatos =
// gestor e secretária; equipamentos = gestor e técnico (cadastro em campo).
export function podeEditarCondominio(role?: UserRole): boolean {
  return isAdmin(role);
}
// Endereço e localização no mapa (24/11): a secretária também edita, sem
// tocar em identificação, contrato, responsável ou situação do contrato. O
// PATCH /api/condominios/[id] descarta os outros campos quando não é gestor.
export const CAMPOS_ENDERECO_CONDOMINIO = ['endereco', 'bairro', 'cidade', 'uf', 'cep', 'regiao', 'lat', 'lng'] as const;
export function podeEditarEnderecoCondominio(role?: UserRole): boolean {
  return isEscritorio(role);
}
// "Como chegar" (texto livre: entrada pela rua de trás, portão cinza...): quem
// vai ao local pode corrigir o que o GPS erra — técnico, gestor e secretária.
// O técnico só edita este campo (o PATCH descarta o resto).
export const CAMPOS_COMO_CHEGAR = ['como_chegar'] as const;
export function podeEditarComoChegar(role?: UserRole): boolean {
  return isEscritorio(role) || role === 'tecnico';
}
// Campos que o PATCH de condomínio aceita por papel; null = todos (gestor);
// lista vazia = nenhum (síndico etc.).
export function camposEditaveisDoCondominio(role?: UserRole): readonly string[] | null {
  if (podeEditarCondominio(role)) return null;
  if (podeEditarEnderecoCondominio(role)) return [...CAMPOS_ENDERECO_CONDOMINIO, ...CAMPOS_COMO_CHEGAR];
  if (podeEditarComoChegar(role)) return CAMPOS_COMO_CHEGAR;
  return [];
}
// Corpo do PATCH já sem o que o papel não pode mexer (o servidor usa isto; um
// técnico que mande "nome" ou "valor_mensal" tem esses campos ignorados).
export function corpoPermitidoDoCondominio(role: UserRole | undefined, bruto: unknown): Record<string, unknown> {
  const origem = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const permitidos = camposEditaveisDoCondominio(role);
  if (permitidos === null) return origem;
  return Object.fromEntries(permitidos.filter((k) => origem[k] !== undefined).map((k) => [k, origem[k]]));
}
export function podeEditarContato(role?: UserRole): boolean {
  return isEscritorio(role);
}
// Contato em campo: o técnico adiciona e edita (sem excluir, sem mexer no
// nível de escalonamento) em qualquer condomínio (25/11: a primeira fase é
// cadastrar quem acompanha a visita). A tela mostra os botões só para quem
// passa por aqui.
export function podeEditarContatoEmCampo(role?: UserRole): boolean {
  return isEscritorio(role) || role === 'tecnico';
}
export function podeEditarEquipamento(role?: UserRole): boolean {
  return isAdminOrTecnico(role);
}
// Cadastro rápido (10/12): o técnico que chega num condomínio fora do sistema
// cadastra o mínimo; entra "pendente de revisão" e o escritório completa. A
// secretária não vai a campo (e já vê/edita endereço nos cadastros existentes).
export function podeCadastrarCondominioRapido(role?: UserRole): boolean {
  return role === 'tecnico';
}
// Contrato (valor, vencimento, reajuste, CNPJ): gestor edita, secretária só lê.
export function podeVerContrato(role?: UserRole): boolean {
  return isEscritorio(role);
}
// Reservatórios (monitoramento por sensor) — não é do técnico nem do síndico.
export function podeVerReservatorios(role?: UserRole): boolean {
  return isEscritorio(role);
}

// Financeiro: a secretária só tem a aba Cobranças, e nela só a rotina
// (gerar o mês, marcar enviada, registrar pagamento, anexar comprovante).
// Isentar, reabrir, editar valor, ajustes, reajustes, meta e painel de
// receita: gestor.
export type AbaFinanceiro = 'painel' | 'cobrancas' | 'reajustes' | 'pendencias';
export function abasFinanceiro(role?: UserRole): AbaFinanceiro[] {
  if (role === 'admin') return ['painel', 'cobrancas', 'reajustes', 'pendencias'];
  if (role === 'secretaria') return ['cobrancas'];
  return [];
}
export const ACOES_COBRANCA_SECRETARIA = ['marcar_enviada', 'registrar_pagamento', 'anexar_comprovante', 'ajustar_vencimento'] as const;
export function podeAcaoCobranca(role: UserRole | undefined, acao: string): boolean {
  if (role === 'admin') return true;
  if (role === 'secretaria') return (ACOES_COBRANCA_SECRETARIA as readonly string[]).includes(acao);
  return false;
}

// ===== Escopo de OS =====

export function osEncerrada(os: Pick<OS, 'status'>): boolean {
  return os.status === 'finalizada' || os.status === 'cancelada';
}

// Leitura (25/11): o técnico vê TODAS as OS — de qualquer técnico, condomínio
// e tipo, ativas e encerradas — para saber o que existe e assumir a que for
// fazer. Ver não é mexer: o trabalho na OS (checklist, fotos, chegada,
// assinaturas, finalizar) é só de quem é o técnico dela, ver `tecnicoOperaOS`.
// Escritório vê todas. Síndico: por condomínio (ver podeVerOS em auth.ts, que
// precisa do condominio_id do usuário no banco). Por isso não há predicado
// de "técnico vê": é sempre sim.

// Escrita do técnico: só na OS que é dele.
export function tecnicoOperaOS(tecnicoId: string, os: Pick<OS, 'tecnico_id'>): boolean {
  return !!tecnicoId && os.tecnico_id === tecnicoId;
}

// Técnico de apoio (Lote 2): o gestor, a secretária ou o plantonista chama um
// colega para ajudar na OS (equipamento pesado, dúvida técnica). O apoio VÊ a
// OS na rota dele (selo "Apoio") e pode anexar foto e deixar nota; quem
// registra chegada, checklist, assinaturas e finaliza continua sendo só o
// responsável (tecnicoOperaOS). OS encerrada não tem mais apoio.
export function tecnicoApoiaOS(tecnicoId: string, os: Pick<OS, 'tecnicos_apoio' | 'status'>): boolean {
  return !!tecnicoId && !osEncerrada(os) && (os.tecnicos_apoio ?? []).includes(tecnicoId);
}

// Anexar foto na OS: o responsável (como sempre) e os técnicos de apoio.
export function tecnicoAnexaFotoOS(tecnicoId: string, os: Pick<OS, 'tecnico_id' | 'tecnicos_apoio' | 'status'>): boolean {
  return tecnicoOperaOS(tecnicoId, os) || tecnicoApoiaOS(tecnicoId, os);
}

// Pedir ajuda: só o técnico responsável, com a OS em andamento (já no local).
export function tecnicoPodePedirAjuda(tecnicoId: string, os: Pick<OS, 'tecnico_id' | 'status'>): boolean {
  return tecnicoOperaOS(tecnicoId, os) && os.status === 'em_andamento';
}

// Chamar ou tirar o técnico de apoio e marcar o pedido de ajuda como
// resolvido: gestor, secretária e o técnico que está de plantão agora (o
// servidor confere o plantão; aqui só a regra).
export function podeChamarApoio(role: UserRole | undefined, estaDePlantao: boolean): boolean {
  return isEscritorio(role) || (role === 'tecnico' && estaDePlantao);
}

// Regra de "Assumir esta OS" (25/11). Função pura; o servidor aplica e a tela
// só espelha.
//  - 'direto'      : OS ativa sem técnico.
//  - 'tomar'       : OS de OUTRO técnico que ainda não começou (aberta, sem
//                    "a caminho" e sem chegada) — pede confirmação e avisa o
//                    técnico anterior.
//  - 'ja_e_dele'   : a OS já é do próprio técnico (nada a fazer).
//  - 'encerrada' / 'iniciada': recusa (409).
export type ResultadoAssumir = 'direto' | 'tomar' | 'ja_e_dele' | 'encerrada' | 'iniciada';
export function avaliarAssumirOS(
  tecnicoId: string,
  os: Pick<OS, 'tecnico_id' | 'status' | 'a_caminho_em' | 'entrada_em'>
): ResultadoAssumir {
  if (osEncerrada(os)) return 'encerrada';
  if (os.tecnico_id === tecnicoId) return 'ja_e_dele';
  if (!os.tecnico_id) return 'direto';
  if (os.status !== 'aberta' || os.a_caminho_em || os.entrada_em) return 'iniciada';
  return 'tomar';
}
