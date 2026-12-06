-- P&M · Aprovação do cliente (tela 11) · req c3e03273 — a RODADA de aprovação conta contra o ESCOPO DO FEE.
-- O contrato de fee do cliente pode definir quantas rodadas de ajuste estão INCLUÍDAS no fee. Com isso, a tela de
-- aprovação passa a mostrar "rodada X de Y (escopo do fee)" por job e sinaliza quando o job PASSOU do escopo — sem
-- cobrar nada. (A cobrança do excedente é item de NÚCLEO/dinheiro, fatia separada; aqui é só contar e mostrar.)
--
-- O limite é DEFINIDO pela tela de Fees/contratos do P&M (Editar escopo do contrato): o campo "Rodadas de ajuste
-- incluídas no fee" grava agency_contratos.rodadas_incluidas. Sem isso, a coluna fica NULL (ilimitado) e a tela de
-- aprovação só mostra o número da rodada, sem o "de Y" e sem o aviso de excedeu.
--
-- SEGURANÇA / RD-94.1: migration ADITIVA (coluna nova, nullable, SEM default). agency_contratos usa GRANT por
-- COLUNA, então a coluna nova NÃO herda grant: REVOKE de anon/PUBLIC + GRANT SELECT e UPDATE só para authenticated
-- (anon NUNCA grava a coluna nova). RLS por company_id da tabela (policy agency_contratos_access, por empresa)
-- permanece inalterada e continua filtrando o UPDATE. Sensível (modelo de fee, dinheiro-adjacente) → revisao-eng-chefe.
--
-- REGRA PDOIS (nada retroativo): a coluna nasce NULL (= sem limite / ilimitado) em TODOS os contratos existentes,
-- inclusive os de cliente real. Nenhuma linha é alterada por esta migration. Quando o limite não está definido, a
-- tela mostra só o número da rodada atual (sem "de Y") e trata o fee como sem limite.
--
-- O db push roda cada migration dentro de uma transação própria — sem BEGIN/COMMIT explícitos aqui.

-- 1) Coluna aditiva e neutra (sem default: contratos antigos permanecem NULL = ilimitado).
ALTER TABLE public.agency_contratos
  ADD COLUMN IF NOT EXISTS rodadas_incluidas integer;

COMMENT ON COLUMN public.agency_contratos.rodadas_incluidas IS
  'P&M fee (tela 11 · c3e03273): nº de rodadas de ajuste INCLUÍDAS no escopo do fee por job. NULL = sem limite (ilimitado). Aditiva/neutra; nada retroativo. Definida na tela de Fees/contratos (Editar escopo). Usada só para contar/mostrar a rodada contra o escopo; a cobrança do excedente é fatia de núcleo separada.';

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

-- Coluna nova precisa de GRANT de coluna explícito (agency_contratos usa grants por coluna). anon/PUBLIC NÃO leem
-- nem gravam a coluna nova; só authenticated (a RLS por empresa segue filtrando as linhas no SELECT e no UPDATE).
REVOKE ALL (rodadas_incluidas) ON public.agency_contratos FROM anon, PUBLIC;
GRANT SELECT (rodadas_incluidas) ON public.agency_contratos TO authenticated;
GRANT UPDATE (rodadas_incluidas) ON public.agency_contratos TO authenticated;

-- 2) Ajuda "?" do indicador novo na tela de Aprovação (RD-95).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'pm.aprovacao.rodada_fee',
  '/dashboard/pm/aprovacao',
  'Aprovação do cliente',
  'Rodada no escopo do fee',
  'Nada a preencher aqui: é a contagem de rodadas de ajuste do job comparada ao que o fee do cliente inclui. O limite de rodadas incluídas vem do contrato de fee (tela de Fees · Editar escopo).',
  'Mostra em que rodada de ajuste o job está e quantas o fee do cliente inclui (ex.: rodada 2 de 3). Serve para a equipe ver, antes de pedir mais uma rodada ao cliente, se o job ainda está dentro do que o fee cobre ou se já passou do escopo.',
  'Fee inclui 3 rodadas e o job está na rodada 2: aparece "rodada 2 de 3 (escopo do fee)". Na 4a rodada, aparece o aviso de que passou do escopo do fee.',
  'Se o contrato de fee não define um limite de rodadas, aparece só o número da rodada atual, sem o "de Y" — o fee é tratado como sem limite.',
  'pm_comercial',
  542,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;

-- 3) Ajuda "?" do campo editável na tela de Fees/contratos (RD-95): onde o usuário DEFINE o limite de rodadas.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'pm.contratos.rodadas_incluidas',
  '/dashboard/pm/contratos',
  'Contratos',
  'Rodadas de ajuste incluídas no fee',
  'Quantas rodadas de ajuste cada job deste cliente pode ter dentro do fee. Deixe em branco para sem limite (ilimitado). Número inteiro a partir de 0.',
  'Define o teto de rodadas de ajuste cobertas pelo fee. A tela de Aprovação do cliente passa a mostrar "rodada X de Y (escopo do fee)" por job e avisa quando o job passa do escopo — sem cobrar nada automaticamente.',
  'Fee cobre 3 rodadas: digite 3. Na 4a rodada do job, a Aprovação mostra "rodada 4 de 3 — excedeu o escopo do fee".',
  'Deixar em branco quando o fee na verdade tem limite: a tela nunca mostrará o "de Y" nem o aviso de excedeu. Digitar número negativo não é aceito.',
  'pm_comercial',
  543,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
