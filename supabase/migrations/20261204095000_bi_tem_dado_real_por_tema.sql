-- BI Industrial · tem_dado real por tema (Frioeste B parte 1, CEO 02/12). O Hub /dashboard/inteligencia mostrava
-- "aguarda dados" em temas que TÊM dado, porque o tem_dado vinha de um CASE fixo sem os temas abastecimento, recepção,
-- desossa, miúdos, SIF, logística e manutenção. Agora cada tema mapeia para a sua fonte de verdade e o rodapé diz
-- "dado até dd/mm". Regra: nenhum tema com linha na fonte pode mostrar "aguarda dados".
--   Fontes: ATAK (ind_atak_dominio_resumo, por domínio, com ultimo_import) · Produttivo (manut_ordem) · BrasilSat (frota_rastreio_posicao).
--   abastecimento: ainda não há fonte integrada (sem tabela frota_abastecimento*) → continua "aguarda dados" (correto, não é bug).
-- CREATE OR REPLACE de função existente (núcleo BI) → revisão do Eng. Chefe. Só leitura.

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
  v_ponto int := 0; v_venda int := 0; v_abate_cab numeric := 0; v_prod int := 0;
  v_atak jsonb := '{}'::jsonb;                 -- mapa domínio → {td, n, ate} do resumo ATAK
  v_manut int := 0; v_logist_td boolean := false;
  v_emb_fmt text; v_est_fmt text; v_pt_fmt text; v_vd_fmt text; v_ab_fmt text; v_fin_fmt text;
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
    -- mapa de TODOS os domínios do ATAK desta empresa (td/linhas/ultimo_import), numa passada só
    select coalesce(jsonb_object_agg(dominio, jsonb_build_object('td', tem_dado, 'n', linhas, 'ate', ultimo_import)), '{}'::jsonb)
      into v_atak from ind_atak_dominio_resumo where company_id = p_company_id;
    select count(*) into v_ponto from ind_ponto_dia where company_id = p_company_id;
    select count(distinct nota) into v_venda from bi_comercial_venda_item_mv where company_id = p_company_id and dia >= current_date - 30;
    select count(*) into v_abate_cab from fn_ind_abate_animal(p_company_id, current_date - 30, current_date);
    select count(*) into v_prod from prod_posto where company_id = p_company_id and ativo;
    -- Produttivo (manutenção) e BrasilSat (logística/rastreio) — EXISTS/count leve, sem varrer tabela grande por linha
    select count(*) into v_manut from manut_ordem where company_id = p_company_id;
    select exists(select 1 from frota_rastreio_posicao where company_id = p_company_id) into v_logist_td;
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
      -- Frioeste B: temas que tinham dado e caíam no "aguarda dados"
      when t.codigo = 'recepcao' then coalesce((v_atak->'compra_gado'->>'td')::boolean,false) or coalesce((v_atak->'abate_pesagem'->>'td')::boolean,false)
      when t.codigo = 'desossa' then coalesce((v_atak->'desossa_rendimento'->>'td')::boolean,false)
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
      when t.codigo = 'desossa' and coalesce((v_atak->'desossa_rendimento'->>'td')::boolean,false) then regexp_replace(coalesce(v_atak->'desossa_rendimento'->>'n','0'),'(\d)(?=(\d{3})+$)','\1.','g') || ' linhas de rendimento'
      when t.codigo = 'miudos' and coalesce((v_atak->'miudos_5quarto'->>'td')::boolean,false) then regexp_replace(coalesce(v_atak->'miudos_5quarto'->>'n','0'),'(\d)(?=(\d{3})+$)','\1.','g') || ' linhas de 5º quarto'
      when t.codigo = 'inspecao_sif' and coalesce((v_atak->'sif_condenacao'->>'td')::boolean,false) then regexp_replace(coalesce(v_atak->'sif_condenacao'->>'n','0'),'(\d)(?=(\d{3})+$)','\1.','g') || ' condenações'
      when t.codigo = 'manutencao' and v_manut > 0 then regexp_replace(v_manut::text,'(\d)(?=(\d{3})+$)','\1.','g') || ' ordens'
      when t.codigo = 'logistica' and v_logist_td then 'rastreamento ativo (BrasilSat)'
      else null end,
    -- rodapé "dado até dd/mm" para os temas que vêm do ATAK (ultimo_import do domínio)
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
