-- P&M · Aprovação do cliente (tela 11) · req c3e03273 — a RODADA de aprovação conta contra o ESCOPO DO FEE.
-- O contrato de fee do cliente pode definir quantas rodadas de ajuste estão INCLUÍDAS no fee. Com isso, a tela de
-- aprovação passa a mostrar "rodada X de Y (escopo do fee)" por job e sinaliza quando o job PASSOU do escopo — sem
-- cobrar nada. (A cobrança do excedente é item de NÚCLEO/dinheiro, fatia separada; aqui é só contar e mostrar.)
--
-- SEGURANÇA / RD-94.1: migration ADITIVA (coluna nova, nullable, SEM default). agency_contratos usa GRANT por
-- COLUNA, então a coluna nova NÃO herda grant: REVOKE de anon/PUBLIC + GRANT SELECT só para authenticated. RLS por
-- company_id da tabela permanece inalterada. Sensível (modelo de fee, dinheiro-adjacente) → revisao-eng-chefe.
--
-- REGRA PDOIS (nada retroativo): a coluna nasce NULL (= sem limite / ilimitado) em TODOS os contratos existentes,
-- inclusive os de cliente real. Nenhuma linha é alterada por esta migration. Quando o limite não está definido, a
-- tela mostra só o número da rodada atual (sem "de Y") e trata o fee como sem limite.

BEGIN;

-- 1) Coluna aditiva e neutra (sem default: contratos antigos permanecem NULL = ilimitado).
ALTER TABLE public.agency_contratos
  ADD COLUMN IF NOT EXISTS rodadas_incluidas integer;

COMMENT ON COLUMN public.agency_contratos.rodadas_incluidas IS
  'P&M fee (tela 11 · c3e03273): nº de rodadas de ajuste INCLUÍDAS no escopo do fee por job. NULL = sem limite (ilimitado). Aditiva/neutra; nada retroativo. Usada só para contar/mostrar a rodada contra o escopo; a cobrança do excedente é fatia de núcleo separada.';

-- Guarda de valor: se definido, tem de ser >= 0 (não negativo). Idempotente.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agency_contratos_rodadas_incluidas_nao_negativa'
      AND conrelid = 'public.agency_contratos'::regclass
  ) THEN
    ALTER TABLE public.agency_contratos
      ADD CONSTRAINT agency_contratos_rodadas_incluidas_nao_negativa
      CHECK (rodadas_incluidas IS NULL OR rodadas_incluidas >= 0) NOT VALID;
  END IF;
END$$;

-- Coluna nova precisa de GRANT de coluna explícito (agency_contratos usa grants por coluna). anon/PUBLIC NÃO leem a
-- coluna nova; só authenticated (a RLS por empresa segue filtrando as linhas).
REVOKE ALL (rodadas_incluidas) ON public.agency_contratos FROM anon, PUBLIC;
GRANT SELECT (rodadas_incluidas) ON public.agency_contratos TO authenticated;

-- 2) Ajuda "?" do indicador novo (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'pm.aprovacao.rodada_fee',
  '/dashboard/pm/aprovacao',
  'Aprovação do cliente',
  'Rodada no escopo do fee',
  'Nada a preencher aqui: é a contagem de rodadas de ajuste do job comparada ao que o fee do cliente inclui. O limite de rodadas incluídas vem do contrato de fee.',
  'Mostra em que rodada de ajuste o job está e quantas o fee do cliente inclui (ex.: rodada 2 de 3). Serve para a equipe ver, antes de pedir mais uma rodada ao cliente, se o job ainda está dentro do que o fee cobre ou se já passou do escopo.',
  'Fee inclui 3 rodadas e o job está na rodada 2: aparece "rodada 2 de 3 (escopo do fee)". Na 4a rodada, aparece o aviso de que passou do escopo do fee.',
  'Se o contrato de fee não define um limite de rodadas, aparece só o número da rodada atual, sem o "de Y" — o fee é tratado como sem limite.',
  'pm_comercial',
  542,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;

COMMIT;
