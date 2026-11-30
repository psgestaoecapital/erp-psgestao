-- Z2 item 3 (margem completa) — LISTA os títulos a PAGAR do mês corrente SEM vínculo a job (nem a evento),
-- candidatos a "vincular ao job". Habilita o botão "vincular" da tela Margem por Job (#6590): hoje
-- fn_pm_job_margem só devolve a CONTAGEM + SOMA do não-vinculado; esta função devolve a LISTA para o usuário
-- escolher o job de cada título.
--
-- Aditivo (função NOVA, somente leitura). Mesma régua de acesso de fn_pm_job_margem: membro da empresa ou admin
-- (fail-closed). Fronteira P&M↔GE: a P&M LÊ o título da GE para oferecer o vínculo; NÃO escreve em financeiro aqui.
-- LGPD/escopo: só erp_pagar da própria empresa (p_company_id); não expõe custo/hora por pessoa.
-- Mesma definição de "não vinculado" de fn_pm_job_margem (NOT EXISTS em agency_job_custo_vinculo e agency_evento_pagar).
-- Sensível (lê financeiro de cliente) → revisao-eng-chefe. check_fn_guards: REVOKE/GRANT explícitos ao fim.
-- Code: code-desenvolvedor-3.

CREATE OR REPLACE FUNCTION public.fn_pm_custo_nao_vinculado_lista(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_itens   jsonb := '[]'::jsonb;
  v_mes_ini date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_mes_fim date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) + interval '1 month' - interval '1 day')::date;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;

  -- mesma régua de acesso de fn_pm_job_margem: membro da empresa ou admin (fail-closed)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- títulos a pagar do mês corrente sem elo a job (nem a evento) — mesma condição do nao_vinculado_mes de fn_pm_job_margem
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'pagar_id',         p.id,
           'descricao',        p.descricao,
           'fornecedor_nome',  p.fornecedor_nome,
           'numero_documento', p.numero_documento,
           'valor',            round(COALESCE(p.valor, p.valor_pago, 0), 2),
           'data_vencimento',  p.data_vencimento,
           'status',           p.status
         ) ORDER BY COALESCE(p.data_vencimento, p.data_competencia, p.data_emissao), p.id), '[]'::jsonb)
    INTO v_itens
    FROM public.erp_pagar p
   WHERE p.company_id = p_company_id
     AND p.deleted_at IS NULL
     AND COALESCE(p.data_competencia, p.data_vencimento, p.data_emissao) BETWEEN v_mes_ini AND v_mes_fim
     AND NOT EXISTS (SELECT 1 FROM public.agency_job_custo_vinculo v WHERE v.pagar_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.agency_evento_pagar ep WHERE ep.lancamento_id = p.id);

  RETURN jsonb_build_object(
    'ok',         true,
    'company_id', p_company_id,
    'periodo',    jsonb_build_object('ini', v_mes_ini, 'fim', v_mes_fim),
    'itens',      v_itens
  );
END
$function$;

-- ACL explícita (check_fn_guards): espelha a concessão viva das funções fn_pm_*, sem anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_pm_custo_nao_vinculado_lista(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_custo_nao_vinculado_lista(uuid) TO authenticated, service_role;
