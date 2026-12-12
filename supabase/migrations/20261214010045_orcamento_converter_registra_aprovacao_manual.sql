-- P0 cliente real (construtora, Hub) · orçamento → pedido quando o cliente aprovou POR FORA
-- (WhatsApp, telefone, visita). Caixa eng_chefe c1c99c7b item (a) / 181bab9f.
--
-- O QUE MUDA (tudo ADITIVO, núcleo compartilhado — Hub, GE/comércio, serviços):
--   1) erp_orcamentos ganha a coluna NULLABLE data_aprovacao (quando o cliente aprovou).
--   2) NOVO overload fn_converter_orcamento_em_pedido(uuid, text, date): além de converter
--      (reusa a função de 1 argumento, sem duplicar a regra do núcleo — RD-26/RD-52), grava COMO e
--      QUANDO o cliente aprovou — evento 'aprovado_manual' no histórico (com quem/como) e a coluna
--      data_aprovacao. Nenhum envio ao cliente (o nome "Enviar" confundia): aqui só registra que a
--      aprovação veio de fora e gera o pedido no sistema.
--
-- A função de 1 argumento NÃO é tocada: todos os chamadores atuais seguem iguais (nenhuma regressão).
-- Segurança: o overload é SECURITY DEFINER e delega TODA a guarda de empresa/usuário/status à função
-- de 1 argumento (que já valida company_id em get_user_company_ids()/is_admin() e aborta sem acesso),
-- então o histórico só é gravado DEPOIS da conversão bem-sucedida — se a guarda barrar, a transação
-- inteira é desfeita e nada fica gravado.

-- 1) Coluna aditiva (quando o cliente aprovou). Sem backfill; só as conversões novas preenchem.
ALTER TABLE public.erp_orcamentos
  ADD COLUMN IF NOT EXISTS data_aprovacao date;

COMMENT ON COLUMN public.erp_orcamentos.data_aprovacao IS
  'Data em que o cliente aprovou o orçamento (inclui aprovação por fora: WhatsApp/telefone/e-mail/presencial/link). Preenchida na conversão manual em pedido.';

-- 2) Overload que registra a forma/data da aprovação e converte (reusa o núcleo de 1 argumento).
CREATE OR REPLACE FUNCTION public.fn_converter_orcamento_em_pedido(
  p_orcamento_id   uuid,
  p_forma_aprovacao text,
  p_data_aprovacao date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pedido_id uuid;
  v_company   uuid;
  v_forma     text := lower(btrim(coalesce(p_forma_aprovacao, '')));
  v_data      date := coalesce(p_data_aprovacao, current_date);
  v_label     text;
BEGIN
  -- Forma de aprovação válida (as 5 do pedido do cliente + "outro"). A tela controla o seletor;
  -- esta guarda mantém o rastro limpo (RD-107: trilha honesta, nada cravado fora da lista).
  v_label := CASE v_forma
    WHEN 'whatsapp'   THEN 'WhatsApp'
    WHEN 'telefone'   THEN 'telefone'
    WHEN 'email'      THEN 'e-mail'
    WHEN 'presencial' THEN 'presencialmente'
    WHEN 'link'       THEN 'link de aprovação'
    WHEN 'outro'      THEN 'outro meio'
    WHEN ''           THEN NULL
    ELSE NULL
  END;
  IF v_forma <> '' AND v_label IS NULL THEN
    RAISE EXCEPTION 'Forma de aprovação inválida (%). Use WhatsApp, telefone, e-mail, presencial, link ou outro.', p_forma_aprovacao
      USING errcode = '22023';
  END IF;

  -- Converte reusando o núcleo (toda a guarda de empresa/usuário/status/duplicidade vive lá).
  -- ci-sem-guarda: fn_converter_orcamento_em_pedido — overload delega TODA a guarda de empresa/usuário/status à fn_converter_orcamento_em_pedido(uuid), que faz RAISE 42501 (sem acesso) ANTES de qualquer escrita; a conversão aborta a transação inteira e o UPDATE/INSERT nunca chega a rodar sem acesso.
  v_pedido_id := public.fn_converter_orcamento_em_pedido(p_orcamento_id);

  -- Conversão OK: registra COMO e QUANDO o cliente aprovou (só quando a forma foi informada).
  IF v_label IS NOT NULL THEN
    SELECT company_id INTO v_company FROM public.erp_orcamentos WHERE id = p_orcamento_id;

    UPDATE public.erp_orcamentos
       SET data_aprovacao = v_data, updated_at = NOW()
     WHERE id = p_orcamento_id;

    INSERT INTO public.erp_orcamento_historico (
      orcamento_id, company_id, evento, detalhe, usuario_id, metadata
    ) VALUES (
      p_orcamento_id, v_company, 'aprovado_manual',
      'Cliente aprovou por ' || v_label || ' em ' || to_char(v_data, 'DD/MM/YYYY'),
      auth.uid(),
      jsonb_build_object('forma', v_forma, 'data_aprovacao', v_data, 'pedido_id', v_pedido_id)
    );
  END IF;

  RETURN v_pedido_id;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_converter_orcamento_em_pedido(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_converter_orcamento_em_pedido(uuid, text, date) TO authenticated, service_role;
