-- P&M · tela 12 (gestor) · req 4fc0e873 — edição de apontamento de horas.
-- Regra do blueprint: o TITULAR edita livre por 2 dias; depois disso, só o GESTOR da equipe;
-- toda edição é AUDITADA (audit_log_global).
--
-- Aditiva: cria a RPC que FALTAVA. Hoje o apontamento só tem apontar (fn_pm_timesheet_apontar)
-- e excluir (fn_pm_timesheet_excluir) — não havia caminho de edição. Não altera estrutura nem
-- toca dado de empresa real; é só a definição da função.
--
-- Segurança (RD-94.1 — função de dinheiro/mão de obra é SENSÍVEL → revisao-eng-chefe):
--  * SECURITY DEFINER valida login, empresa (fn__guarda_empresa) e o id recebido;
--  * "gestor" = fn__mao_obra_pode_ver_individual (owner/sócio/diretor/gerente/financeiro/admin),
--    EXATAMENTE o critério já usado para cadastrar/alterar custo de mão de obra;
--  * custo_total é coluna GENERATED (horas * custo_hora) — recalcula sozinha ao editar horas;
--  * erro em português dizendo POR QUE não deu (regra do CEO 01/12), nunca erro cru.

CREATE OR REPLACE FUNCTION public.fn_pm_timesheet_editar(
  p_company_id uuid,
  p_id uuid,
  p_horas numeric DEFAULT NULL,
  p_descricao text DEFAULT NULL,
  p_data date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_co uuid; v_dono uuid; v_criado timestamptz;
  v_h_old numeric; v_d_old text; v_dt_old date;
  v_eh_dono boolean; v_dentro_janela boolean; v_eh_gestor boolean; v_por_gestor boolean;
  v_h_new numeric; v_d_new text; v_dt_new date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Faça login para editar um lançamento.' USING ERRCODE = '42501';
  END IF;

  SELECT company_id, user_id, created_at, horas, descricao, data
    INTO v_co, v_dono, v_criado, v_h_old, v_d_old, v_dt_old
    FROM agency_timesheet
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_co IS NULL THEN
    RAISE EXCEPTION 'Lançamento não encontrado ou já excluído.' USING ERRCODE = 'P0002';
  END IF;
  IF v_co <> p_company_id THEN
    RAISE EXCEPTION 'Este lançamento é de outra empresa.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fn__guarda_empresa(v_co);

  v_eh_dono       := (v_dono = auth.uid());
  v_dentro_janela := (v_criado >= now() - interval '2 days');
  v_eh_gestor     := public.fn__mao_obra_pode_ver_individual(v_co);
  v_por_gestor    := v_eh_gestor AND NOT (v_eh_dono AND v_dentro_janela);

  -- Titular edita livre por 2 dias; depois disso, só o gestor.
  IF NOT ((v_eh_dono AND v_dentro_janela) OR v_eh_gestor) THEN
    IF v_eh_dono AND NOT v_dentro_janela THEN
      RAISE EXCEPTION 'Este lançamento tem mais de 2 dias: agora só o gestor da equipe pode editá-lo.'
        USING ERRCODE = '42501';
    ELSE
      RAISE EXCEPTION 'Você não pode editar este lançamento: ele não é seu, ou você não é gestor da equipe.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_h_new  := COALESCE(p_horas, v_h_old);
  v_d_new  := COALESCE(p_descricao, v_d_old);
  v_dt_new := COALESCE(p_data, v_dt_old);

  IF v_h_new IS NULL OR v_h_new <= 0 THEN
    RAISE EXCEPTION 'Informe as horas (um número maior que zero).' USING ERRCODE = '22023';
  END IF;

  UPDATE agency_timesheet
     SET horas = v_h_new, descricao = v_d_new, data = v_dt_new
   WHERE id = p_id AND company_id = v_co AND excluido_em IS NULL;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_co, auth.uid(), 'agency_timesheet', p_id, 'editar',
          jsonb_build_object('horas', v_h_old, 'descricao', v_d_old, 'data', v_dt_old),
          jsonb_build_object('horas', v_h_new, 'descricao', v_d_new, 'data', v_dt_new,
                             'por_gestor', v_por_gestor,
                             'fora_da_janela', NOT v_dentro_janela));

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'horas', v_h_new, 'por_gestor', v_por_gestor);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_timesheet_editar(uuid, uuid, numeric, text, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_timesheet_editar(uuid, uuid, numeric, text, date) TO authenticated;
