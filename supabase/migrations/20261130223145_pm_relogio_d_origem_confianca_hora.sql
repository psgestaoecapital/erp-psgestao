-- P&M · RELÓGIO AUTOMÁTICO (CEO 25/11, prioridade nº 1 da P&M) — Fatia D (fundação).
-- "Origem e confiança de cada hora: sistema, conector, confirmada, manual — e os painéis usam isso."
--
-- O QUE ENTREGA: duas colunas ADITIVAS em agency_timesheet para carimbar, em cada hora lançada,
-- DE ONDE ela veio e QUÃO confiável é — a base que os painéis de produtividade/custo (e o
-- fechamento do dia, fatia C) consomem para distinguir hora medida pelo sistema, vinda de conector
-- externo, confirmada pela pessoa ou digitada à mão.
--   • origem    ∈ {sistema, conector, confirmada, manual}
--       - sistema   = medida automaticamente pelo cronômetro automático (fatia A3, ainda por vir)
--       - conector  = importada de conector externo (Drive/Canva/agenda — fatia B, outro dev)
--       - confirmada= a pessoa confirmou no fechamento do dia (fatia C, por vir)
--       - manual    = a pessoa digitou/registrou a hora ela mesma (fluxo atual de apontamento/timer)
--   • confianca ∈ {alta, media, baixa}
--
-- BACKFILL HONESTO (RD-38): as 2.728 horas já existentes foram todas lançadas por AÇÃO DA PESSOA
-- (apontamento manual ou cronômetro clicado — 2.727 têm inicio_em de um timer iniciado pela pessoa).
-- NENHUMA foi produzida pelo cronômetro AUTOMÁTICO (que só nasce na fatia A3) nem por conector.
-- Logo o default honesto para o histórico é origem='manual', confianca='alta' (hora asseverada pela
-- própria pessoa). O DEFAULT da coluna já carimba todas as linhas existentes sem reescrever dado de
-- negócio (ADD COLUMN com default constante é metadata-only no Postgres).
--
-- SEGURANÇA / RD-94.1: ADITIVA — só ADD COLUMN NOVO + CHECK dos valores. Não altera coluna existente,
-- RLS, grant, gatilho nem função; não apaga nem reescreve dado de cliente (só preenche a coluna nova
-- com o default). RLS da tabela e grants permanecem como estão.
--
-- ## Base legal (RD-104 · LGPD)
-- As colunas apenas CLASSIFICAM a procedência de uma hora de trabalho já registrada; não capturam
-- nenhum sinal novo (tela/teclas/localização). Servem à transparência do titular (a pessoa vê se a
-- hora foi medida pelo sistema, importada, confirmada por ela ou digitada) e à exatidão do dado
-- (LGPD art. 6º, V — qualidade), dentro das bases já declaradas da medição de produtividade
-- (execução de contrato e legítimo interesse, art. 7º, V e IX).
-- Code: desenvolvedor_4_g

ALTER TABLE public.agency_timesheet
  ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'manual';

ALTER TABLE public.agency_timesheet
  ADD COLUMN IF NOT EXISTS confianca text NOT NULL DEFAULT 'alta';

-- CHECK dos domínios (NOT VALID + VALIDATE: o backfill via default já deixa todas as linhas válidas;
-- a validação varre as 2.728 linhas existentes — trivial).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agency_timesheet_origem_chk'
      AND conrelid = 'public.agency_timesheet'::regclass
  ) THEN
    ALTER TABLE public.agency_timesheet
      ADD CONSTRAINT agency_timesheet_origem_chk
      CHECK (origem IN ('sistema','conector','confirmada','manual')) NOT VALID;
    ALTER TABLE public.agency_timesheet VALIDATE CONSTRAINT agency_timesheet_origem_chk;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agency_timesheet_confianca_chk'
      AND conrelid = 'public.agency_timesheet'::regclass
  ) THEN
    ALTER TABLE public.agency_timesheet
      ADD CONSTRAINT agency_timesheet_confianca_chk
      CHECK (confianca IN ('alta','media','baixa')) NOT VALID;
    ALTER TABLE public.agency_timesheet VALIDATE CONSTRAINT agency_timesheet_confianca_chk;
  END IF;
END $$;

COMMENT ON COLUMN public.agency_timesheet.origem IS
  'P&M Relógio fatia D: procedência da hora — sistema (cronômetro automático), conector (importada), confirmada (pela pessoa no fechamento do dia) ou manual (digitada/timer clicado). Histórico anterior à fatia D = manual.';
COMMENT ON COLUMN public.agency_timesheet.confianca IS
  'P&M Relógio fatia D: confiança da hora — alta/media/baixa. Hora digitada/clicada pela própria pessoa = alta.';
