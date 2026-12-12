-- RBAC EHS · Parte D — categoria sensível 'saude' (sigilo médico, LGPD art. 11)
-- Caixa f0d3f8dd (aprovado CEO 12/12 12:01); proposta erp_contexto_projeto 183525d8.
-- NÚCLEO (RBAC/RLS) · aditiva, idempotente · RLS/REVOKE já estão nas tabelas tocadas.
--
-- PROBLEMA (RD-38, provado em produção com BEGIN…ROLLBACK, 12/12):
--   fn_acesso_categoria_ok devolve TRUE para QUALQUER papel ativo (passo 3:
--   camada 'propriedade' → true; e papel não-propriedade → true). Um dono/sócio
--   (camada 'propriedade') enxerga QUALQUER categoria, inclusive uma futura 'saude'.
--   Prova: um ind_dono temporário na DEMO EHS → fn_acesso_categoria_ok(...,'saude') = true.
--
-- O QUE MUDA:
--   1) 'saude' passa a ser categoria válida em module_catalog.categoria_sensivel e em
--      rbac_nivel_categoria.categoria.
--   2) Só os níveis 'medico' e 'enfermagem' recebem 'saude' em rbac_nivel_categoria —
--      NENHUM outro (owner/admin/adm/socio/acesso_total/diretor… não recebem).
--   3) fn_acesso_categoria_ok ganha uma EXCEÇÃO explícita para 'saude', ANTES de qualquer
--      bypass (equipe PS, propriedade, "qualquer papel → true"): 'saude' é fail-closed e só
--      passa quem for médico/enfermagem — por papel ativo (ehs_medico_trabalho/ehs_enfermagem)
--      OU por nível (rbac_nivel_categoria). Dono/admin/sócio/acesso_total e a equipe PS NÃO
--      furam 'saude' (sigilo médico + LGPD art. 11 — dado pessoal sensível de saúde).
--
-- Sem efeito em tela existente hoje: nenhuma tela está marcada categoria_sensivel='saude'
-- (o M6 clínico ainda não existe). Fundação para a tela/tabela clínica futura.

-- 1) CHECK de module_catalog.categoria_sensivel aceita 'saude'
ALTER TABLE public.module_catalog DROP CONSTRAINT IF EXISTS module_catalog_categoria_sensivel_chk;
ALTER TABLE public.module_catalog ADD CONSTRAINT module_catalog_categoria_sensivel_chk
  CHECK (categoria_sensivel IS NULL OR categoria_sensivel IN ('financeiro','pessoas','custo_margem','saude'));

-- 2) CHECK de rbac_nivel_categoria.categoria aceita 'saude'
ALTER TABLE public.rbac_nivel_categoria DROP CONSTRAINT IF EXISTS rbac_nivel_categoria_categoria_check;
ALTER TABLE public.rbac_nivel_categoria ADD CONSTRAINT rbac_nivel_categoria_categoria_check
  CHECK (categoria IN ('financeiro','pessoas','custo_margem','saude'));

-- 3) SÓ medico e enfermagem recebem 'saude'. Nenhum outro nível.
INSERT INTO public.rbac_nivel_categoria (nivel, categoria) VALUES
  ('medico','saude'),
  ('enfermagem','saude')
ON CONFLICT (nivel, categoria) DO NOTHING;

-- 4) Decisão da categoria com exceção fail-closed para 'saude' (LGPD art. 11).
--    Corpo idêntico ao vivo (20261203000200_acessos_onda1_telas_sensiveis.sql), com o
--    bloco 'saude' inserido logo após o fail-closed por falta de usuário.
CREATE OR REPLACE FUNCTION public.fn_acesso_categoria_ok(p_company_id uuid, p_user_id uuid, p_categoria text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_papel text; v_camada text;
BEGIN
  -- 1) tela não sensível
  IF p_categoria IS NULL THEN RETURN true; END IF;
  -- sem usuário resolvido: sensível é fail-closed (nunca vaza por falta de contexto).
  IF p_user_id IS NULL THEN RETURN false; END IF;

  -- 1.5) EXCEÇÃO LGPD art. 11 — 'saude' (dado pessoal sensível, sigilo médico).
  --      Fail-closed e SEM bypass: nem equipe PS, nem propriedade (dono/sócio), nem
  --      "qualquer papel", nem owner/admin/acesso_total furam. Só passa médico/enfermagem,
  --      por papel ativo na empresa OU por nível (user_companies.role) mapeado a 'saude'.
  IF p_categoria = 'saude' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.user_scope us
      WHERE us.user_id = p_user_id
        AND (p_company_id IS NULL OR us.company_id = p_company_id)
        AND us.ativo = true
        AND us.papel_slug IN ('ehs_medico_trabalho','ehs_enfermagem')
    ) OR EXISTS (
      SELECT 1
      FROM public.user_companies uc
      JOIN public.rbac_nivel_categoria rnc ON rnc.nivel = uc.role AND rnc.categoria = 'saude'
      WHERE uc.user_id = p_user_id
        AND (p_company_id IS NULL OR uc.company_id = p_company_id)
    );
  END IF;

  -- 2) equipe PS (system_role começa com PS_)
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND left(u.system_role, 3) = 'PS_') THEN
    RETURN true;
  END IF;
  -- 3) usuário COM papel ativo na empresa
  IF p_company_id IS NOT NULL THEN
    SELECT us.papel_slug INTO v_papel
    FROM public.user_scope us
    WHERE us.user_id = p_user_id AND us.company_id = p_company_id
      AND us.ativo = true AND us.papel_slug IS NOT NULL AND us.papel_slug <> ''
    LIMIT 1;
    IF v_papel IS NOT NULL THEN
      SELECT rp.camada INTO v_camada FROM public.rbac_papel rp WHERE rp.slug = v_papel;
      IF v_camada = 'propriedade' THEN RETURN true; END IF;  -- dono/sócio: vê tudo (menos 'saude', tratada acima)
      RETURN true;  -- papel não-propriedade: deixa a decisão para o gate de papel que já existe (menu/rota)
    END IF;
  END IF;
  -- 4) SEM papel: true se algum user_companies.role do usuário (naquela empresa) tem a categoria.
  --    CLIENT_OWNER (master) NÃO entra nessa conta — master sem papel depende só do nível.
  RETURN EXISTS (
    SELECT 1
    FROM public.user_companies uc
    JOIN public.rbac_nivel_categoria rnc ON rnc.nivel = uc.role AND rnc.categoria = p_categoria
    WHERE uc.user_id = p_user_id
      AND (p_company_id IS NULL OR uc.company_id = p_company_id)
  );
END $fn$;
REVOKE ALL ON FUNCTION public.fn_acesso_categoria_ok(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_acesso_categoria_ok(uuid, uuid, text) TO authenticated, service_role;
