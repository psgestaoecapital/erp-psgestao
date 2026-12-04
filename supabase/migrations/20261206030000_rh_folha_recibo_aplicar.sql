-- RH · Folha do Domínio — APLICAR o recibo ao cadastro e às fichas de custo (aditiva)
-- Tarefa CEO/Eng. Chefe (e557ac54 + adendo c7e9f533), Frioeste. Depende das colunas da
-- fundação (#7545, migration 20261206013000) e do núcleo do leitor (#7548).
-- Slice: depois que o recibo é lido e gravado em folha_competencia (origem='pdf_leitor'),
-- o RH confirma e o sistema (1) ATUALIZA o cadastro do funcionário (salário base, cargo,
-- CBO; admissão só se vazia; matrícula só se vazia e casada por nome) e (2) CRIA a ficha
-- de custo de mão de obra (erp_mao_obra_custo) para quem ainda não tem, via a função
-- oficial fn_mao_obra_ficha_salvar (guarda de gestor, componentes, encargos). Pró-labore
-- (CBO 252105) e quem já tem ficha aberta são PULADOS. Nunca inativa ninguém.
-- LGPD/segurança: SECURITY DEFINER com guarda de empresa + gestor; execução só a
-- authenticated (a RLS/guarda filtra); NUNCA a anon/PUBLIC. Idempotente: re-rodar não
-- duplica ficha (pula quem já tem) e re-aplica o cadastro com o mesmo resultado.

-- 1. Ajuda (RD-95) dos novos elementos da tela de folha (Recibo) ------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('industrial.folha.recibo.preview', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Prévia do recibo lido',
   'Confira a competência, o nº de funcionários e os totais antes de confirmar.',
   'Mostra o que será gravado do Recibo de Pagamento do Domínio: competência, nº de recibos (já sem a 2ª via), total de vencimentos, descontos e líquido, além de divergências de conferência e quem não casou com o cadastro.',
   'Novembro/2026 · 163 funcionários · vencimentos R$ 519.782,98.',
   'Totais mascarados ("*********") no arquivo aparecem como "sem valor" — reexporte o recibo sem máscara para conferir.',
   'industrial', 20, 'publicado'),
  ('industrial.folha.recibo.aplicar', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Confirmar e aplicar ao cadastro',
   'Clique para gravar a folha e atualizar o cadastro e as fichas de custo.',
   'Grava o recibo na competência, atualiza o cadastro de cada funcionário (salário base, cargo, CBO) e cria a ficha de custo de quem ainda não tem. Pró-labore (sócios) e quem já tem ficha são preservados; ninguém é inativado.',
   'Confirmar → 156 cadastros atualizados · 149 fichas de custo criadas.',
   'Sem acesso de gestor/RH o sistema recusa — fale com o RH ou a diretoria.',
   'industrial', 21, 'publicado'),
  ('industrial.folha.custo.remuneracao', '/dashboard/industrial/folha', 'Folha de Pagamento',
   'Salário base × remuneração',
   'Apenas leitura: compara o salário base com a remuneração total do mês.',
   'O salário base é o piso do cargo; a remuneração é tudo que o funcionário recebeu no mês (base + adicionais + extras). O custo da empresa parte da remuneração, não do salário base.',
   'Salário base R$ 2.000,00 · remuneração do mês R$ 2.730,00.',
   'Confundir salário base com custo total — o custo inclui encargos (FGTS, INSS patronal).',
   'industrial', 22, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 2. fn_rh_folha_aplicar: casa o recibo com o cadastro, atualiza e cria fichas ----------
CREATE OR REPLACE FUNCTION public.fn_rh_folha_aplicar(p_company_id uuid, p_competencia date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  fc            record;
  v_cf          public.compliance_funcionarios%rowtype;
  v_match       text;
  v_cbo         text;
  v_funcao      uuid;
  v_insalub     numeric;
  v_noturno     numeric;
  v_comps       jsonb;
  n_casados     int := 0;
  n_atualizados int := 0;
  n_fichas      int := 0;
  n_prolabore   int := 0;
  n_ja_ficha    int := 0;
  arr_sem_funcao  jsonb := '[]'::jsonb;
  arr_nao_casados jsonb := '[]'::jsonb;
  arr_mudancas    jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);  -- só gestor/RH/diretoria (auth.uid())

  FOR fc IN
    SELECT * FROM public.folha_competencia
     WHERE company_id = p_company_id AND competencia = p_competencia AND origem = 'pdf_leitor'
     ORDER BY matricula
  LOOP
    -- 1) localizar o funcionário: por matrícula (numérica, ignorando zeros à esquerda —
    --    o cadastro guarda "01191" e o recibo traz 1191); se não achar e houver nome, por nome.
    v_cf := NULL; v_match := 'matricula';
    SELECT * INTO v_cf FROM public.compliance_funcionarios
      WHERE company_id = p_company_id
        AND NULLIF(regexp_replace(COALESCE(matricula, ''), '\D', '', 'g'), '')::bigint = fc.matricula
      LIMIT 1;
    IF v_cf.id IS NULL AND COALESCE(btrim(fc.nome), '') <> '' THEN
      SELECT * INTO v_cf FROM public.compliance_funcionarios
        WHERE company_id = p_company_id AND upper(btrim(nome_completo)) = upper(btrim(fc.nome)) LIMIT 1;
      v_match := 'nome';
    END IF;
    IF v_cf.id IS NULL THEN
      arr_nao_casados := arr_nao_casados || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome);
      CONTINUE;
    END IF;
    n_casados := n_casados + 1;
    v_cbo := COALESCE(NULLIF(fc.cbo, ''), v_cf.cbo);

    -- 2) atualizar o cadastro (log antes/depois no retorno). Admissão só se vazia;
    --    matrícula só preenche quando estava vazia E o casamento foi por nome.
    arr_mudancas := arr_mudancas || jsonb_build_object(
      'matricula', fc.matricula, 'casou_por', v_match,
      'antes', jsonb_build_object('salario_base', v_cf.salario_base, 'cargo', v_cf.cargo, 'cbo', v_cf.cbo,
                                  'data_admissao', v_cf.data_admissao, 'matricula', v_cf.matricula),
      'depois', jsonb_build_object('salario_base', fc.salario_base,
                                  'cargo', COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo),
                                  'cbo', COALESCE(NULLIF(fc.cbo, ''), v_cf.cbo),
                                  'data_admissao', COALESCE(v_cf.data_admissao, fc.admissao)));
    UPDATE public.compliance_funcionarios SET
      salario_base  = fc.salario_base,
      cargo         = COALESCE(NULLIF(fc.cargo, ''), cargo),
      cbo           = COALESCE(NULLIF(fc.cbo, ''), cbo),
      data_admissao = COALESCE(data_admissao, fc.admissao),
      matricula     = CASE WHEN (matricula IS NULL OR btrim(matricula) = '') AND v_match = 'nome'
                           THEN fc.matricula::text ELSE matricula END,
      updated_at    = now()
    WHERE id = v_cf.id;
    n_atualizados := n_atualizados + 1;

    -- 3) ficha de custo: pró-labore (CBO 252105) e quem já tem ficha aberta ficam de fora.
    IF v_cbo = '252105' THEN n_prolabore := n_prolabore + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.erp_mao_obra_custo WHERE funcionario_id = v_cf.id AND vigencia_fim IS NULL) THEN
      n_ja_ficha := n_ja_ficha + 1; CONTINUE;
    END IF;
    -- função pelo NOME DO CARGO (as funções da Frioeste não têm CBO preenchido; o cargo
    -- casa com o nome da função em 209/256). Tenta o cargo do recibo e, se não casar, o
    -- cargo que já estava no cadastro. Sem match → relata, NÃO cria ficha às cegas.
    v_funcao := NULL;
    SELECT id INTO v_funcao FROM public.erp_funcao_mao_obra
      WHERE company_id = p_company_id AND ativo
        AND upper(btrim(nome)) = upper(btrim(COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo, '')))
        AND btrim(COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo, '')) <> ''
      ORDER BY created_at LIMIT 1;
    IF v_funcao IS NULL AND NULLIF(btrim(v_cf.cargo), '') IS NOT NULL THEN
      SELECT id INTO v_funcao FROM public.erp_funcao_mao_obra
        WHERE company_id = p_company_id AND ativo AND upper(btrim(nome)) = upper(btrim(v_cf.cargo))
        ORDER BY created_at LIMIT 1;
    END IF;
    IF v_funcao IS NULL THEN
      arr_sem_funcao := arr_sem_funcao || jsonb_build_object('matricula', fc.matricula, 'nome', fc.nome, 'cbo', v_cbo, 'cargo', COALESCE(NULLIF(fc.cargo, ''), v_cf.cargo));
      CONTINUE;
    END IF;
    -- insalubridade (verbas 16/17) e adicional noturno (verba 26) desta competência.
    SELECT COALESCE(sum(valor), 0) INTO v_insalub FROM public.folha_verba
      WHERE company_id = p_company_id AND competencia = p_competencia AND matricula = fc.matricula
        AND origem = 'pdf_leitor' AND codigo_verba IN ('16', '17');
    SELECT COALESCE(sum(valor), 0) INTO v_noturno FROM public.folha_verba
      WHERE company_id = p_company_id AND competencia = p_competencia AND matricula = fc.matricula
        AND origem = 'pdf_leitor' AND codigo_verba = '26';
    v_comps := jsonb_build_array(
      jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'descricao', 'Salário base', 'valor', COALESCE(fc.salario_base, 0)));
    IF v_insalub > 0 THEN
      v_comps := v_comps || jsonb_build_object('tipo', 'adicional', 'subtipo', 'insalubridade',
        'descricao', 'Insalubridade (folha ' || to_char(p_competencia, 'MM/YYYY') || ')', 'valor', v_insalub);
    END IF;
    IF v_noturno > 0 THEN
      v_comps := v_comps || jsonb_build_object('tipo', 'adicional', 'subtipo', 'noturno',
        'descricao', 'Adicional noturno (folha ' || to_char(p_competencia, 'MM/YYYY') || ')', 'valor', v_noturno);
    END IF;

    PERFORM public.fn_mao_obra_ficha_salvar(
      p_company_id,
      jsonb_build_object(
        'tipo', 'pessoa', 'funcionario_id', v_cf.id, 'funcao_id', v_funcao,
        'vinculo', 'clt', 'forma_pagamento', 'mensal', 'componentes', v_comps,
        'vigencia_inicio', to_char(p_competencia, 'YYYY-MM-DD'),
        'observacao', 'Ficha criada da folha ' || to_char(p_competencia, 'MM/YYYY') || ' (recibo do Domínio).'),
      NULL);
    n_fichas := n_fichas + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true, 'competencia', to_char(p_competencia, 'YYYY-MM-DD'),
    'casados', n_casados, 'cadastro_atualizados', n_atualizados, 'fichas_criadas', n_fichas,
    'pulados_prolabore', n_prolabore, 'ja_tinham_ficha', n_ja_ficha,
    'sem_funcao', arr_sem_funcao, 'nao_casados', arr_nao_casados,
    'mudancas', (SELECT jsonb_agg(x) FROM (SELECT x FROM jsonb_array_elements(arr_mudancas) x LIMIT 300) s));
END
$function$;

REVOKE ALL ON FUNCTION public.fn_rh_folha_aplicar(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_aplicar(uuid, date) TO authenticated;
