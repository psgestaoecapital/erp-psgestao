-- GE › Financeiro › Permutas V2 — FATIA 2: CONTRATO INDEXADO (CEO 28/11, spec 6b771fcf, tag permutas).
-- A permuta indexada vira um CONTRATO EM UNIDADES do índice: o valor em reais da data-base, dividido pelo número-índice
-- daquela competência (fonte única = indice_economico_serie, fatia 1), fixa o contrato em UNIDADES (ex.: 636,386621 un.).
-- Daí para a frente, saldo e abatimentos são sempre lidos em unidades e reconvertidos para R$ pelo índice vigente — é assim
-- que o fichário real da construtora fecha centavo a centavo (1601: 636,386621 un. no contrato; 1603: saldo 237,454226 un.).
-- Esta fatia entrega: (a) a UNIDADE do contrato estruturada (edifício, tipo, número) + a data prevista das chaves;
-- (b) as PARTES do contrato (proprietário, contratante e intervenientes — vários nomes); (c) o VALOR EM UNIDADES calculado
-- pelo sistema (nunca digitado) a partir do índice + data-base do contrato. Fatias seguintes: cronograma/chaves, abatimento
-- por NF, aditivos, fichário PDF e importação.
-- RD-26: evolui o modelo (hub_permuta* já existe; só acrescenta). RD-38: auditado — nenhum dado de unidade/parte/índice-base
-- existe hoje; esta migration é ADITIVA (ADD COLUMN nullable, tabela nova, funções novas/estendidas), não apaga nem altera
-- dado de cliente. RLS por empresa, escrita só por RPC com guarda (fail-closed), REVOKE anon, soft-delete (RD-98).
--
-- ## Base legal (RD-104)
-- Correção monetária de contrato imobiliário por índice setorial: Lei 10.931/2004 art. 46 (atualização das obrigações do
-- incorporador por índice setorial, p.ex. INCC) e Lei 4.591/1964 (incorporação imobiliária). O "valor em unidades" aqui é
-- apenas a expressão matemática do próprio contrato (valor da data-base ÷ número-índice da data-base), não uma nova regra
-- tributária nem de escrituração. A fórmula definitiva e a cláusula de reajuste são do instrumento contratual; o sistema só
-- registra e calcula. Confirmar com o contador/jurídico antes do merge.

-- ── 1) Colunas aditivas em hub_permuta: unidade estruturada + data prevista das chaves ─────────────────────────────
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS unidade_edificio      text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS unidade_tipo          text;  -- 'apto','box','sala','loja','casa','terreno','outro'
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS unidade_numero        text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS data_prevista_chaves  date;

-- ── 2) hub_permuta_parte: as partes do contrato (vários nomes) ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_parte (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permuta_id    uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  papel         text NOT NULL DEFAULT 'proprietario'
                CHECK (papel IN ('proprietario','contratante','interveniente','procurador','outro')),
  nome          text NOT NULL CHECK (length(btrim(nome)) > 0),
  documento     text,                                                        -- CPF/CNPJ (livre; só registro)
  obs           text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  deleted_by    uuid,
  delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_permuta_parte_permuta ON public.hub_permuta_parte (permuta_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_parte_company ON public.hub_permuta_parte (company_id) WHERE deleted_at IS NULL;

ALTER TABLE public.hub_permuta_parte ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_permuta_parte FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS permuta_parte_sel ON public.hub_permuta_parte;
CREATE POLICY permuta_parte_sel ON public.hub_permuta_parte FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
GRANT SELECT ON public.hub_permuta_parte TO authenticated;
GRANT ALL ON public.hub_permuta_parte TO service_role;

-- ── 3) fn_permuta_contrato_salvar: grava a unidade estruturada + data prevista das chaves ──────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_contrato_salvar(
  p_permuta_id uuid, p_unidade_edificio text, p_unidade_tipo text,
  p_unidade_numero text, p_data_prevista_chaves date)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_tipo text;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  v_tipo := NULLIF(lower(btrim(COALESCE(p_unidade_tipo,''))),'');
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('apto','box','sala','loja','casa','terreno','outro') THEN
    v_tipo := 'outro';
  END IF;
  UPDATE public.hub_permuta SET
    unidade_edificio = NULLIF(btrim(p_unidade_edificio),''),
    unidade_tipo = v_tipo,
    unidade_numero = NULLIF(btrim(p_unidade_numero),''),
    data_prevista_chaves = p_data_prevista_chaves,
    atualizado_em = now()
  WHERE id = p_permuta_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true, 'id', p_permuta_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_contrato_salvar(uuid, text, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_contrato_salvar(uuid, text, text, text, date) TO authenticated, service_role;

-- ── 4) fn_permuta_parte_add: inclui uma parte do contrato ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parte_add(
  p_permuta_id uuid, p_papel text, p_nome text,
  p_documento text DEFAULT NULL, p_obs text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_papel text; v_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF COALESCE(btrim(p_nome),'') = '' THEN RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  v_papel := lower(btrim(COALESCE(p_papel,'proprietario')));
  IF v_papel NOT IN ('proprietario','contratante','interveniente','procurador','outro') THEN v_papel := 'outro'; END IF;
  INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, obs, criado_por)
  VALUES (p_permuta_id, v_company, v_papel, btrim(p_nome), NULLIF(btrim(p_documento),''), NULLIF(btrim(p_obs),''), auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_parte_add(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parte_add(uuid, text, text, text, text) TO authenticated, service_role;

-- ── 5) fn_permuta_parte_excluir: soft-delete rastreável (RD-98) ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parte_excluir(p_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_parte WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta_parte
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = NULLIF(btrim(p_motivo),''), atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_parte_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parte_excluir(uuid, text) TO authenticated, service_role;

-- ── 6) fn_permuta_obter (estendida, MESMA assinatura p_id uuid): devolve unidade, data chaves, partes e o VALOR EM
--       UNIDADES calculado pelo sistema a partir do índice + data-base (número-índice da competência da data-base). ──────
CREATE OR REPLACE FUNCTION public.fn_permuta_obter(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_out jsonb; h public.hub_permuta%ROWTYPE;
  v_num_base numeric; v_comp_base date; v_unidades numeric; v_partes jsonb;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  v_company := h.company_id;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;

  -- número-índice da data-base: último lançamento ativo com competência <= mês da data-base (fonte única da fatia 1).
  IF h.indice_reajuste IS NOT NULL AND h.data_base IS NOT NULL THEN
    SELECT numero_indice, competencia INTO v_num_base, v_comp_base
    FROM public.indice_economico_serie
    WHERE company_id = v_company AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
      AND competencia <= date_trunc('month', h.data_base)::date AND deleted_at IS NULL
    ORDER BY competencia DESC LIMIT 1;
    IF v_num_base IS NOT NULL AND v_num_base > 0 THEN
      v_unidades := round(COALESCE(h.valor_permuta,0) / v_num_base, 6);
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'papel', papel, 'nome', nome, 'documento', documento, 'obs', obs
         ) ORDER BY CASE papel WHEN 'proprietario' THEN 0 WHEN 'contratante' THEN 1
                               WHEN 'interveniente' THEN 2 WHEN 'procurador' THEN 3 ELSE 4 END, criado_em), '[]'::jsonb)
    INTO v_partes FROM public.hub_permuta_parte
    WHERE permuta_id = p_id AND deleted_at IS NULL;

  v_out := jsonb_build_object('ok', true, 'permuta', jsonb_build_object(
      'id', h.id, 'company_id', h.company_id, 'obra_id', h.obra_id, 'contratante', h.contratante,
      'ativo_descr', h.ativo_descr, 'tipo_contrato', h.tipo_contrato, 'pct_permuta', h.pct_permuta,
      'valor_permuta', h.valor_permuta, 'valor_dinheiro', h.valor_dinheiro, 'indice_reajuste', h.indice_reajuste,
      'data_base', h.data_base, 'status', h.status, 'intragrupo', h.intragrupo, 'contrato_anexo', h.contrato_anexo,
      -- fatia 2:
      'unidade_edificio', h.unidade_edificio, 'unidade_tipo', h.unidade_tipo, 'unidade_numero', h.unidade_numero,
      'data_prevista_chaves', h.data_prevista_chaves,
      'numero_indice_base', v_num_base, 'competencia_base_usada', v_comp_base,
      'valor_em_unidades', v_unidades,
      'partes', v_partes));
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_obter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_obter(uuid) TO authenticated, service_role;

-- ── 7) Ajuda "?" (RD-95) dos novos campos do contrato indexado ──────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.unidade_edificio','/dashboard/gestao-empresarial/permutas','Contrato indexado','Edifício / empreendimento',
   'O nome do edifício ou empreendimento onde fica a unidade da permuta.',
   'Identifica onde está a unidade entregue na permuta, separando-a de outras do mesmo contrato.',
   'Residencial Amazon.',
   'Repetir no número o que já é o nome do edifício.',
   'gestao_empresarial',110,1,'publicado'),
  ('ge.permutas.unidade_tipo','/dashboard/gestao-empresarial/permutas','Contrato indexado','Tipo de unidade',
   'O tipo da unidade: apartamento, box, sala, loja, casa, terreno ou outro.',
   'Padroniza a unidade para listas, fichário e relatórios.',
   'Apartamento para um apto; Box para uma vaga de garagem.',
   'Escolher "outro" quando um tipo da lista serve.',
   'gestao_empresarial',120,1,'publicado'),
  ('ge.permutas.unidade_numero','/dashboard/gestao-empresarial/permutas','Contrato indexado','Número da unidade',
   'O número/identificação da unidade (apto, box, sala) dentro do edifício.',
   'Completa o endereço da unidade para o fichário e a entrega das chaves.',
   '1202 para o apartamento; 34 para o box.',
   'Misturar número da unidade com número do contrato.',
   'gestao_empresarial',130,1,'publicado'),
  ('ge.permutas.data_prevista_chaves','/dashboard/gestao-empresarial/permutas','Contrato indexado','Data prevista das chaves',
   'A data prevista de entrega das chaves da unidade ao proprietário.',
   'Serve de base para o alerta de vencimento e para virar título na GE (fatia seguinte).',
   '30/06/2027.',
   'Deixar em branco e perder o alerta de aproximação das chaves.',
   'gestao_empresarial',140,1,'publicado'),
  ('ge.permutas.valor_em_unidades','/dashboard/gestao-empresarial/permutas','Contrato indexado','Valor em unidades do índice',
   'O sistema calcula sozinho: valor da permuta na data-base ÷ número-índice daquele mês. Não é digitado.',
   'Fixa o contrato em unidades do índice; daí o saldo e os abatimentos são sempre lidos em unidades e reconvertidos para R$ pelo índice vigente.',
   'R$ 820.000,00 ÷ 1.288,53 (CUB da data-base) = 636,386621 unidades.',
   'Tentar digitar as unidades — o valor é sempre calculado do índice da data-base.',
   'gestao_empresarial',150,1,'publicado'),
  ('ge.permutas.parte_papel','/dashboard/gestao-empresarial/permutas','Contrato indexado','Papel da parte',
   'O papel de cada pessoa no contrato: proprietário, contratante, interveniente, procurador ou outro.',
   'Registra quem é quem no contrato de permuta, mesmo com vários nomes.',
   'Proprietário para o dono do terreno; Contratante para a incorporadora.',
   'Lançar todos como "proprietário" sem distinguir os papéis.',
   'gestao_empresarial',160,1,'publicado'),
  ('ge.permutas.parte_nome','/dashboard/gestao-empresarial/permutas','Contrato indexado','Nome da parte',
   'O nome completo da pessoa física ou jurídica que faz parte do contrato.',
   'Guarda a lista de partes do contrato (vários nomes num mesmo contrato).',
   'João da Silva; Construtora Trio Ltda.',
   'Abreviar o nome e não bater com o contrato na hora de conferir.',
   'gestao_empresarial',170,1,'publicado'),
  ('ge.permutas.parte_documento','/dashboard/gestao-empresarial/permutas','Contrato indexado','Documento (CPF/CNPJ)',
   'O CPF ou CNPJ da parte (opcional), para identificar com segurança.',
   'Ajuda a não confundir homônimos e a conferir com o contrato.',
   '123.456.789-00 ou 12.345.678/0001-90.',
   'Digitar um documento de outra pessoa por engano.',
   'gestao_empresarial',180,1,'publicado'),
  ('ge.permutas.partes','/dashboard/gestao-empresarial/permutas','Contrato indexado','Partes do contrato',
   'A lista de todas as partes do contrato (proprietários, contratante, intervenientes).',
   'Deixa o contrato completo: um contrato de permuta costuma ter vários nomes.',
   'Dois proprietários + a incorporadora contratante.',
   'Cadastrar só um nome quando o contrato tem vários.',
   'gestao_empresarial',190,1,'publicado')
ON CONFLICT DO NOTHING;
