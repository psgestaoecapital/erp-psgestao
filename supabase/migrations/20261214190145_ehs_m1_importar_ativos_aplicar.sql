-- EHS · M1 Estrutura e cadastros · req 17961e43 (importar a relação de ativos) — fatia 2 (gravação)
-- Depois da prévia (fn_ehs_importar_ativos_previa, fatia 1), esta RPC GRAVA a importação da relação de
-- trabalhadores ativos: cria os "novos" (CPF ainda não cadastrado) e completa/corrige os "a atualizar"
-- (função, CBO, cargo, setor que vierem preenchidos e diferentes, e reativa quem estava inativo). Ignora
-- "já cadastrado", "CPF inválido" e "duplicado no arquivo". Casa por CPF (só dígitos). Mesma classificação
-- da prévia, para a gravação bater com o que a tela mostrou. Não altera a ESTRUTURA de compliance_funcionarios
-- (núcleo = Dev 3); aqui só grava dados, com guarda de empresa. Aditiva e idempotente (CREATE OR REPLACE).
-- RD-38: a classificação (novo/atualiza/ja_existe/cpf_invalido/duplicado) foi provada na prévia na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b, 5 linhas de teste). A gravação é reauditada na DEMO pós-merge.

CREATE OR REPLACE FUNCTION public.fn_ehs_importar_ativos_aplicar(
  p_company_id uuid,
  p_linhas jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_res jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_linhas IS NULL OR jsonb_typeof(p_linhas) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'linhas_invalidas');
  END IF;

  WITH bruto AS (
    SELECT (ord)::int AS linha,
           NULLIF(btrim(el->>'nome'), '')      AS nome,
           NULLIF(btrim(el->>'cargo'), '')     AS cargo,
           NULLIF(btrim(el->>'funcao'), '')    AS funcao,
           NULLIF(btrim(el->>'cbo'), '')       AS cbo,
           NULLIF(btrim(el->>'setor'), '')     AS setor,
           NULLIF(btrim(el->>'matricula'), '') AS matricula,
           regexp_replace(COALESCE(el->>'cpf', ''), '\D', '', 'g') AS cpf
    FROM jsonb_array_elements(p_linhas) WITH ORDINALITY AS t(el, ord)
  ),
  marcada AS (
    SELECT b.*,
           (length(b.cpf) = 11) AS cpf_ok,
           ROW_NUMBER() OVER (PARTITION BY b.cpf ORDER BY b.linha) AS ocorr,
           f.id AS existente_id, f.funcao AS ex_funcao, f.cbo AS ex_cbo,
           f.cargo AS ex_cargo, f.setor AS ex_setor, f.ativo AS ex_ativo
    FROM bruto b
    LEFT JOIN compliance_funcionarios f
      ON f.company_id = p_company_id
     AND length(b.cpf) = 11
     AND regexp_replace(COALESCE(f.cpf, ''), '\D', '', 'g') = b.cpf
  ),
  classificada AS (
    SELECT m.*,
      CASE
        WHEN NOT m.cpf_ok THEN 'cpf_invalido'
        WHEN m.ocorr > 1 THEN 'duplicado_arquivo'
        WHEN m.existente_id IS NULL THEN 'novo'
        WHEN (m.funcao IS NOT NULL AND m.funcao IS DISTINCT FROM m.ex_funcao)
          OR (m.cbo    IS NOT NULL AND m.cbo    IS DISTINCT FROM m.ex_cbo)
          OR (m.cargo  IS NOT NULL AND m.cargo  IS DISTINCT FROM m.ex_cargo)
          OR (m.setor  IS NOT NULL AND m.setor  IS DISTINCT FROM m.ex_setor)
          OR (m.ex_ativo IS FALSE)
          THEN 'atualiza'
        ELSE 'ja_existe'
      END AS acao
    FROM marcada m
  ),
  ins AS (
    INSERT INTO compliance_funcionarios
      (company_id, nome_completo, cpf, funcao, cbo, cargo, setor, matricula, ativo, vinculo_tipo)
    SELECT p_company_id, nome, cpf, funcao, cbo, cargo, setor, matricula, true, 'direto'
    FROM classificada
    WHERE acao = 'novo' AND nome IS NOT NULL
    RETURNING 1
  ),
  upd AS (
    UPDATE compliance_funcionarios f SET
      funcao     = COALESCE(c.funcao, f.funcao),
      cbo        = COALESCE(c.cbo, f.cbo),
      cargo      = COALESCE(c.cargo, f.cargo),
      setor      = COALESCE(c.setor, f.setor),
      matricula  = COALESCE(c.matricula, f.matricula),
      ativo      = true,
      updated_at = now()
    FROM classificada c
    WHERE c.acao = 'atualiza' AND f.id = c.existente_id
    RETURNING 1
  )
  SELECT jsonb_build_object(
    'ok', true,
    'criados',            (SELECT count(*) FROM ins),
    'atualizados',        (SELECT count(*) FROM upd),
    'ignorados_sem_nome', (SELECT count(*) FROM classificada WHERE acao = 'novo' AND nome IS NULL),
    'ja_existe',          (SELECT count(*) FROM classificada WHERE acao = 'ja_existe'),
    'pendencias',         (SELECT count(*) FROM classificada WHERE acao IN ('cpf_invalido', 'duplicado_arquivo'))
  ) INTO v_res;

  RETURN v_res;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_ehs_importar_ativos_aplicar(uuid, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_ehs_importar_ativos_aplicar(uuid, jsonb) TO authenticated;

-- RD-38: prova no próprio deploy (a RPC de gravação existe)
DO $$
DECLARE v_fn int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'fn_ehs_importar_ativos_aplicar';
  IF v_fn < 1 THEN RAISE EXCEPTION 'RD-38: RPC fn_ehs_importar_ativos_aplicar nao criada'; END IF;
  RAISE NOTICE 'RD-38 OK: RPC de gravacao da importacao de ativos criada';
END $$;
