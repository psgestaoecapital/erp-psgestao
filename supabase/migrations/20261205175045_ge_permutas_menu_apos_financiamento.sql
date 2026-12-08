-- GE › Financeiro › Permutas 2.0 — PR-1 MENU (CEO 03/12, URGENTE · cliente da construtora). Via rápida, ADITIVA.
-- "Permutas" passa a aparecer na área Gestão Empresarial logo DEPOIS de "Financiamento" (ordem 75), no subgrupo
-- financeiro. Antes (auditado no dado, RD-38): ordem 60, surface_in_groups '{}' → aparecia entre "Previsão de Caixa"
-- e "Cartões / Adquirentes", empatado em ordem com "Previsão de Caixa" (60).
-- Só ajusta 3 colunas de UMA linha do catálogo (id 'hub_permutas'); não cria tela, não muda rota, permissão,
-- categoria sensível ('financeiro' continua) nem dado de cliente. Idempotente.
UPDATE public.module_catalog
   SET surface_in_groups = ARRAY['gestao_empresarial']::text[],
       ordem             = 76,
       subgrupo          = 'financeiro'
 WHERE id = 'hub_permutas'
   AND (surface_in_groups IS DISTINCT FROM ARRAY['gestao_empresarial']::text[]
        OR ordem IS DISTINCT FROM 76
        OR subgrupo IS DISTINCT FROM 'financeiro');
