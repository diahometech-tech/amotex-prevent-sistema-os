// "Novidades" do sistema: avisos curtos de o que mudou, mostrados no topo da
// tela inicial até a pessoa tocar em "Entendi" e guardados na Ajuda. A lista é
// versionada no código (mais simples que um cadastro); só o "quem já leu" vai
// pro banco (tabela novidade_lida). Para publicar uma novidade, acrescente um
// item aqui com id novo e único; para trocar o texto de uma já publicada sem
// reaparecer pra quem leu, mantenha o id.
import type { UserRole } from './db';

export interface Novidade {
  id: string;
  data: string; // YYYY-MM-DD
  titulo: string;
  itens: string[];
  perfis: UserRole[];
  /**
   * Botão que faz o processo ali mesmo. 'preparar-sem-sinal' guarda as OS no
   * aparelho; por isso a janela só abre no celular, até a pessoa concluir.
   */
  acao?: 'preparar-sem-sinal';
}

export const TODOS_OS_PERFIS: UserRole[] = ['admin', 'secretaria', 'tecnico', 'sindico'];

export const NOVIDADES: Novidade[] = [
  {
    id: '2026-12-22-preparar-celular-tecnico',
    data: '2026-12-22',
    titulo: 'Sem sinal: agora também dá para cadastrar',
    itens: [
      'Nova OS, corretiva, condomínio, contato e equipamento podem ser cadastrados sem sinal. Ficam com o selo Aguardando envio e sobem sozinhos.',
      'No celular, toque em Preparar este celular na janela de novidade. Depois disso, é só abrir o Sistema com sinal antes de sair: ele se atualiza sozinho.',
      'Corretiva aberta sem sinal só avisa a equipe quando o sinal voltar. Se for urgente, ligue.',
    ],
    perfis: ['tecnico'],
    acao: 'preparar-sem-sinal',
  },
  {
    id: '2026-12-22-preparar-celular-gestor',
    data: '2026-12-22',
    titulo: 'O Sistema agora funciona sem sinal no celular do gestor',
    itens: [
      'No celular, toque em Preparar este celular na janela de novidade. Depois disso, é só abrir o Sistema com sinal antes de sair: ele se atualiza sozinho. As OS abertas, a rota e os condomínios ficam guardados no aparelho.',
      'Sem sinal você consulta e também cadastra OS, condomínio, contato e equipamento. Tudo sobe sozinho quando o sinal voltar.',
      'CNPJ, valores e contrato não ficam guardados no celular: para ver ou editar, precisa de internet. No computador nada fica guardado.',
    ],
    perfis: ['admin'],
    acao: 'preparar-sem-sinal',
  },
  {
    id: '2026-12-10-pausa-e-cadastro-rapido-tecnico',
    data: '2026-12-10',
    titulo: 'Pausa de almoço e cadastro rápido de condomínio',
    itens: [
      'Nova faixa Pausa de almoço no topo da tela inicial e da Minha rota: 60 minutos por dia, que você pode dividir. Toque em Pausar (almoço) e, na volta, em Voltar ao trabalho. Quando acabar, você recebe o aviso Sua pausa acabou.',
      'Não dá para pausar com OS em andamento. Sem sinal, o toque fica guardado e sobe sozinho.',
      'Chegou num condomínio que não está no sistema? Na busca, toque em Não achou? Cadastrar condomínio (ou em Condomínios, + Cadastrar condomínio novo). O sistema mostra os parecidos antes de salvar. Veja em Ajuda.',
    ],
    perfis: ['tecnico'],
  },
  {
    id: '2026-12-10-pausa-e-revisar-condominio-escritorio',
    data: '2026-12-10',
    titulo: 'Pausa dos técnicos e condomínios para revisar',
    itens: [
      'Em Rotas, o quadro Pausas dos técnicos hoje mostra quem está em pausa, quem estourou e quanto cada um usou. Na atribuição de OS, o técnico em pausa aparece com (em pausa) ao lado do nome.',
      'Condomínio cadastrado pelo técnico no local entra com o selo Novo — revisar e você recebe um aviso. Em Condomínios, use o filtro Para revisar, complete os dados e toque em Revisado.',
    ],
    perfis: ['admin', 'secretaria'],
  },
  {
    id: '2026-12-10-modo-sem-sinal',
    data: '2026-12-10',
    titulo: 'Agora dá para trabalhar sem sinal',
    itens: [
      'Abra o Sistema com sinal antes de sair: as suas OS de hoje e de amanhã ficam guardadas no celular.',
      'Sem sinal você marca o checklist, cadastra equipamento, tira fotos, assina e finaliza a OS. Tudo aparece com o selo "aguardando envio" e sobe sozinho quando o sinal voltar.',
      'Se algo não for aceito, aparece uma faixa vermelha com o motivo. Veja em Ajuda, seção Trabalhar sem sinal.',
    ],
    perfis: ['tecnico'],
  },
  {
    id: '2026-12-10-busca-como-chegar-alerta',
    data: '2026-12-10',
    titulo: 'Busca de condomínio, Como chegar e alerta de corretiva',
    itens: [
      'Condomínios e Nova OS agora têm um campo de busca com lupa: digite parte do nome, da rua, do bairro ou da cidade.',
      'Novo quadro Como chegar no condomínio e na OS, com a dica de acesso. Técnicos e escritório podem escrever e corrigir. Os botões do Waze e do Google Maps usam a localização exata quando ela está cadastrada.',
      'Ao cadastrar equipamento, Salvar e cadastrar outro também existe na página do condomínio.',
      'O aviso de corretiva ficou mais forte: não some sozinho, vibra bastante e, com o app aberto, aparece uma tela vermelha com som. No Android, deixe a notificação do app com som e prioridade alta nas configurações do celular.',
    ],
    perfis: ['admin', 'secretaria', 'tecnico'],
  },
  {
    id: '2026-11-25-tecnico-todas-as-os',
    data: '2026-11-25',
    titulo: 'Agora você vê todas as OS',
    itens: [
      'A tela de OS mostra as OS de todos os técnicos. Use os filtros Todas, Minhas e Sem técnico.',
      'Para fazer uma OS, abra e toque em "Assumir esta OS". Se ela estiver com outro técnico e ainda não tiver começado, o sistema pede confirmação e avisa o colega.',
      'OS que outro técnico já começou (a caminho ou em andamento) ficam só para consulta.',
      'Em qualquer condomínio você pode cadastrar o parque de máquinas (equipamentos) e os contatos de quem acompanha a visita no local.',
      'O sistema e o PDF da OS agora usam a logo da Amotex.',
    ],
    perfis: ['tecnico'],
  },
  {
    id: '2026-11-25-escritorio-tecnicos-e-logo',
    data: '2026-11-25',
    titulo: 'Técnicos veem todas as OS e logo nova',
    itens: [
      'Todos os técnicos veem todas as OS e podem assumir: as sem técnico, direto; as de outro técnico, só se ainda não começaram, e o técnico anterior recebe um aviso.',
      'A troca fica registrada no histórico da OS ("Fulano assumiu a OS (estava com Ciclano)").',
      'Checklist, fotos e finalizar continuam só com o técnico responsável pela OS.',
      'Os técnicos podem cadastrar equipamentos e contatos em qualquer condomínio. Os dados de contrato continuam escondidos deles.',
      'A logo da Amotex está no menu, no login, no ícone do app e no PDF da OS. Quem já instalou o app pode precisar removê-lo e instalar de novo para ver o ícone novo.',
      'Os alertas de sensor agora dizem quando só o condomínio não foi identificado.',
    ],
    perfis: ['admin', 'secretaria'],
  },
  {
    id: '2026-11-25-sindico-logo',
    data: '2026-11-25',
    titulo: 'Logo nova',
    itens: ['O sistema e o PDF da OS agora usam a logo da Amotex.'],
    perfis: ['sindico'],
  },
];

// Novidades do perfil, da mais recente para a mais antiga. `lista` existe só
// para teste; o app usa a lista do código.
export function novidadesPara(role: UserRole, lista: Novidade[] = NOVIDADES): Novidade[] {
  return lista
    .filter((n) => n.perfis.includes(role))
    .sort((a, b) => (a.data === b.data ? b.id.localeCompare(a.id) : b.data.localeCompare(a.data)));
}

export function novidadePara(role: UserRole, id: string): Novidade | null {
  return novidadesPara(role).find((n) => n.id === id) ?? null;
}
