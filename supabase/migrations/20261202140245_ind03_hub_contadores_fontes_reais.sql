-- IND 03 (Fase 1) — Hub "Análise de dados" (/dashboard/inteligencia)
-- Os contadores do hub industrial saiam de fontes LEGADAS e mostravam número errado:
--   cabeças = sum(ind_abate_evento.cabecas)  -> FRIOESTE mostrava 247 (abate de julho)
--   vendas  = count(ind_venda)               -> FRIOESTE mostrava 655 (legado)
-- Passam a sair das fontes reais, janela de 30 dias:
--   cabeças = count(*) de fn_ind_abate_animal(company, hoje-30, hoje)   (FRIOESTE: 1.372)
--   vendas  = count(distinct nota) de bi_comercial_venda_item_mv (30 d) (FRIOESTE: 1.748)
-- Além disso, o card Financeiro dizia "aguarda dados" com o BI Financeiro cheio: passa a
-- acender pelos domínios reais financeiro_pagar + financeiro_receber (FRIOESTE: 70.400 títulos).
--
-- Função apenas de LEITURA (STABLE). CREATE OR REPLACE, sem tocar estrutura nem dado.
-- Regra Pdois (company 36b69d77-...): zero impacto — função não escreve e a Pdois não é industrial.
-- Prova no corpo do PR (consulta antes/depois na FRIOESTE e na DEMO Indústria).

CREATE OR REPLACE FUNCTION public.fn_bi_temas_industrial(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_acesso boolean := (p_company_id in (select get_user_company_ids()) or is_admin());
  v_emb bigint := 0; v_est bigint := 0; v_emb_td boolean := false; v_est_td boolean := false;
  v_fin bigint := 0; v_fin_td boolean := false;
  v_ponto int := 0; v_venda int := 0; v_abate_cab numeric := 0;
  v_emb_fmt text; v_est_fmt text; v_pt_fmt text; v_vd_fmt text; v_ab_fmt text; v_fin_fmt text;
  v_out jsonb; v_prod int := 0;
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
    select count(*) into v_ponto from ind_ponto_dia where company_id = p_company_id;
    -- vendas: fonte real = MV comercial (últimos 30 dias), não mais o legado ind_venda
    select count(distinct nota) into v_venda
      from bi_comercial_venda_item_mv
      where company_id = p_company_id and dia >= current_date - 30;
    -- cabeças: fonte real = fn_ind_abate_animal (últimos 30 dias), não mais o legado ind_abate_evento
    select count(*) into v_abate_cab
      from fn_ind_abate_animal(p_company_id, current_date - 30, current_date);
    select count(*) into v_prod from prod_posto where company_id = p_company_id and ativo;
  end if;
  v_emb_fmt := regexp_replace(v_emb::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_est_fmt := regexp_replace(v_est::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_pt_fmt  := regexp_replace(v_ponto::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_vd_fmt  := regexp_replace(v_venda::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_ab_fmt  := regexp_replace(round(v_abate_cab)::text,'(\d)(?=(\d{3})+$)','\1.','g');
  v_fin_fmt := regexp_replace(v_fin::text,'(\d)(?=(\d{3})+$)','\1.','g');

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
      else false end,
    'metrica', case
      when t.codigo in ('producao','tipificacao','rendimentos') and v_abate_cab > 0 then v_ab_fmt || ' cabeças'
      when t.codigo = 'rh' and v_ponto > 0 then v_pt_fmt || ' registros de ponto'
      when t.codigo = 'embalagens' and v_emb_td then v_emb_fmt || ' SKUs'
      when t.codigo = 'camaras' and v_est_td then v_est_fmt || ' posições de estoque'
      when t.codigo = 'comercial' and v_venda > 0 then v_vd_fmt || ' vendas'
      when t.codigo = 'financeiro' and v_fin_td then v_fin_fmt || ' títulos'
      when t.codigo = 'produtividade' and v_prod > 0 then v_prod::text || ' posto(s) cadastrado(s)'
      else null end
  ) order by case t.secao when 'entrada' then 1 when 'abate' then 2 when 'frio_desossa' then 3 when 'saida' then 4 when 'transversais' then 5 else 9 end, t.ordem)
  into v_out from ind_bi_tema t where t.ativo;

  return coalesce(v_out, '[]'::jsonb);
end $function$;

-- Guarda de acesso (RD-94.1 / check_fn_guards): função SECURITY DEFINER só para usuário logado.
REVOKE ALL ON FUNCTION public.fn_bi_temas_industrial(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_temas_industrial(uuid) TO authenticated, service_role;
