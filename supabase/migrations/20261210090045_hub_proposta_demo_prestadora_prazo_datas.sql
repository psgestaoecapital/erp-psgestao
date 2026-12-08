-- Hub · Proposta comercial DEMO-ORC-FC1 (auditoria do CEO 08/12): o PDF da proposta da Construtora Modelo DEMO
-- (…0006) saía com a proposta VENCIDA (emissão 09/09, validade 09/10/2026), SEM prazo de execução e SEM endereço
-- da prestadora. Correção SÓ-DEMO (RD-38), em duas frentes:
--   1) a SEMENTE (fn_demo_seed_construtora_fc) passa a gerar a proposta com datas relativas a hoje e NÃO vencida,
--      com prazo de entrega e com o endereço da prestadora DEMO — assim todo reset da DEMO já nasce correto;
--   2) refresco pontual do DADO atual em produção (sem esperar reset), para o CEO já ver o PDF certo.
-- Toda escrita é guardada por companies.is_demo = true e pelo id fixo da empresa de demonstração do Hub (…0006);
-- nenhuma empresa real é tocada. A alteração é ADITIVA no comportamento (preenche o que faltava); não apaga nada.
-- O telefone/e-mail da prestadora NÃO entram aqui: a tabela companies não tem coluna de contato (núcleo/cadastro);
-- fica como dependência do núcleo (code-desenvolvedor-3).

-- ── 1) Semente: patch por âncora do corpo vivo (RD-69; aborta se a âncora sumir) ──────────────────────────────
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
  SELECT pg_get_functiondef('public.fn_demo_seed_construtora_fc(uuid, text)'::regprocedure) INTO v_def;

  -- (a) datas da proposta relativas a hoje e NÃO vencida: emissão alguns dias antes do início da obra, validade no futuro.
  v_new := replace(v_def,
    $a$'Frigorífico Oeste (Demo)', v_ini - 25, v_ini + 5, 'rascunho'$a$,
    $a$'Frigorífico Oeste (Demo)', v_ini - 5, v_hoje + 30, 'rascunho'$a$);
  IF v_new = v_def THEN RAISE EXCEPTION 'fn_demo_seed_construtora_fc: ancora das datas da proposta nao encontrada'; END IF;
  v_def := v_new;

  -- (b) coluna prazo_entrega_dias no INSERT do orçamento.
  v_new := replace(v_def,
    $a$vendedor_nome, condicao_pagamento, observacoes)$a$,
    $a$vendedor_nome, condicao_pagamento, observacoes, prazo_entrega_dias)$a$);
  IF v_new = v_def THEN RAISE EXCEPTION 'fn_demo_seed_construtora_fc: ancora da coluna prazo_entrega_dias nao encontrada'; END IF;
  v_def := v_new;

  -- (c) valor do prazo de execução: 45 dias (igual ao cronograma da obra: v_ini .. v_ini + 45).
  v_new := replace(v_def,
    $a$'Piso industrial – câmara fria e expedição')$a$,
    $a$'Piso industrial – câmara fria e expedição', 45)$a$);
  IF v_new = v_def THEN RAISE EXCEPTION 'fn_demo_seed_construtora_fc: ancora do valor do prazo nao encontrada'; END IF;
  v_def := v_new;

  -- (d) endereço da prestadora DEMO (para o cabeçalho PRESTADORA do PDF da proposta).
  v_new := replace(v_def,
    E'  RETURNING id INTO v_obra;',
    E'  RETURNING id INTO v_obra;\n\n  UPDATE companies SET logradouro = ''Rua das Indústrias'', numero = ''1200'', bairro = ''Distrito Industrial'',\n         cidade = ''Chapecó'', cep = ''89805-000''\n   WHERE id = c AND is_demo IS TRUE;');
  IF v_new = v_def THEN RAISE EXCEPTION 'fn_demo_seed_construtora_fc: ancora do endereco da prestadora nao encontrada'; END IF;
  v_def := v_new;

  EXECUTE v_def;
END $patch$;

-- ── 2) Refresco pontual do dado atual (SÓ-DEMO; sem esperar o reset) ──────────────────────────────────────────
DO $refresh$
DECLARE v_co uuid := 'b0700000-0000-4000-a000-000000000006';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_co AND is_demo IS TRUE) THEN RETURN; END IF;

  UPDATE public.companies
     SET logradouro = COALESCE(logradouro, 'Rua das Indústrias'),
         numero     = COALESCE(numero, '1200'),
         bairro     = COALESCE(bairro, 'Distrito Industrial'),
         cidade     = COALESCE(cidade, 'Chapecó'),
         cep        = COALESCE(cep, '89805-000')
   WHERE id = v_co AND is_demo IS TRUE;

  UPDATE public.erp_orcamentos
     SET data_emissao       = current_date - 26,
         data_validade      = current_date + 30,
         prazo_entrega_dias  = 45
   WHERE numero = 'DEMO-ORC-FC1'
     AND company_id = v_co
     AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_co AND c.is_demo IS TRUE);
END $refresh$;
