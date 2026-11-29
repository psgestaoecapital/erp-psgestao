-- Nome de exibição dos Codes na aba "Codes" da Central de Desenvolvimento (CEO 29/11).
-- Aditiva: coluna nova em erp_agente_papel (tabela interna de operação, sem dado de cliente).
-- Fonte da verdade do nome amigável (Dev 1..6, Revisor, Esteira) que a aba Codes mostra no lugar do identificador.
-- Leitura exposta ao painel por RPC guardada (fn_dev_painel_pode_ver), nunca por SELECT direto (sem grant a authenticated).

-- 1) Coluna aditiva (idempotente).
ALTER TABLE public.erp_agente_papel
  ADD COLUMN IF NOT EXISTS nome_exibicao text;

COMMENT ON COLUMN public.erp_agente_papel.nome_exibicao IS
  'Nome amigável do Code na aba Codes da Central (ex.: Dev 1). CEO 29/11/2026. NULL = usa o identificador.';

-- 2) Semeia os 8 nomes decididos pelo CEO em 29/11 (idempotente: só preenche quem existe).
UPDATE public.erp_agente_papel AS ap
SET nome_exibicao = v.nome, atualizado_em = now()
FROM (VALUES
  ('desenvolvedor_4_g',    'Dev 1'),
  ('auditor_pdca_1',       'Dev 2'),
  ('code-desenvolvedor-3', 'Dev 3'),
  ('auditor_pdca_2',       'Dev 4'),
  ('desenvolvedor_5_g',    'Dev 5'),
  ('aud8claudeps',         'Dev 6'),
  ('gilberto-revisor',     'Revisor'),
  ('gilberto-esteira',     'Esteira')
) AS v(agente, nome)
WHERE ap.agente = v.agente
  AND ap.nome_exibicao IS DISTINCT FROM v.nome;

-- 3) RPC guardada: devolve agente -> nome_exibicao só para quem pode ver o painel (equipe PS).
--    Fora da equipe (ou sem nome) -> conjunto vazio; a aba cai no identificador.
CREATE OR REPLACE FUNCTION public.fn_codes_nomes()
RETURNS TABLE(agente text, nome_exibicao text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT ap.agente, ap.nome_exibicao
  FROM public.erp_agente_papel ap
  WHERE public.fn_dev_painel_pode_ver()
    AND ap.nome_exibicao IS NOT NULL;
$$;

COMMENT ON FUNCTION public.fn_codes_nomes() IS
  'Nomes amigáveis dos Codes (aba Codes). Guardada por fn_dev_painel_pode_ver; sem dado de cliente. CEO 29/11/2026.';

REVOKE ALL ON FUNCTION public.fn_codes_nomes() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_codes_nomes() TO authenticated;
