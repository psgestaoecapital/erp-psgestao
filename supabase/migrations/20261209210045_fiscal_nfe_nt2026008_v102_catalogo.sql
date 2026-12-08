-- Norma: NT 2026.008 v1.02 RTC / ATC RFB-CGIBS nº 14 · produção 14/12/2026 · RD-107
-- Radar: RADAR-3ad33f4e2d (erp_conformidade_legal fc0e208f-...). Fonte oficial: Portal NF-e / SVRS Documentos.
-- Histórico de versões da v1.02 (lido pelo Eng. Chefe; PDF oficial no Portal NF-e pendente de publicação em 06/12,
-- cópia não oficial conferida): "1.02 Alteração da data de implantação em Produção (exceto RV NB01-30, VB01-10 e
-- VB01-20) - 14/12/2026". SEM campo novo, SEM regra nova/alterada; homologação sem mudança.
-- Aditiva e idempotente: só atualiza catálogo de REFERÊNCIA fiscal (sem DDL, sem dado de cliente).

-- 1) Regras de rejeição: base legal -> v1.02; data de produção 14/12/2026 para TODAS as regras,
--    EXCETO as RVs NB01-30, VB01-10 e VB01-20 (mantêm data/implementação futura anteriores).
UPDATE public.fiscal_nfe_valor_liquido_regra
   SET norma_ref     = 'NT 2026.008 v1.02 RTC / RFB-CGIBS',
       conferir_v102 = false,
       updated_at    = now()
 WHERE norma_ref IS DISTINCT FROM 'NT 2026.008 v1.02 RTC / RFB-CGIBS'
    OR conferir_v102 IS DISTINCT FROM false;

UPDATE public.fiscal_nfe_valor_liquido_regra
   SET producao_em          = DATE '2026-12-14',
       implementacao_futura = false,
       updated_at           = now()
 WHERE codigo NOT IN ('NB01-30', 'VB01-10', 'VB01-20')
   AND (producao_em IS DISTINCT FROM DATE '2026-12-14'
        OR implementacao_futura IS DISTINCT FROM false);

-- 2) Catálogo de leiaute (campos vProdLiq/vProdLiqTot etc.): base legal -> v1.02 e produção 14/12/2026.
--    Os campos de leiaute não entram na exceção de RV; a data anterior (16/11) já está no passado e induziria
--    a leitura errada de "em produção desde 16/11" (RD-107: nunca induzir o cliente a erro).
UPDATE public.fiscal_nfe_valor_liquido
   SET norma_ref   = 'NT 2026.008 v1.02 RTC / RFB-CGIBS',
       producao_em = DATE '2026-12-14',
       updated_at  = now()
 WHERE norma_ref IS DISTINCT FROM 'NT 2026.008 v1.02 RTC / RFB-CGIBS'
    OR producao_em IS DISTINCT FROM DATE '2026-12-14';
