-- EHS · NR-35 (trabalho em altura) · treinamento · parâmetro legal com base legal (a0 RD-107)
-- Base legal: NR-35 — Portaria MTE 1.259/2026. Modalidade do treinamento de trabalho em altura
-- como PARÂMETRO (a norma define a modalidade obrigatória); treinamento a distância existente fica
-- "a regularizar" com prazo (1 ano a partir de 16/07/2026); a liberação de trabalho em altura
-- (permissão de trabalho) exige treinamento válido — a regra entra em fatias seguintes.
-- RD-107: a regra/limite é PARÂMETRO com base legal citada (nunca número/texto cravado); valor não
-- confirmado aparece "a confirmar" e NÃO é aplicado até o Eng. Chefe/CEO validar contra a norma.
-- Atende: req d44c271b ([PS EHS V14 · EHS-L2 · RD-107] M8 NR-35 treinamento)
-- Vale para: EHS (todas as verticais com trabalho em altura — hub/construção, indústria, agro, revenda/oficina).
-- Aditiva e idempotente: garante a tabela de referência global (criada pela onda EHS-L2) e seeda só NR-35.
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

-- Referência legal pública (mesma para toda empresa, não é dado sensível): leitura para autenticados;
-- escrita só pela conexão de serviço (migration/painel admin), que ignora RLS.
DROP POLICY IF EXISTS ehs_parametro_legal_sel ON public.ehs_parametro_legal;
CREATE POLICY ehs_parametro_legal_sel ON public.ehs_parametro_legal
  FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.ehs_parametro_legal FROM anon, public;
GRANT SELECT ON public.ehs_parametro_legal TO authenticated;

-- Seed NR-35 (trabalho em altura): parâmetros "a confirmar" (RD-107) — nada é aplicado até validar.
INSERT INTO public.ehs_parametro_legal
  (norma, base_legal, grupo, chave, condicao, descricao, valor, unidade, confirmado, vigencia_inicio, observacao)
VALUES
  ('NR-35', 'Portaria MTE 1.259/2026', 'treinamento', 'modalidade_obrigatoria',
   'trabalho_altura', 'Modalidade obrigatória do treinamento de trabalho em altura',
   NULL, NULL, false, DATE '2026-07-16',
   'A modalidade exigida pela norma entra como parâmetro; a confirmar com o Eng. Chefe/CEO contra a Portaria 1.259/2026 antes de aplicar na tela de treinamentos.'),
  ('NR-35', 'Portaria MTE 1.259/2026', 'treinamento', 'ead_prazo_regularizacao_meses',
   'trabalho_altura', 'Prazo (meses) para regularizar treinamentos realizados a distância (EAD)',
   NULL, 'meses', false, DATE '2026-07-16',
   'Prazo de regularização de 1 ano a partir de 16/07/2026 (a confirmar). Enquanto não validado, nenhum treinamento EAD é bloqueado automaticamente.')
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
