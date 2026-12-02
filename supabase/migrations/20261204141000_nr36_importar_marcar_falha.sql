-- NR-36 Importar sem armadilha (Frioeste, CEO 02/12). Banco desta PR, tudo aditivo:
--  1) fn_nr36_upload_marcar_falha: o front marca como 'falhou' um upload que registrou mas cujo processar deu erro
--     (nunca deixa 'pendente' órfão). Guardado por fn_nr36_pode_subir, REVOKE anon.
--  2) fn_nr36_upload_processar: o detalhe de rejeição passa a carregar o NOME (linha sem CPF aparece no Histórico pelo
--     nome, já que não há CPF). Mesma lógica de antes; só acrescenta 'nome' ao JSON de rejeição.
--  3) conserto dos 2 uploads 'pendente' com 0 linhas e mais de 1 dia (06/10 e 21/10): viram 'falhou'.

-- 1) marcar falha (idempotente: só age sobre 'pendente'/'erro'; não mexe em processado/substituido/estornado)
CREATE OR REPLACE FUNCTION public.fn_nr36_upload_marcar_falha(p_upload_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_status text;
BEGIN
  SELECT company_id, status INTO v_company, v_status FROM public.nr36_upload WHERE id = p_upload_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'upload_nao_encontrado'); END IF;
  IF NOT public.fn_nr36_pode_subir(v_company) THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;
  IF v_status NOT IN ('pendente', 'erro') THEN
    RETURN jsonb_build_object('ok', true, 'inalterado', true, 'status', v_status);
  END IF;
  UPDATE public.nr36_upload
     SET status = 'falhou',
         observacao = COALESCE(NULLIF(btrim(p_motivo), ''), 'Processamento não concluído.')
   WHERE id = p_upload_id;
  RETURN jsonb_build_object('ok', true, 'status', 'falhou');
END $function$;
REVOKE ALL ON FUNCTION public.fn_nr36_upload_marcar_falha(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nr36_upload_marcar_falha(uuid,text) TO authenticated, service_role;

-- 2) processar: idêntico ao vigente, só acrescenta 'nome' ao detalhe de rejeição (linha sem CPF aparece pelo nome).
CREATE OR REPLACE FUNCTION public.fn_nr36_upload_processar(p_upload_id uuid, p_linhas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_up nr36_upload%ROWTYPE; v_l jsonb; v_cpf text; v_data date; v_ini timestamptz; v_fim timestamptz;
  v_lidas int := 0; v_aceitas int := 0; v_rej int := 0; v_dup int := 0; v_rowcount int; v_rejd jsonb := '[]'::jsonb;
  v_pmin date; v_pmax date;
BEGIN
  SELECT * INTO v_up FROM nr36_upload WHERE id = p_upload_id;
  IF v_up.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'upload_nao_encontrado'); END IF;
  IF NOT public.fn_nr36_pode_subir(v_up.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_permissao'); END IF;

  FOR v_l IN SELECT * FROM jsonb_array_elements(COALESCE(p_linhas, '[]'::jsonb)) LOOP
    v_lidas := v_lidas + 1;
    v_cpf := regexp_replace(COALESCE(v_l->>'cpf',''), '\D', '', 'g');
    -- CPF não cadastrado NÃO grava (nunca inventar colaborador). O nome vai no detalhe para o Histórico.
    IF v_cpf = '' OR NOT EXISTS (SELECT 1 FROM ind_ponto_colaborador c
                                  WHERE c.company_id = v_up.company_id
                                    AND regexp_replace(c.cpf,'\D','','g') = v_cpf) THEN
      v_rej := v_rej + 1;
      v_rejd := v_rejd || jsonb_build_object('linha', v_lidas, 'cpf', v_l->>'cpf', 'nome', NULLIF(btrim(COALESCE(v_l->>'nome', v_l->>'_nome','')), ''), 'motivo', 'cpf_nao_cadastrado');
      CONTINUE;
    END IF;
    BEGIN
      v_data := (v_l->>'data')::date;
      v_ini  := (v_l->>'inicio')::timestamptz;
      v_fim  := NULLIF(v_l->>'fim','')::timestamptz;
    EXCEPTION WHEN others THEN
      v_rej := v_rej + 1;
      v_rejd := v_rejd || jsonb_build_object('linha', v_lidas, 'cpf', v_l->>'cpf', 'nome', NULLIF(btrim(COALESCE(v_l->>'nome', v_l->>'_nome','')), ''), 'motivo', 'data_hora_invalida');
      CONTINUE;
    END;
    v_pmin := LEAST(v_pmin, v_data); v_pmax := GREATEST(v_pmax, v_data);
    INSERT INTO ind_ponto_pausa (company_id, cpf, data, inicio, fim, duracao_seg, tipo, upload_id, raw, sincronizado_em)
    VALUES (v_up.company_id, v_cpf, v_data, v_ini, v_fim,
      COALESCE((v_l->>'duracao_seg')::int, CASE WHEN v_fim IS NOT NULL THEN EXTRACT(EPOCH FROM (v_fim - v_ini))::int END),
      NULLIF(v_l->>'tipo',''), p_upload_id, v_l, now())
    ON CONFLICT (company_id, cpf, inicio) DO NOTHING;
    GET DIAGNOSTICS v_rowcount = ROW_COUNT;
    IF v_rowcount > 0 THEN v_aceitas := v_aceitas + 1; ELSE v_dup := v_dup + 1; END IF;
  END LOOP;

  IF v_aceitas = 0 AND v_dup = 0 THEN
    UPDATE nr36_upload SET linhas_lidas = v_lidas, linhas_aceitas = 0, linhas_rejeitadas = v_rej,
      rejeitadas_detalhe = v_rejd, status = 'falhou',
      observacao = 'Nenhuma linha foi importada (' || v_lidas || ' lida(s), ' || v_rej || ' rejeitada(s)). Confira o arquivo e reenvie.'
    WHERE id = p_upload_id;
    RETURN jsonb_build_object('ok', false, 'erro', 'zero_linhas', 'lidas', v_lidas, 'aceitas', 0, 'rejeitadas', v_rej, 'duplicadas', 0,
      'rejeitadas_detalhe', v_rejd,
      'mensagem', CASE WHEN v_lidas = 0 THEN 'O arquivo chegou sem nenhuma linha de pausa. Nada foi importado — confira o arquivo e envie de novo.'
                       ELSE 'Nenhuma das ' || v_lidas || ' linha(s) foi aceita (veja o motivo de cada uma). Nada foi importado — corrija e envie de novo.' END);
  END IF;
  UPDATE nr36_upload SET linhas_lidas = v_lidas, linhas_aceitas = v_aceitas, linhas_rejeitadas = v_rej,
    rejeitadas_detalhe = v_rejd, status = 'processado',
    observacao = CASE WHEN v_dup > 0 THEN v_dup || ' pausa(s) já estavam no sistema (reimportação) e foram mantidas; ' || v_aceitas || ' nova(s) importada(s).' ELSE NULL END,
    periodo_inicio = COALESCE(periodo_inicio, v_pmin), periodo_fim = COALESCE(periodo_fim, v_pmax)
  WHERE id = p_upload_id;

  IF v_pmin IS NOT NULL THEN PERFORM public.fn_nr36_apurar(v_up.company_id, v_pmin, v_pmax); END IF;

  RETURN jsonb_build_object('ok', true, 'lidas', v_lidas, 'aceitas', v_aceitas, 'rejeitadas', v_rej, 'duplicadas', v_dup,
    'periodo', jsonb_build_object('inicio', v_pmin, 'fim', v_pmax), 'rejeitadas_detalhe', v_rejd);
END $function$;
REVOKE ALL ON FUNCTION public.fn_nr36_upload_processar(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nr36_upload_processar(uuid,jsonb) TO authenticated, service_role;

-- 3) conserto dos uploads órfãos (registrar deu certo, processar não rodou): pendente + 0 linhas + > 1 dia → falhou.
UPDATE public.nr36_upload
   SET status = 'falhou',
       observacao = COALESCE(NULLIF(observacao,''), 'Processamento não concluído (corrigido em 02/12).')
 WHERE status = 'pendente' AND COALESCE(linhas_lidas, 0) = 0 AND enviado_em < now() - interval '1 day';

-- 4) Ajuda "?" (RD-95) dos campos novos da aba Importar.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('nr36.importar.escolher', '/dashboard/ehs/pausas-tecnicas', 'Importar', 'Escolher arquivos',
   'Escolha um ou vários relatórios de ponto (CSV ou XLSX). Dá para marcar vários de uma vez.',
   'Lê as pausas de cada arquivo e mostra a prévia. Ler não é salvar: confira e toque em Salvar.',
   'Relatórios dos dias 23/11, 26/11…', 'Achar que leu = salvou. Só salva depois do botão Salvar.', 'industria', 10, 'publicado'),
  ('nr36.importar.salvar_todos', '/dashboard/ehs/pausas-tecnicas', 'Importar', 'Salvar todos',
   'Salva de uma vez todos os arquivos lidos que ainda estão na prévia.',
   'Garante que nada fique só na prévia — cada arquivo vira "Salvo" ou "Falhou" com o motivo.',
   'Salvar todos (3 arquivos)', 'Sair da aba sem salvar: os arquivos lidos somem.', 'industria', 11, 'publicado'),
  ('nr36.importar.faltam_dias', '/dashboard/ehs/pausas-tecnicas', 'Importar', 'Dias que faltam',
   'Lista os dias úteis do período sem nenhuma pausa importada.',
   'Mostra rapidamente quais planilhas ainda não foram enviadas, para não ficar buraco na apuração.',
   'Faltam: 23/11, 26/11, 27/11…', 'Ignorar os dias em falta deixa a apuração incompleta.', 'industria', 12, 'publicado')
ON CONFLICT (chave) DO UPDATE SET rota = EXCLUDED.rota, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, atualizado_em = now();
