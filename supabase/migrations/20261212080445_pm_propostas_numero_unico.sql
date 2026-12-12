-- P&M · Propostas (tela 4/82) · P1 auditoria diária 09/12 — número de proposta duplicado
-- Eng. Chefe: na DEMO ...0002 duas propostas têm o mesmo número PROP-DEMO-003 (uma rascunho R$ 7.000,
-- uma enviada R$ 6.300). Documento comercial com número repetido induz a erro (o cliente pode aprovar a
-- proposta errada). Pronto = numeração única por empresa garantida no banco + geração sequencial que não
-- colide.
--
-- Diagnóstico (RD-38, auditado no banco antes desta migration):
--   SELECT company_id, numero, count(*) FROM agency_propostas WHERE deleted_at IS NULL AND numero IS NOT NULL
--   GROUP BY 1,2 HAVING count(*)>1  →  SÓ 1 linha: (DEMO ...0002, PROP-DEMO-003, 2). Nenhuma empresa REAL
--   tem número repetido, então o índice único parcial pode ser criado sem tocar dado de cliente real.
--
-- A geração sequencial de verdade (fn_agency_lead_ganhar) já usa MAX(numero)+1 por empresa
-- (PROP-YYYY-NNNN); o índice único parcial é o que garante que, mesmo sob concorrência, dois números
-- iguais não entram (o 2º INSERT falha em vez de duplicar). O PROP-DEMO-003 repetido é resíduo de uma
-- versão ANTIGA do seed da DEMO (id 79315402…, rascunho), que o seed atual (id b0700003…, enviada) não
-- removeu. Esta migration renumera o resíduo para o próximo número livre (005) e cria o índice.
--
-- SÓ-DEMO no dado (escrita guardada por company_id = id da empresa DEMO P&M; não toca empresa real).
-- O índice é estrutura (vale para todas as empresas). ADITIVO. RD-52: arquivo + PR, faixa :45 acima da main.

-- 1) Corrige o resíduo da DEMO: o rascunho órfão PROP-DEMO-003 (seed antigo) vira PROP-DEMO-005
--    (próximo número livre; a DEMO tem 001..004). Guardado pelo id da empresa DEMO e pelo número atual
--    (idempotente: se já foi renumerado, o WHERE não casa e nada muda).
UPDATE public.agency_propostas
   SET numero = 'PROP-DEMO-005', updated_at = now()
 WHERE company_id = 'b0700000-0000-4000-a000-000000000002'
   AND id = '79315402-fd3a-4ca2-8a61-46abc6d94b89'
   AND numero = 'PROP-DEMO-003'
   AND deleted_at IS NULL;

-- 2) Numeração única por empresa, garantida no banco: índice único parcial em (company_id, numero) para
--    as propostas vivas (não soft-deletadas) com número. Rodar DEPOIS do passo 1 (senão falharia pelo
--    duplicado). Idempotente (IF NOT EXISTS).
CREATE UNIQUE INDEX IF NOT EXISTS ux_agency_propostas_company_numero
  ON public.agency_propostas (company_id, numero)
  WHERE deleted_at IS NULL AND numero IS NOT NULL;
