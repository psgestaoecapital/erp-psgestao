-- Produtividade · Famílias de códigos do ATAK + correção da fonte desossa_rendimento (Frioeste PR1, CEO 02/12).
-- Um corte pode sair com vários códigos no ATAK (47 COXÃO MOLE RESF CXG + 79 COXÃO MOLE CONG CXG). Esta migration
-- (ADITIVA) cria a família de códigos por produto e corrige a contagem do card de desossa (documentos, não fotos).
--   - prod_produto_codigo_externo: colunas que fn_prod_codigos_externos já espera (produto_id, codigo) + descricao/ativo/criado_por;
--   - RPCs salvar/remover/listar/sugerir-familias (SD + fn_prod_assert_planta + REVOKE anon);
--   - fn_prod_codigos_externos passa a respeitar ativo (código removido deixa de contar);
--   - fn_bi_temas_industrial: o card "Desossa · RPS" conta DOCUMENTOS (chave_fato), não fotos acumuladas (linhas infladas ~9x).
-- Núcleo de produção/BI → revisão do Eng. Chefe. Só leitura de dado de cliente.

-- 1) Tabela da família de códigos do ATAK por produto
CREATE TABLE IF NOT EXISTS public.prod_produto_codigo_externo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  produto_id    uuid NOT NULL REFERENCES public.prod_produto(id) ON DELETE CASCADE,
  codigo        text NOT NULL,
  descricao     text,
  ativo         boolean NOT NULL DEFAULT true,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_prod_cod_ext UNIQUE (company_id, codigo)   -- o mesmo código não fica em dois produtos
);
ALTER TABLE public.prod_produto_codigo_externo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_produto_codigo_externo FROM PUBLIC, anon;
GRANT SELECT ON public.prod_produto_codigo_externo TO authenticated;
DROP POLICY IF EXISTS prod_cod_ext_rls ON public.prod_produto_codigo_externo;
CREATE POLICY prod_cod_ext_rls ON public.prod_produto_codigo_externo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
CREATE INDEX IF NOT EXISTS ix_prod_cod_ext_produto ON public.prod_produto_codigo_externo (produto_id) WHERE ativo;

-- 2) Salvar (adiciona/move/reativa) um código para um produto. Recusa dizendo qual produto já usa o código.
CREATE OR REPLACE FUNCTION public.fn_prod_codigo_externo_salvar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_codigo text, p_descricao text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_cod text := btrim(COALESCE(p_codigo,'')); v_desc text := NULLIF(btrim(COALESCE(p_descricao,'')),''); v_id uuid; v_conf text;
        v_prim_id uuid; v_prim_conf text;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM prod_produto pp WHERE pp.id=p_produto_id AND pp.company_id=p_company_id AND pp.plant_id=p_plant_id) THEN
    RETURN jsonb_build_object('ok',false,'erro','Produto não encontrado nesta planta.'); END IF;
  IF v_cod = '' THEN RETURN jsonb_build_object('ok',false,'erro','Informe o código do ATAK.'); END IF;
  -- O código já é o código PRINCIPAL (chave_externa) de algum produto? Se for do próprio produto, já conta (não grava
  -- de novo — senão o par (produto,código) apareceria em dobro no mix). Se for de OUTRO produto, recusa.
  SELECT pp.id, pp.codigo||' · '||pp.nome INTO v_prim_id, v_prim_conf FROM prod_produto pp
    WHERE pp.company_id=p_company_id AND pp.plant_id=p_plant_id AND btrim(pp.chave_externa)=v_cod LIMIT 1;
  IF v_prim_id = p_produto_id THEN
    RETURN jsonb_build_object('ok',true,'ja_conta',true,'codigo',v_cod,'motivo','O código '||v_cod||' já é o principal deste produto — já conta.'); END IF;
  IF v_prim_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','O código '||v_cod||' é o código principal do produto '||v_prim_conf||'.'); END IF;
  SELECT pp.codigo||' · '||pp.nome INTO v_conf FROM prod_produto_codigo_externo ce JOIN prod_produto pp ON pp.id=ce.produto_id
    WHERE ce.company_id=p_company_id AND btrim(ce.codigo)=v_cod AND ce.ativo AND ce.produto_id<>p_produto_id LIMIT 1;
  IF v_conf IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','O código '||v_cod||' já conta para o produto '||v_conf||'. Remova-o de lá antes de usar aqui.'); END IF;
  UPDATE prod_produto_codigo_externo SET produto_id=p_produto_id, descricao=COALESCE(v_desc,descricao), ativo=true, atualizado_em=now()
    WHERE company_id=p_company_id AND btrim(codigo)=v_cod RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    INSERT INTO prod_produto_codigo_externo (company_id, produto_id, codigo, descricao, ativo, criado_por)
    VALUES (p_company_id, p_produto_id, v_cod, v_desc, true, auth.uid()) RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok',true,'id',v_id,'codigo',v_cod);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_codigo_externo_salvar(uuid,uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_codigo_externo_salvar(uuid,uuid,uuid,text,text) TO authenticated, service_role;

-- 3) Remover um código (soft: ativo=false; o histórico fica).
CREATE OR REPLACE FUNCTION public.fn_prod_codigo_externo_remover(p_company_id uuid, p_plant_id uuid, p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_ok boolean;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  UPDATE prod_produto_codigo_externo ce SET ativo=false, atualizado_em=now()
    WHERE ce.id=p_id AND ce.company_id=p_company_id
      AND EXISTS (SELECT 1 FROM prod_produto pp WHERE pp.id=ce.produto_id AND pp.plant_id=p_plant_id)
    RETURNING true INTO v_ok;
  IF NOT COALESCE(v_ok,false) THEN RETURN jsonb_build_object('ok',false,'erro','Código não encontrado.'); END IF;
  RETURN jsonb_build_object('ok',true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_codigo_externo_remover(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_codigo_externo_remover(uuid,uuid,uuid) TO authenticated, service_role;

-- 4) Listar os códigos (família) ativos de um produto, mais o código primário (chave_externa) do próprio produto.
CREATE OR REPLACE FUNCTION public.fn_prod_produto_codigos_listar(p_company_id uuid, p_plant_id uuid, p_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_primario text;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT NULLIF(btrim(chave_externa),'') INTO v_primario FROM prod_produto WHERE id=p_produto_id AND company_id=p_company_id AND plant_id=p_plant_id;
  RETURN jsonb_build_object('ok',true,'primario',v_primario,
    'codigos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',ce.id,'codigo',ce.codigo,'descricao',ce.descricao) ORDER BY ce.codigo)
                 FROM prod_produto_codigo_externo ce WHERE ce.produto_id=p_produto_id AND ce.company_id=p_company_id AND ce.ativo), '[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_produto_codigos_listar(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_produto_codigos_listar(uuid,uuid,uuid) TO authenticated, service_role;

-- 5) Sugerir famílias pelo nome: agrupa os produtos do ATAK cuja descrição só difere por RESF/CONG/CX/CXG…
--    Nada é gravado — devolve os grupos com 2+ códigos para o usuário confirmar na tela.
CREATE OR REPLACE FUNCTION public.fn_prod_familias_sugerir(p_company_id uuid, p_plant_id uuid, p_dominio text DEFAULT 'producao_frigorifico')
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_corte text := (current_date - 180)::text; v_out jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  WITH base AS (
    SELECT DISTINCT raw->>'COD_PRODUTO' AS codigo, btrim(raw->>'DESC_PRODUTO_EST') AS descricao
      FROM ind_atak_fato
     WHERE company_id=p_company_id AND dominio=p_dominio
       AND COALESCE(raw->>'DESC_PRODUTO_EST','')<>'' AND COALESCE(raw->>'COD_PRODUTO','')<>''
       AND raw->>'DATA_ESTOQUE' >= v_corte),
  norm AS (
    SELECT codigo, descricao,
      btrim(regexp_replace(regexp_replace(upper(descricao),
        '\y(RESFR?|RESFRIADA?O?|CONG|CONGEL|CONGELADA?O?|CX|CXG|CXP|CAIXA|KG|UN|PC|PCT|VAC|VACUO|V[AÁ]CUO)\y','','g'),
        '\s{2,}',' ','g')) AS nome_familia
      FROM base),
  -- códigos que JÁ contam nesta planta: principal (chave_externa) de qualquer produto ∪ família ativa.
  ja AS (
    SELECT btrim(chave_externa) AS c FROM prod_produto
      WHERE company_id=p_company_id AND plant_id=p_plant_id AND btrim(COALESCE(chave_externa,'')) <> ''
    UNION
    SELECT btrim(ce.codigo) FROM prod_produto_codigo_externo ce JOIN prod_produto pp ON pp.id=ce.produto_id
      WHERE pp.company_id=p_company_id AND pp.plant_id=p_plant_id AND ce.ativo)
  SELECT COALESCE(jsonb_agg(g ORDER BY g->>'nome_familia'), '[]'::jsonb) INTO v_out FROM (
    SELECT jsonb_build_object('nome_familia', nome_familia,
             'codigos', jsonb_agg(jsonb_build_object('codigo',codigo,'descricao',descricao,
                          'ja_conta', EXISTS (SELECT 1 FROM ja WHERE ja.c = btrim(codigo))) ORDER BY codigo)) g
      FROM norm WHERE nome_familia <> ''
     GROUP BY nome_familia HAVING count(DISTINCT codigo) >= 2) q;
  RETURN jsonb_build_object('ok',true,'familias',v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_familias_sugerir(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_familias_sugerir(uuid,uuid,text) TO authenticated, service_role;

-- 6) fn_prod_codigos_externos: chave_externa (principal) + família ativa, num ÚNICO SELECT com UNION (DISTINCT).
--    O UNION remove o par (produto, código) repetido quando o código da família é IGUAL ao chave_externa do PRÓPRIO
--    produto (ex.: 47 principal + família {47,79}) — senão o mix juntava por código e DOBRAVA o kg do 47 (#7371).
--    Respeita ativo: código removido (ativo=false) deixa de contar.
CREATE OR REPLACE FUNCTION public.fn_prod_codigos_externos(p_company_id uuid, p_plant_id uuid)
 RETURNS TABLE(produto_id uuid, codigo text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  RETURN QUERY
    SELECT pp.id, btrim(pp.chave_externa)
      FROM public.prod_produto pp
     WHERE pp.company_id = p_company_id AND pp.plant_id = p_plant_id
       AND pp.chave_externa IS NOT NULL AND btrim(pp.chave_externa) <> ''
    UNION
    SELECT ce.produto_id, btrim(ce.codigo)
      FROM public.prod_produto_codigo_externo ce
      JOIN public.prod_produto pp ON pp.id = ce.produto_id
     WHERE pp.company_id = p_company_id AND pp.plant_id = p_plant_id
       AND COALESCE(ce.ativo, true) AND ce.codigo IS NOT NULL AND btrim(ce.codigo) <> '';
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_codigos_externos(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_codigos_externos(uuid,uuid) TO authenticated, service_role;

-- 7) Card "Desossa · RPS" do Hub: contar DOCUMENTOS (chave_fato distinta), não fotos acumuladas (linhas infladas ~9x).
CREATE OR REPLACE FUNCTION public.fn_bi_temas_industrial(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
declare
  v_acesso boolean := (p_company_id in (select get_user_company_ids()) or is_admin());
  v_emb bigint := 0; v_est bigint := 0; v_emb_td boolean := false; v_est_td boolean := false;
  v_fin bigint := 0; v_fin_td boolean := false;
  v_ponto int := 0; v_venda int := 0; v_abate_cab numeric := 0; v_prod int := 0;
  v_atak jsonb := '{}'::jsonb;
  v_manut int := 0; v_logist_td boolean := false; v_desossa_docs int := 0;
  v_emb_fmt text; v_est_fmt text; v_pt_fmt text; v_vd_fmt text; v_ab_fmt text; v_fin_fmt text; v_des_fmt text;
  v_out jsonb;
begin
  if v_acesso then
    select coalesce(max(linhas) filter (where dominio='embalagem'),0),
           coalesce(max(linhas) filter (where dominio='estoque'),0),
           coalesce(bool_or(dominio='embalagem' and tem_dado), false),
           coalesce(bool_or(dominio='estoque' and tem_dado), false),
           coalesce(sum(linhas) filter (where dominio in ('financeiro_pagar','financeiro_receber')),0),
           coalesce(bool_or(dominio in ('financeiro_pagar','financeiro_receber') and tem_dado), false)
      into v_emb, v_est, v_emb_td, v_est_td, v_fin, v_fin_td
      from ind_atak_dominio_resumo where company_id = p_company_id;
    select coalesce(jsonb_object_agg(dominio, jsonb_build_object('td', tem_dado, 'n', linhas, 'ate', ultimo_import)), '{}'::jsonb)
      into v_atak from ind_atak_dominio_resumo where company_id = p_company_id;
    select count(*) into v_ponto from ind_ponto_dia where company_id = p_company_id;
    select count(distinct nota) into v_venda from bi_comercial_venda_item_mv where company_id = p_company_id and dia >= current_date - 30;
    select count(*) into v_abate_cab from fn_ind_abate_animal(p_company_id, current_date - 30, current_date);
    select count(*) into v_prod from prod_posto where company_id = p_company_id and ativo;
    select count(*) into v_manut from manut_ordem where company_id = p_company_id;
    select exists(select 1 from frota_rastreio_posicao where company_id = p_company_id) into v_logist_td;
    -- desossa: DOCUMENTOS (chave_fato distinta), não fotos; janela de 60 dias (o domínio guarda fotos acumuladas)
    select count(distinct chave_fato) into v_desossa_docs from ind_atak_fato
      where company_id = p_company_id and dominio='desossa_rendimento' and raw->>'DATA_ESTOQUE' >= (current_date - 60)::text;
  end if;
  v_emb_fmt := regexp_replace(v_emb::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_est_fmt := regexp_replace(v_est::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_pt_fmt  := regexp_replace(v_ponto::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_vd_fmt  := regexp_replace(v_venda::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_ab_fmt  := regexp_replace(round(v_abate_cab)::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_fin_fmt := regexp_replace(v_fin::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_des_fmt := regexp_replace(v_desossa_docs::text,'(\d)(?=(\d{3})+$)','\1.','g');

  select jsonb_agg(jsonb_build_object(
    'codigo', t.codigo, 'nome', t.nome, 'subtitulo', t.subtitulo, 'icone', t.icone,
    'secao', t.secao, 'ordem', t.ordem, 'rota_detalhe', t.rota_detalhe, 'destaque', t.destaque,
    'previsto', t.previsto,
    'tem_dado', case
      when t.codigo in ('producao','tipificacao','rendimentos') then (v_abate_cab > 0)
      when t.codigo = 'rh' then (v_ponto > 0)
      when t.codigo = 'embalagens' then v_emb_td
      when t.codigo = 'camaras' then v_est_td
      when t.codigo = 'comercial' then (v_venda > 0)
      when t.codigo = 'financeiro' then v_fin_td
      when t.codigo = 'produtividade' then (v_prod > 0)
      when t.codigo = 'recepcao' then coalesce((v_atak->'compra_gado'->>'td')::boolean,false) or coalesce((v_atak->'abate_pesagem'->>'td')::boolean,false)
      when t.codigo = 'desossa' then (v_desossa_docs > 0)
      when t.codigo = 'miudos' then coalesce((v_atak->'miudos_5quarto'->>'td')::boolean,false)
      when t.codigo = 'inspecao_sif' then coalesce((v_atak->'sif_condenacao'->>'td')::boolean,false)
      when t.codigo = 'manutencao' then (v_manut > 0)
      when t.codigo = 'logistica' then v_logist_td
      else false end,
    'metrica', case
      when t.codigo in ('producao','tipificacao','rendimentos') and v_abate_cab > 0 then v_ab_fmt || ' cabeças'
      when t.codigo = 'rh' and v_ponto > 0 then v_pt_fmt || ' registros de ponto'
      when t.codigo = 'embalagens' and v_emb_td then v_emb_fmt || ' SKUs'
      when t.codigo = 'camaras' and v_est_td then v_est_fmt || ' posições de estoque'
      when t.codigo = 'comercial' and v_venda > 0 then v_vd_fmt || ' vendas'
      when t.codigo = 'financeiro' and v_fin_td then v_fin_fmt || ' títulos'
      when t.codigo = 'produtividade' and v_prod > 0 then v_prod::text || ' posto(s) cadastrado(s)'
      when t.codigo = 'recepcao' and (coalesce((v_atak->'compra_gado'->>'td')::boolean,false) or coalesce((v_atak->'abate_pesagem'->>'td')::boolean,false)) then 'recepção/pesagem do ATAK'
      when t.codigo = 'desossa' and v_desossa_docs > 0 then v_des_fmt || ' documentos de desossa'
      when t.codigo = 'miudos' and coalesce((v_atak->'miudos_5quarto'->>'td')::boolean,false) then regexp_replace(coalesce(v_atak->'miudos_5quarto'->>'n','0'),'(\d)(?=(\d{3})+$)','\1.','g') || ' linhas de 5º quarto'
      when t.codigo = 'inspecao_sif' and coalesce((v_atak->'sif_condenacao'->>'td')::boolean,false) then regexp_replace(coalesce(v_atak->'sif_condenacao'->>'n','0'),'(\d)(?=(\d{3})+$)','\1.','g') || ' condenações'
      when t.codigo = 'manutencao' and v_manut > 0 then regexp_replace(v_manut::text,'(\d)(?=(\d{3})+$)','\1.','g') || ' ordens'
      when t.codigo = 'logistica' and v_logist_td then 'rastreamento ativo (BrasilSat)'
      else null end,
    'dado_ate', case
      when t.codigo = 'recepcao' then coalesce(v_atak->'compra_gado'->>'ate', v_atak->'abate_pesagem'->>'ate')
      when t.codigo = 'desossa' then v_atak->'desossa_rendimento'->>'ate'
      when t.codigo = 'miudos' then v_atak->'miudos_5quarto'->>'ate'
      when t.codigo = 'inspecao_sif' then v_atak->'sif_condenacao'->>'ate'
      when t.codigo in ('producao','tipificacao','rendimentos') then v_atak->'producao_frigorifico'->>'ate'
      when t.codigo = 'embalagens' then v_atak->'embalagem'->>'ate'
      when t.codigo = 'camaras' then v_atak->'estoque'->>'ate'
      when t.codigo = 'financeiro' then coalesce(v_atak->'financeiro_receber'->>'ate', v_atak->'financeiro_pagar'->>'ate')
      else null end
  ) order by case t.secao when 'entrada' then 1 when 'abate' then 2 when 'frio_desossa' then 3 when 'saida' then 4 when 'transversais' then 5 else 9 end, t.ordem)
  into v_out from ind_bi_tema t where t.ativo;

  return coalesce(v_out, '[]'::jsonb);
end $function$;
REVOKE ALL ON FUNCTION public.fn_bi_temas_industrial(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_temas_industrial(uuid) TO authenticated, service_role;

-- 8) Ajuda "?" (RD-95) do bloco de códigos na tela Produtos.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/produtos', 'industria', 'publicado'
FROM (VALUES
  ('prod.produto.codigos_atak', 'Códigos do ATAK', 'Códigos do ATAK que contam como este corte',
   'Os códigos do ATAK que são o mesmo corte (ex.: 47 COXÃO MOLE RESF + 79 COXÃO MOLE CONG). Adicione os que faltarem.',
   'O volume do corte soma todos esses códigos — resfriado e congelado juntos — sem contar em dobro.',
   '47 e 79 para o coxão mole.', 'Pôr o mesmo código em dois produtos: ele só conta para um.', 72),
  ('prod.produto.sugerir_familias', 'Códigos do ATAK', 'Sugerir famílias pelo nome',
   'O sistema agrupa os códigos do ATAK cuja descrição só difere por RESF/CONG/CX/CXG e sugere a família.',
   'Monta as famílias de uma vez; você confirma cada uma com um toque. Nada é gravado sem confirmar.',
   '"COXÃO MOLE RESF CXG" + "COXÃO MOLE CONG CXG" → uma família.',
   'Confirmar uma família errada: confira os códigos antes.', 73)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
