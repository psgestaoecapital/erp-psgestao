-- PAF-NFC-e SC · F3.1 · Intermediadores (Req. X · Teste 3). ADITIVA: tabela erp_paf_intermediador por empresa, com
-- código numérico sequencial de 3 dígitos gerado pelo sistema (001, 002…), tipo (pagamento|transacao), nome, CNPJ,
-- identificador do estabelecimento na plataforma e ativo. NÃO pode excluir um intermediador já usado — só inativa
-- (aqui, nunca há DELETE; a tela só inativa). Funções SD com fn__guarda_empresa + REVOKE anon.

CREATE TABLE IF NOT EXISTS public.erp_paf_intermediador (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  codigo          text NOT NULL,                         -- 3 dígitos, sequencial por empresa (001, 002…)
  tipo            text NOT NULL CHECK (tipo IN ('pagamento','transacao')),
  nome            text NOT NULL,
  cnpj            text,                                  -- 14 dígitos (opcional p/ intermediador sem CNPJ no BR)
  identificador   text,                                  -- identificador do estabelecimento na plataforma
  ativo           boolean NOT NULL DEFAULT true,
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_paf_intermediador_codigo UNIQUE (company_id, codigo),
  CONSTRAINT chk_paf_intermediador_codigo CHECK (codigo ~ '^[0-9]{3}$')
);
ALTER TABLE public.erp_paf_intermediador ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_paf_intermediador FROM PUBLIC, anon;
GRANT SELECT ON public.erp_paf_intermediador TO authenticated;
DROP POLICY IF EXISTS paf_intermediador_rls ON public.erp_paf_intermediador;
CREATE POLICY paf_intermediador_rls ON public.erp_paf_intermediador
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- salvar (insere com código novo sequencial, ou atualiza por id — o código NUNCA muda). Recusa com o motivo.
CREATE OR REPLACE FUNCTION public.fn_paf_intermediador_salvar(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_company uuid; v_id uuid; v_tipo text; v_nome text; v_cnpj text; v_ident text; v_ativo boolean; v_codigo text;
BEGIN
  v_company := NULLIF(p_dados->>'company_id','')::uuid;
  PERFORM public.fn__guarda_empresa(v_company);
  v_id    := NULLIF(p_dados->>'id','')::uuid;
  v_tipo  := lower(COALESCE(p_dados->>'tipo',''));
  v_nome  := btrim(COALESCE(p_dados->>'nome',''));
  v_cnpj  := NULLIF(regexp_replace(COALESCE(p_dados->>'cnpj',''),'[^0-9]','','g'),'');
  v_ident := NULLIF(btrim(COALESCE(p_dados->>'identificador','')),'');
  v_ativo := COALESCE((p_dados->>'ativo')::boolean, true);
  IF v_tipo NOT IN ('pagamento','transacao') THEN
    RETURN jsonb_build_object('ok',false,'erro','Escolha o tipo do intermediador: pagamento ou transação.'); END IF;
  IF v_nome = '' THEN RETURN jsonb_build_object('ok',false,'erro','Informe o nome do intermediador.'); END IF;
  IF v_cnpj IS NOT NULL AND length(v_cnpj) <> 14 THEN
    RETURN jsonb_build_object('ok',false,'erro','O CNPJ do intermediador precisa ter 14 dígitos.'); END IF;
  IF v_id IS NOT NULL THEN
    UPDATE public.erp_paf_intermediador
       SET tipo=v_tipo, nome=v_nome, cnpj=v_cnpj, identificador=v_ident, ativo=v_ativo, atualizado_em=now()
     WHERE id=v_id AND company_id=v_company
     RETURNING codigo INTO v_codigo;
    IF v_codigo IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Intermediador não encontrado nesta empresa.'); END IF;
    RETURN jsonb_build_object('ok',true,'id',v_id,'codigo',v_codigo);
  END IF;
  -- novo: código = próximo sequencial da empresa, 3 dígitos
  v_codigo := lpad((COALESCE((SELECT max(codigo::int) FROM public.erp_paf_intermediador WHERE company_id=v_company),0)+1)::text, 3, '0');
  INSERT INTO public.erp_paf_intermediador(company_id,codigo,tipo,nome,cnpj,identificador,ativo,criado_por)
  VALUES (v_company,v_codigo,v_tipo,v_nome,v_cnpj,v_ident,v_ativo,auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok',true,'id',v_id,'codigo',v_codigo);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_paf_intermediador_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_intermediador_salvar(jsonb) TO authenticated, service_role;

-- inativar (nunca exclui — Req. X: intermediador já usado não pode ser apagado, só inativado).
CREATE OR REPLACE FUNCTION public.fn_paf_intermediador_inativar(p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.erp_paf_intermediador WHERE id=p_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Intermediador não encontrado.'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.erp_paf_intermediador SET ativo=false, atualizado_em=now() WHERE id=p_id;
  RETURN jsonb_build_object('ok',true,'id',p_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_paf_intermediador_inativar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_intermediador_inativar(uuid) TO authenticated, service_role;

-- listar (SD + guarda; a RLS já cobre o SELECT direto, mas a função dá a lista ordenada por código).
CREATE OR REPLACE FUNCTION public.fn_paf_intermediador_listar(p_company_id uuid)
 RETURNS TABLE (id uuid, codigo text, tipo text, nome text, cnpj text, identificador text, ativo boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN QUERY SELECT i.id,i.codigo,i.tipo,i.nome,i.cnpj,i.identificador,i.ativo
  FROM public.erp_paf_intermediador i WHERE i.company_id=p_company_id ORDER BY i.codigo;
END $fn$;
REVOKE ALL ON FUNCTION public.fn_paf_intermediador_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_paf_intermediador_listar(uuid) TO authenticated, service_role;

-- Ajuda "?" (RD-95) dos campos novos.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('fiscal.intermediador.tipo','/dashboard/configuracoes/fiscal','Intermediadores','Tipo do intermediador',
  'Pagamento (adquirente/subadquirente que processa o pagamento, ex.: maquininha, gateway) ou Transação (marketplace/plataforma que intermedia a venda).',
  'Classifica o intermediador para a NFC-e: pagamento entra no grupo de card/credenciadora; transação entra como intermediador da operação (indIntermed).',
  'Pagamento: uma adquirente de cartão. Transação: um marketplace.',
  'Trocar os dois: confira o papel do intermediador na operação.','gestao_empresarial',40,'publicado'),
 ('fiscal.intermediador.nome','/dashboard/configuracoes/fiscal','Intermediadores','Nome do intermediador',
  'O nome da plataforma ou da credenciadora.',
  'Identifica o intermediador na tela e nos registros do PAF (Arquivo I).',
  'Nome da adquirente ou do marketplace.',
  'Deixar em branco: o intermediador não pode ser salvo sem nome.','gestao_empresarial',41,'publicado'),
 ('fiscal.intermediador.cnpj','/dashboard/configuracoes/fiscal','Intermediadores','CNPJ do intermediador',
  'O CNPJ (14 dígitos) do intermediador, quando houver.',
  'Vai para a NFC-e (CNPJ da credenciadora / do intermediador) e para os registros do PAF.',
  '12.345.678/0001-90.',
  'CNPJ com menos de 14 dígitos: confira o número.','gestao_empresarial',42,'publicado'),
 ('fiscal.intermediador.identificador','/dashboard/configuracoes/fiscal','Intermediadores','Identificador na plataforma',
  'O identificador do seu estabelecimento dentro da plataforma do intermediador (idCadIntTran).',
  'A NFC-e informa esse identificador quando a venda passou por um intermediador/marketplace.',
  'O código da sua loja no marketplace.',
  'Confundir com o seu CNPJ: é o id do seu cadastro na plataforma, não o CNPJ.','gestao_empresarial',43,'publicado')
ON CONFLICT (chave) DO NOTHING;
