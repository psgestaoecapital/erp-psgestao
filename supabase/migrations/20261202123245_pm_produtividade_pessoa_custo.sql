-- P&M · Painel 5× (06/07, fatia custo) · custo/hora REAL da folha por pessoa — leitura, aditiva, GATED.
-- Separa o dado SENSÍVEL (custo/salário) da métrica de produtividade (fatia base, fn_pm_produtividade_pessoa):
-- só quem pode ver a FOLHA (fn__pode_ver_folha — socio/owner/rh_industrial/admin, mesma trava da LGPD #6582/#6583)
-- recebe linha; qualquer outro chamador recebe VAZIO (nunca custo/salário). A tela junta por user_id e só mostra a
-- coluna de custo a quem esta função responde.
--   • custo_total — soma do custo das horas apontadas pela pessoa no período (agency_timesheet.custo_total, preenchido
--                   pelo trigger a partir do custo da equipe — sem tocar dado de folha aqui);
--   • custo_hora  — custo_total / horas (custo médio da hora real da pessoa no período).
-- Mesma janela/origem da fatia base (manual/confirmada). SECURITY DEFINER + search_path fixo, STABLE (só leitura).
-- Zero escrita (RD-52/Pdois intactos): função nova, nada alterado.

CREATE OR REPLACE FUNCTION public.fn_pm_produtividade_pessoa_custo(
  p_company_id uuid,
  p_desde      date DEFAULT NULL,
  p_ate        date DEFAULT NULL
)
RETURNS TABLE(
  user_id     uuid,
  custo_total numeric,
  custo_hora  numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ate date := coalesce(p_ate, current_date);
  v_de  date := coalesce(p_desde, (coalesce(p_ate, current_date) - 27));
  v_eu  uuid := auth.uid();
BEGIN
  -- guarda de empresa (service role / rotina: auth.uid() IS NULL pula a checagem, como no padrão PM)
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- TRAVA DE CUSTO (LGPD #6582/#6583): só quem pode ver a folha recebe custo. Caso contrário, nada.
  IF NOT public.fn__pode_ver_folha(p_company_id) THEN
    RETURN;
  END IF;

  IF v_de > v_ate THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT t.user_id,
         round(sum(t.custo_total), 2)                              AS custo_total,
         round(sum(t.custo_total) / nullif(sum(t.horas), 0), 2)    AS custo_hora
    FROM public.agency_timesheet t
   WHERE t.company_id = p_company_id
     AND t.excluido_em IS NULL
     AND t.origem IN ('manual', 'confirmada')
     AND t.data BETWEEN v_de AND v_ate
     AND t.user_id IS NOT NULL
   GROUP BY t.user_id;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_produtividade_pessoa_custo(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_produtividade_pessoa_custo(uuid, date, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_produtividade_pessoa_custo(uuid, date, date) IS
  'P&M Painel 5× (06/07): custo/hora real por pessoa. GATED por fn__pode_ver_folha — quem não pode ver folha recebe VAZIO. Só leitura.';
