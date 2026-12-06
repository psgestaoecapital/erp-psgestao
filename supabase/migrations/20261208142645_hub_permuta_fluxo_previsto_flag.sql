-- HUB-2 (CEO 03/12 · "Permutas × financeiro: desembolso previsto com botão liga/desliga") · fatia 1 · banco.
-- Flag POR CONTRATO de permuta para INCLUIR/EXCLUIR as obrigações previstas (dinheiro e unidades) no fluxo de
-- caixa PREVISTO da GE, mês a mês. Padrão DESLIGADO (CEO: "padrão desligado"). NUNCA move dinheiro e NUNCA gera
-- título real — é só projeção; o título real segue nascendo com confirmação na GE (RD-35).
-- Aditivo e idempotente: coluna nova com default false + setter guardado por empresa + chave de ajuda RD-95.
-- O EFEITO no fluxo previsto da GE (ler as obrigações e distribuir mês a mês) é NÚCLEO financeiro
-- (code-desenvolvedor-3) e vai em fatia separada por pedido no BOX; esta fatia só marca a intenção no contrato.

-- 1) Coluna aditiva (metadata-only no Postgres: NOT NULL + DEFAULT constante não reescreve a tabela).
ALTER TABLE public.hub_permuta
  ADD COLUMN IF NOT EXISTS incluir_fluxo_previsto boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.hub_permuta.incluir_fluxo_previsto IS
  'HUB-2: quando true, as obrigacoes previstas desta permuta entram no fluxo de caixa PREVISTO da GE (mes a mes). Nunca gera titulo real. Padrao false.';

-- 2) Setter guardado por empresa (mesmo padrao de fn_permuta_abater_pelo_salvar): valida a permuta, a empresa do
--    usuario e o valor recebido. SECURITY DEFINER + search_path fixo + guarda de empresa.
CREATE OR REPLACE FUNCTION public.fn_permuta_fluxo_previsto_set(p_permuta_id uuid, p_incluir boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  IF p_permuta_id IS NULL OR p_incluir IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_invalidos');
  END IF;
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada');
  END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta
     SET incluir_fluxo_previsto = p_incluir, atualizado_em = now()
   WHERE id = p_permuta_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true, 'incluir_fluxo_previsto', p_incluir);
END $function$;

REVOKE ALL ON FUNCTION public.fn_permuta_fluxo_previsto_set(uuid, boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_permuta_fluxo_previsto_set(uuid, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn_permuta_fluxo_previsto_set(uuid, boolean) TO authenticated;

-- 3) Ajuda RD-95 "?" do botao liga/desliga (a tela que o usa chega na fatia 2 · front). O icone fica FORA do
--    texto do rotulo (nao quebra getByLabel dos testes).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
SELECT
  'permutas.fluxo_previsto.incluir',
  '/dashboard/projetos/permutas',
  'Contrato de permuta',
  'Incluir no fluxo de caixa previsto',
  'Ligue para que as obrigacoes previstas desta permuta (dinheiro e unidades) aparecam no fluxo de caixa PREVISTO da empresa, mes a mes.',
  'E so previsao: ajuda a enxergar o desembolso futuro da permuta no caixa. Nunca gera conta a pagar nem move dinheiro — o titulo real so nasce com a confirmacao na GE.',
  'Permuta de R$ 120 mil em 12 parcelas → ligar → o previsto mostra R$ 10 mil/mes no fluxo, sem criar conta a pagar.',
  'Achar que ligar ja lanca a conta a pagar: nao lanca; e so a projecao no previsto. O titulo real continua exigindo confirmacao.',
  'hub_projetos'
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'permutas.fluxo_previsto.incluir');
