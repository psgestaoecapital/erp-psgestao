-- P&M · tela 108 (IA preditiva) · trilha 6 — "margem ANTES de aceitar o job".
-- Simulador de pré-aceite: dado o fee proposto e as horas estimadas para entregar, diz se o job
-- cabe no fee e, quando NÃO cabe, por QUANTAS HORAS ele estoura ("este job estoura o fee em X h").
-- Decisão do Eng. Chefe (02/12 09h UTC): é a fatia que falta do requisito 8b4af015.
--
-- NÃO duplica fn_pm_job_margem (que lê o custo REALIZADO de jobs já existentes): esta é uma
-- SIMULAÇÃO a partir de parâmetros informados, antes de o job existir — nada é lido nem gravado
-- em agency_jobs. A única leitura é a MÉDIA real de custo/hora da empresa (quando o usuário não
-- informa o custo/hora) e a meta de margem (agency_margem_alvo), mesmos insumos de fn_pm_risco_diario.
--
-- 100% aditiva (RD-38): cria só a função nova e as chaves de ajuda; não toca tabela nem linha
-- existente. Escopo por company_id (mesmo guard de fn_pm_projecao_ritmo/fn_pm_risco_diario).
-- Fronteira financeira preservada: só calcula; não grava título nem custo. Semeia o "?" (RD-95).
-- Erro diz o motivo (regra do CEO 01/12): cada validação aponta o campo e o limite.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_margem_antes_aceitar(
  p_company_id       uuid,
  p_horas_estimadas  numeric,
  p_valor_fee        numeric,
  p_custo_hora       numeric DEFAULT NULL,
  p_terceiros        numeric DEFAULT 0,
  p_servico_id       uuid    DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_custo_hora  numeric;
  v_fonte       text;
  v_terceiros   numeric := COALESCE(p_terceiros, 0);
  v_custo_total numeric;
  v_margem      numeric;
  v_margem_pct  numeric;
  v_horas_cob   numeric;
  v_horas_exc   numeric;
  v_alvo_pct    numeric;
  v_veredito    text;
  v_mensagem    text;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só simula na própria empresa.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- Validações com motivo (CEO 01/12): o aviso diz o campo e o limite.
  IF p_horas_estimadas IS NULL OR p_horas_estimadas <= 0 THEN
    RAISE EXCEPTION 'Informe as horas estimadas do job (maior que zero).' USING ERRCODE = '22023';
  END IF;
  IF p_valor_fee IS NULL OR p_valor_fee < 0 THEN
    RAISE EXCEPTION 'Informe o valor do fee do job (zero ou mais).' USING ERRCODE = '22023';
  END IF;
  IF v_terceiros < 0 THEN
    RAISE EXCEPTION 'O custo de terceiros não pode ser negativo.' USING ERRCODE = '22023';
  END IF;
  IF p_custo_hora IS NOT NULL AND p_custo_hora <= 0 THEN
    RAISE EXCEPTION 'O custo por hora, quando informado, deve ser maior que zero.' USING ERRCODE = '22023';
  END IF;

  -- Custo/hora de referência: o informado; senão a MÉDIA real do timesheet da empresa (RD-38).
  IF p_custo_hora IS NOT NULL THEN
    v_custo_hora := p_custo_hora;
    v_fonte      := 'informado';
  ELSE
    SELECT round(avg(t.custo_hora)::numeric, 2)
      INTO v_custo_hora
      FROM public.agency_timesheet t
     WHERE t.company_id = p_company_id
       AND t.excluido_em IS NULL
       AND COALESCE(t.custo_hora, 0) > 0;
    v_fonte := 'media_empresa';
  END IF;

  -- Sem custo/hora não há como simular: estado honesto, não inventa (RD-38).
  IF v_custo_hora IS NULL OR v_custo_hora <= 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'com_referencia', false,
      'motivo', 'Sem custo por hora de referência: informe o custo/hora, ou lance algumas horas no job para a empresa ter uma média.',
      'company_id', p_company_id,
      'horas_estimadas', round(p_horas_estimadas, 1),
      'valor_fee', round(p_valor_fee, 2),
      'terceiros', round(v_terceiros, 2)
    );
  END IF;

  -- Meta de margem: do serviço quando houver; senão a geral (servico_id IS NULL) da empresa.
  SELECT COALESCE(
           (SELECT m.margem_pct FROM public.agency_margem_alvo m
             WHERE m.company_id = p_company_id AND m.deleted_at IS NULL
               AND m.servico_id = p_servico_id),
           (SELECT m.margem_pct FROM public.agency_margem_alvo m
             WHERE m.company_id = p_company_id AND m.deleted_at IS NULL
               AND m.servico_id IS NULL)
         )
    INTO v_alvo_pct;

  v_custo_total := round(p_horas_estimadas * v_custo_hora + v_terceiros, 2);
  v_margem      := round(p_valor_fee - v_custo_total, 2);
  v_margem_pct  := CASE WHEN p_valor_fee > 0 THEN round(v_margem / p_valor_fee * 100) END;

  -- Horas que o fee cobre DEPOIS dos terceiros; o excedente é o "estoura em X h".
  v_horas_cob := GREATEST(round((p_valor_fee - v_terceiros) / v_custo_hora, 1), 0);
  v_horas_exc := GREATEST(round(p_horas_estimadas - v_horas_cob, 1), 0);

  v_veredito := CASE
                  WHEN v_margem < 0 THEN 'estoura'
                  WHEN v_alvo_pct IS NOT NULL AND v_margem_pct IS NOT NULL
                       AND v_margem_pct < v_alvo_pct THEN 'abaixo_do_alvo'
                  ELSE 'ok'
                END;

  -- Formatação pt-BR independente de locale: período->vírgula no decimal (sem usar D/G, que seguem lc_numeric).
  v_mensagem := CASE v_veredito
    WHEN 'estoura' THEN
      'Este job estoura o fee em ' || replace(trim(to_char(v_horas_exc, 'FM999990.0')), '.', ',') ||
      ' h: o custo previsto (R$ ' || replace(trim(to_char(v_custo_total, 'FM999999990.00')), '.', ',') ||
      ') passa o fee (R$ ' || replace(trim(to_char(p_valor_fee, 'FM999999990.00')), '.', ',') || ').'
    WHEN 'abaixo_do_alvo' THEN
      'Margem de ' || v_margem_pct || '% abaixo da meta de ' || v_alvo_pct ||
      '%. Sobram ' || replace(trim(to_char(v_horas_cob - p_horas_estimadas, 'FM999990.0')), '.', ',') || ' h de folga no fee.'
    ELSE
      'Margem de ' || COALESCE(v_margem_pct::text, '—') || '%. Folga de ' ||
      replace(trim(to_char(v_horas_cob - p_horas_estimadas, 'FM999990.0')), '.', ',') || ' h dentro do fee.'
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'com_referencia', true,
    'company_id', p_company_id,
    'horas_estimadas', round(p_horas_estimadas, 1),
    'valor_fee', round(p_valor_fee, 2),
    'terceiros', round(v_terceiros, 2),
    'custo_hora', v_custo_hora,
    'fonte_custo_hora', v_fonte,
    'custo_estimado', v_custo_total,
    'margem', v_margem,
    'margem_pct', v_margem_pct,
    'alvo_pct', v_alvo_pct,
    'horas_cobertas_pelo_fee', v_horas_cob,
    'horas_excedentes', v_horas_exc,
    'estoura', (v_veredito = 'estoura'),
    'veredito', v_veredito,
    'mensagem', v_mensagem
  );
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_margem_antes_aceitar(uuid, numeric, numeric, numeric, numeric, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_margem_antes_aceitar(uuid, numeric, numeric, numeric, numeric, uuid) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do bloco "Cabe no fee?" da tela 108. Aditivo e idempotente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.ia_preditiva.aceite_horas', '/dashboard/pm/ia-preditiva', 'Cabe no fee?', 'Horas estimadas',
   'Quantas horas a equipe gastaria para entregar este job. Some as etapas (atendimento, criação, aprovação).',
   'É o principal insumo do cálculo: multiplicadas pelo custo/hora, viram o custo previsto do job.',
   '80 h',
   'Deixar em branco ou zero: sem horas não dá para dizer se cabe no fee.',
   'pm', 60, 1, 'publicado'),
  ('pm.ia_preditiva.aceite_fee', '/dashboard/pm/ia-preditiva', 'Cabe no fee?', 'Valor do fee',
   'Quanto o cliente vai pagar por este job (o fee ou o valor do contrato proposto).',
   'É o teto: o custo previsto precisa caber dentro dele para o job dar margem.',
   'R$ 6.000,00',
   'Informar o custo no lugar do fee: aqui vai o que o cliente paga, não o que a agência gasta.',
   'pm', 61, 1, 'publicado'),
  ('pm.ia_preditiva.aceite_custo_hora', '/dashboard/pm/ia-preditiva', 'Cabe no fee?', 'Custo por hora',
   'Opcional: o custo médio de uma hora da equipe. Em branco, o sistema usa a média real das horas já lançadas na empresa.',
   'Converte as horas estimadas em custo. Informe quando este job tiver um perfil de equipe diferente da média.',
   'R$ 48,00 (ou em branco para a média da empresa)',
   'Pôr o preço de venda da hora: aqui é o CUSTO da hora, não o que se cobra do cliente.',
   'pm', 62, 1, 'publicado'),
  ('pm.ia_preditiva.aceite_terceiros', '/dashboard/pm/ia-preditiva', 'Cabe no fee?', 'Terceiros/mídia',
   'Opcional: custos previstos que não são horas da equipe — fornecedores, produção, mídia.',
   'Entram no custo total e consomem o fee antes das horas: por isso aparecem no "estoura em X h".',
   'R$ 1.200,00',
   'Incluir a mídia paga pelo cliente por fora: só entre o que a agência desembolsa.',
   'pm', 63, 1, 'publicado'),
  ('pm.ia_preditiva.aceite_resultado', '/dashboard/pm/ia-preditiva', 'Cabe no fee?', 'Resultado',
   'Não se preenche: é calculado. Diz se o job cabe no fee (margem e %), e, quando não cabe, por quantas horas estoura.',
   'Decide o aceite antes de assumir o job: verde cabe, amarelo abaixo da meta, vermelho estoura o fee.',
   'Este job estoura o fee em 12 h.',
   'Confiar no resultado sem custo/hora de referência: sem ele a tela avisa que não dá para calcular.',
   'pm', 64, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
