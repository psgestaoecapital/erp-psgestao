-- EHS · NR-9 Anexo III (calor) · parâmetro legal com base legal (a0 RD-107)
-- Base legal: NR-9 Anexo III — Portaria MTE 105/2026 (ajuste 261/2026). Avaliação de calor com
-- NÍVEL DE AÇÃO separado para trabalhador ACLIMATIZADO e NÃO ACLIMATIZADO e para local mais ameno.
-- RD-107: limite é PARÂMETRO com base legal (nunca número cravado); valor não confirmado aparece
-- "a confirmar" e NÃO é aplicado. Os limites de IBUTG do Anexo III dependem da taxa metabólica (M),
-- então entram aqui como parâmetro estruturado por condição, "a confirmar" até o CEO/Eng. Chefe
-- validar contra a tabela oficial do Anexo III.
-- Atende: req 29ed9c17 ([PS EHS V14 · EHS-L2 · RD-107] M3 NR-9 calor)
-- Vale para: EHS (todas as verticais com exposição a calor — indústria/frigorífico, hub/construção, agro).
-- Aditiva: tabela de referência global nova + seed + view de leitura. Sem company_id, sem dado de cliente.

CREATE TABLE IF NOT EXISTS public.ehs_parametro_legal (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  norma           text NOT NULL,            -- ex.: 'NR-9 Anexo III'
  base_legal      text NOT NULL,            -- ex.: 'Portaria MTE 105/2026 (ajuste 261/2026)'
  grupo           text NOT NULL,            -- ex.: 'calor'
  chave           text NOT NULL,            -- ex.: 'nivel_acao_ibutg'
  condicao        text,                     -- ex.: 'aclimatizado' | 'nao_aclimatizado' | 'local_mais_ameno'
  descricao       text NOT NULL,            -- texto legível para a tela
  valor           numeric,                  -- NULL => a confirmar (RD-107)
  unidade         text,                     -- ex.: '°C IBUTG'
  confirmado      boolean NOT NULL DEFAULT false,
  vigencia_inicio date,
  observacao      text,
  ativo           boolean NOT NULL DEFAULT true,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ehs_parametro_legal_uq UNIQUE (norma, grupo, chave, condicao)
);

COMMENT ON TABLE public.ehs_parametro_legal IS
  'Parâmetros legais de EHS (RD-107): limite/regra por norma com base legal citada. Referência global (sem company_id). valor NULL/confirmado=false => "a confirmar", não aplicado.';
COMMENT ON COLUMN public.ehs_parametro_legal.confirmado IS
  'true só quando o valor foi validado contra a norma; enquanto false a tela mostra "a confirmar" e o valor não é aplicado (RD-107).';

ALTER TABLE public.ehs_parametro_legal ENABLE ROW LEVEL SECURITY;

-- Referência legal pública (mesma para toda empresa, não é dado sensível): leitura para autenticados.
-- Escrita só pela conexão de serviço (migration/painel admin), que ignora RLS.
DROP POLICY IF EXISTS ehs_parametro_legal_sel ON public.ehs_parametro_legal;
CREATE POLICY ehs_parametro_legal_sel ON public.ehs_parametro_legal
  FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.ehs_parametro_legal FROM anon, public;
GRANT SELECT ON public.ehs_parametro_legal TO authenticated;

-- Seed NR-9 Anexo III (calor): três condições, "a confirmar" (RD-107).
INSERT INTO public.ehs_parametro_legal
  (norma, base_legal, grupo, chave, condicao, descricao, valor, unidade, confirmado, vigencia_inicio, observacao)
VALUES
  ('NR-9 Anexo III', 'Portaria MTE 105/2026 (ajuste 261/2026)', 'calor', 'nivel_acao_ibutg',
   'aclimatizado', 'Nível de ação de calor (IBUTG) para trabalhador aclimatizado',
   NULL, '°C IBUTG', false, DATE '2026-01-01',
   'Depende da taxa metabólica (M) conforme tabela do Anexo III; a confirmar com o Eng. Chefe/CEO antes de aplicar.'),
  ('NR-9 Anexo III', 'Portaria MTE 105/2026 (ajuste 261/2026)', 'calor', 'nivel_acao_ibutg',
   'nao_aclimatizado', 'Nível de ação de calor (IBUTG) para trabalhador NÃO aclimatizado',
   NULL, '°C IBUTG', false, DATE '2026-01-01',
   'Limite mais conservador que o aclimatizado; depende da taxa metabólica (M), Anexo III; a confirmar.'),
  ('NR-9 Anexo III', 'Portaria MTE 105/2026 (ajuste 261/2026)', 'calor', 'local_mais_ameno',
   'local_mais_ameno', 'Critério de local mais ameno para descanso/recuperação térmica',
   NULL, '°C IBUTG', false, DATE '2026-01-01',
   'Local mais ameno exigido para recuperação; critério conforme Anexo III; a confirmar.')
ON CONFLICT (norma, grupo, chave, condicao) DO NOTHING;

-- Leitura pronta para a tela M3 (mostra "a confirmar" quando o valor ainda não foi validado).
CREATE OR REPLACE VIEW public.v_ehs_parametro_legal AS
  SELECT id, norma, base_legal, grupo, chave, condicao, descricao, unidade,
         valor, confirmado, vigencia_inicio, observacao,
         CASE WHEN confirmado AND valor IS NOT NULL
              THEN trim(to_char(valor, 'FM999990.00')) || COALESCE(' ' || unidade, '')
              ELSE 'a confirmar'
         END AS valor_exibicao
  FROM public.ehs_parametro_legal
  WHERE ativo;

REVOKE ALL ON public.v_ehs_parametro_legal FROM anon, PUBLIC;
REVOKE ALL ON public.v_ehs_parametro_legal FROM authenticated;
GRANT SELECT ON public.v_ehs_parametro_legal TO authenticated;

COMMENT ON VIEW public.v_ehs_parametro_legal IS
  'Parâmetros legais de EHS ativos com valor pronto para a tela ("a confirmar" quando não validado) — RD-107.';
