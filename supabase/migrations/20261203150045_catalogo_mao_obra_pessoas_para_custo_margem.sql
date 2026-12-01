-- Catálogo · Mão de Obra (Hub) — reclassifica de 'pessoas' para 'custo_margem' (P0 · FC Pisos · CEO 01/12).
-- O módulo projetos_mao_obra (/dashboard/projetos/mao-obra) é a TABELA DE CUSTO POR FUNÇÃO do catálogo (custo/hora por
-- função, não folha). Na Onda 1 (#7122) foi marcado categoria_sensivel = 'pessoas' e passou a bloquear o gerente da
-- FC Pisos, que precisa precificar serviços. Dado de PESSOA (apontamento de horas por colaborador, folha) continua
-- 'pessoas' em outros módulos (industrial_folha_pagamento, industrial_ponto_eletronico, compliance_ponto etc.).
--
-- ADITIVA e IDEMPOTENTE: um único UPDATE em LINHA DE CATÁLOGO (module_catalog), sem DDL, sem tocar dado de cliente.
-- Efeito: nível 'gerente' (que tem 'custo_margem' em rbac_nivel_categoria) passa a abrir a tela; nível sem papel e
-- sem categoria (ex.: supervisor) continua sem acesso (fn_acesso_categoria_ok retorna false).

UPDATE public.module_catalog
   SET categoria_sensivel = 'custo_margem'
 WHERE id = 'projetos_mao_obra'
   AND categoria_sensivel IS DISTINCT FROM 'custo_margem';

-- Prova (RD-38): a linha fica exatamente em 'custo_margem' e nenhuma outra linha é tocada.
DO $$
DECLARE v_cat text;
BEGIN
  SELECT categoria_sensivel INTO v_cat FROM public.module_catalog WHERE id = 'projetos_mao_obra';
  IF v_cat IS DISTINCT FROM 'custo_margem' THEN
    RAISE EXCEPTION 'projetos_mao_obra deveria estar custo_margem, está %', v_cat;
  END IF;
END $$;
