-- P&M · tela 114 (Rentabilidade / custo-hora real da folha) · PM-C — seed SÓ-DEMO.
-- Code: desenvolvedor_5_g
-- A DEMO P&M não tinha função de mão de obra nem custo conferido, então fn_funcao_custo_hora
-- devolvia origem 'sem_dado' e a tela 114 ficava sem o custo/hora real para demonstrar. Esta
-- migration semeia 1 função + 1 ficha de custo CONFERIDA só na empresa de DEMONSTRAÇÃO, para a
-- jornada da Rentabilidade ter dado real. NÃO toca lógica do núcleo (cálculo é do code-3); só dado.
--
-- Segurança / RD-69 (LGPD): guardada por companies.is_demo = true E preso ao id da DEMO P&M; dado
-- fictício (perfil, sem funcionário/pessoa real). Idempotente por chave natural (empresa + nome da
-- função), re-rodar não duplica; se a empresa não for DEMO, é no-op. ADITIVO: só INSERT em tabelas
-- existentes; sem DDL, sem policy/grant, sem dado de empresa real. RD-52: arquivo + PR, faixa dev5 :45.
--
-- Prova RD-38 (produção) — fn_funcao_custo_hora da função semeada devolve custo real:
--   origem='media_grupo', custo_hora=42.80, pessoas_conferidas=2, nao_conferidas=0
--   (salário 4.500 · 2 pessoas · 176 h/mês · encargos vigentes presumido 36,8%).

DO $$
DECLARE
  v_company constant uuid := 'b0700000-0000-4000-a000-000000000002'; -- DEMO P&M
  v_is_demo boolean;
  v_fn uuid;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_company;
  IF NOT COALESCE(v_is_demo, false) THEN
    RAISE NOTICE 'empresa % não é DEMO; seed de custo-hora ignorado', v_company;
    RETURN;
  END IF;

  -- 1) função de mão de obra (idempotente por empresa + nome)
  SELECT id INTO v_fn FROM public.erp_funcao_mao_obra
   WHERE company_id = v_company AND nome = 'Designer (demo)' LIMIT 1;
  IF v_fn IS NULL THEN
    INSERT INTO public.erp_funcao_mao_obra
      (company_id, nome, forma_pagamento, he50_horas_padrao, he100_horas_padrao, custo_hora_usa_he, ativo)
    VALUES (v_company, 'Designer (demo)', 'mensal', 0, 0, 'sem', true)
    RETURNING id INTO v_fn;
  END IF;

  -- 2) ficha de custo CONFERIDA (perfil), para fn_funcao_custo_hora ter base conferida
  IF NOT EXISTS (
    SELECT 1 FROM public.erp_mao_obra_custo
     WHERE funcao_id = v_fn AND tipo = 'perfil'
  ) THEN
    INSERT INTO public.erp_mao_obra_custo
      (company_id, tipo, funcao_id, salario, quantidade_pessoas, horas_produtivas_mes, ativo, conferido, conferido_em)
    VALUES (v_company, 'perfil', v_fn, 4500, 2, 176, true, true, now());
  END IF;
END $$;
