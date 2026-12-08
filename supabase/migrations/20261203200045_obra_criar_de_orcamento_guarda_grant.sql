-- P0 Hub · Propostas (FC Pisos, CEO 01/12 — item 4 da auditoria do Eng. Chefe):
-- o botão "Criar obra" da proposta aprovada sem obra chama fn_obra_criar_de_orcamento
-- no cliente (role authenticated), mas a função tinha EXECUTE só para postgres/service_role
-- → todo clique de usuário real caía em permission denied (42501).
--
-- AJUSTES #7224 (gilberto-revisor): não basta dar GRANT a authenticated. A função é
-- SECURITY DEFINER e NÃO validava a empresa do chamador — faria escrita cross-tenant
-- (criar obra em qualquer empresa passando um orcamento_id). Esta migration:
--  1) adiciona a guarda de empresa (fn__guarda_empresa, mesmo padrão do #7203) logo após
--     carregar o orçamento — recusa 42501 quem não tem acesso à empresa do orçamento;
--  2) REVOKE de anon/public e GRANT EXECUTE a authenticated/service_role.
-- Aditiva: só troca o corpo (CREATE OR REPLACE a partir da definição viva) e os grants.
-- Nenhuma mudança de assinatura, de dado ou de regra de negócio.

CREATE OR REPLACE FUNCTION public.fn_obra_criar_de_orcamento(p_orcamento_id uuid)
 RETURNS projetos_obras
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_orc public.erp_orcamentos%ROWTYPE; v_opp public.erp_crm_oportunidade%ROWTYPE;
  v_cfg public.projetos_modulo_config%ROWTYPE; v_obra public.projetos_obras%ROWTYPE;
  v_num text; v_prefixo text; v_seq integer; v_cc_id uuid;
BEGIN
  SELECT * INTO v_orc FROM public.erp_orcamentos WHERE id = p_orcamento_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orçamento % não encontrado', p_orcamento_id; END IF;
  -- GUARDA DE EMPRESA (AJUSTES #7224): só quem tem acesso à empresa do orçamento cria a obra.
  PERFORM public.fn__guarda_empresa(v_orc.company_id);
  IF NOT EXISTS (SELECT 1 FROM public.fn_get_tenant_modules_active(v_orc.company_id) m WHERE m.module_id = 'hub_obras') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_obra FROM public.projetos_obras WHERE orcamento_id = p_orcamento_id;
  IF FOUND THEN RETURN v_obra; END IF;   -- idempotente: não recopia itens
  SELECT * INTO v_opp FROM public.erp_crm_oportunidade WHERE orcamento_id = p_orcamento_id LIMIT 1;
  SELECT * INTO v_cfg FROM public.projetos_modulo_config WHERE company_id = v_orc.company_id;
  v_prefixo := COALESCE(NULLIF(v_cfg.prefixo_obra,''), 'OBRA');
  v_seq := COALESCE(v_cfg.contador_obra, 0) + 1;
  v_num := v_prefixo || '-' || to_char(now(),'YYYY') || '-' || lpad(v_seq::text, 4, '0');
  UPDATE public.projetos_modulo_config SET contador_obra = v_seq, updated_at = now() WHERE company_id = v_orc.company_id;
  INSERT INTO public.projetos_obras (
    company_id, numero, orcamento_id, oportunidade_id, nome, cliente_id, cliente_nome,
    endereco, cidade, bairro, status, responsavel_id, responsavel_nome, valor_previsto, data_inicio, created_by
  ) VALUES (
    v_orc.company_id, v_num, v_orc.id, v_opp.id,
    COALESCE(NULLIF(v_opp.titulo,''), v_orc.cliente_nome, 'Obra ' || v_num),
    v_orc.cliente_id, v_orc.cliente_nome, v_opp.obra_endereco, v_opp.obra_cidade, v_opp.obra_bairro,
    'em_andamento', v_opp.responsavel_id, v_opp.responsavel_nome, COALESCE(v_orc.total, 0), CURRENT_DATE, auth.uid()
  ) RETURNING * INTO v_obra;

  -- D4 · centro de custo da obra (cria se não houver um com o mesmo código); usuário pode trocar depois (tela)
  SELECT id INTO v_cc_id FROM public.erp_centros_custo
   WHERE company_id = v_orc.company_id AND codigo = v_obra.numero;
  IF v_cc_id IS NULL THEN
    INSERT INTO public.erp_centros_custo (company_id, nome, codigo, responsavel, ativo)
    VALUES (v_orc.company_id, v_obra.numero || ' · ' || COALESCE(v_obra.nome, v_obra.cliente_nome, 'Obra'),
            v_obra.numero, v_obra.responsavel_nome, true)
    RETURNING id INTO v_cc_id;
  END IF;
  UPDATE public.projetos_obras SET centro_custo_id = v_cc_id WHERE id = v_obra.id;

  -- ESCOPO CONGELADO · copia os itens do orçamento (só na criação — a idempotência acima protege)
  IF NOT EXISTS (SELECT 1 FROM public.projetos_obra_item WHERE obra_id = v_obra.id) THEN
    INSERT INTO public.projetos_obra_item (
      company_id, obra_id, orcamento_item_id, servico_id, ordem,
      descricao, unidade, quantidade_contratada, preco_unitario,
      custo_unitario_previsto, bdi_percentual, observacoes)
    SELECT i.company_id, v_obra.id, i.id, i.servico_id,
      COALESCE(i.ordem, (row_number() OVER (ORDER BY i.ordem NULLS LAST, i.created_at))::int),
      COALESCE(NULLIF(btrim(i.servico_descricao),''), NULLIF(btrim(i.produto_nome),''), NULLIF(btrim(i.produto_descricao),''), 'Item'),
      COALESCE(NULLIF(btrim(i.unidade),''), 'un'),
      COALESCE(i.quantidade, 0), COALESCE(i.preco_unitario, 0), COALESCE(i.preco_custo, 0),
      i.bdi_percentual, i.observacoes
    FROM public.erp_orcamentos_itens i WHERE i.orcamento_id = p_orcamento_id AND i.excluido_em IS NULL;
  END IF;

  -- marca o congelamento nas duas pontas + valor_previsto = soma do escopo congelado
  UPDATE public.erp_orcamentos SET escopo_congelado_em = COALESCE(escopo_congelado_em, now()) WHERE id = p_orcamento_id;
  UPDATE public.projetos_obras
     SET escopo_congelado_em = now(),
         valor_previsto = COALESCE((SELECT SUM(valor_contratado) FROM public.projetos_obra_item WHERE obra_id = v_obra.id AND excluido_em IS NULL), valor_previsto)
   WHERE id = v_obra.id;

  SELECT * INTO v_obra FROM public.projetos_obras WHERE id = v_obra.id;  -- reflete centro/escopo/valor no retorno
  RETURN v_obra;
END $function$;

REVOKE ALL ON FUNCTION public.fn_obra_criar_de_orcamento(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_obra_criar_de_orcamento(uuid) TO authenticated, service_role;
