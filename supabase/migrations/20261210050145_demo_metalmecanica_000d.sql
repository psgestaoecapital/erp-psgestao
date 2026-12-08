-- DEMO Metal-mecânica (b0700000-…000d) — auditoria diária Eng. Chefe 08/12, item 2
-- A vertical industria_metalmecanica (reboques) tem 18 telas no blueprint (200–217) mas a empresa
-- DEMO b0700000-0000-4000-a000-00000000000d NÃO existia em companies — logo não aparecia no seletor
-- e nenhuma tela podia ser provada. Esta migration cria só a CASCA da DEMO (empresa + assinatura do
-- plano industrial), para destravar a construção e a prova das telas da vertical.
--
-- SÓ-DEMO: toda escrita é guardada pelo id fixo da DEMO (b0700000-…000d) e is_demo=true. Segue o
-- padrão das 12 DEMOs existentes (org c830f980…, ambiente_tenant 'auditoria', moeda BRL). O plano
-- v15_industrial_grande é o mesmo da Indústria Modelo - DEMO (…0005). ADITIVA e IDEMPOTENTE
-- (WHERE NOT EXISTS). Nenhuma estrutura, RLS ou dado de cliente real é tocado.
-- Code: desenvolvedor_4_g

INSERT INTO companies (id, org_id, razao_social, nome_fantasia, company_type, pais, moeda, is_demo, is_active, restrita_ps_admin, ambiente_tenant)
SELECT 'b0700000-0000-4000-a000-00000000000d',
       'c830f980-9be9-40c1-bb46-584cdc92dd65',
       'Metal-mecânica Modelo Demonstração LTDA',
       'Metal-mecânica - DEMO',
       'servico', 'Brasil', 'BRL',
       true, true, false, 'auditoria'
WHERE NOT EXISTS (
  SELECT 1 FROM companies WHERE id = 'b0700000-0000-4000-a000-00000000000d'
);

INSERT INTO tenant_subscriptions (company_id, plan_id, status, monthly_price_brl, billing_cycle)
SELECT 'b0700000-0000-4000-a000-00000000000d', 'v15_industrial_grande', 'active', 0.00, 'monthly'
WHERE NOT EXISTS (
  SELECT 1 FROM tenant_subscriptions
  WHERE company_id = 'b0700000-0000-4000-a000-00000000000d'
    AND plan_id = 'v15_industrial_grande'
);
