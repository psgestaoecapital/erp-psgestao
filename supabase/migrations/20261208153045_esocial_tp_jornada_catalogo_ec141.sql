-- RH / Folha · eSocial · RADAR RD-107 · EC 141/2026 (fim da escala 6x1) · campo tpJornada (S-1.3 NT 08/2026)
-- Norma: EC 141/2026 + NT eSocial S-1.3 nº 08/2026 (24/11/2026) · comunicado eSocial "Fim da escala 6x1".
-- Fonte oficial (transcrita pelo Eng. Chefe na caixa, msg e18cc5a1):
--   https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html
--   Campo tpJornada (grupo horContratual, eventos S-2200 e S-2206), tipo N, tamanho 1-2.
-- Vigência / prazos (RD-107 — par vigencia × prazo_erp distinto):
--   • Produção dos novos valores (13..19): 01/12/2026.
--   • A partir de 16/12/2026 só valem 2, 7, 9, 13, 14, 15, 16, 17, 18, 19 (3, 4, 5, 6 deixam de ser aceitos).
--   • Antes de 01/12/2026, 13..19 não podem ser usados.
--   • Prazo para informar os vínculos no S-2206: 15/01/2027.
--
-- "Regra legal é PARÂMETRO com base legal citada, nunca número cravado no código" (RD-107 item 2).
-- Esta fatia cria o CATÁLOGO NACIONAL do domínio tpJornada (código, descrição, vigência início/fim, base
-- legal) para a camada de cadastro de jornada / UI / eSocial consultar como fonte única. A escolha do código
-- do funcionário é SEMPRE do cliente — esta migration não troca código de ninguém (RD-107: nunca induzir a erro).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.esocial_tp_jornada') = NULL (tabela não existe);
--   * to_regproc('public.fn_esocial_tp_jornada_listar') = NULL (função não existe);
--   * nenhuma tabela public ~* 'esocial' ou 'tp_jornada' (catálogo novo);
--   * is_admin() existe (guarda de escrita padrão das referências nacionais).
--
-- SEGURANÇA:
--   * Tabela de REFERÊNCIA NACIONAL (vale para toda empresa) — SEM company_id.
--     Leitura a authenticated (USING true); ESCRITA só is_admin() (policy *_write).
--   * ENABLE RLS; REVOKE ALL de PUBLIC e anon.
--   * Função de leitura SECURITY DEFINER com search_path fixo; EXECUTE só authenticated/service_role.
--   * ADITIVA e IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, policies DROP/CREATE, função CREATE OR REPLACE
--     NOVA, seed por ON CONFLICT (codigo) DO NOTHING. Nenhuma DDL em objeto existente, nenhum dado de cliente.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Catálogo nacional do domínio tpJornada (eSocial S-1.3) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.esocial_tp_jornada (
  codigo          text PRIMARY KEY CHECK (length(btrim(codigo)) > 0),   -- valor do campo tpJornada (ex.: '2','13')
  descricao       text NOT NULL CHECK (length(btrim(descricao)) > 0),
  vigencia_inicio date,                                                 -- NULL = válido desde sempre
  vigencia_fim    date,                                                 -- NULL = sem data de encerramento
  grupo           text NOT NULL DEFAULT 'horContratual',                -- grupo do leiaute eSocial
  eventos         text NOT NULL DEFAULT 'S-2200, S-2206',               -- eventos que carregam o campo
  observacao      text,
  base_legal      text NOT NULL CHECK (length(btrim(base_legal)) > 0),
  norma_ref       text NOT NULL DEFAULT 'EC 141/2026 + eSocial leiaute S-1.3 / NT 08-2026 / 24-11-2026',
  fonte_url       text,
  producao_em     date,                                                 -- início de produção do valor
  a_confirmar     boolean NOT NULL DEFAULT false,                       -- valor dependente de norma/XSD externo
  ativo           boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.esocial_tp_jornada IS
  'Catálogo nacional do domínio tpJornada do eSocial (leiaute S-1.3, NT 08/2026; grupo horContratual, S-2200/S-2206). Referência global, sem company_id; escrita só admin. EC 141/2026 (fim da escala 6x1): a partir de 16/12/2026 só valem 2,7,9,13..19 (3..6 encerram em 15/12/2026; 13..19 iniciam em 01/12/2026). A escolha do código é do cliente (RD-107: nunca induzir a erro).';

-- ── 2) RLS: leitura nacional a authenticated; escrita só admin ───────────────────────────────────────
ALTER TABLE public.esocial_tp_jornada ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.esocial_tp_jornada FROM PUBLIC, anon;

DROP POLICY IF EXISTS etj_read  ON public.esocial_tp_jornada;
CREATE POLICY etj_read  ON public.esocial_tp_jornada FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS etj_write ON public.esocial_tp_jornada;
CREATE POLICY etj_write ON public.esocial_tp_jornada FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.esocial_tp_jornada TO authenticated;
GRANT ALL    ON public.esocial_tp_jornada TO service_role;

-- ── 3) Leitura: lista o catálogo; quando p_data é informada, marca/filtra o que é válido naquela data ──
--     p_data NULL  → devolve todos os códigos ativos, com vigente_na_data = NULL (sem avaliação de data).
--     p_data <data> → vigente_na_data = true/false conforme vigência_inicio/fim; p_somente_vigentes filtra.
CREATE OR REPLACE FUNCTION public.fn_esocial_tp_jornada_listar(
  p_data             date    DEFAULT NULL,
  p_somente_vigentes boolean DEFAULT false,
  p_incluir_inativas boolean DEFAULT false
)
RETURNS TABLE(codigo text, descricao text, vigencia_inicio date, vigencia_fim date,
              grupo text, eventos text, observacao text, base_legal text, norma_ref text,
              fonte_url text, producao_em date, a_confirmar boolean, ativo boolean,
              vigente_na_data boolean, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT v.codigo, v.descricao, v.vigencia_inicio, v.vigencia_fim,
         v.grupo, v.eventos, v.observacao, v.base_legal, v.norma_ref,
         v.fonte_url, v.producao_em, v.a_confirmar, v.ativo,
         CASE WHEN p_data IS NULL THEN NULL
              ELSE (v.vigencia_inicio IS NULL OR v.vigencia_inicio <= p_data)
               AND (v.vigencia_fim    IS NULL OR v.vigencia_fim    >= p_data)
         END AS vigente_na_data,
         v.updated_at
  FROM public.esocial_tp_jornada v
  WHERE (p_incluir_inativas OR v.ativo)
    AND (NOT p_somente_vigentes OR p_data IS NULL OR (
           (v.vigencia_inicio IS NULL OR v.vigencia_inicio <= p_data)
       AND (v.vigencia_fim    IS NULL OR v.vigencia_fim    >= p_data)))
  ORDER BY (v.codigo ~ '^[0-9]+$') DESC, length(v.codigo), v.codigo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_esocial_tp_jornada_listar(date, boolean, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_esocial_tp_jornada_listar(date, boolean, boolean) TO authenticated, service_role;

-- ── 4) Seed do domínio tpJornada (S-1.3 NT 08/2026; vigências da EC 141/2026) ─────────────────────────
--   Descrições transcritas da fonte oficial. Vigências:
--     2, 7, 9        → sem início/fim (valem antes e depois da EC 141);
--     3, 4, 5, 6     → vigência_fim 2026-12-15 (deixam de ser aceitos em 16/12/2026);
--     13..19         → vigência_inicio 2026-12-01 (produção dos novos valores).
INSERT INTO public.esocial_tp_jornada
  (codigo, descricao, vigencia_inicio, vigencia_fim, observacao, base_legal, fonte_url, producao_em)
VALUES
 ('2','Jornada 12x36 (12 horas de trabalho seguidas por 36 horas ininterruptas de descanso).',
   NULL, NULL, 'Permanece válido após a EC 141/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('3','Horário diário fixo e folga variável.',
   NULL, DATE '2026-12-15', 'Deixa de ser aceito a partir de 16/12/2026 (EC 141/2026) — fim da escala 6x1.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('4','Horário diário fixo e folga fixa no domingo.',
   NULL, DATE '2026-12-15', 'Deixa de ser aceito a partir de 16/12/2026 (EC 141/2026) — fim da escala 6x1.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('5','Horário diário fixo e folga fixa em dia diferente do domingo.',
   NULL, DATE '2026-12-15', 'Deixa de ser aceito a partir de 16/12/2026 (EC 141/2026) — fim da escala 6x1.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('6','Horário diário fixo e folga fixa em outro dia, com folga periódica adicional no domingo.',
   NULL, DATE '2026-12-15', 'Deixa de ser aceito a partir de 16/12/2026 (EC 141/2026) — fim da escala 6x1.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('7','Turno ininterrupto de revezamento.',
   NULL, NULL, 'Permanece válido após a EC 141/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('9','Demais tipos de jornada.',
   NULL, NULL, 'Permanece válido após a EC 141/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', NULL),
 ('13','Um DSR sempre no domingo e outro em dia fixo.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('14','Um DSR sempre no domingo e outro em dia variável.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('15','Dois DSR em dias variáveis, com coincidência periódica com o domingo.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('16','Dois DSR em dias fixos distintos do domingo, com folga extra periódica no domingo.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('17','Dois DSR em dias variáveis, nunca coincidentes com o domingo.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('18','Dois DSR em dias fixos, nunca coincidentes com o domingo.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01'),
 ('19','Regime compensatório diferente de 5x2, previsto em convenção/acordo coletivo ou portaria, com média mínima de duas folgas semanais.',
   DATE '2026-12-01', NULL, 'Novo valor da EC 141/2026; produção a partir de 01/12/2026.',
   'EC 141/2026; eSocial S-1.3 NT 08/2026 (grupo horContratual, S-2200/S-2206).',
   'https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html', DATE '2026-12-01')
ON CONFLICT (codigo) DO NOTHING;
