-- P&M · Importador de pauta v2 · fn_pm_importacao_vinculo_salvar: validar o destino de TODOS os tipos
-- Hoje a função só confere que o destino é da PRÓPRIA empresa quando tipo='cliente'. Para 'responsavel' e
-- 'peca' ela aceita QUALQUER uuid — e os passos "Quem é quem" / "Peças" (resolvedores #7528) passam a gravar
-- justamente esses vínculos. Esta fatia fecha o furo: cada destino_id é validado contra a tabela certa da
-- empresa logada (responsavel → agency_equipe; peca → agency_servico), com aviso de erro honesto (RD por quê).
-- CREATE OR REPLACE (sensível: guarda SECURITY DEFINER). NÃO muda assinatura, retorno nem o UPSERT; só amplia
-- a validação de empresa de cada id recebido (SEGURANÇA: valida empresa, usuário e cada id recebido).

CREATE OR REPLACE FUNCTION public.fn_pm_importacao_vinculo_salvar(p_company_id uuid, p_tipo text, p_texto_origem text, p_destino_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_tipo  text := NULLIF(btrim(lower(p_tipo)), '');
  v_texto text := NULLIF(btrim(p_texto_origem), '');
  v_norm  text;
  v_id    uuid;
  v_ok    boolean;
  v_msg   text;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_tipo IS NULL OR v_tipo NOT IN ('cliente','responsavel','peca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido', 'campo', 'tipo',
      'detalhe', 'o tipo do vínculo deve ser cliente, responsavel ou peca'); END IF;
  IF v_texto IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_obrigatorio', 'campo', 'texto_origem',
      'detalhe', 'informe o texto como veio no sistema anterior'); END IF;

  -- destino, quando dado, tem de ser da PRÓPRIA empresa — validado por tipo
  IF p_destino_id IS NOT NULL THEN
    IF v_tipo = 'cliente' THEN
      v_ok  := EXISTS (SELECT 1 FROM public.agency_clientes a
                        WHERE a.id = p_destino_id AND a.company_id = p_company_id AND a.excluido_em IS NULL);
      v_msg := 'o cliente escolhido não é da sua agência';
    ELSIF v_tipo = 'responsavel' THEN
      v_ok  := EXISTS (SELECT 1 FROM public.agency_equipe e
                        WHERE e.id = p_destino_id AND e.company_id = p_company_id AND e.excluido_em IS NULL);
      v_msg := 'o responsável escolhido não é da equipe da sua agência';
    ELSE -- peca
      v_ok  := EXISTS (SELECT 1 FROM public.agency_servico s
                        WHERE s.id = p_destino_id AND s.company_id = p_company_id AND s.deleted_at IS NULL);
      v_msg := 'a peça escolhida não é do catálogo da sua agência';
    END IF;
    IF NOT v_ok THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'destino_invalido', 'campo', 'destino_id',
        'detalhe', v_msg); END IF;
  END IF;

  v_norm := public.fn_pm_importacao_norm(v_texto);
  INSERT INTO public.pm_importacao_vinculo (company_id, tipo, texto_origem, texto_norm, destino_id, criado_por, atualizado_por)
  VALUES (p_company_id, v_tipo, v_texto, v_norm, p_destino_id, v_uid, v_uid)
  ON CONFLICT (company_id, tipo, texto_norm) DO UPDATE
     SET destino_id = EXCLUDED.destino_id, texto_origem = EXCLUDED.texto_origem,
         atualizado_em = now(), atualizado_por = v_uid
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Guarda da função recriada (SECURITY DEFINER): fecha para anon/PUBLIC, abre só a quem está logado e ao sistema.
REVOKE ALL ON FUNCTION public.fn_pm_importacao_vinculo_salvar(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_vinculo_salvar(uuid, text, text, uuid) TO authenticated, service_role;
