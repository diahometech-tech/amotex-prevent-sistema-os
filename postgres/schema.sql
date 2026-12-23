-- =====================================================================
-- Amotex Prevent — Sistema de OS — Schema PostgreSQL
-- =====================================================================
-- Baseado em: docs/Modelo-de-Dados.md (Amotex Prevent)
-- O app auto-provisiona estas tabelas na primeira conexão (src/lib/db-postgres.ts).
-- Este arquivo serve de referência/provisionamento manual.
-- Datas em TIMESTAMPTZ.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS condominio (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  endereco TEXT,
  administradora TEXT,
  monitoramento_ativo BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ponto monitorado dentro de um condomínio. nome_sensorlog é a chave de
-- resolução do alerta: a mensagem da SensorLog referencia o reservatório,
-- não o condomínio diretamente.
CREATE TABLE IF NOT EXISTS reservatorio (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
  nome_interno TEXT NOT NULL,
  nome_sensorlog TEXT NOT NULL,
  canal_sensorlog TEXT,
  tipo TEXT NOT NULL CHECK (tipo IN ('cisterna', 'superior', 'torre')),
  capacidade_litros INTEGER,
  ultima_mensagem_recebida_em TIMESTAMPTZ
);

-- Quem é notificado, em qual canal, por condomínio. nivel_escalonamento
-- é dado por linha (não fixo em código) para permitir cadeia própria por
-- condomínio sem alterar a aplicação.
CREATE TABLE IF NOT EXISTS contato (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
  papel TEXT NOT NULL CHECK (papel IN ('zelador', 'gerente', 'portaria', 'sindico', 'administradora', 'conservadora', 'plantao')),
  nome TEXT NOT NULL,
  canal_preferencial TEXT NOT NULL CHECK (canal_preferencial IN ('telegram', 'whatsapp', 'email')),
  identificador_canal TEXT NOT NULL,
  nivel_escalonamento INTEGER NOT NULL CHECK (nivel_escalonamento IN (1, 2, 3)),
  ativo BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS equipamento (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  modelo TEXT,
  potencia_hp NUMERIC,
  cadastrado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usuario (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  papel TEXT NOT NULL CHECK (papel IN ('admin', 'secretaria', 'tecnico', 'sindico')),
  condominio_id UUID REFERENCES condominio(id) ON DELETE SET NULL, -- só p/ papel=sindico
  especialidade TEXT CHECK (especialidade IN ('corretiva', 'preventiva')), -- só técnico; NULL = as duas
  telegram_chat_id TEXT, -- avisos operacionais (corretiva aberta/assumida)
  senha_hash TEXT NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alerta (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservatorio_id UUID NOT NULL REFERENCES reservatorio(id) ON DELETE CASCADE,
  texto_original TEXT,
  evento TEXT NOT NULL CHECK (evento IN (
    'NIVEL_BAIXO', 'NIVEL_CRITICO', 'NIVEL_MUITO_BAIXO', 'NIVEL_ALTO',
    'TENDENCIA_QUEDA_MADRUGADA', 'RECUPEROU', 'SEM_REPORTE'
  )),
  classificado_por TEXT NOT NULL CHECK (classificado_por IN ('regra', 'llm', 'humano')),
  recebido_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservatorio_canal_sensor
  ON reservatorio (canal_sensorlog, lower(trim(nome_sensorlog))) WHERE canal_sensorlog IS NOT NULL;

CREATE TABLE IF NOT EXISTS sensor_mensagem (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canal_id TEXT NOT NULL,
  canal_nome TEXT,
  message_id BIGINT NOT NULL,
  sensor TEXT NOT NULL,
  texto TEXT NOT NULL,
  evento TEXT,
  reservatorio_id UUID REFERENCES reservatorio(id) ON DELETE SET NULL,
  recebido_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (canal_id, message_id)
);

CREATE TABLE IF NOT EXISTS playbook (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evento TEXT NOT NULL,
  versao INTEGER NOT NULL DEFAULT 1,
  conteudo JSONB NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS escalonamento (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alerta_id UUID NOT NULL REFERENCES alerta(id) ON DELETE CASCADE,
  contato_id UUID NOT NULL REFERENCES contato(id),
  nivel INTEGER NOT NULL,
  canal_usado TEXT,
  enviado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  ack_em TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS os (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('preventiva', 'corretiva')),
  origem TEXT NOT NULL CHECK (origem IN ('manual', 'hermes_automatica')),
  alerta_id UUID REFERENCES alerta(id), -- só se origem = hermes_automatica
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'em_andamento', 'finalizada', 'cancelada')),
  prioridade TEXT NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta', 'media', 'baixa')),
  tecnico_id UUID REFERENCES usuario(id),
  entrada_em TIMESTAMPTZ,
  saida_em TIMESTAMPTZ,
  observacao TEXT,
  data_programada DATE, -- dia da visita (rota do dia do técnico)
  solicitante_nome TEXT, -- chamado de corretiva sem sensor: quem pediu
  solicitante_telefone TEXT,
  descricao_problema TEXT,
  os_origem_id UUID REFERENCES os(id) ON DELETE SET NULL, -- corretiva aberta de dentro da preventiva
  equipamento_id UUID REFERENCES equipamento(id) ON DELETE SET NULL, -- equipamento com defeito
  canal_abertura TEXT, -- escritorio | tecnico | condominio (nulo = OS antiga)
  a_caminho_em TIMESTAMPTZ, -- "Estou a caminho" do técnico
  a_caminho_por TEXT,
  chegada_lat DOUBLE PRECISION, -- localização do celular (só o escritório vê)
  chegada_lng DOUBLE PRECISION,
  chegada_precisao_m DOUBLE PRECISION,
  finalizacao_lat DOUBLE PRECISION,
  finalizacao_lng DOUBLE PRECISION,
  finalizacao_precisao_m DOUBLE PRECISION,
  assinatura_zelador_url TEXT,
  assinatura_zelador_nome TEXT, -- quem assinou pelo condomínio (obrigatório para finalizar)
  assinatura_zelador_documento TEXT, -- RG/CPF livre, opcional
  assinatura_tecnico_url TEXT,
  pdf_url TEXT,
  tipo_vinculo TEXT, -- 'retorno' = OS de retorno (retirada/reinstalação, aguardando peça); liga à origem por os_origem_id
  aguardando TEXT, -- peca | conserto | outro; limpo quando o gestor marca "pronto para reinstalar"
  aguardando_desde TIMESTAMPTZ,
  previsao_retorno DATE,
  retorno_equipamentos TEXT[], -- ids dos equipamentos envolvidos no retorno
  ajuda_pedida_em TIMESTAMPTZ, -- pedido de ajuda do técnico (um por vez)
  ajuda_motivo TEXT,
  ajuda_obs TEXT,
  ajuda_atendida_em TIMESTAMPTZ,
  ajuda_atendida_por TEXT,
  tecnicos_apoio TEXT[], -- ids dos técnicos de apoio (veem e anexam foto/nota; quem finaliza é o responsável)
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_item (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id UUID NOT NULL REFERENCES os(id) ON DELETE CASCADE,
  equipamento_id UUID REFERENCES equipamento(id),
  descricao TEXT NOT NULL,
  obrigatorio BOOLEAN NOT NULL DEFAULT TRUE,
  concluido BOOLEAN NOT NULL DEFAULT FALSE,
  concluido_em TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS foto (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id UUID NOT NULL REFERENCES os(id) ON DELETE CASCADE,
  momento TEXT NOT NULL CHECK (momento IN ('antes', 'depois')),
  url TEXT NOT NULL,
  enviado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_id TEXT, -- id da fila offline do celular (reenvio não duplica)
  equipamento_id UUID REFERENCES equipamento(id) ON DELETE SET NULL -- foto do equipamento na preventiva
);

CREATE TABLE IF NOT EXISTS session_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('login', 'logout')),
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entidade TEXT NOT NULL,
  entidade_id UUID,
  acao TEXT NOT NULL,
  ator TEXT NOT NULL, -- usuario, "hermes" ou "n8n"
  detalhe JSONB,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS configuracao (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- Aparelhos que recebem aviso do app (Web Push). Endpoint único: se outro
-- usuário entra no mesmo aparelho, a inscrição passa para ele.
CREATE TABLE IF NOT EXISTS push_inscricao (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_inscricao_usuario ON push_inscricao(usuario_id);

CREATE INDEX IF NOT EXISTS idx_reservatorio_condominio ON reservatorio(condominio_id);
CREATE INDEX IF NOT EXISTS idx_contato_condominio ON contato(condominio_id);
CREATE INDEX IF NOT EXISTS idx_equipamento_condominio ON equipamento(condominio_id);
CREATE INDEX IF NOT EXISTS idx_alerta_reservatorio ON alerta(reservatorio_id);
CREATE INDEX IF NOT EXISTS idx_os_condominio ON os(condominio_id);
CREATE INDEX IF NOT EXISTS idx_os_data_programada ON os(data_programada);
CREATE INDEX IF NOT EXISTS idx_checklist_os ON checklist_item(os_id);
CREATE INDEX IF NOT EXISTS idx_foto_os ON foto(os_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_foto_client_id ON foto(client_id) WHERE client_id IS NOT NULL;
-- Cadastro de equipamento reenviado pela fila offline não duplica.
ALTER TABLE equipamento ADD COLUMN IF NOT EXISTS client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_equipamento_client_id ON equipamento(condominio_id, client_id) WHERE client_id IS NOT NULL;
-- Item de checklist acrescentado sem sinal (fila offline): reenvio não duplica.
ALTER TABLE checklist_item ADD COLUMN IF NOT EXISTS client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_checklist_client_id ON checklist_item(os_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_os_origem ON os(os_origem_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_os_retorno_unico ON os(os_origem_id) WHERE tipo_vinculo = 'retorno' AND status <> 'cancelada';
CREATE INDEX IF NOT EXISTS idx_escalonamento_alerta ON escalonamento(alerta_id);

-- Região do condomínio (22/11): agrupa o planejamento e a rota do dia. Opcional.
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS regiao TEXT;

-- Regiões de atuação do técnico (Sugerir por região). Vazio = atende qualquer região.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS regioes_atuacao TEXT[] NOT NULL DEFAULT '{}';

-- Escala de plantão (22/11): uma linha = alguém de plantão no intervalo.
-- Pode haver mais de uma pessoa no mesmo intervalo.
CREATE TABLE IF NOT EXISTS plantao_escala (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  inicio TIMESTAMPTZ NOT NULL,
  fim TIMESTAMPTZ NOT NULL,
  criado_por TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (fim > inicio)
);
CREATE INDEX IF NOT EXISTS idx_plantao_escala_periodo ON plantao_escala(inicio, fim);

-- Rota flexível (dez/2026): ponto de saída "de casa" do técnico e, por técnico e
-- dia, de onde a rota parte e a ordem manual das paradas (ids de condomínio).
-- Sem linha em rota_dia = parte da base e a ordem é por proximidade.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS partida_rotulo TEXT;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS partida_lat DOUBLE PRECISION;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS partida_lng DOUBLE PRECISION;
CREATE TABLE IF NOT EXISTS rota_dia (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tecnico_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  data DATE NOT NULL,
  partida_tipo TEXT NOT NULL DEFAULT 'base' CHECK (partida_tipo IN ('base','casa','condominio')),
  partida_condominio_id UUID REFERENCES condominio(id) ON DELETE SET NULL,
  ordem_manual TEXT[],
  atualizado_por TEXT NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rota_dia_tecnico_data ON rota_dia(tecnico_id, data);
CREATE INDEX IF NOT EXISTS idx_rota_dia_data ON rota_dia(data);

-- Acompanhamento da rota do técnico (24/11): posição enviada pelo celular no
-- trecho "a caminho" (hoje pelo navegador; o app Android usará o mesmo
-- endpoint). Só a última é exibida; as com mais de 7 dias são apagadas ao
-- gravar uma nova.
CREATE TABLE IF NOT EXISTS os_posicao (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id UUID NOT NULL REFERENCES os(id) ON DELETE CASCADE,
  tecnico_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  precisao_m INTEGER,
  registrado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_os_posicao_os ON os_posicao(os_id, registrado_em DESC);
CREATE INDEX IF NOT EXISTS idx_os_posicao_registrado ON os_posicao(registrado_em);

-- Pausa do técnico (10/12): almoço com saldo diário (src/lib/pausa.ts).
-- Uma pausa aberta (fim nulo) por técnico.
CREATE TABLE IF NOT EXISTS pausa_tecnico (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tecnico_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  inicio TIMESTAMPTZ NOT NULL,
  fim TIMESTAMPTZ,
  tipo TEXT NOT NULL DEFAULT 'almoco',
  aviso_fim_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pausa_tecnico_inicio ON pausa_tecnico(tecnico_id, inicio DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pausa_tecnico_aberta ON pausa_tecnico(tecnico_id) WHERE fim IS NULL;

-- Localização do condomínio no mapa (destino da estimativa de chegada).
-- origem: 'chegada' (gravada pela primeira chegada com boa precisão) | 'manual'.
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS localizacao_origem TEXT;
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS localizacao_em TIMESTAMPTZ;

-- Como chegar (texto livre, até 500): editado também pelo técnico.
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS como_chegar TEXT;

-- Cadastro rápido pelo técnico (10/12): pendente até o escritório revisar.
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS pendente_revisao BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE condominio ADD COLUMN IF NOT EXISTS cadastrado_por TEXT;

-- Monitor de erros (30/11): erros do servidor e das telas, um registro por
-- assinatura (origem + rota sem ids + mensagem sem números). Repetir o erro só
-- soma `ocorrencias`; resolvido que volta a acontecer é reaberto (`aberto_em`
-- volta a ser agora). Apagados 30 dias depois da última ocorrência.
CREATE TABLE IF NOT EXISTS erro_sistema (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assinatura TEXT NOT NULL UNIQUE,
  origem TEXT NOT NULL CHECK (origem IN ('servidor','tela')),
  mensagem TEXT NOT NULL, detalhe TEXT, rota TEXT, papel TEXT, usuario TEXT, navegador TEXT,
  ocorrencias INTEGER NOT NULL DEFAULT 1,
  primeira_em TIMESTAMPTZ NOT NULL DEFAULT now(), ultima_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  aberto_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolvido_em TIMESTAMPTZ, resolvido_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_erro_sistema_ultima ON erro_sistema(ultima_em DESC);
