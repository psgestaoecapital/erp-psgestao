-- Jordana · Oficina/Mecânica — conserta a fn_os_mecanico_adicionar (card "Mecânico que atendeu" da ficha da OS,
-- src/components/comum/OSMecanicosCard.tsx) e dá a ela o papel como parâmetro, para a tela do Pátio indicar
-- mecânico e auxiliar. NÃO é fiscal nem financeiro. Função COMPARTILHADA (usada pela ficha da OS) — avisado na PR.
--
-- Causa-raiz (RD-38, provada no banco): a constraint erp_os_mecanico_papel_check só aceita papel IN
-- ('responsavel','auxiliar') (hoje 420 responsável + 47 auxiliar = 467 vínculos). A fn_os_mecanico_adicionar
-- inseria papel='mecanico' → VIOLA a constraint: a função está quebrada e o "Incluir" da ficha erra sempre.
-- (As irmãs fn_os_designar_responsavel e fn_os_add_auxiliar já gravam papel válido — são o caminho do Pátio.)
--
-- Conserto: recebe p_papel com padrão 'responsavel' (compatível com a chamada atual de 2 args) e grava um papel
-- VÁLIDO; papel inválido é recusado com mensagem; mantém a dedup por nome normalizado (não duplica o mesmo nome
-- ativo). Guarda de empresa inline (get_user_company_ids/is_admin) idêntica às irmãs — devolve {ok:false,erro} em
-- vez de levantar, que é o contrato que o front espera. REVOKE anon + GRANT authenticated/service_role.
--
-- A troca de assinatura (2 → 3 args) usa DROP + CREATE do MESMO nome no mesmo arquivo (redefinível por
-- _migration-segura-lib): some a versão de 2 args quebrada e fica só a de 3 args; a chamada de 2 args resolve
-- pela DEFAULT, sem ambiguidade de sobrecarga. Nada no banco depende da versão de 2 args (conferido em pg_depend).

DROP FUNCTION IF EXISTS public.fn_os_mecanico_adicionar(uuid, text);

CREATE OR REPLACE FUNCTION public.fn_os_mecanico_adicionar(p_os_id uuid, p_nome text, p_papel text DEFAULT 'responsavel')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE v_os erp_os; v_nome text; v_papel text; v_uid uuid := auth.uid();
BEGIN
  v_papel := lower(btrim(coalesce(p_papel, 'responsavel')));
  IF v_papel NOT IN ('responsavel', 'auxiliar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Papel inválido. Use responsável ou auxiliar.');
  END IF;
  -- guarda de empresa (mesmo conferidor das funções irmãs; devolve erro, não levanta)
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL OR NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta OS');
  END IF;
  v_nome := initcap(btrim(coalesce(p_nome, '')));
  IF v_nome = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o nome do mecânico.'); END IF;
  IF v_nome ILIKE '%@%' THEN RETURN jsonb_build_object('ok', false, 'erro', 'Use o nome do mecânico, não e-mail/login.'); END IF;
  -- já indicado (ativo)? dedup por nome normalizado — não duplica o mesmo nome
  IF EXISTS (SELECT 1 FROM erp_os_mecanico m WHERE m.os_id = p_os_id AND m.ativo
             AND public.fn_texto_busca_norm(m.mecanico_nome) = public.fn_texto_busca_norm(v_nome)) THEN
    RETURN jsonb_build_object('ok', true, 'nome', v_nome, 'papel', v_papel, 'ja_indicado', true);
  END IF;
  INSERT INTO erp_os_mecanico (company_id, os_id, mecanico_nome, papel, criado_por)
    VALUES (v_os.company_id, p_os_id, v_nome, v_papel, v_uid);
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (v_os.company_id, v_uid, 'erp_os', v_os.numero, 'INCLUIU_MECANICO',
            jsonb_build_object('mecanico', v_nome, 'papel', v_papel));
  RETURN jsonb_build_object('ok', true, 'nome', v_nome, 'papel', v_papel);
END $fn$;

REVOKE ALL ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_os_mecanico_adicionar(uuid, text, text) TO service_role;
