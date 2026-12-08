-- DEMO P&M (Demonstração Agência P&M LTDA, b0700000-0000-4000-a000-000000000002):
-- semeia 1 página SmartLink ("link na bio") com 3 botões em 2 seções, para a prova da
-- tela /dashboard/pm/smartlink (tela 123, req f556f98f, fatia 4).
--
-- PROBLEMA: a DEMO P&M não tinha nenhuma página SmartLink cadastrada, então a tela abria
-- no estado vazio e não havia o que demonstrar (página, botões por seção, indicador de
-- cliques com "?"). Esta semente dá uma página realista para a demonstração ao cliente.
--
-- SÓ-DEMO: toda escrita é guardada por companies.is_demo = true E pelo id fixo da DEMO P&M.
-- Nenhuma estrutura é alterada (DDL): só INSERT em agency_smartlink / agency_smartlink_item,
-- tabelas já na main (20261210100145_pm_smartlink_banco.sql). Nenhum dado de cliente real é
-- tocado. ADITIVA e IDEMPOTENTE: ids fixos sob o prefixo da DEMO (b0700000-…) + ON CONFLICT
-- DO NOTHING; re-rodar não duplica nem sobrescreve edições feitas na DEMO pela própria tela.
-- Os cliques semeados são apenas ilustrativos da DEMO (a página pública e o rastreio anônimo
-- de cliques são fatia própria, dependente de OK do CEO).

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000002';
  v_is_demo boolean;
  v_page    uuid := 'b0700000-0000-4000-a000-0000000b1001';
  v_slug    text := 'demo-pm-agencia-bio';
BEGIN
  -- Guarda dupla de segurança: só age se a empresa EXISTE e É demo.
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_company;
  IF v_is_demo IS DISTINCT FROM true THEN
    RAISE NOTICE 'DEMO P&M ausente ou não-demo (%): seed do SmartLink ignorado.', v_company;
    RETURN;
  END IF;

  -- Página (idempotente pelo id fixo; o slug é único global e dedicado à DEMO).
  INSERT INTO public.agency_smartlink
    (id, company_id, slug, titulo, descricao, cor_destaque, logo_url, ativo)
  VALUES
    (v_page, v_company, v_slug,
     'Links da Agência (Demonstração)',
     'Todos os links da marca num endereço só, para a bio das redes sociais.',
     '#6D4AFF', NULL, true)
  ON CONFLICT (id) DO NOTHING;

  -- 3 botões em 2 seções: "Principais" (2) e "Conteúdo" (1).
  INSERT INTO public.agency_smartlink_item
    (id, smartlink_id, company_id, secao, rotulo, url, ordem, ativo, cliques)
  VALUES
    ('b0700000-0000-4000-a000-0000000b1011', v_page, v_company, 'Principais',
     'Portfólio', 'https://exemplo.com.br/portfolio', 1, true, 24),
    ('b0700000-0000-4000-a000-0000000b1012', v_page, v_company, 'Principais',
     'Fale com a gente', 'https://wa.me/5500000000000', 2, true, 11),
    ('b0700000-0000-4000-a000-0000000b1013', v_page, v_company, 'Conteúdo',
     'Últimos cases', 'https://exemplo.com.br/cases', 3, true, 7)
  ON CONFLICT (id) DO NOTHING;

  RAISE NOTICE 'DEMO P&M: SmartLink "%" com 3 botões em 2 seções garantido.', v_slug;
END $$;
