-- conserto-main: vigia de menu (fn_menu_vazio_auditar) por PAPEL, sem afrouxar as demos.
--
-- Problema: o @pos (menu-6-demos.spec.ts "vigia do briefing") acusava FRIOESTE · industrial · 2 itens.
-- São 2 usuários de papel 'comercial' (vendedores), que veem exatamente "Painel comercial (vendas)" +
-- "App de vendas (celular)". É o desenho certo (app de vendedor), não cliente parado — FALSO POSITIVO da
-- regra "< 3 itens para todo mundo".
--
-- Correção (decisão do Eng. Chefe): achado de cliente = área COM ACESSO e 0 itens (qualquer papel), OU
-- < 3 itens só para papéis de ACESSO AMPLO. Papel restrito (comercial, rh_industrial, sst) com >= 1 item
-- não é achado. As DEMOS continuam exigindo >= 3 (usam o usuário admin da demo).
--
-- Bias de segurança: a lista é de papéis RESTRITOS; qualquer papel desconhecido continua AMPLO (regra
-- estrita < 3), para não esconder cliente realmente parado.
CREATE OR REPLACE FUNCTION public.fn_menu_vazio_auditar()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH pares AS (
    SELECT DISTINCT uc.company_id, uc.user_id, uc.role
    FROM user_companies uc
    JOIN users u ON u.id = uc.user_id AND u.system_role IS NULL AND coalesce(u.is_active, true)
    JOIN companies c ON c.id = uc.company_id AND NOT coalesce(c.is_demo, false)
  ),
  reais AS (
    -- SÓ as áreas que a empresa TEM ACESSO: área bloqueada/sem acesso não é "cliente parado".
    SELECT p.company_id, p.user_id, p.role, v.area_slug area
    FROM pares p, LATERAL fn_listar_areas_visiveis(p.company_id, p.user_id) v
    WHERE v.empresa_tem_acesso = true
  ),
  demos AS (
    SELECT d.cid company_id, '74cf7dfa-4af5-4ef5-bd58-6a2166ea4cfa'::uuid user_id, NULL::text role, d.area FROM (VALUES
      ('b0700000-0000-4000-a000-000000000001'::uuid, 'oficina'),
      ('b0700000-0000-4000-a000-000000000002'::uuid, 'pm'),
      ('b0700000-0000-4000-a000-000000000003'::uuid, 'revenda_veiculos'),
      ('b0700000-0000-4000-a000-000000000004'::uuid, 'gestao_empresarial'),
      ('b0700000-0000-4000-a000-000000000005'::uuid, 'compliance'),
      ('ded00000-0000-4000-a000-000000000001'::uuid, 'oficina')) AS d(cid, area)
    WHERE EXISTS (SELECT 1 FROM companies WHERE id = d.cid)
  ),
  contagem AS (
    SELECT 'cliente' tipo, r.company_id, r.user_id, r.role, r.area, (SELECT count(*) FROM fn_modulos_sidebar_por_area(r.area, r.company_id, r.user_id)) itens FROM reais r
    UNION ALL
    SELECT 'demo', d.company_id, d.user_id, d.role, d.area, (SELECT count(*) FROM fn_modulos_sidebar_por_area(d.area, d.company_id, d.user_id)) FROM demos d
  ),
  vazios AS (
    -- achado = 0 itens (sempre) OU demo com < 3 OU cliente de papel AMPLO com < 3.
    -- papel RESTRITO (vê menu focado por desenho) só é achado quando chega a 0.
    SELECT * FROM contagem
    WHERE itens < 3
      AND (itens = 0 OR tipo = 'demo' OR role NOT IN ('comercial', 'rh_industrial', 'sst'))
  )
  SELECT jsonb_build_object(
    'ok', NOT EXISTS (SELECT 1 FROM vazios),
    'total_achados', (SELECT count(*) FROM vazios),
    'clientes', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('empresa', coalesce(c.nome_fantasia, c.razao_social), 'area', v.area, 'itens', v.itens)), '[]')
                   FROM vazios v JOIN companies c ON c.id = v.company_id WHERE v.tipo = 'cliente'),
    'demos', (SELECT coalesce(jsonb_agg(jsonb_build_object('empresa', coalesce(c.nome_fantasia, c.razao_social), 'area', v.area, 'itens', v.itens)), '[]')
                FROM vazios v JOIN companies c ON c.id = v.company_id WHERE v.tipo = 'demo'),
    'regra', 'Área que o usuário TEM ACESSO (empresa_tem_acesso) tem que ter menu. Achado = 0 itens (qualquer papel) OU < 3 itens para papel de acesso amplo (demo e papéis que não sejam comercial/rh_industrial/sst). Papel restrito com >= 1 item vê menu focado por desenho, não é cliente parado. Menu vem só de módulo pago (tenant_subscriptions ativa). Área bloqueada/sem acesso não conta.')
$function$;

-- check-fn-guards regra 1 (SECURITY DEFINER recriada ≥ CUTOFF exige REVOKE explícito).
-- No-op funcional: a ACL viva já é só postgres/service_role (anon/PUBLIC/authenticated não têm EXECUTE),
-- e o CREATE OR REPLACE a preserva. Mantém EXECUTE só para service_role: a função lê nomes de empresas
-- de TODOS os clientes reais (auditoria cross-tenant), não pode ir para authenticated.
REVOKE ALL ON FUNCTION public.fn_menu_vazio_auditar() FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_menu_vazio_auditar() TO service_role;
