-- P0 FC Pisos (CEO 01/12) · item 2 da auditoria do Eng. Chefe
-- LISTA DE ORÇAMENTISTA/RESPONSÁVEL POLUÍDA com a equipe PS.
--
-- Os seletores de pessoa da empresa (orçamentista na Hub, responsável, Atendimento da
-- P&M) usam fn_usuarios_da_empresa, que lista TODOS os vínculos de user_companies —
-- inclusive a equipe PS (system_role PS_*), que aparece misturada ao pessoal do cliente.
--
-- Em vez de mudar a função comum (usada em muitos lugares: PM, CRM, etc.), esta migration
-- cria a variante "pessoas do cliente": mesma assinatura, mesma guarda de permissão, mas
-- tira quem tem system_role PS_* — EXCETO se a pessoa tiver papel ATIVO (user_scope) nessa
-- empresa (ou seja, trabalha de fato na carteira dela). As telas da Hub e o Atendimento da
-- P&M passam a chamar esta variante (ajuste de tela em PR separado).
--
-- Aditiva: função NOVA, não altera a comum nem nenhum dado.

CREATE OR REPLACE FUNCTION public.fn_pessoas_do_cliente(p_company_id uuid)
 RETURNS TABLE(id uuid, full_name text, email text, role text, is_active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- mesma guarda da fn_usuarios_da_empresa: só quem é da empresa, PS_ADMIN/CVM ou admin.
  IF NOT (
       EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id)
    OR EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.system_role IN ('PS_ADMIN','PS_ADMIN_CVM'))
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Sem permissão para listar usuários desta empresa';
  END IF;

  RETURN QUERY
  SELECT u.id, u.full_name, u.email, u.role, COALESCE(u.is_active, true)
  FROM user_companies uc
  JOIN users u ON u.id = uc.user_id
  WHERE uc.company_id = p_company_id
    -- tira a equipe PS (system_role PS_*), salvo quem tem papel ATIVO nesta empresa.
    AND (
      u.system_role IS NULL
      OR u.system_role NOT LIKE 'PS\_%'
      OR EXISTS (
        SELECT 1 FROM user_scope us
        WHERE us.user_id = u.id AND us.company_id = p_company_id AND us.ativo = true
      )
    )
  ORDER BY u.full_name NULLS LAST, u.email;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pessoas_do_cliente(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pessoas_do_cliente(uuid) TO authenticated, service_role;
