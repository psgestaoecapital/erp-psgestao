-- PS EHS · nome visível (CEO 12/12/2026 11:52: "ainda está com nome compliance. precisa alterar").
-- A vertical se chama PS EHS desde 08/10 (Blueprint, D.1), mas os RÓTULOS que a pessoa vê ainda diziam
-- "Compliance": seletor da Central de Desenvolvimento (dev_vertical), nome da área no menu
-- (area_menu_config), subgrupo do calendário legal, indicadores mestres e títulos de duas telas.
-- Só RÓTULO muda: os identificadores técnicos ('compliance' em slug, grupo, area_slug, id de tela)
-- ficam iguais, porque documentos, permissões, rotas e históricos apontam para eles.
-- Idempotente; não toca dado de cliente. O "Compliance" do Wealth (CVM) é outro assunto e não muda.

UPDATE public.dev_vertical
   SET nome = 'PS EHS'
 WHERE slug = 'compliance' AND nome IS DISTINCT FROM 'PS EHS';

UPDATE public.area_menu_config
   SET nome_menu = 'PS EHS',
       descricao_curta = 'Saúde, segurança e meio ambiente do trabalho',
       atualizado_em = now()
 WHERE id = 'compliance'
   AND (nome_menu IS DISTINCT FROM 'PS EHS'
        OR descricao_curta IS DISTINCT FROM 'Saúde, segurança e meio ambiente do trabalho');

UPDATE public.module_subgrupos
   SET label = 'EHS · Legislação e prazos'
 WHERE id = 'compliance_legal' AND label = 'Compliance Legal';

UPDATE public.area_indicadores_mestres
   SET area_label = 'PS EHS'
 WHERE area_label = 'Compliance';

UPDATE public.system_screens
   SET titulo = 'PS EHS · Painel', descricao_funcional = 'Painel do PS EHS e matriz de conformidade'
 WHERE id = 'dashboard.compliance' AND titulo = 'Compliance Painel';

UPDATE public.system_screens
   SET titulo = 'PS EHS · Documentos da empresa', descricao_funcional = 'Documentos de SST por empresa'
 WHERE id = 'dashboard.compliance_empresa' AND titulo = 'Compliance Empresa';

-- Varredura completa (CEO 12/12 11:56: "onde tiver compliance, substitui por EHS"):
-- plano contratado (chip "Áreas contratadas (planos)" do Admin) e a ajuda do botão do ponto.
UPDATE public.plan_catalog
   SET nome = 'PS EHS'
 WHERE id = 'v15_compliance' AND nome = 'Compliance';

UPDATE public.plan_catalog
   SET description_v15 = replace(description_v15, 'Compliance', 'PS EHS')
 WHERE id = 'v15_gestao_empresarial_pro' AND description_v15 LIKE '%Compliance%';

UPDATE public.erp_ajuda_campo
   SET rotulo = replace(rotulo, 'Importar pro Compliance', 'Importar para o PS EHS'),
       o_que_preencher = replace(o_que_preencher, 'Compliance', 'PS EHS'),
       para_que_serve = replace(para_que_serve, 'Compliance', 'PS EHS'),
       exemplo = replace(exemplo, 'Compliance', 'PS EHS')
 WHERE chave = 'ponto.importar_compliance'
   AND (rotulo LIKE '%Compliance%' OR o_que_preencher LIKE '%Compliance%' OR para_que_serve LIKE '%Compliance%' OR exemplo LIKE '%Compliance%');
