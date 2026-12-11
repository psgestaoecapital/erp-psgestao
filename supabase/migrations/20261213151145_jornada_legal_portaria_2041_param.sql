-- RD-107 · Portaria MTE 2.041/2026 (c/ Decreto 13.173/2026 · EC 141) — FUNDAÇÃO de parâmetros de jornada/repouso
-- (aditiva, NADA é recalculado: nenhum cálculo/escala/folha lê estas tabelas ainda).
-- Norma: Portaria MTE 2.041/2026 (DOU extra 23/11/2026 ed. 219-A). Complementa o Decreto 13.173/2026
-- (DOU 19/11/2026 ed. 218-A extra — https://legis.senado.leg.br/norma/44456556/publicacao/44457388).
--
-- Contexto: o divisor do salário-hora já virou parâmetro por vigência (#8461 / erp_param_divisor_salario_hora).
-- O que a PRÓPRIA Portaria 2.041 acrescenta — 2 repousos de 24h por semana, limite da jornada aferido no
-- mês-calendário, perda do RSR só por falta injustificada na semana inteira, corte do banco de horas em
-- 15/12/2026, turno ininterrupto de revezamento (6h) e 12x36 — NÃO estava parametrizado. Esta PR só CRIA o
-- parâmetro legal, com a base legal citada em cada linha (RD-107 §2: regra legal é PARÂMETRO com base legal,
-- nunca número cravado no código). As telas de ponto/folha/escala passam a LER estes parâmetros em fatias
-- seguintes (alertas e cálculo, com prova por período). Enquanto isso, o aviso legal na tela já está publicado
-- (AvisoPontoEC141 em Ponto/Folha/Quadro, PRs #8668/#8669) — RD-107: nunca calcular errado em silêncio.
--
-- TRECHOS OFICIAIS:
--  • Portaria 2.041, art. 4º: "São assegurados a todo empregado dois dias de repouso semanal, cada um de vinte
--    e quatro horas consecutivas".
--  • Portaria 2.041, art. 3º: "O limite médio da duração semanal e mensal do trabalho será aferido no
--    mês-calendário" (não se confunde com o divisor).
--  • Portaria 2.041, art. 16, I: 42h de 16/12/2026 a 15/12/2027; II: a partir de 16/12/2027, 40h.
--  • Decreto 13.173, art. 2º: turnos ininterruptos de revezamento — jornada de 6h.
--  • Decreto 13.173, art. 3º: 12x36 com compensação/hora extra por CCT/ACT quando a média mensal passar o limite.

-- 1) Tabela legal global (referência por chave × vigência, igual para todas as empresas; sem dono).
--    Modelo chave/valor para abrigar parâmetros heterogêneos (quantidade, horas, data, regra textual) com base legal.
CREATE TABLE IF NOT EXISTS public.erp_param_jornada_legal (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  chave            text        NOT NULL,
  vigencia_inicio  date        NOT NULL,
  vigencia_fim     date,
  valor_num        numeric,
  valor_texto      text,
  unidade          text,
  base_legal       text        NOT NULL,
  link_oficial     text,
  a_confirmar      boolean     NOT NULL DEFAULT false,
  observacao       text,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_param_jornada_legal_uk UNIQUE (chave, vigencia_inicio),
  CONSTRAINT erp_param_jornada_legal_periodo_chk CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT erp_param_jornada_legal_valor_chk CHECK (valor_num IS NOT NULL OR valor_texto IS NOT NULL)
);
COMMENT ON TABLE public.erp_param_jornada_legal IS
  'Parâmetros legais de jornada/repouso por vigência (Portaria MTE 2.041/2026 · Decreto 13.173/2026 · EC 141). Referência global, sem dono. RD-107 §2.';
COMMENT ON COLUMN public.erp_param_jornada_legal.a_confirmar IS
  'RD-107 §2: parâmetro em dúvida = "a confirmar", NÃO deve ser aplicado em cálculo até confirmação.';

INSERT INTO public.erp_param_jornada_legal
  (chave, vigencia_inicio, vigencia_fim, valor_num, valor_texto, unidade, base_legal, link_oficial, a_confirmar, observacao)
VALUES
  -- Repouso semanal: 2 descansos de 24h consecutivas por semana (vigência a partir de 16/12/2026)
  ('repousos_semanais_qtd',       '2026-12-16', NULL, 2,  NULL, 'dias/semana',
     'Portaria MTE 2.041/2026, art. 4º — dois dias de repouso semanal', NULL, false,
     'Cada repouso de 24h consecutivas (ver repouso_semanal_horas).'),
  ('repouso_semanal_horas',       '2026-12-16', NULL, 24, NULL, 'horas',
     'Portaria MTE 2.041/2026, art. 4º — cada repouso de vinte e quatro horas consecutivas', NULL, false, NULL),

  -- Jornada semanal máxima por vigência (44 praxe → 42 → 40)
  ('jornada_semanal_max_horas',   '1900-01-01', '2026-12-15', 44, NULL, 'horas/semana',
     'Praxe CLT — jornada de 44h semanais', NULL, false, NULL),
  ('jornada_semanal_max_horas',   '2026-12-16', '2027-12-15', 42, NULL, 'horas/semana',
     'Portaria MTE 2.041/2026, art. 16, I (Decreto 13.173/2026, art. 5º, I; EC 141)',
     'https://legis.senado.leg.br/norma/44456556/publicacao/44457388', false, NULL),
  ('jornada_semanal_max_horas',   '2027-12-16', NULL, 40, NULL, 'horas/semana',
     'Portaria MTE 2.041/2026, art. 16, II (Decreto 13.173/2026, art. 5º, II; EC 141)',
     'https://legis.senado.leg.br/norma/44456556/publicacao/44457388', false, NULL),

  -- Aferição do limite médio (semanal e mensal) no mês-calendário
  ('afericao_limite_periodo',     '2026-12-16', NULL, NULL, 'mes_calendario', NULL,
     'Portaria MTE 2.041/2026, art. 3º — limite médio aferido no mês-calendário', NULL, false, NULL),

  -- Perda do RSR: só por falta injustificada na semana inteira
  ('rsr_perda_regra',             '2026-12-16', NULL, NULL, 'falta_injustificada_semana_inteira', NULL,
     'Portaria MTE 2.041/2026 — perda do repouso semanal remunerado apenas por falta injustificada na semana',
     NULL, true,
     'Enquadramento textual: confirmar o dispositivo exato antes de aplicar bloqueio automático de RSR.'),

  -- Corte do banco de horas: saldo acumulado até 15/12/2026
  ('banco_horas_quitacao_corte',  '2026-12-16', NULL, NULL, '2026-12-15', 'data',
     'Portaria MTE 2.041/2026 — saldo de banco de horas acumulado até 15/12/2026', NULL, false,
     'Data-corte do saldo pré-EC 141; a forma de quitação segue CCT/ACT.'),

  -- Turno ininterrupto de revezamento: jornada de 6h
  ('turno_revezamento_jornada_horas', '2026-12-16', NULL, 6, NULL, 'horas',
     'Decreto 13.173/2026, art. 2º — turnos ininterruptos de revezamento, jornada de 6h', NULL, false, NULL),

  -- 12x36: compensação/hora extra por CCT/ACT quando a média mensal passar o limite
  ('jornada_12x36_compensacao',   '2026-12-16', NULL, NULL, 'cct_act', NULL,
     'Decreto 13.173/2026, art. 3º — 12x36 com compensação/hora extra por CCT/ACT acima do limite médio mensal',
     'https://legis.senado.leg.br/norma/44456556/publicacao/44457388', true,
     'Depende de CCT/ACT da empresa; confirmar antes de automatizar a compensação.')
ON CONFLICT (chave, vigencia_inicio) DO NOTHING;

CREATE INDEX IF NOT EXISTS ix_param_jornada_legal_chave
  ON public.erp_param_jornada_legal (chave, vigencia_inicio);

-- RLS: referência legal global = leitura para autenticado (sem dono).
ALTER TABLE public.erp_param_jornada_legal ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS param_jornada_legal_select ON public.erp_param_jornada_legal;
CREATE POLICY param_jornada_legal_select ON public.erp_param_jornada_legal
  FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.erp_param_jornada_legal FROM anon, PUBLIC;
GRANT SELECT ON public.erp_param_jornada_legal TO authenticated;

-- 2) Função de leitura: valor vigente de um parâmetro de jornada na data (o mais recente cuja vigência cobre a data).
CREATE OR REPLACE FUNCTION public.fn_param_jornada_legal(p_chave text, p_data date DEFAULT current_date)
RETURNS TABLE (valor_num numeric, valor_texto text, unidade text, base_legal text, link_oficial text, a_confirmar boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT p.valor_num, p.valor_texto, p.unidade, p.base_legal, p.link_oficial, p.a_confirmar
    FROM public.erp_param_jornada_legal p
   WHERE p.chave = p_chave
     AND p_data >= p.vigencia_inicio
     AND (p.vigencia_fim IS NULL OR p_data <= p.vigencia_fim)
   ORDER BY p.vigencia_inicio DESC
   LIMIT 1;
$fn$;

REVOKE ALL ON FUNCTION public.fn_param_jornada_legal(text, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_param_jornada_legal(text, date) TO authenticated;
