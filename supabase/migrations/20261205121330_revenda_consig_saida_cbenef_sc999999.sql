-- Revenda · FASE 2d (contadora Adriana 03/12) · SAÍDA de consignado é INTERMEDIAÇÃO (PF): na saída (CFOP 5949,
-- CST 41 não-tributada) a SEFAZ exige o cBenef, e o valor é SC999999 (genérico "não-tributada"), NÃO o SC820019
-- (específico, que dá "cBenef incompatível com CST e UF"). Corrige o perfil das operações de saída consignacao_retorno
-- e consignacao_venda: cbenef SC820019 → SC999999. A consignacao_entrada JÁ está em SC999999. A VENDA normal (CST 20)
-- NÃO é tocada (mantém o seu cBenef). Aditivo/idempotente (só troca onde está SC820019); global por operação, sem
-- referência a empresa específica (RD-97). O código anexa esse cBenef só na saída (nfe-veiculo.ts).
--
-- RD-38 (contagem antes/depois para a prova no PR): antes = 3 (consignacao_retorno) + 4 (consignacao_venda) com
-- SC820019; depois = 0 com SC820019 nessas operações e os mesmos 7 agora com SC999999 (nenhuma linha some).

UPDATE public.veic_perfil_fiscal_operacao
   SET cbenef = 'SC999999'
 WHERE operacao IN ('consignacao_retorno', 'consignacao_venda')
   AND cbenef = 'SC820019';
