-- EHS · NR-18 (construção) · parâmetros legais com base legal (a0 RD-107)
-- Base legal: NR-18 — Portaria MTE 836/2026 (queda de materiais, andaime multidirecional, retirada de
-- proteção coletiva com análise técnica) e Portaria MTE 203/2026 (cabine climatizada, vigência 11/02/2027).
-- RD-107: cada item é PARÂMETRO com base legal citada (nunca número/regra cravada); valor não confirmado
-- aparece "a confirmar" e NÃO é aplicado até o Eng. Chefe/CEO validar contra a norma. Os itens novos nos
-- modelos de inspeção e na permissão de trabalho entram em fatias seguintes a partir destes parâmetros.
-- Vale para: EHS (hub/construção principalmente; indústria/agro onde houver andaime, proteção coletiva e altura).
-- Aditiva e idempotente: garante a tabela de referência global (onda EHS-L2) e seeda só NR-18.
-- Sem company_id, sem dado de cliente.

-- Garante a tabela de referência global (mesma definição da onda EHS-L2; IF NOT EXISTS => independente da
-- ordem de merge das PRs de legislação EHS).
CREATE TABLE IF NOT EXISTS public.ehs_parametro_legal (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  norma           text NOT NULL,
  base_legal      text NOT NULL,
  grupo           text NOT NULL,
  chave           text NOT NULL,
  condicao        text,
  descricao       text NOT NULL,
  valor           numeric,
  unidade         text,
  confirmado      boolean NOT NULL DEFAULT false,
  vigencia_inicio date,
  observacao      text,
  ativo           boolean NOT NULL DEFAULT true,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ehs_parametro_legal_uq UNIQUE (norma, grupo, chave, condicao)
);

ALTER TABLE public.ehs_parametro_legal ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ehs_parametro_legal_sel ON public.ehs_parametro_legal;
CREATE POLICY ehs_parametro_legal_sel ON public.ehs_parametro_legal
  FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.ehs_parametro_legal FROM anon, public;
GRANT SELECT ON public.ehs_parametro_legal TO authenticated;

-- Seed NR-18: parâmetros "a confirmar" (RD-107) — nada é aplicado/bloqueado até validar.
-- A cabine climatizada tem vigência definida em norma (11/02/2027), registrada em vigencia_inicio;
-- o critério/limite segue "a confirmar" (confirmado=false) até validação.
INSERT INTO public.ehs_parametro_legal
  (norma, base_legal, grupo, chave, condicao, descricao, valor, unidade, confirmado, vigencia_inicio, observacao)
VALUES
  ('NR-18', 'Portaria MTE 836/2026', 'inspecao', 'queda_de_materiais',
   'protecao_coletiva', 'Medidas contra queda de materiais (item do modelo de inspeção e da permissão de trabalho)',
   NULL, NULL, false, DATE '2026-01-01',
   'Item novo da NR-18 (Portaria 836/2026); entra no modelo de inspeção e na permissão de trabalho. A confirmar com o Eng. Chefe/CEO.'),
  ('NR-18', 'Portaria MTE 836/2026', 'inspecao', 'andaime_multidirecional',
   'andaime', 'Requisitos do andaime multidirecional (item do modelo de inspeção)',
   NULL, NULL, false, DATE '2026-01-01',
   'Item novo da NR-18 (Portaria 836/2026). A confirmar antes de aplicar na inspeção.'),
  ('NR-18', 'Portaria MTE 836/2026', 'inspecao', 'retirada_protecao_analise_tecnica',
   'protecao_coletiva', 'Retirada de proteção coletiva exige análise técnica documentada',
   NULL, NULL, false, DATE '2026-01-01',
   'A retirada de proteção coletiva passa a exigir análise técnica (Portaria 836/2026); vira exigência da permissão de trabalho. A confirmar.'),
  ('NR-18', 'Portaria MTE 203/2026', 'conforto_termico', 'cabine_climatizada',
   'equipamento', 'Exigência de cabine climatizada em equipamentos/máquinas',
   NULL, NULL, false, DATE '2027-02-11',
   'Cabine climatizada (Portaria 203/2026) com vigência a partir de 11/02/2027; critério a confirmar com o Eng. Chefe/CEO.')
ON CONFLICT (norma, grupo, chave, condicao) DO NOTHING;

-- Garante a leitura pronta para a tela (mostra "a confirmar" quando o valor ainda não foi validado) — RD-107.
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
