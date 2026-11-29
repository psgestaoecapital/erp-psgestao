-- GE › Financeiro › Permutas V2 — FATIA 4: ABATIMENTO EM UNIDADES + ADITIVOS (CEO 28/11, P0, spec 6b771fcf, tag permutas).
-- O contrato já é fixado em UNIDADES do índice (fatia 2). Esta fatia fecha a conta-corrente como o fichário real:
--   (a) CADA ABATIMENTO (NF de serviço/material, dinheiro) é convertido em UNIDADES pela cotação do índice na data do
--       pagamento — regra configurável por contrato (mês do pagamento ou mês anterior) — e o extrato mostra a cotação usada;
--   (b) VÍNCULO COM NF emitida na GE: a nota é ESCOLHIDA de uma lista (NF-e/NFS-e emitidas da empresa), sem redigitar, e a
--       MESMA NOTA NUNCA ABATE DUAS VEZES (índice único por contrato+nota, e por contrato+número+emissor quando digitada);
--   (c) ADITIVOS como subcontratos ligados (índice próprio registrado ou valor fixo), somados ao total da unidade;
--   (d) TOTAIS SEMPRE CALCULADOS pelo sistema: unidades do contrato, unidades pagas, saldo em unidades e saldo em R$ ao
--       índice vigente — nunca um total digitado.
-- RD-26: evolui hub_permuta* (só acrescenta). RD-38: auditado — nenhuma permuta real cadastrada; a trava de nota repetida é
-- partial-unique e foi provada sem duplicatas existentes. ADITIVA (ADD COLUMN nullable/with-default, tabela nova, índices
-- parciais, funções novas/estendidas): não apaga nem altera dado de cliente. RLS por empresa, escrita só por RPC com guarda
-- (fail-closed), REVOKE anon, soft-delete (RD-98).
--
-- ## Base legal (RD-104)
-- Correção monetária de contrato imobiliário por índice setorial: Lei 10.931/2004 art. 46 (atualização das obrigações do
-- incorporador por índice setorial, p.ex. INCC/CUB) e Lei 4.591/1964 (incorporação imobiliária). A conversão de cada
-- pagamento em "unidades do índice" é a própria expressão matemática do contrato (valor ÷ número-índice da data acordada),
-- não cria regra tributária nem de escrituração. A data de referência da cotação (mês do pagamento × mês anterior) segue a
-- cláusula do instrumento — por isso é CONFIGURÁVEL por contrato, nunca fixada pelo sistema. Confirmar com o contador/
-- jurídico antes do merge.

-- ── 1) Regra de cotação do abatimento, no contrato (padrão: mês do pagamento) ───────────────────────────────────────
ALTER TABLE public.hub_permuta
  ADD COLUMN IF NOT EXISTS regra_cotacao text NOT NULL DEFAULT 'mes_pagamento'
  CHECK (regra_cotacao IN ('mes_pagamento','mes_anterior'));

-- ── 1.1) Base de valor da nota no abatimento (revisão Eng. Chefe, RD-104 item c) ────────────────────────────────────
-- No fichário da construtora o abatimento é o valor ACORDADO da nota, normalmente o BRUTO (as retenções de ISS/INSS são
-- recolhidas pelo tomador e não reduzem o que a construtora reconhece). O sistema NÃO escolhe sozinho em silêncio: guarda
-- a preferência do contrato (padrão 'bruto') e mostra os DOIS valores na escolha da nota, com "?" explicando a diferença.
ALTER TABLE public.hub_permuta
  ADD COLUMN IF NOT EXISTS abater_pelo text NOT NULL DEFAULT 'bruto'
  CHECK (abater_pelo IN ('bruto','liquido'));

-- ── 2) hub_permuta_aditivo: subcontratos ligados (índice próprio ou valor fixo) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_aditivo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permuta_id    uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  descricao     text NOT NULL CHECK (length(btrim(descricao)) > 0),
  tipo          text NOT NULL DEFAULT 'indexado' CHECK (tipo IN ('indexado','fixo')),
  indice        text,                         -- só 'indexado': índice próprio do aditivo (ex.: INCC-M); se vazio, usa o do contrato
  data_base     date,                         -- só 'indexado': data-base da conversão do aditivo em unidades
  valor         numeric NOT NULL CHECK (valor >= 0),  -- 'indexado' = R$ na data-base; 'fixo' = R$ que não indexa
  obs           text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  deleted_by    uuid,
  delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_permuta_aditivo_permuta ON public.hub_permuta_aditivo (permuta_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_aditivo_company ON public.hub_permuta_aditivo (company_id) WHERE deleted_at IS NULL;

-- ── 2.1) Movimento pode abater um ADITIVO específico (revisão Eng. Chefe) ───────────────────────────────────────────
-- Opcional: o movimento aponta qual aditivo ele abate. Se o aditivo for FIXO, o pagamento é em R$ (não converte em
-- unidades e não mexe no principal); se for INDEXADO ou nulo, segue abatendo em unidades como hoje.
ALTER TABLE public.hub_permuta_movimento
  ADD COLUMN IF NOT EXISTS aditivo_id uuid REFERENCES public.hub_permuta_aditivo(id);
CREATE INDEX IF NOT EXISTS ix_permuta_mov_aditivo ON public.hub_permuta_movimento (aditivo_id) WHERE aditivo_id IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE public.hub_permuta_aditivo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_permuta_aditivo FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS permuta_aditivo_sel ON public.hub_permuta_aditivo;
CREATE POLICY permuta_aditivo_sel ON public.hub_permuta_aditivo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
GRANT SELECT ON public.hub_permuta_aditivo TO authenticated;
GRANT ALL ON public.hub_permuta_aditivo TO service_role;

-- ── 3) Trava: a MESMA NOTA nunca abate duas vezes no mesmo contrato ─────────────────────────────────────────────────
-- (a) nota escolhida da GE (vínculo por ref_tipo+ref_id); (b) nota digitada (número+emissor). Partial-unique: só linhas vivas.
CREATE UNIQUE INDEX IF NOT EXISTS ux_permuta_mov_ref
  ON public.hub_permuta_movimento (permuta_id, ref_tipo, ref_id)
  WHERE ref_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_permuta_mov_numnota
  ON public.hub_permuta_movimento (permuta_id, lower(btrim(num_nota)), COALESCE(lower(btrim(cnpj_emissor)),''))
  WHERE num_nota IS NOT NULL AND btrim(num_nota) <> '' AND deleted_at IS NULL;

-- ── 4) Helper: número-índice de uma competência (fonte única = indice_economico_serie, fatia 1) ─────────────────────
-- Último lançamento ativo com competência <= mês pedido (mesma regra de leitura da fatia 2).
CREATE OR REPLACE FUNCTION public.fn__permuta_indice_num(p_company uuid, p_indice text, p_mes date)
 RETURNS numeric
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT numero_indice
  FROM public.indice_economico_serie
  WHERE company_id = p_company AND upper(btrim(indice)) = upper(btrim(p_indice))
    AND competencia <= date_trunc('month', p_mes)::date AND deleted_at IS NULL
  ORDER BY competencia DESC LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_indice_num(uuid, text, date) FROM PUBLIC, anon;
-- Revisão gilberto-revisor (#6525, 28/11): helper interno (fn__) chamado só por
-- fn_permuta_extrato (SECURITY DEFINER, roda como dono). Sem GRANT a authenticated
-- para fechar leitura cross-tenant por caminho direto (critério 1). Zero impacto
-- funcional: as chamadas internas rodam como dono.
GRANT EXECUTE ON FUNCTION public.fn__permuta_indice_num(uuid, text, date) TO service_role;

-- ── 5) fn_permuta_regra_cotacao_salvar: define a regra da data de cotação do contrato ───────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_regra_cotacao_salvar(p_permuta_id uuid, p_regra text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_regra text;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  v_regra := lower(btrim(COALESCE(p_regra,'mes_pagamento')));
  IF v_regra NOT IN ('mes_pagamento','mes_anterior') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'regra_invalida'); END IF;
  UPDATE public.hub_permuta SET regra_cotacao = v_regra, atualizado_em = now()
   WHERE id = p_permuta_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true, 'regra_cotacao', v_regra);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_regra_cotacao_salvar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_regra_cotacao_salvar(uuid, text) TO authenticated, service_role;

-- ── 5.1) fn_permuta_abater_pelo_salvar: define se o abatimento usa o BRUTO ou o LÍQUIDO da nota ─────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_abater_pelo_salvar(p_permuta_id uuid, p_modo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_modo text;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  v_modo := lower(btrim(COALESCE(p_modo,'bruto')));
  IF v_modo NOT IN ('bruto','liquido') THEN RETURN jsonb_build_object('ok', false, 'erro', 'modo_invalido'); END IF;
  UPDATE public.hub_permuta SET abater_pelo = v_modo, atualizado_em = now()
   WHERE id = p_permuta_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true, 'abater_pelo', v_modo);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_abater_pelo_salvar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_abater_pelo_salvar(uuid, text) TO authenticated, service_role;

-- ── 6) fn_permuta_aditivo_add / fn_permuta_aditivo_excluir ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_aditivo_add(
  p_permuta_id uuid, p_descricao text, p_tipo text, p_valor numeric,
  p_indice text DEFAULT NULL, p_data_base date DEFAULT NULL, p_obs text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_tipo text; v_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF COALESCE(btrim(p_descricao),'') = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'descricao_obrigatoria'); END IF;
  IF COALESCE(p_valor,0) < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido'); END IF;
  v_tipo := lower(btrim(COALESCE(p_tipo,'indexado')));
  IF v_tipo NOT IN ('indexado','fixo') THEN v_tipo := 'indexado'; END IF;
  IF v_tipo = 'indexado' AND p_data_base IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_base_obrigatoria_indexado'); END IF;
  INSERT INTO public.hub_permuta_aditivo (permuta_id, company_id, descricao, tipo, indice, data_base, valor, obs, criado_por)
  VALUES (p_permuta_id, v_company, btrim(p_descricao), v_tipo,
          CASE WHEN v_tipo='indexado' THEN NULLIF(btrim(p_indice),'') END,
          CASE WHEN v_tipo='indexado' THEN p_data_base END,
          COALESCE(p_valor,0), NULLIF(btrim(p_obs),''), auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_aditivo_add(uuid, text, text, numeric, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_aditivo_add(uuid, text, text, numeric, text, date, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_aditivo_excluir(p_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_aditivo WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta_aditivo
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = NULLIF(btrim(p_motivo),''), atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_aditivo_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_aditivo_excluir(uuid, text) TO authenticated, service_role;

-- ── 7) fn_permuta_movimento_add (ESTENDIDA): trava de nota repetida + aditivo_id opcional ───────────────────────────
-- A assinatura ganha p_aditivo_id (novo parâmetro ao fim). Remove a versão antiga (11 args) para não deixar sobrecarga
-- ambígua no PostgREST — provado: nenhuma outra função/trigger do banco chama a função (só a tela).
DROP FUNCTION IF EXISTS public.fn_permuta_movimento_add(uuid, text, date, numeric, date, text, text, uuid, text, uuid, text);
CREATE OR REPLACE FUNCTION public.fn_permuta_movimento_add(
  p_permuta_id uuid, p_tipo text, p_competencia date, p_valor numeric, p_data date,
  p_num_nota text, p_cnpj_emissor text, p_empresa_emissora_id uuid DEFAULT NULL::uuid,
  p_ref_tipo text DEFAULT NULL::text, p_ref_id uuid DEFAULT NULL::uuid, p_obs text DEFAULT NULL::text,
  p_aditivo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_id uuid; v_adit_ok boolean;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF p_tipo NOT IN ('material','servico','dinheiro','imovel') THEN RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido'); END IF;
  -- se indicar aditivo, ele tem de ser deste contrato e estar vivo
  IF p_aditivo_id IS NOT NULL THEN
    SELECT true INTO v_adit_ok FROM public.hub_permuta_aditivo
      WHERE id = p_aditivo_id AND permuta_id = p_permuta_id AND company_id = v_company AND deleted_at IS NULL;
    IF NOT COALESCE(v_adit_ok,false) THEN RETURN jsonb_build_object('ok', false, 'erro', 'aditivo_invalido'); END IF;
  END IF;
  -- trava explícita (além do índice único): a mesma NF não abate 2x neste contrato
  IF p_ref_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.hub_permuta_movimento
       WHERE permuta_id = p_permuta_id AND ref_tipo IS NOT DISTINCT FROM p_ref_tipo AND ref_id = p_ref_id AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_ja_lancada'); END IF;
  IF NULLIF(btrim(p_num_nota),'') IS NOT NULL AND EXISTS (SELECT 1 FROM public.hub_permuta_movimento
       WHERE permuta_id = p_permuta_id AND lower(btrim(num_nota)) = lower(btrim(p_num_nota))
         AND COALESCE(lower(btrim(cnpj_emissor)),'') = COALESCE(lower(btrim(p_cnpj_emissor)),'') AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_ja_lancada'); END IF;
  INSERT INTO public.hub_permuta_movimento (permuta_id, company_id, tipo, competencia, valor, data, num_nota,
    cnpj_emissor, empresa_emissora_id, ref_tipo, ref_id, obs, aditivo_id, criado_por)
  VALUES (p_permuta_id, v_company, p_tipo, p_competencia, COALESCE(p_valor,0), COALESCE(p_data, current_date),
    NULLIF(btrim(p_num_nota),''), NULLIF(btrim(p_cnpj_emissor),''), p_empresa_emissora_id, p_ref_tipo, p_ref_id,
    NULLIF(btrim(p_obs),''), p_aditivo_id, auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'nota_ja_lancada');
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_movimento_add(uuid, text, date, numeric, date, text, text, uuid, text, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_movimento_add(uuid, text, date, numeric, date, text, text, uuid, text, uuid, text, uuid) TO authenticated, service_role;

-- ── 8) fn_permuta_notas_disponiveis: NF-e/NFS-e emitidas da empresa p/ ESCOLHER (sem digitar) ───────────────────────
-- Exclui notas canceladas e as que já abatem QUALQUER permuta (não abate 2x). Busca opcional por número/tomador.
CREATE OR REPLACE FUNCTION public.fn_permuta_notas_disponiveis(p_permuta_id uuid, p_busca text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_q text; v_out jsonb; v_abater text;
BEGIN
  SELECT company_id, COALESCE(abater_pelo,'bruto') INTO v_company, v_abater
    FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;
  v_q := NULLIF(btrim(lower(COALESCE(p_busca,''))),'');
  -- Devolve SEMPRE os dois valores (bruto × líquido). O sugerido segue a preferência do contrato (abater_pelo), mas a
  -- tela mostra os dois lado a lado com "?" — o sistema não escolhe sozinho em silêncio (RD-104 item c).
  SELECT COALESCE(jsonb_agg(n ORDER BY (n->>'data_emissao') DESC), '[]'::jsonb) INTO v_out FROM (
    SELECT jsonb_build_object('ref_tipo','nfse_emitida','ref_id', e.id, 'modelo','NFS-e',
             'numero', e.numero, 'serie', e.serie, 'data_emissao', e.data_emissao::date,
             'valor_bruto', round(COALESCE(e.valor_bruto, e.valor_servicos, 0),2),
             'valor_liquido', round(COALESCE(e.valor_liquido, e.valor_servicos, 0),2),
             'valor', round(CASE WHEN v_abater='liquido' THEN COALESCE(e.valor_liquido, e.valor_servicos, 0)
                                 ELSE COALESCE(e.valor_bruto, e.valor_servicos, 0) END, 2),
             'tomador', COALESCE(e.tomador_razao_social,''),
             'documento', COALESCE(e.tomador_cnpj, e.tomador_cpf, ''),
             'descricao', COALESCE(e.descricao_servico,'')) n
    FROM public.erp_nfse_emitidas e
    WHERE e.company_id = v_company AND COALESCE(e.status,'') NOT IN ('cancelada','rejeitada') AND e.cancelado_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.hub_permuta_movimento m
                      WHERE m.ref_tipo='nfse_emitida' AND m.ref_id = e.id AND m.deleted_at IS NULL)
      AND (v_q IS NULL OR lower(COALESCE(e.numero,'')) LIKE '%'||v_q||'%'
           OR lower(COALESCE(e.tomador_razao_social,'')) LIKE '%'||v_q||'%')
    UNION ALL
    -- NF-e (produtos) não carrega retenção de serviço: bruto = líquido = valor_total (honesto, sem inventar dedução)
    SELECT jsonb_build_object('ref_tipo','nfe_emitida','ref_id', e.id, 'modelo','NF-e',
             'numero', e.numero, 'serie', e.serie, 'data_emissao', e.data_emissao::date,
             'valor_bruto', round(COALESCE(e.valor_total,0),2),
             'valor_liquido', round(COALESCE(e.valor_total,0),2),
             'valor', round(COALESCE(e.valor_total,0),2),
             'tomador', COALESCE(e.destinatario_razao_social,''),
             'documento', COALESCE(e.destinatario_cnpj, e.destinatario_cpf, ''),
             'descricao', COALESCE(e.natureza_operacao,'')) n
    FROM public.erp_nfe_emitidas e
    WHERE e.company_id = v_company AND COALESCE(e.status,'') NOT IN ('cancelada','rejeitada') AND e.cancelado_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.hub_permuta_movimento m
                      WHERE m.ref_tipo='nfe_emitida' AND m.ref_id = e.id AND m.deleted_at IS NULL)
      AND (v_q IS NULL OR lower(COALESCE(e.numero,'')) LIKE '%'||v_q||'%'
           OR lower(COALESCE(e.destinatario_razao_social,'')) LIKE '%'||v_q||'%')
  ) z;
  RETURN jsonb_build_object('ok', true, 'abater_pelo', v_abater, 'notas', v_out);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_notas_disponiveis(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_notas_disponiveis(uuid, text) TO authenticated, service_role;

-- ── 9) fn_permuta_extrato (ESTENDIDA, MESMA assinatura): cotação+unidades por movimento, aditivos e TOTAIS em unidades ─
CREATE OR REPLACE FUNCTION public.fn_permuta_extrato(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_out jsonb; c RECORD; h public.hub_permuta%ROWTYPE;
  v_num_base numeric; v_num_vig numeric;
  v_un_principal numeric; v_un_aditivos numeric; v_un_contrato numeric;
  v_reais_fixos numeric; v_un_pagas numeric; v_saldo_un numeric; v_saldo_rs numeric;
  v_reais_pagos_fixo numeric; v_reais_fixo_saldo numeric;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  v_company := h.company_id;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;
  SELECT * INTO c FROM public.fn__permuta_calc(p_permuta_id);

  -- número-índice da data-base e o vigente (último lançamento) do índice do contrato
  IF h.indice_reajuste IS NOT NULL THEN
    IF h.data_base IS NOT NULL THEN
      v_num_base := public.fn__permuta_indice_num(v_company, h.indice_reajuste, h.data_base);
    END IF;
    v_num_vig := public.fn__permuta_indice_num(v_company, h.indice_reajuste, current_date);
  END IF;
  v_un_principal := CASE WHEN COALESCE(v_num_base,0) > 0 THEN round(COALESCE(h.valor_permuta,0)/v_num_base, 6) END;

  -- aditivos: indexado soma em unidades do índice do contrato (a partir da sua data-base); fixo soma em R$ (não indexa)
  SELECT
    COALESCE(sum(CASE WHEN a.tipo='indexado'
      THEN a.valor / NULLIF(public.fn__permuta_indice_num(v_company, COALESCE(a.indice, h.indice_reajuste), a.data_base),0)
      END), 0),
    COALESCE(sum(CASE WHEN a.tipo='fixo' THEN a.valor END), 0)
  INTO v_un_aditivos, v_reais_fixos
  FROM public.hub_permuta_aditivo a WHERE a.permuta_id = p_permuta_id AND a.deleted_at IS NULL;

  v_un_contrato := COALESCE(v_un_principal,0) + COALESCE(v_un_aditivos,0);

  -- unidades pagas: cada movimento convertido pela cotação do índice na data do pagamento (regra do contrato).
  -- EXCEÇÃO (revisão): movimento que abate um aditivo FIXO é pago em R$ — não vira unidades nem mexe no principal.
  SELECT
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE
           m.valor / NULLIF(public.fn__permuta_indice_num(v_company, h.indice_reajuste,
             CASE WHEN h.regra_cotacao='mes_anterior'
                  THEN (date_trunc('month', m.data) - interval '1 month')::date
                  ELSE m.data END), 0) END), 0),
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN m.valor END), 0)
    INTO v_un_pagas, v_reais_pagos_fixo
  FROM public.hub_permuta_movimento m
  LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = m.aditivo_id AND ad.deleted_at IS NULL
  WHERE m.permuta_id = p_permuta_id AND m.deleted_at IS NULL;

  v_reais_fixo_saldo := COALESCE(v_reais_fixos,0) - COALESCE(v_reais_pagos_fixo,0);
  v_saldo_un := round(v_un_contrato - COALESCE(v_un_pagas,0), 6);
  v_saldo_rs := CASE WHEN COALESCE(v_num_vig,0) > 0
                     THEN round(v_saldo_un * v_num_vig + v_reais_fixo_saldo, 2) END;

  SELECT jsonb_build_object('ok', true,
    'cabecalho', (SELECT jsonb_build_object('id', pm.id, 'ativo_descr', pm.ativo_descr, 'contratante', pm.contratante,
        'obra_id', pm.obra_id, 'obra', coalesce(ob.nome,''), 'tipo_contrato', pm.tipo_contrato,
        'indice_reajuste', pm.indice_reajuste, 'data_base', pm.data_base, 'regra_cotacao', pm.regra_cotacao,
        'valor_permuta', round(c.valor_permuta,2), 'reajuste_acum', round(c.reajuste_acum,2),
        'valor_atualizado', round(c.valor_atualizado,2), 'quitado', round(c.quitado,2), 'saldo', round(c.saldo,2),
        'status', c.status_calc,
        -- fatia 4 — totais em unidades (sempre calculados):
        'numero_indice_base', v_num_base, 'numero_indice_vigente', v_num_vig,
        'unidades_principal', v_un_principal, 'unidades_aditivos', round(COALESCE(v_un_aditivos,0),6),
        'unidades_contrato', round(v_un_contrato,6), 'unidades_pagas', round(COALESCE(v_un_pagas,0),6),
        'saldo_unidades', v_saldo_un, 'saldo_reais_indexado', v_saldo_rs, 'reais_fixos', round(COALESCE(v_reais_fixos,0),2),
        'reais_fixos_pagos', round(COALESCE(v_reais_pagos_fixo,0),2), 'reais_fixos_saldo', round(v_reais_fixo_saldo,2))
      FROM public.hub_permuta pm LEFT JOIN public.projetos_obras ob ON ob.id = pm.obra_id WHERE pm.id = p_permuta_id),
    'aditivos', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'descricao', a.descricao, 'tipo', a.tipo,
        'indice', a.indice, 'data_base', a.data_base, 'valor', round(a.valor,2),
        'unidades', CASE WHEN a.tipo='indexado'
          THEN round(a.valor / NULLIF(public.fn__permuta_indice_num(v_company, COALESCE(a.indice, h.indice_reajuste), a.data_base),0), 6) END,
        -- aditivo FIXO: quanto já foi pago em R$ e o saldo que falta (nunca entra em unidades)
        'pago', CASE WHEN a.tipo='fixo' THEN round(COALESCE((SELECT sum(mm.valor) FROM public.hub_permuta_movimento mm
                   WHERE mm.aditivo_id = a.id AND mm.deleted_at IS NULL),0),2) END,
        'saldo', CASE WHEN a.tipo='fixo' THEN round(a.valor - COALESCE((SELECT sum(mm.valor) FROM public.hub_permuta_movimento mm
                   WHERE mm.aditivo_id = a.id AND mm.deleted_at IS NULL),0),2) END,
        'obs', a.obs) ORDER BY a.criado_em)
      FROM public.hub_permuta_aditivo a WHERE a.permuta_id = p_permuta_id AND a.deleted_at IS NULL), '[]'::jsonb),
    'reajustes', COALESCE((SELECT jsonb_agg(jsonb_build_object('competencia', competencia, 'indice_valor', indice_valor, 'valor_reajuste', round(valor_reajuste,2)) ORDER BY competencia)
        FROM public.hub_permuta_reajuste WHERE permuta_id = p_permuta_id), '[]'::jsonb),
    'meses', COALESCE((SELECT jsonb_agg(m ORDER BY (m->>'competencia')) FROM (
        SELECT jsonb_build_object('competencia', mv.competencia, 'total', round(sum(mv.valor),2),
                 'movimentos', jsonb_agg(jsonb_build_object('id', mv.id, 'data', mv.data, 'tipo', mv.tipo, 'num_nota', mv.num_nota,
                   'cnpj_emissor', mv.cnpj_emissor, 'ref_tipo', mv.ref_tipo, 'ref_id', mv.ref_id, 'valor', round(mv.valor,2), 'obs', mv.obs,
                   -- aditivo abatido por este movimento (quando houver); fixo = pago em R$, não vira unidades
                   'aditivo_id', mv.aditivo_id, 'aditivo_descr', ad.descricao, 'abate_fixo', (ad.tipo = 'fixo'),
                   -- cotação usada e unidades abatidas por movimento (regra do contrato); nulo quando abate aditivo fixo (R$)
                   'competencia_cotacao', (CASE WHEN h.regra_cotacao='mes_anterior'
                        THEN (date_trunc('month', mv.data) - interval '1 month')::date ELSE date_trunc('month', mv.data)::date END),
                   'cotacao_usada', CASE WHEN ad.tipo='fixo' THEN NULL ELSE public.fn__permuta_indice_num(v_company, h.indice_reajuste,
                        CASE WHEN h.regra_cotacao='mes_anterior' THEN (date_trunc('month', mv.data) - interval '1 month')::date ELSE mv.data END) END,
                   'unidades_abatidas', CASE WHEN ad.tipo='fixo' THEN NULL ELSE round(mv.valor / NULLIF(public.fn__permuta_indice_num(v_company, h.indice_reajuste,
                        CASE WHEN h.regra_cotacao='mes_anterior' THEN (date_trunc('month', mv.data) - interval '1 month')::date ELSE mv.data END),0), 6) END
                 ) ORDER BY mv.data, mv.criado_em)) m
        FROM public.hub_permuta_movimento mv
        LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = mv.aditivo_id AND ad.deleted_at IS NULL
        WHERE mv.permuta_id = p_permuta_id AND mv.deleted_at IS NULL
        GROUP BY mv.competencia) z), '[]'::jsonb)
  ) INTO v_out;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_extrato(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_extrato(uuid) TO authenticated, service_role;

-- ── 10) Ajuda "?" (RD-95) dos campos novos da fatia 4 ───────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.regra_cotacao','/dashboard/gestao-empresarial/permutas','Abatimento','Data da cotação do índice',
   'Escolha se cada pagamento usa a cotação do índice do MÊS DO PAGAMENTO ou do MÊS ANTERIOR.',
   'Define qual número-índice converte o pagamento em unidades — é o que faz o fichário fechar centavo a centavo.',
   'Mês anterior: um pagamento em 02/09 usa o índice de agosto.',
   'Trocar a regra depois de já ter abatimentos e mudar o saldo sem avisar o cliente.',
   'gestao_empresarial',200,1,'publicado'),
  ('ge.permutas.abatimento_nota','/dashboard/gestao-empresarial/permutas','Abatimento','Nota do abatimento',
   'Escolha a NF-e/NFS-e já emitida na GE em vez de digitar; o número e o valor vêm da nota.',
   'Liga o abatimento à nota real e impede lançar a MESMA nota duas vezes no contrato.',
   'Selecionar a NFS-e 975 de 30/01 em vez de redigitar número e valor.',
   'Digitar a nota à mão quando ela já existe na GE — pode duplicar o abatimento.',
   'gestao_empresarial',210,1,'publicado'),
  ('ge.permutas.abatimento_cotacao','/dashboard/gestao-empresarial/permutas','Abatimento','Cotação usada / unidades abatidas',
   'O sistema mostra, por pagamento, a cotação do índice aplicada e quantas unidades foram abatidas. Não é digitado.',
   'Deixa auditável como cada R$ virou unidades — é a conferência contra o fichário da construtora.',
   'R$ 10.000 ÷ 1.225,398 (jan/26) = 8,160564 unidades.',
   'Comparar unidades sem olhar a cotação usada (a data da cotação muda o resultado).',
   'gestao_empresarial',220,1,'publicado'),
  ('ge.permutas.aditivo_tipo','/dashboard/gestao-empresarial/permutas','Aditivos','Tipo do aditivo',
   'Indexado = tem índice próprio e data-base (vira unidades); Fixo = um valor em R$ que não indexa.',
   'Soma o aditivo ao total da unidade da forma certa: em unidades (indexado) ou em R$ (fixo).',
   'Indexado para um acréscimo de área corrigido pelo INCC; Fixo para um acerto pontual em dinheiro.',
   'Marcar como fixo um aditivo que deveria corrigir pelo índice (congela o valor).',
   'gestao_empresarial',230,1,'publicado'),
  ('ge.permutas.aditivo_valor','/dashboard/gestao-empresarial/permutas','Aditivos','Valor do aditivo (R$)',
   'O valor em reais do aditivo na data-base (indexado) ou o valor fixo (fixo).',
   'Entra no total da unidade: convertido em unidades (indexado) ou somado em R$ (fixo).',
   'R$ 50.000,00 na data-base de 01/03/2025.',
   'Informar valor de aditivo indexado sem a data-base — sem ela não há conversão.',
   'gestao_empresarial',240,1,'publicado'),
  ('ge.permutas.saldo_unidades','/dashboard/gestao-empresarial/permutas','Totais','Saldo em unidades / em R$',
   'O sistema calcula sozinho: unidades do contrato (principal + aditivos indexados) menos unidades pagas; o R$ é o saldo em unidades × índice vigente.',
   'É o saldo devedor real, igual ao fichário — nunca um total digitado.',
   '342,601608 unidades × 1.301,724 = R$ 445.972,74.',
   'Usar um total digitado do cabeçalho da planilha em vez do saldo calculado.',
   'gestao_empresarial',250,1,'publicado'),
  ('ge.permutas.abater_pelo','/dashboard/gestao-empresarial/permutas','Abatimento','Abater pelo valor',
   'Escolha se o abatimento usa o valor BRUTO da nota (padrão) ou o LÍQUIDO (após retenções de ISS/INSS).',
   'No fichário da construtora vale o valor acordado da nota, em geral o BRUTO — as retenções são recolhidas pelo tomador e não reduzem o que a construtora reconhece. A escolha da nota mostra os dois para conferir.',
   'NFS-e de R$ 10.000 com R$ 500 de ISS retido: bruto R$ 10.000 (padrão), líquido R$ 9.500.',
   'Deixar no líquido por engano e abater menos do que o contrato combinou.',
   'gestao_empresarial',205,1,'publicado'),
  ('ge.permutas.mov_aditivo','/dashboard/gestao-empresarial/permutas','Abatimento','Abater um aditivo',
   'Opcional: diga qual aditivo este pagamento abate. Se o aditivo for FIXO, o pagamento é em R$ e baixa a parcela do aditivo — não vira unidades nem mexe no principal.',
   'Permite quitar um aditivo de valor fixo (sem índice) em dinheiro, sem distorcer as unidades do contrato.',
   'Pagamento de R$ 521,70 no 2º aditivo fixo: baixa a parcela do aditivo e não altera as unidades do principal.',
   'Apontar um aditivo indexado esperando pagar em R$ — indexado sempre converte em unidades.',
   'gestao_empresarial',215,1,'publicado');
