// Backend PostgreSQL — ativado quando DATABASE_URL está definido.
// Auto-provisiona o schema (CREATE TABLE IF NOT EXISTS) na primeira conexão,
// então o app sobe num banco vazio sem passos manuais. O arquivo
// postgres/schema.sql espelha este schema para referência/provisionamento manual.
type Pool = InstanceType<typeof import('pg').Pool>;
import type {
  DbBackend, Condominio, Reservatorio, Contato, Equipamento, User, EventoAlerta,
  Alerta, SensorMensagem, Playbook, Escalonamento, OS, OsPosicao, ErroSistema, ChecklistItem, Foto, AuditLog, SessionLog,
  Cobranca, AjusteValor, Reajuste, PlantaoEscala, PushInscricao, RotaDia, PausaTecnico,
} from './db';
import { defaultUsers, CONDOMINIO_CAMPOS_CADASTRO } from './db';

let pool: Pool | null = null;
let ready: Promise<void> | null = null;

function getPool(): Pool {
  if (!pool) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Pool: PgPool, types } = require('pg') as typeof import('pg');
    // DATE (OID 1082) volta como string YYYY-MM-DD, não como Date: o driver
    // converteria pra meia-noite no fuso do servidor e os.data_programada
    // (data de calendário — ver src/lib/os-agenda.ts) mudaria de dia no JSON.
    types.setTypeParser(1082, (v: string) => v);
    const url = process.env.DATABASE_URL ?? '';
    pool = new PgPool({
      connectionString: url,
      max: 10,
      ssl: url.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
    });
  }
  return pool;
}

async function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = runSchemaMigration().catch((e) => {
      // Não cacheia falha pra sempre — se a migração quebrar no meio (ex.:
      // conexão instável), a próxima chamada tenta de novo em vez de toda
      // query do processo passar a falhar até reiniciar manualmente.
      ready = null;
      throw e;
    });
  }
  return ready;
}

async function runSchemaMigration(): Promise<void> {
  const p = getPool();
  await p.query(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

    CREATE TABLE IF NOT EXISTS condominio (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL,
      endereco TEXT,
      administradora TEXT,
      monitoramento_ativo BOOLEAN NOT NULL DEFAULT FALSE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS reservatorio (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
      nome_interno TEXT NOT NULL,
      nome_sensorlog TEXT NOT NULL UNIQUE,
      tipo TEXT NOT NULL CHECK (tipo IN ('cisterna', 'superior', 'torre')),
      capacidade_litros INTEGER,
      ultima_mensagem_recebida_em TIMESTAMPTZ
    );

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
      condominio_id UUID REFERENCES condominio(id) ON DELETE SET NULL,
      senha_hash TEXT NOT NULL,
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS alerta (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      reservatorio_id UUID NOT NULL REFERENCES reservatorio(id) ON DELETE CASCADE,
      texto_original TEXT,
      evento TEXT NOT NULL CHECK (evento IN (
        'NIVEL_BAIXO', 'NIVEL_CRITICO', 'NIVEL_MUITO_BAIXO',
        'TENDENCIA_QUEDA_MADRUGADA', 'RECUPEROU', 'SEM_REPORTE'
      )),
      classificado_por TEXT NOT NULL CHECK (classificado_por IN ('regra', 'llm', 'humano')),
      recebido_em TIMESTAMPTZ NOT NULL DEFAULT now()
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
      alerta_id UUID REFERENCES alerta(id),
      status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'em_andamento', 'finalizada', 'cancelada')),
      prioridade TEXT NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta', 'media', 'baixa')),
      tecnico_id UUID REFERENCES usuario(id),
      entrada_em TIMESTAMPTZ,
      saida_em TIMESTAMPTZ,
      observacao TEXT,
      assinatura_zelador_url TEXT,
      assinatura_tecnico_url TEXT,
      pdf_url TEXT,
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
      enviado_em TIMESTAMPTZ NOT NULL DEFAULT now()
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
      ator TEXT NOT NULL,
      detalhe JSONB,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_reservatorio_condominio ON reservatorio(condominio_id);
    CREATE INDEX IF NOT EXISTS idx_contato_condominio ON contato(condominio_id);
    CREATE INDEX IF NOT EXISTS idx_equipamento_condominio ON equipamento(condominio_id);
    CREATE INDEX IF NOT EXISTS idx_alerta_reservatorio ON alerta(reservatorio_id);
    CREATE INDEX IF NOT EXISTS idx_os_condominio ON os(condominio_id);
    CREATE INDEX IF NOT EXISTS idx_checklist_os ON checklist_item(os_id);
    CREATE INDEX IF NOT EXISTS idx_foto_os ON foto(os_id);
    CREATE INDEX IF NOT EXISTS idx_escalonamento_alerta ON escalonamento(alerta_id);

    -- Migrações aditivas (banco de produção já existe — CREATE TABLE IF NOT
    -- EXISTS não acrescenta coluna nova em tabela antiga).
    ALTER TABLE os ADD COLUMN IF NOT EXISTS data_programada DATE;
    -- Sensores (SensorLog): o reservatório é identificado por canal + nome, não
    -- mais por um nome único no sistema inteiro. O índice só vale para quem já
    -- tem canal, então cadastro antigo não derruba a migração.
    ALTER TABLE reservatorio ADD COLUMN IF NOT EXISTS canal_sensorlog TEXT;
    ALTER TABLE reservatorio DROP CONSTRAINT IF EXISTS reservatorio_nome_sensorlog_key;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reservatorio_canal_sensor
      ON reservatorio (canal_sensorlog, lower(trim(nome_sensorlog))) WHERE canal_sensorlog IS NOT NULL;
    DO $$
    DECLARE c RECORD;
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'alerta'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%NIVEL_ALTO%'
      ) THEN
        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'alerta'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%NIVEL_BAIXO%'
        LOOP
          EXECUTE format('ALTER TABLE alerta DROP CONSTRAINT %I', c.conname);
        END LOOP;
        ALTER TABLE alerta ADD CONSTRAINT alerta_evento_check CHECK (evento IN (
          'NIVEL_BAIXO', 'NIVEL_CRITICO', 'NIVEL_MUITO_BAIXO', 'NIVEL_ALTO',
          'TENDENCIA_QUEDA_MADRUGADA', 'RECUPEROU', 'SEM_REPORTE'
        ));
      END IF;
    END $$;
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
    CREATE INDEX IF NOT EXISTS idx_sensor_mensagem_recebido ON sensor_mensagem(recebido_em DESC);
    ALTER TABLE os ADD COLUMN IF NOT EXISTS assinatura_zelador_nome TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS assinatura_zelador_documento TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS solicitante_nome TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS solicitante_telefone TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS descricao_problema TEXT;
    CREATE INDEX IF NOT EXISTS idx_os_data_programada ON os(data_programada);
    ALTER TABLE usuario ADD COLUMN IF NOT EXISTS especialidade TEXT CHECK (especialidade IN ('corretiva', 'preventiva'));
    ALTER TABLE usuario ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;
    ALTER TABLE usuario ADD COLUMN IF NOT EXISTS de_plantao BOOLEAN NOT NULL DEFAULT false;
    -- Regiões de atuação do técnico (Sugerir por região). Vazio = atende qualquer região.
    ALTER TABLE usuario ADD COLUMN IF NOT EXISTS regioes_atuacao TEXT[] NOT NULL DEFAULT '{}';
    -- Papel Secretária (19/11): o CHECK antigo só aceita admin/tecnico/sindico.
    -- Não depende do nome do constraint (varia conforme o banco foi criado):
    -- se nenhum CHECK de papel já cita 'secretaria', derruba todo CHECK que
    -- cita papel e recria um só. Idempotente.
    DO $$
    DECLARE c RECORD;
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'usuario'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%papel%'
          AND pg_get_constraintdef(oid) ILIKE '%secretaria%'
      ) THEN
        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'usuario'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%papel%'
        LOOP
          EXECUTE format('ALTER TABLE usuario DROP CONSTRAINT %I', c.conname);
        END LOOP;
        ALTER TABLE usuario ADD CONSTRAINT usuario_papel_check
          CHECK (papel IN ('admin', 'secretaria', 'tecnico', 'sindico'));
      END IF;
    END $$;
    ALTER TABLE equipamento ADD COLUMN IF NOT EXISTS categoria TEXT;
    ALTER TABLE equipamento ADD COLUMN IF NOT EXISTS identificacao TEXT;
    ALTER TABLE equipamento ADD COLUMN IF NOT EXISTS foto_url TEXT;
    -- Cadastro de equipamento reenviado pela fila offline não duplica (client_id por condomínio).
    ALTER TABLE equipamento ADD COLUMN IF NOT EXISTS client_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_equipamento_client_id ON equipamento(condominio_id, client_id) WHERE client_id IS NOT NULL;
    -- Fila de envio offline (16/11): o reenvio de uma foto traz o mesmo
    -- client_id, e a rota devolve a já gravada em vez de duplicar.
    ALTER TABLE foto ADD COLUMN IF NOT EXISTS client_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_foto_client_id ON foto(client_id) WHERE client_id IS NOT NULL;
    -- Item de checklist acrescentado sem sinal (fila offline): reenvio não duplica.
    ALTER TABLE checklist_item ADD COLUMN IF NOT EXISTS client_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_checklist_client_id ON checklist_item(os_id, client_id) WHERE client_id IS NOT NULL;
    -- Foto por equipamento na preventiva (16/11) e corretiva aberta de dentro
    -- da preventiva (16/11). Só colunas novas, nulas nas linhas antigas.
    ALTER TABLE foto ADD COLUMN IF NOT EXISTS equipamento_id UUID REFERENCES equipamento(id) ON DELETE SET NULL;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS os_origem_id UUID REFERENCES os(id) ON DELETE SET NULL;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS equipamento_id UUID REFERENCES equipamento(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_os_origem ON os(os_origem_id);
    -- Condomínio e campo (22/11): chamado aberto pelo síndico, "a caminho" do
    -- técnico e localização na chegada/finalização. Só colunas novas, nulas
    -- nas linhas antigas. Sem mexer no CHECK de os.origem.
    ALTER TABLE os ADD COLUMN IF NOT EXISTS canal_abertura TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS a_caminho_em TIMESTAMPTZ;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS a_caminho_por TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS chegada_lat DOUBLE PRECISION;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS chegada_lng DOUBLE PRECISION;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS chegada_precisao_m DOUBLE PRECISION;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS finalizacao_lat DOUBLE PRECISION;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS finalizacao_lng DOUBLE PRECISION;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS finalizacao_precisao_m DOUBLE PRECISION;
    -- Retorno (retirada/reinstalação, aguardando peça) e pedir ajuda/apoio
    -- (Lote 2). Só colunas novas, nulas nas linhas antigas.
    ALTER TABLE os ADD COLUMN IF NOT EXISTS tipo_vinculo TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS aguardando TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS aguardando_desde TIMESTAMPTZ;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS previsao_retorno DATE;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS retorno_equipamentos TEXT[];
    ALTER TABLE os ADD COLUMN IF NOT EXISTS ajuda_pedida_em TIMESTAMPTZ;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS ajuda_motivo TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS ajuda_obs TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS ajuda_atendida_em TIMESTAMPTZ;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS ajuda_atendida_por TEXT;
    ALTER TABLE os ADD COLUMN IF NOT EXISTS tecnicos_apoio TEXT[];
    -- Um retorno ativo por OS de origem: finalizar de novo (fila offline) nunca duplica.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_os_retorno_unico ON os(os_origem_id) WHERE tipo_vinculo = 'retorno' AND status <> 'cancelada';
    -- Contato do condomínio ganha "gerente" e "portaria" (técnico cadastra em
    -- campo). Não depende do nome do constraint: se nenhum CHECK de papel já
    -- cita 'portaria', derruba os que citam papel e recria um só. Idempotente.
    DO $$
    DECLARE c RECORD;
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'contato'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%papel%'
          AND pg_get_constraintdef(oid) ILIKE '%portaria%'
      ) THEN
        FOR c IN
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'contato'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%papel%'
        LOOP
          EXECUTE format('ALTER TABLE contato DROP CONSTRAINT %I', c.conname);
        END LOOP;
        ALTER TABLE contato ADD CONSTRAINT contato_papel_check
          CHECK (papel IN ('zelador', 'gerente', 'portaria', 'sindico', 'administradora', 'conservadora', 'plantao'));
      END IF;
    END $$;

    -- Módulo financeiro (26/10): cadastro/contrato do condomínio, cobranças
    -- mensais, ajustes temporários de valor, reajuste anual, configuração.
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS cnpj TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS razao_social TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS bairro TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS cidade TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS uf TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS cep TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS responsavel_nome TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS responsavel_telefone TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS responsavel_email TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS emails_cobranca TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS valor_mensal_centavos INTEGER;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS dia_vencimento INTEGER CHECK (dia_vencimento BETWEEN 1 AND 28);
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS contrato_inicio DATE;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS reajuste_indice TEXT CHECK (reajuste_indice IN ('igpm', 'ipca', 'inpc', 'fixo'));
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS reajuste_percentual_fixo DOUBLE PRECISION;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS preventivas_por_mes INTEGER NOT NULL DEFAULT 1 CHECK (preventivas_por_mes IN (1, 2, 4));
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS ativo BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS desativado_em DATE;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS observacoes TEXT;
    CREATE INDEX IF NOT EXISTS idx_condominio_cnpj ON condominio(cnpj);
    -- Região do condomínio (22/11): agrupa planejamento e rota do dia. Opcional.
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS regiao TEXT;

    CREATE TABLE IF NOT EXISTS cobranca (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
      competencia TEXT NOT NULL CHECK (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      valor_previsto_centavos INTEGER NOT NULL,
      vencimento DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviada', 'paga', 'isenta')),
      enviada_em TIMESTAMPTZ,
      pago_em DATE,
      valor_recebido_centavos INTEGER,
      forma_pagamento TEXT CHECK (forma_pagamento IN ('pix', 'boleto', 'ted', 'transferencia', 'dinheiro', 'cheque')),
      comprovante_url TEXT,
      observacao TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (condominio_id, competencia)
    );
    CREATE INDEX IF NOT EXISTS idx_cobranca_competencia ON cobranca(competencia);

    CREATE TABLE IF NOT EXISTS ajuste_valor (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
      descricao TEXT NOT NULL,
      valor_centavos INTEGER NOT NULL,
      inicio TEXT NOT NULL,
      fim TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS reajuste (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      condominio_id UUID NOT NULL REFERENCES condominio(id) ON DELETE CASCADE,
      aniversario DATE NOT NULL,
      valor_atual_centavos INTEGER NOT NULL,
      indice TEXT,
      percentual DOUBLE PRECISION NOT NULL,
      valor_novo_centavos INTEGER NOT NULL,
      vigencia TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'aceito', 'recusado', 'adiado')),
      enviado_em TIMESTAMPTZ,
      decidido_em TIMESTAMPTZ,
      observacao TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (condominio_id, aniversario)
    );

    CREATE TABLE IF NOT EXISTS configuracao (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    -- Escala de plantão (22/11): uma linha = alguém de plantão no intervalo.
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
    -- Acompanhamento da rota do técnico (24/11): posição no trecho "a caminho"
    -- e localização do condomínio no mapa. Só tabela e colunas novas, opcionais.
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
    -- Rota flexível (dez/2026): de onde a rota do técnico parte em cada dia e a
    -- ordem manual das paradas. Sem linha = parte da base, ordem por proximidade.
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

    -- Pausa do técnico (10/12): almoço com saldo diário. Uma aberta (fim nulo) por técnico.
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
    -- Novidades do sistema (25/11): quem já leu cada aviso. O conteúdo fica no código.
    CREATE TABLE IF NOT EXISTS novidade_lida (
      user_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      novidade_id TEXT NOT NULL,
      lida_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, novidade_id)
    );
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS localizacao_origem TEXT;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS localizacao_em TIMESTAMPTZ;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS como_chegar TEXT;
    -- Cadastro rápido pelo técnico (10/12): pendente até o escritório revisar.
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS pendente_revisao BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE condominio ADD COLUMN IF NOT EXISTS cadastrado_por TEXT;
    -- Monitor de erros (30/11): um registro por assinatura do erro; repetir só soma ocorrências.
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
  `);

  const { rows } = await p.query('SELECT COUNT(*)::int AS n FROM usuario');
  if (rows[0].n === 0) {
    for (const u of defaultUsers()) {
      await p.query(
        'INSERT INTO usuario (id, nome, login, papel, condominio_id, senha_hash, ativo, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [u.id, u.nome, u.login, u.papel, u.condominio_id ?? null, u.senha_hash, u.ativo, u.criado_em]
      );
    }
    console.log('[db-postgres] Usuários padrão criados (trocar senhas em produção).');
  }
}

async function q(text: string, params?: unknown[]) {
  await ensureSchema();
  return getPool().query(text, params);
}

function plantaoDaLinha(r: Record<string, unknown>): PlantaoEscala {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  return {
    id: String(r.id), usuario_id: String(r.usuario_id), inicio: iso(r.inicio), fim: iso(r.fim),
    criado_por: String(r.criado_por), criado_em: iso(r.criado_em),
  };
}

export const pgBackend: DbBackend = {
  // ----- Condomínio -----
  async getCondominios() {
    const { rows } = await q('SELECT * FROM condominio ORDER BY criado_em DESC');
    return rows as Condominio[];
  },
  async getCondominioById(id) {
    const { rows } = await q('SELECT * FROM condominio WHERE id = $1', [id]);
    return (rows[0] as Condominio) || null;
  },
  async insertCondominio(c) {
    const cols = ['id', 'nome', 'endereco', 'administradora', 'monitoramento_ativo', 'criado_em', ...CONDOMINIO_CAMPOS_CADASTRO];
    const vals = cols.map((k) => (c as unknown as Record<string, unknown>)[k] ?? null);
    // ativo/preventivas_por_mes têm DEFAULT no banco; null violaria o NOT NULL.
    const ix = (k: string) => cols.indexOf(k);
    if (vals[ix('ativo')] === null) vals[ix('ativo')] = true;
    if (vals[ix('preventivas_por_mes')] === null) vals[ix('preventivas_por_mes')] = 1;
    if (vals[ix('pendente_revisao')] === null) vals[ix('pendente_revisao')] = false;
    await q(`INSERT INTO condominio (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, vals);
  },
  async updateCondominio(id, updates) {
    const allowed = ['nome', 'endereco', 'administradora', 'monitoramento_ativo', ...CONDOMINIO_CAMPOS_CADASTRO];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getCondominioById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE condominio SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as Condominio) || null;
  },

  // Numa transação e em ordem explícita: as OS saem antes do condomínio
  // porque checklist_item.equipamento_id não tem ON DELETE — o cascade direto
  // do condomínio tentaria apagar o equipamento ainda referenciado.
  async deleteCondominio(id) {
    await ensureSchema();
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query("DELETE FROM usuario WHERE condominio_id = $1 AND papel = 'sindico'", [id]);
      await client.query('DELETE FROM os WHERE condominio_id = $1', [id]);
      await client.query(
        `DELETE FROM escalonamento WHERE alerta_id IN (
           SELECT a.id FROM alerta a JOIN reservatorio r ON r.id = a.reservatorio_id WHERE r.condominio_id = $1)`,
        [id]
      );
      const res = await client.query('DELETE FROM condominio WHERE id = $1', [id]);
      await client.query('COMMIT');
      return (res.rowCount ?? 0) > 0;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  },

  // ----- Reservatório -----
  async getReservatoriosByCondominio(condominioId) {
    const { rows } = await q('SELECT * FROM reservatorio WHERE condominio_id = $1', [condominioId]);
    return rows as Reservatorio[];
  },
  async getReservatorios() {
    const { rows } = await q('SELECT * FROM reservatorio');
    return rows as Reservatorio[];
  },
  async getReservatorioByNomeSensorlog(nomeSensorlog) {
    const { rows } = await q('SELECT * FROM reservatorio WHERE nome_sensorlog = $1', [nomeSensorlog]);
    return (rows[0] as Reservatorio) || null;
  },
  async insertReservatorio(r) {
    await q(
      'INSERT INTO reservatorio (id, condominio_id, nome_interno, nome_sensorlog, tipo, capacidade_litros, ultima_mensagem_recebida_em, canal_sensorlog) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [r.id, r.condominio_id, r.nome_interno, r.nome_sensorlog, r.tipo, r.capacidade_litros ?? null, r.ultima_mensagem_recebida_em ?? null, r.canal_sensorlog ?? null]
    );
  },
  async updateReservatorio(id, updates) {
    const allowed = ['nome_interno', 'nome_sensorlog', 'tipo', 'capacidade_litros', 'ultima_mensagem_recebida_em', 'canal_sensorlog'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return null;
    vals.push(id);
    const { rows } = await q(`UPDATE reservatorio SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as Reservatorio) || null;
  },

  // ----- Contato -----
  async getContatosAtivos() {
    const { rows } = await q('SELECT * FROM contato WHERE ativo = TRUE');
    return rows as Contato[];
  },
  async getContatosByCondominio(condominioId) {
    const { rows } = await q('SELECT * FROM contato WHERE condominio_id = $1', [condominioId]);
    return rows as Contato[];
  },
  async getContatoNivel(condominioId, nivel) {
    const { rows } = await q(
      'SELECT * FROM contato WHERE condominio_id = $1 AND nivel_escalonamento = $2 AND ativo = TRUE LIMIT 1',
      [condominioId, nivel]
    );
    return (rows[0] as Contato) || null;
  },
  async insertContato(c) {
    await q(
      'INSERT INTO contato (id, condominio_id, papel, nome, canal_preferencial, identificador_canal, nivel_escalonamento, ativo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [c.id, c.condominio_id, c.papel, c.nome, c.canal_preferencial, c.identificador_canal, c.nivel_escalonamento, c.ativo]
    );
  },
  async updateContato(id, updates) {
    const allowed = ['papel', 'nome', 'canal_preferencial', 'identificador_canal', 'nivel_escalonamento', 'ativo'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return null;
    vals.push(id);
    const { rows } = await q(`UPDATE contato SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as Contato) || null;
  },

  // ----- Equipamento -----
  async getEquipamentosByCondominio(condominioId) {
    const { rows } = await q('SELECT * FROM equipamento WHERE condominio_id = $1 ORDER BY cadastrado_em', [condominioId]);
    return rows.map(equipamentoDaLinha);
  },
  async getEquipamentos() {
    const { rows } = await q('SELECT * FROM equipamento ORDER BY tipo, modelo');
    return rows.map(equipamentoDaLinha);
  },
  async insertEquipamento(e) {
    await q(
      'INSERT INTO equipamento (id, condominio_id, tipo, categoria, identificacao, modelo, potencia_hp, foto_url, cadastrado_em, client_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [e.id, e.condominio_id, e.tipo, e.categoria ?? null, e.identificacao ?? null, e.modelo ?? null, e.potencia_hp ?? null,
       e.foto_url ?? null, e.cadastrado_em, e.client_id ?? null]
    );
  },
  async getEquipamentoById(id) {
    const { rows } = await q('SELECT * FROM equipamento WHERE id = $1', [id]);
    return rows[0] ? equipamentoDaLinha(rows[0]) : null;
  },
  async updateEquipamento(id, updates) {
    const allowed = ['tipo', 'categoria', 'identificacao', 'modelo', 'potencia_hp', 'foto_url'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getEquipamentoById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE equipamento SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return rows[0] ? equipamentoDaLinha(rows[0]) : null;
  },
  async deleteEquipamento(id) {
    const { rowCount } = await q('DELETE FROM equipamento WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  },
  async equipamentoEmUso(id) {
    const { rows } = await q('SELECT 1 FROM checklist_item WHERE equipamento_id = $1 LIMIT 1', [id]);
    return rows.length > 0;
  },
  // Transação com FOR UPDATE no equipamento: evita que uma foto/conclusão
  // chegue entre a checagem de histórico e o DELETE.
  async removerEquipamentoSemHistorico(id) {
    await ensureSchema();
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const existe = await client.query('SELECT 1 FROM equipamento WHERE id = $1 FOR UPDATE', [id]);
      if (existe.rows.length === 0) {
        await client.query('ROLLBACK');
        return 'nao_encontrado';
      }
      const hist = await client.query(
        `SELECT 1 WHERE EXISTS (SELECT 1 FROM foto WHERE equipamento_id = $1)
            OR EXISTS (SELECT 1 FROM os WHERE equipamento_id = $1)
            OR EXISTS (SELECT 1 FROM checklist_item c JOIN os o ON o.id = c.os_id
                        WHERE c.equipamento_id = $1
                          AND (c.concluido OR o.status IN ('finalizada', 'cancelada')))`,
        [id]
      );
      if (hist.rows.length > 0) {
        await client.query('ROLLBACK');
        return 'em_uso';
      }
      await client.query('DELETE FROM checklist_item WHERE equipamento_id = $1', [id]);
      await client.query('DELETE FROM equipamento WHERE id = $1', [id]);
      await client.query('COMMIT');
      return 'removido';
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  },

  // ----- Usuário -----
  async getUsers() {
    const { rows } = await q('SELECT * FROM usuario ORDER BY criado_em');
    return rows as User[];
  },
  async getUserById(id) {
    const { rows } = await q('SELECT * FROM usuario WHERE id = $1', [id]);
    return (rows[0] as User) || null;
  },
  async getUserByLogin(login) {
    const { rows } = await q('SELECT * FROM usuario WHERE LOWER(login) = LOWER($1)', [login]);
    return (rows[0] as User) || null;
  },
  async insertUser(u) {
    await q(
      'INSERT INTO usuario (id, nome, login, papel, condominio_id, senha_hash, ativo, criado_em, especialidade, telegram_chat_id, de_plantao, regioes_atuacao) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [u.id, u.nome, u.login, u.papel, u.condominio_id ?? null, u.senha_hash, u.ativo, u.criado_em,
       u.especialidade ?? null, u.telegram_chat_id ?? null, u.de_plantao ?? false, u.regioes_atuacao ?? []]
    );
  },
  async updateUser(id, updates) {
    const allowed = ['nome', 'login', 'papel', 'condominio_id', 'senha_hash', 'ativo', 'especialidade', 'telegram_chat_id', 'de_plantao', 'regioes_atuacao', 'partida_rotulo', 'partida_lat', 'partida_lng'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getUserById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE usuario SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as User) || null;
  },
  async deleteUser(id) {
    const res = await q('DELETE FROM usuario WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  },

  // ----- Escala de plantão -----
  // TIMESTAMPTZ chega como Date: devolve sempre ISO (string), como o backend JSON.
  async getPlantaoEscala() {
    const { rows } = await q('SELECT * FROM plantao_escala ORDER BY inicio, id');
    return rows.map(plantaoDaLinha);
  },
  async getPlantaoEscalaById(id) {
    const { rows } = await q('SELECT * FROM plantao_escala WHERE id = $1', [id]);
    return rows[0] ? plantaoDaLinha(rows[0]) : null;
  },
  async insertPlantaoEscala(p) {
    await q(
      'INSERT INTO plantao_escala (id, usuario_id, inicio, fim, criado_por, criado_em) VALUES ($1,$2,$3,$4,$5,$6)',
      [p.id, p.usuario_id, p.inicio, p.fim, p.criado_por, p.criado_em]
    );
  },
  async updatePlantaoEscala(id, updates) {
    const { sets, vals } = buildSet(['usuario_id', 'inicio', 'fim'], updates);
    if (sets.length === 0) return this.getPlantaoEscalaById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE plantao_escala SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return rows[0] ? plantaoDaLinha(rows[0]) : null;
  },
  async deletePlantaoEscala(id) {
    const res = await q('DELETE FROM plantao_escala WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  },

  // ----- Alerta -----
  async getAlertas() {
    const { rows } = await q('SELECT * FROM alerta ORDER BY recebido_em DESC');
    return rows as Alerta[];
  },
  async getAlertaById(id) {
    const { rows } = await q('SELECT * FROM alerta WHERE id = $1', [id]);
    return (rows[0] as Alerta) || null;
  },
  async getAlertasByReservatorio(reservatorioId) {
    const { rows } = await q('SELECT * FROM alerta WHERE reservatorio_id = $1 ORDER BY recebido_em DESC', [reservatorioId]);
    return rows as Alerta[];
  },
  async insertAlerta(a) {
    await q(
      'INSERT INTO alerta (id, reservatorio_id, texto_original, evento, classificado_por, recebido_em) VALUES ($1,$2,$3,$4,$5,$6)',
      [a.id, a.reservatorio_id, a.texto_original ?? null, a.evento, a.classificado_por, a.recebido_em]
    );
  },

  // ----- Mensagens de sensor -----
  async insertSensorMensagem(m) {
    const { rows } = await q(
      `INSERT INTO sensor_mensagem (id, canal_id, canal_nome, message_id, sensor, texto, evento, reservatorio_id, recebido_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (canal_id, message_id) DO NOTHING RETURNING id`,
      [m.id, m.canal_id, m.canal_nome ?? null, m.message_id, m.sensor, m.texto, m.evento, m.reservatorio_id, m.recebido_em]
    );
    return rows.length > 0;
  },
  async deleteSensorMensagem(id) {
    await q('DELETE FROM sensor_mensagem WHERE id = $1', [id]);
  },
  async getSensorMensagens({ canal_id, reservatorio_id, limite }) {
    const onde: string[] = [];
    const vals: unknown[] = [];
    if (canal_id !== undefined) { vals.push(canal_id); onde.push(`canal_id = $${vals.length}`); }
    if (reservatorio_id === null) onde.push('reservatorio_id IS NULL');
    else if (reservatorio_id !== undefined) { vals.push(reservatorio_id); onde.push(`reservatorio_id = $${vals.length}`); }
    vals.push(limite);
    const { rows } = await q(
      `SELECT * FROM sensor_mensagem ${onde.length ? `WHERE ${onde.join(' AND ')}` : ''} ORDER BY recebido_em DESC LIMIT $${vals.length}`,
      vals
    );
    // BIGINT chega como string do driver pg.
    return rows.map((r) => ({ ...r, message_id: Number(r.message_id) })) as SensorMensagem[];
  },

  // ----- Playbook -----
  async getPlaybookAtivo(evento: EventoAlerta) {
    const { rows } = await q(
      'SELECT * FROM playbook WHERE evento = $1 AND ativo = TRUE ORDER BY versao DESC LIMIT 1',
      [evento]
    );
    return (rows[0] as Playbook) || null;
  },
  async getPlaybooks() {
    const { rows } = await q('SELECT * FROM playbook ORDER BY evento, versao DESC');
    return rows as Playbook[];
  },
  async insertPlaybook(p) {
    await q(
      'INSERT INTO playbook (id, evento, versao, conteudo, ativo, criado_em) VALUES ($1,$2,$3,$4,$5,$6)',
      [p.id, p.evento, p.versao, JSON.stringify(p.conteudo), p.ativo, p.criado_em]
    );
  },

  // ----- Escalonamento -----
  async getEscalonamentosByAlerta(alertaId) {
    const { rows } = await q('SELECT * FROM escalonamento WHERE alerta_id = $1 ORDER BY enviado_em', [alertaId]);
    return rows as Escalonamento[];
  },
  async insertEscalonamento(e) {
    await q(
      'INSERT INTO escalonamento (id, alerta_id, contato_id, nivel, canal_usado, enviado_em) VALUES ($1,$2,$3,$4,$5,$6)',
      [e.id, e.alerta_id, e.contato_id, e.nivel, e.canal_usado ?? null, e.enviado_em]
    );
  },
  async registrarAck(id, ackEm) {
    await q('UPDATE escalonamento SET ack_em = $2 WHERE id = $1', [id, ackEm]);
  },

  // ----- OS -----
  async getOSs() {
    const { rows } = await q('SELECT * FROM os ORDER BY criado_em DESC');
    return rows as OS[];
  },
  async getOSById(id) {
    const { rows } = await q('SELECT * FROM os WHERE id = $1', [id]);
    return (rows[0] as OS) || null;
  },
  async getOSsByCondominio(condominioId) {
    const { rows } = await q('SELECT * FROM os WHERE condominio_id = $1 ORDER BY criado_em DESC', [condominioId]);
    return rows as OS[];
  },
  async insertOS(os) {
    await q(
      `INSERT INTO os (id, condominio_id, tipo, origem, alerta_id, status, prioridade, tecnico_id, entrada_em, saida_em, observacao, assinatura_zelador_url, assinatura_tecnico_url, pdf_url, criado_em, data_programada, solicitante_nome, solicitante_telefone, descricao_problema, os_origem_id, equipamento_id, canal_abertura, tipo_vinculo, aguardando, aguardando_desde, previsao_retorno, retorno_equipamentos)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)`,
      [os.id, os.condominio_id, os.tipo, os.origem, os.alerta_id ?? null, os.status, os.prioridade, os.tecnico_id ?? null,
       os.entrada_em ?? null, os.saida_em ?? null, os.observacao ?? null,
       os.assinatura_zelador_url ?? null, os.assinatura_tecnico_url ?? null, os.pdf_url ?? null, os.criado_em,
       os.data_programada ?? null, os.solicitante_nome ?? null, os.solicitante_telefone ?? null, os.descricao_problema ?? null,
       os.os_origem_id ?? null, os.equipamento_id ?? null, os.canal_abertura ?? null,
       os.tipo_vinculo ?? null, os.aguardando ?? null, os.aguardando_desde ?? null, os.previsao_retorno ?? null,
       os.retorno_equipamentos ?? null]
    );
  },
  async updateOS(id, updates) {
    const allowed = [
      'status', 'prioridade', 'tecnico_id', 'entrada_em', 'saida_em', 'observacao',
      'assinatura_zelador_url', 'assinatura_tecnico_url', 'pdf_url',
      'assinatura_zelador_nome', 'assinatura_zelador_documento',
      'data_programada', 'solicitante_nome', 'solicitante_telefone', 'descricao_problema',
      'a_caminho_em', 'a_caminho_por',
      'chegada_lat', 'chegada_lng', 'chegada_precisao_m',
      'finalizacao_lat', 'finalizacao_lng', 'finalizacao_precisao_m',
      'aguardando', 'aguardando_desde', 'previsao_retorno', 'retorno_equipamentos',
      'ajuda_pedida_em', 'ajuda_motivo', 'ajuda_obs', 'ajuda_atendida_em', 'ajuda_atendida_por', 'tecnicos_apoio',
    ];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getOSById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE os SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as OS) || null;
  },

  async deleteOS(id) {
    // checklist_item e foto saem por ON DELETE CASCADE; corretivas abertas
    // a partir desta OS ficam com os_origem_id NULL (ON DELETE SET NULL).
    const res = await q('DELETE FROM os WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  // ----- Checklist -----
  async getChecklistByOS(osId) {
    const { rows } = await q('SELECT * FROM checklist_item WHERE os_id = $1', [osId]);
    return rows as ChecklistItem[];
  },
  async insertChecklistItem(item) {
    await q(
      'INSERT INTO checklist_item (id, os_id, equipamento_id, descricao, obrigatorio, concluido, concluido_em, client_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [item.id, item.os_id, item.equipamento_id ?? null, item.descricao, item.obrigatorio, item.concluido, item.concluido_em ?? null, item.client_id ?? null]
    );
  },
  async updateChecklistItem(id, updates) {
    const allowed = ['descricao', 'obrigatorio', 'concluido', 'concluido_em'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return null;
    vals.push(id);
    const { rows } = await q(`UPDATE checklist_item SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as ChecklistItem) || null;
  },

  // ----- Foto -----
  async getFotosByOS(osId) {
    const { rows } = await q('SELECT * FROM foto WHERE os_id = $1', [osId]);
    return rows as Foto[];
  },
  async getFotoByClientId(clientId) {
    const { rows } = await q('SELECT * FROM foto WHERE client_id = $1', [clientId]);
    return (rows[0] as Foto) || null;
  },
  async insertFoto(f) {
    await q(
      'INSERT INTO foto (id, os_id, momento, url, enviado_em, client_id, equipamento_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [f.id, f.os_id, f.momento, f.url, f.enviado_em, f.client_id ?? null, f.equipamento_id ?? null]
    );
  },
  async deleteFoto(id) {
    const res = await q('DELETE FROM foto WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  // ----- Financeiro -----
  async getCobrancas(competencia) {
    const { rows } = competencia
      ? await q('SELECT * FROM cobranca WHERE competencia = $1', [competencia])
      : await q('SELECT * FROM cobranca');
    return rows as Cobranca[];
  },
  async getCobrancasByCondominio(condominioId) {
    const { rows } = await q('SELECT * FROM cobranca WHERE condominio_id = $1 ORDER BY competencia DESC', [condominioId]);
    return rows as Cobranca[];
  },
  async getCobrancaById(id) {
    const { rows } = await q('SELECT * FROM cobranca WHERE id = $1', [id]);
    return (rows[0] as Cobranca) || null;
  },
  async insertCobranca(c) {
    await q(
      `INSERT INTO cobranca (id, condominio_id, competencia, valor_previsto_centavos, vencimento, status, enviada_em, pago_em,
         valor_recebido_centavos, forma_pagamento, comprovante_url, observacao, criado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [c.id, c.condominio_id, c.competencia, c.valor_previsto_centavos, c.vencimento, c.status, c.enviada_em ?? null,
       c.pago_em ?? null, c.valor_recebido_centavos ?? null, c.forma_pagamento ?? null, c.comprovante_url ?? null,
       c.observacao ?? null, c.criado_em]
    );
  },
  async updateCobranca(id, updates) {
    const allowed = [
      'valor_previsto_centavos', 'vencimento', 'status', 'enviada_em', 'pago_em', 'valor_recebido_centavos',
      'forma_pagamento', 'comprovante_url', 'observacao',
    ];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getCobrancaById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE cobranca SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as Cobranca) || null;
  },
  async getAjustes() {
    const { rows } = await q('SELECT * FROM ajuste_valor ORDER BY inicio');
    return rows as AjusteValor[];
  },
  async insertAjuste(a) {
    await q(
      'INSERT INTO ajuste_valor (id, condominio_id, descricao, valor_centavos, inicio, fim, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [a.id, a.condominio_id, a.descricao, a.valor_centavos, a.inicio, a.fim, a.criado_em]
    );
  },
  async deleteAjuste(id) {
    const res = await q('DELETE FROM ajuste_valor WHERE id = $1', [id]);
    return (res.rowCount || 0) > 0;
  },
  async getReajustes() {
    const { rows } = await q('SELECT * FROM reajuste ORDER BY aniversario');
    return rows as Reajuste[];
  },
  async getReajusteById(id) {
    const { rows } = await q('SELECT * FROM reajuste WHERE id = $1', [id]);
    return (rows[0] as Reajuste) || null;
  },
  async insertReajuste(r) {
    await q(
      `INSERT INTO reajuste (id, condominio_id, aniversario, valor_atual_centavos, indice, percentual, valor_novo_centavos,
         vigencia, status, enviado_em, decidido_em, observacao, criado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [r.id, r.condominio_id, r.aniversario, r.valor_atual_centavos, r.indice ?? null, r.percentual, r.valor_novo_centavos,
       r.vigencia, r.status, r.enviado_em ?? null, r.decidido_em ?? null, r.observacao ?? null, r.criado_em]
    );
  },
  async updateReajuste(id, updates) {
    const allowed = ['percentual', 'valor_novo_centavos', 'vigencia', 'status', 'enviado_em', 'decidido_em', 'observacao'];
    const { sets, vals } = buildSet(allowed, updates);
    if (sets.length === 0) return this.getReajusteById(id);
    vals.push(id);
    const { rows } = await q(`UPDATE reajuste SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return (rows[0] as Reajuste) || null;
  },
  async getConfiguracao(chave) {
    const { rows } = await q('SELECT valor FROM configuracao WHERE chave = $1', [chave]);
    return rows[0]?.valor ?? null;
  },
  async setConfiguracao(chave, valor) {
    await q(
      'INSERT INTO configuracao (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor',
      [chave, valor]
    );
  },

  // ----- Avisos do app (Web Push) -----
  async upsertPushInscricao(i) {
    await q(
      `INSERT INTO push_inscricao (id, usuario_id, endpoint, p256dh, auth, user_agent, criado_em, ultimo_uso_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (endpoint) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent, ultimo_uso_em = EXCLUDED.ultimo_uso_em`,
      [i.id, i.usuario_id, i.endpoint, i.p256dh, i.auth, i.user_agent ?? null, i.criado_em, i.ultimo_uso_em ?? null]
    );
  },
  async getPushInscricaoByEndpoint(endpoint) {
    const { rows } = await q('SELECT * FROM push_inscricao WHERE endpoint = $1', [endpoint]);
    return (rows[0] as PushInscricao) || null;
  },
  async getPushInscricoesByUsuarios(usuarioIds) {
    if (usuarioIds.length === 0) return [];
    const { rows } = await q('SELECT * FROM push_inscricao WHERE usuario_id = ANY($1::uuid[])', [usuarioIds]);
    return rows as PushInscricao[];
  },
  async getUsuarioIdsComPush() {
    const { rows } = await q('SELECT DISTINCT usuario_id FROM push_inscricao');
    return rows.map((r: { usuario_id: string }) => r.usuario_id);
  },
  async deletePushInscricaoByEndpoint(endpoint) {
    const res = await q('DELETE FROM push_inscricao WHERE endpoint = $1', [endpoint]);
    return (res.rowCount || 0) > 0;
  },
  async getNovidadesLidas(userId) {
    const { rows } = await q('SELECT novidade_id FROM novidade_lida WHERE user_id = $1', [userId]);
    return rows.map((r) => r.novidade_id as string);
  },
  async marcarNovidadeLida(userId, novidadeId) {
    await q(
      'INSERT INTO novidade_lida (user_id, novidade_id) VALUES ($1,$2) ON CONFLICT (user_id, novidade_id) DO NOTHING',
      [userId, novidadeId]
    );
  },
  async tocarPushInscricao(id) {
    await q('UPDATE push_inscricao SET ultimo_uso_em = now() WHERE id = $1', [id]);
  },

  // ----- Rota do técnico por dia -----
  async getRotasDia(de, ate) {
    const { rows } = await q('SELECT * FROM rota_dia WHERE data >= $1 AND data <= $2 ORDER BY data, tecnico_id', [de, ate]);
    return rows.map(rotaDiaDaLinha);
  },
  async upsertRotaDia(r) {
    const { rows } = await q(
      `INSERT INTO rota_dia (id, tecnico_id, data, partida_tipo, partida_condominio_id, ordem_manual, atualizado_por, atualizado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tecnico_id, data) DO UPDATE SET
         partida_tipo = EXCLUDED.partida_tipo, partida_condominio_id = EXCLUDED.partida_condominio_id,
         ordem_manual = EXCLUDED.ordem_manual, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = EXCLUDED.atualizado_em
       RETURNING *`,
      [r.id, r.tecnico_id, r.data, r.partida_tipo, r.partida_condominio_id ?? null, r.ordem_manual ?? null, r.atualizado_por, r.atualizado_em]
    );
    return rotaDiaDaLinha(rows[0]);
  },

  // ----- Pausa do técnico -----
  async insertPausa(p) {
    // O índice único parcial garante UMA pausa aberta por técnico; se duas
    // chamadas disputarem, a segunda cai aqui e a rota devolve a que existe.
    await q('INSERT INTO pausa_tecnico (id, tecnico_id, inicio, fim, tipo, aviso_fim_em, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      p.id, p.tecnico_id, p.inicio, p.fim ?? null, p.tipo, p.aviso_fim_em ?? null, p.criado_em,
    ]);
  },
  async getPausaAbertaDoTecnico(tecnicoId) {
    const { rows } = await q('SELECT * FROM pausa_tecnico WHERE tecnico_id = $1 AND fim IS NULL', [tecnicoId]);
    return rows[0] ? pausaDaLinha(rows[0]) : null;
  },
  async getPausasAbertas() {
    const { rows } = await q('SELECT * FROM pausa_tecnico WHERE fim IS NULL');
    return rows.map(pausaDaLinha);
  },
  async getPausasDesde(desdeIso, tecnicoId) {
    const { rows } = tecnicoId
      ? await q('SELECT * FROM pausa_tecnico WHERE tecnico_id = $2 AND (fim IS NULL OR inicio >= $1) ORDER BY inicio', [desdeIso, tecnicoId])
      : await q('SELECT * FROM pausa_tecnico WHERE fim IS NULL OR inicio >= $1 ORDER BY inicio', [desdeIso]);
    return rows.map(pausaDaLinha);
  },
  async updatePausa(id, updates) {
    const { sets, vals } = buildSet(['fim', 'aviso_fim_em'], updates);
    if (sets.length === 0) {
      const { rows } = await q('SELECT * FROM pausa_tecnico WHERE id = $1', [id]);
      return rows[0] ? pausaDaLinha(rows[0]) : null;
    }
    vals.push(id);
    const { rows } = await q(`UPDATE pausa_tecnico SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    return rows[0] ? pausaDaLinha(rows[0]) : null;
  },

  // ----- Posição do técnico a caminho -----
  async insertOsPosicao(p) {
    await q(
      'INSERT INTO os_posicao (id, os_id, tecnico_id, lat, lng, precisao_m, registrado_em) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [p.id, p.os_id, p.tecnico_id, p.lat, p.lng, p.precisao_m ?? null, p.registrado_em]
    );
  },
  async getUltimasPosicoes(osIds) {
    if (osIds.length === 0) return [];
    const { rows } = await q(
      `SELECT DISTINCT ON (os_id) * FROM os_posicao WHERE os_id = ANY($1::uuid[]) ORDER BY os_id, registrado_em DESC`,
      [osIds]
    );
    return rows.map(posicaoDaLinha);
  },
  async deleteOsPosicoesAntesDe(corteIso) {
    const res = await q('DELETE FROM os_posicao WHERE registrado_em < $1', [corteIso]);
    return res.rowCount || 0;
  },
  async preencherLocalizacaoCondominio(id, lat, lng, origem, emIso) {
    const res = await q(
      'UPDATE condominio SET lat = $2, lng = $3, localizacao_origem = $4, localizacao_em = $5 WHERE id = $1 AND (lat IS NULL OR lng IS NULL)',
      [id, lat, lng, origem, emIso]
    );
    return (res.rowCount || 0) > 0;
  },

  // ----- Monitor de erros -----
  async registrarErro(e) {
    // "anterior" enxerga a linha como estava antes do upsert (mesmo snapshot): é
    // assim que se sabe se o erro estava resolvido e foi reaberto. `xmax = 0`
    // diferencia linha inserida de linha atualizada.
    const { rows } = await q(
      `WITH anterior AS (SELECT resolvido_em FROM erro_sistema WHERE assinatura = $2),
       up AS (
         INSERT INTO erro_sistema (id, assinatura, origem, mensagem, detalhe, rota, papel, usuario, navegador,
                                   ocorrencias, primeira_em, ultima_em, aberto_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$10,$10)
         ON CONFLICT (assinatura) DO UPDATE SET
           ocorrencias = erro_sistema.ocorrencias + 1,
           ultima_em = EXCLUDED.ultima_em,
           mensagem = EXCLUDED.mensagem,
           detalhe = COALESCE(EXCLUDED.detalhe, erro_sistema.detalhe),
           rota = COALESCE(EXCLUDED.rota, erro_sistema.rota),
           papel = COALESCE(EXCLUDED.papel, erro_sistema.papel),
           usuario = COALESCE(EXCLUDED.usuario, erro_sistema.usuario),
           navegador = COALESCE(EXCLUDED.navegador, erro_sistema.navegador),
           aberto_em = CASE WHEN erro_sistema.resolvido_em IS NOT NULL THEN EXCLUDED.ultima_em ELSE erro_sistema.aberto_em END,
           resolvido_em = NULL,
           resolvido_por = NULL
         RETURNING (xmax = 0) AS inserido
       )
       SELECT up.inserido, EXISTS (SELECT 1 FROM anterior WHERE resolvido_em IS NOT NULL) AS reaberto FROM up`,
      [e.id, e.assinatura, e.origem, e.mensagem, e.detalhe ?? null, e.rota ?? null, e.papel ?? null,
       e.usuario ?? null, e.navegador ?? null, e.ultima_em]
    );
    return { novo: !!rows[0]?.inserido || !!rows[0]?.reaberto };
  },
  async getErros() {
    const { rows } = await q('SELECT * FROM erro_sistema ORDER BY ultima_em DESC');
    return rows.map(erroDaLinha);
  },
  async resolverErro(id, por, emIso) {
    const res = await q('UPDATE erro_sistema SET resolvido_em = $2, resolvido_por = $3 WHERE id = $1', [id, emIso, por]);
    return (res.rowCount || 0) > 0;
  },
  async deleteErrosAntesDe(corteIso) {
    const res = await q('DELETE FROM erro_sistema WHERE ultima_em < $1', [corteIso]);
    return res.rowCount || 0;
  },
  async ping() {
    await q('SELECT 1');
  },

  // ----- Auditoria -----
  async getAuditLogs() {
    const { rows } = await q('SELECT * FROM audit_log ORDER BY criado_em DESC');
    return rows as AuditLog[];
  },
  async getAuditLogsByEntidade(entidade, entidadeId) {
    const { rows } = await q(
      'SELECT * FROM audit_log WHERE entidade = $1 AND entidade_id = $2 ORDER BY criado_em DESC',
      [entidade, entidadeId]
    );
    return rows as AuditLog[];
  },
  async insertAuditLog(log) {
    await q(
      'INSERT INTO audit_log (id, entidade, entidade_id, acao, ator, detalhe, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [log.id, log.entidade, log.entidade_id ?? null, log.acao, log.ator, log.detalhe ? JSON.stringify(log.detalhe) : null, log.criado_em]
    );
  },
  async getSessionLogs() {
    const { rows } = await q('SELECT * FROM session_log ORDER BY created_at DESC');
    return rows as SessionLog[];
  },
  async insertSessionLog(log) {
    await q(
      'INSERT INTO session_log (id, user_name, role, action, ip_address, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [log.id, log.user_name, log.role, log.action, log.ip_address ?? null, log.created_at]
    );
  },
};

function erroDaLinha(r: Record<string, unknown>): ErroSistema {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  const txt = (v: unknown) => (v == null ? undefined : String(v));
  return {
    id: String(r.id), assinatura: String(r.assinatura), origem: r.origem as ErroSistema['origem'],
    mensagem: String(r.mensagem),
    ...(txt(r.detalhe) ? { detalhe: txt(r.detalhe) } : {}),
    ...(txt(r.rota) ? { rota: txt(r.rota) } : {}),
    ...(txt(r.papel) ? { papel: txt(r.papel) as ErroSistema['papel'] } : {}),
    ...(txt(r.usuario) ? { usuario: txt(r.usuario) } : {}),
    ...(txt(r.navegador) ? { navegador: txt(r.navegador) } : {}),
    ocorrencias: Number(r.ocorrencias),
    primeira_em: iso(r.primeira_em), ultima_em: iso(r.ultima_em), aberto_em: iso(r.aberto_em),
    resolvido_em: r.resolvido_em == null ? null : iso(r.resolvido_em),
    resolvido_por: txt(r.resolvido_por) ?? null,
  };
}

function rotaDiaDaLinha(r: Record<string, unknown>): RotaDia {
  return {
    id: String(r.id), tecnico_id: String(r.tecnico_id),
    data: r.data instanceof Date ? r.data.toISOString().slice(0, 10) : String(r.data).slice(0, 10),
    partida_tipo: r.partida_tipo as RotaDia['partida_tipo'],
    partida_condominio_id: r.partida_condominio_id == null ? null : String(r.partida_condominio_id),
    ordem_manual: Array.isArray(r.ordem_manual) ? (r.ordem_manual as unknown[]).map(String) : null,
    atualizado_por: String(r.atualizado_por),
    atualizado_em: r.atualizado_em instanceof Date ? r.atualizado_em.toISOString() : String(r.atualizado_em),
  };
}

function pausaDaLinha(r: Record<string, unknown>): PausaTecnico {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  return {
    id: String(r.id), tecnico_id: String(r.tecnico_id), inicio: iso(r.inicio),
    fim: r.fim == null ? null : iso(r.fim), tipo: 'almoco',
    aviso_fim_em: r.aviso_fim_em == null ? null : iso(r.aviso_fim_em), criado_em: iso(r.criado_em),
  };
}

function posicaoDaLinha(r: Record<string, unknown>): OsPosicao {
  return {
    id: String(r.id), os_id: String(r.os_id), tecnico_id: String(r.tecnico_id),
    lat: Number(r.lat), lng: Number(r.lng),
    ...(r.precisao_m != null ? { precisao_m: Number(r.precisao_m) } : {}),
    registrado_em: r.registrado_em instanceof Date ? r.registrado_em.toISOString() : String(r.registrado_em),
  };
}

// NUMERIC volta do pg como string — potencia_hp é número no resto do app.
function equipamentoDaLinha(row: Record<string, unknown>): Equipamento {
  const e = row as unknown as Equipamento;
  return { ...e, potencia_hp: row.potencia_hp == null ? undefined : Number(row.potencia_hp), client_id: row.client_id == null ? undefined : String(row.client_id) };
}

function buildSet(allowed: string[], updates: Record<string, unknown>) {
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const f of allowed) {
    const v = updates[f];
    if (v === undefined) continue;
    vals.push(v);
    sets.push(`${f} = $${vals.length}`);
  }
  return { sets, vals };
}
