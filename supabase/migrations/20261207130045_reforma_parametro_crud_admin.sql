-- RD-104 (CBS/IBS · EC 132/2023 · LC 214/2025) — camada de escrita guardada da Reforma Tributária por ano.
--
-- ORDEM (CEO 03-04/12, radar legislativo / caixa aud8claudeps #63101384 item 3):
--   "Alíquota 2027 parametrizável em fiscal_reforma_parametro (só existe 2026) + tela para o CEO
--    preencher quando o Senado publicar (até 15/12; sem resolução vale 11,3% TCU em 01/01)."
--   A linha 2027 de referência é a #7696 (dado). Esta fatia entrega o CAMINHO DE ESCRITA GUARDADO
--   (listar/salvar/excluir) que a tela do CEO vai usar — fatia de backend antes da UI, como nas
--   demais entregas fiscais da trilha (#7714/#7715).
--
-- PROVA (RD-38, lido no banco antes desta migration): public.fiscal_reforma_parametro tem RLS ligada,
--   policy frp_read (SELECT a authenticated, USING true — tabela de REFERÊNCIA nacional, sem company_id)
--   e policy frp_write (ALL guardada por is_admin()). Existem só fn_reforma_parametro_ano[_detalhe]
--   (leitura de 1 ano); NÃO há listar/salvar/excluir. is_admin() = users.role IN ('adm','acesso_total').
--
-- SEGURANÇA:
--   * Tabela de referência GLOBAL (alíquotas nacionais por ano) — não tem company_id; o recorte por
--     empresa não se aplica. A escrita é restrita a is_admin() (CEO/acesso_total), igual à policy
--     frp_write já existente. É mudança de POLÍTICA FISCAL com impacto tributário real → a PR leva
--     revisao-eng-chefe e espera MERGE AUTORIZADO / OK de sócio.
--   * Todas SECURITY DEFINER com search_path fixo; validam entrada (ano 2025..2100, cada alíquota
--     0..100). REVOKE de anon e PUBLIC; EXECUTE só a authenticated (a guarda is_admin() barra quem
--     não é admin DENTRO da função — leitura fica liberada, escrita só admin).
--   * Aditiva e idempotente (CREATE OR REPLACE de funções NOVAS; nenhuma DDL de estrutura, nenhuma
--     alteração de dado de cliente, nenhuma linha de alíquota cravada aqui).

-- 1) LISTAR — todos os anos, com a_confirmar derivado da observação (mesma regra do _detalhe).
CREATE OR REPLACE FUNCTION public.fn_reforma_parametro_listar()
 RETURNS TABLE(ano integer, cbs_pct numeric, ibs_uf_pct numeric, ibs_mun_pct numeric,
               observacao text, a_confirmar boolean, updated_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    p.ano, p.cbs_pct, p.ibs_uf_pct, p.ibs_mun_pct, p.observacao,
    (p.observacao ILIKE '%a confirmar%'
       OR p.observacao ILIKE '%estimativa%'
       OR p.observacao ILIKE '%teste%'
       OR p.observacao ILIKE '%provis%')  AS a_confirmar,
    p.updated_at
  FROM public.fiscal_reforma_parametro p
  ORDER BY p.ano DESC;
$function$;

-- 2) SALVAR — upsert por ano, só admin, com validação de faixa.
CREATE OR REPLACE FUNCTION public.fn_reforma_parametro_salvar(
    p_ano integer,
    p_cbs_pct numeric,
    p_ibs_uf_pct numeric,
    p_ibs_mun_pct numeric,
    p_observacao text DEFAULT NULL)
 RETURNS TABLE(ano integer, cbs_pct numeric, ibs_uf_pct numeric, ibs_mun_pct numeric,
               observacao text, updated_at timestamptz)
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Sem permissão: só administrador pode alterar os parâmetros da Reforma Tributária.'
      USING ERRCODE = '42501';
  END IF;
  IF p_ano IS NULL OR p_ano < 2025 OR p_ano > 2100 THEN
    RAISE EXCEPTION 'Informe um ano entre 2025 e 2100 (recebido: %).', p_ano
      USING ERRCODE = '22023';
  END IF;
  IF p_cbs_pct IS NULL OR p_cbs_pct < 0 OR p_cbs_pct > 100
     OR p_ibs_uf_pct IS NULL OR p_ibs_uf_pct < 0 OR p_ibs_uf_pct > 100
     OR p_ibs_mun_pct IS NULL OR p_ibs_mun_pct < 0 OR p_ibs_mun_pct > 100 THEN
    RAISE EXCEPTION 'Cada alíquota (CBS, IBS-UF, IBS-Mun) deve ficar entre 0%% e 100%%.'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  INSERT INTO public.fiscal_reforma_parametro AS p
    (ano, cbs_pct, ibs_uf_pct, ibs_mun_pct, observacao, updated_at)
  VALUES
    (p_ano, p_cbs_pct, p_ibs_uf_pct, p_ibs_mun_pct, NULLIF(btrim(p_observacao), ''), now())
  ON CONFLICT (ano) DO UPDATE SET
    cbs_pct     = EXCLUDED.cbs_pct,
    ibs_uf_pct  = EXCLUDED.ibs_uf_pct,
    ibs_mun_pct = EXCLUDED.ibs_mun_pct,
    observacao  = EXCLUDED.observacao,
    updated_at  = now()
  RETURNING p.ano, p.cbs_pct, p.ibs_uf_pct, p.ibs_mun_pct, p.observacao, p.updated_at;
END;
$function$;

-- 3) EXCLUIR — por ano, só admin.
CREATE OR REPLACE FUNCTION public.fn_reforma_parametro_excluir(p_ano integer)
 RETURNS boolean
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_apagou integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Sem permissão: só administrador pode excluir parâmetros da Reforma Tributária.'
      USING ERRCODE = '42501';
  END IF;
  IF p_ano IS NULL THEN
    RAISE EXCEPTION 'Informe o ano a excluir.' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.fiscal_reforma_parametro WHERE ano = p_ano;
  GET DIAGNOSTICS v_apagou = ROW_COUNT;
  RETURN v_apagou > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_reforma_parametro_listar()                             FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_reforma_parametro_salvar(integer,numeric,numeric,numeric,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_reforma_parametro_excluir(integer)                     FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_reforma_parametro_listar()                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_reforma_parametro_salvar(integer,numeric,numeric,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_reforma_parametro_excluir(integer)                     TO authenticated;
