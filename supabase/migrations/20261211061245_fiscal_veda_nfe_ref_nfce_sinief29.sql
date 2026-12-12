-- ─────────────────────────────────────────────────────────────────────────────
-- RD-107 · Ajuste SINIEF nº 29/2026 (CONFAZ, DOU 14/09/2026), que altera o Ajuste
-- SINIEF 32/2025: a partir de 14/12/2026 é PROIBIDO emitir NF-e de saída (modelo 55)
-- que referencie NFC-e (modelo 65), exceto NF-e complementar.
-- SEFAZ rejeita com 679 (NT 2026.002 v1.10, regras BA02-35 e VC02-40).
--
-- Escopo desta migration (Dev 6 · catálogo/parâmetro/validação no banco):
--   1) parâmetro CONFIGURÁVEL da data de início (já adiada 3x) — em fiscal_rtc_prazo_parametro;
--   2) rejeição 679 no catálogo de erros fiscais (erp_fiscal_erro_catalogo) com orientação;
--   3) função de validação pré-transmissão fn_fiscal_nfe_valida_ref_nfce (veredito citando a norma).
-- O emissor/builder que CHAMA esta função (wiring em src/lib/fiscal + rota) é do núcleo
-- (code-desenvolvedor-3); esta PR entrega a regra pronta para o wiring.
--
-- Aditiva e idempotente. Base legal citada. Valor confirmado (14/12/2026).
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1) Parâmetro: data de início da vedação (configurável; já foi adiada 3 vezes) ──
INSERT INTO public.fiscal_rtc_prazo_parametro
  (chave, valor, unidade, descricao, artigo, norma, fonte_url, conferido_em, conferido_por, vigencia, a_confirmar)
VALUES
  ('nfe_veda_ref_nfce_inicio', 1, 'data_inicio',
   'Data a partir da qual é vedado emitir NF-e de saída (mod. 55) que referencie NFC-e (mod. 65), exceto NF-e complementar. A data fica em vigencia; valor=1 apenas indica regra ativa.',
   'cl. 1ª, I (Ajuste SINIEF 32/2025) c/ redação do Ajuste SINIEF 29/2026',
   'Ajuste SINIEF 32/2025 com redação do Ajuste SINIEF 29/2026 (CONFAZ)',
   'https://www.confaz.fazenda.gov.br/legislacao/ajustes',
   '2026-12-09', 'aud8claudeps', '2026-12-14', false)
ON CONFLICT (chave) DO NOTHING;

-- ── 2) Rejeição 679 no catálogo de erros fiscais (orientação ao usuário) ──────────
INSERT INTO public.erp_fiscal_erro_catalogo
  (provider, documento, codigo, padrao_msg, titulo, o_que_e, causa_provada, causa, como_provado,
   o_que_fazer, fonte, ocorrencias, ativo)
SELECT
  'sefaz', 'nfe', '679',
  'Rejeição: NF-e de saída não pode referenciar NFC-e',
  'NF-e de saída referenciando NFC-e é proibida (rej. 679)',
  'Desde 14/12/2026 a SEFAZ rejeita (679) NF-e de saída (modelo 55) que referencie uma NFC-e (modelo 65) na NFref/refNFe, salvo NF-e complementar. Regras BA02-35 (documento referenciado) e VC02-40 (DFe referenciado no item).',
  true,
  'Ajuste SINIEF 32/2025, cl. 1ª, I, com redação dada pelo Ajuste SINIEF 29/2026; vigência da vedação em 14/12/2026 (cl. 2ª do Ajuste 29/2026).',
  'Modelo do documento referenciado identificado pelas posições 21-22 da chave de acesso = "65".',
  'Não referencie a NFC-e na NF-e de saída. Se a finalidade é complementar, marque a NF-e como complementar (finNFe=2). Para registrar ajustes a partir de NFC-e, use o fluxo próprio sem a NFref modelo 65.',
  'Ajuste SINIEF 29/2026 / CONFAZ / DOU 14/09/2026 · NT 2026.002 v1.10 (679)',
  0, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_fiscal_erro_catalogo
  WHERE provider='sefaz' AND documento='nfe' AND codigo='679'
);

-- ── 3) Validação pré-transmissão ────────────────────────────────────────────────
-- Retorno jsonb: {ok:true} quando permitido; {ok:false, codigo:'679', mensagem:'...'} quando vedado.
-- Parâmetros: tpNF (1=saída), finNFe (1=normal,2=complementar,3=ajuste,4=devolução),
--             chaves referenciadas (NFref/refNFe), e a data de emissão (default = hoje).
CREATE OR REPLACE FUNCTION public.fn_fiscal_nfe_valida_ref_nfce(
  p_tp_nf      int,
  p_fin_nfe    int,
  p_chaves_ref text[],
  p_data       date DEFAULT current_date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_inicio date;
  v_chave  text;
  v_limpa  text;
BEGIN
  -- sem chaves referenciadas → nada a validar
  IF p_chaves_ref IS NULL OR array_length(p_chaves_ref, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  -- a regra só vale para NF-e de SAÍDA (tpNF=1)
  IF COALESCE(p_tp_nf, 1) <> 1 THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  -- exceção da norma: NF-e complementar (finNFe=2) e devolução (finNFe=4) podem referenciar
  IF p_fin_nfe IN (2, 4) THEN
    RETURN jsonb_build_object('ok', true, 'excecao', CASE p_fin_nfe WHEN 2 THEN 'complementar' ELSE 'devolucao' END);
  END IF;

  -- data de início configurável (já adiada 3 vezes); se o parâmetro não existir, não aplica
  SELECT vigencia INTO v_inicio
  FROM public.fiscal_rtc_prazo_parametro
  WHERE chave = 'nfe_veda_ref_nfce_inicio';
  IF v_inicio IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'motivo', 'parametro_de_inicio_ausente');
  END IF;

  IF COALESCE(p_data, current_date) < v_inicio THEN
    RETURN jsonb_build_object('ok', true, 'motivo', 'antes_do_inicio', 'inicio', v_inicio);
  END IF;

  -- procura alguma chave referenciada com modelo 65 (NFC-e): posições 21-22 da chave de 44 dígitos
  FOREACH v_chave IN ARRAY p_chaves_ref LOOP
    v_limpa := regexp_replace(COALESCE(v_chave, ''), '\D', '', 'g');
    IF length(v_limpa) = 44 AND substr(v_limpa, 21, 2) = '65' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'codigo', '679',
        'chave_vedada', v_limpa,
        'mensagem', format(
          'Desde %s é proibido emitir NF-e de saída referenciando NFC-e (Ajuste SINIEF 32/2025 com redação do Ajuste SINIEF 29/2026). Exceção: NF-e complementar.',
          to_char(v_inicio, 'DD/MM/YYYY'))
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_nfe_valida_ref_nfce(int, int, text[], date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_nfe_valida_ref_nfce(int, int, text[], date) TO authenticated, service_role;
