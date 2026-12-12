-- Documentos Recebidos (NF-e, tela 437): puxar nota pela CHAVE DE ACESSO + "?" (RD-95) da chave e do DANFE.
--
-- PART B da SPEC: hoje só dá para trazer nota por "Subir XML". Esta migration adiciona a via "por chave":
-- fn_nfe_recebida_upsert_por_chave cria (idempotente) a linha-resumo da nota a partir dos 44 dígitos da chave
-- (deriva CNPJ do emitente, nº, série, modelo e UF das posições fixas do leiaute da NF-e). Em cima dela, a tela
-- reusa o MESMO fluxo que já existe (edge nfe-manifestar, ciência) para destravar o XML pela Distribuição DF-e —
-- sem caminho paralelo. Idempotente: se a nota já existe (company_id + chave_acesso), devolve a existente, não duplica.
--
-- Aditiva: nova FUNÇÃO + chaves novas de ajuda. Não altera tabela nem dado de cliente. Guard de empresa como as
-- demais RPCs da tela (get_user_company_ids/is_admin). SECURITY DEFINER + search_path fixo, padrão do núcleo.

CREATE OR REPLACE FUNCTION public.fn_nfe_recebida_upsert_por_chave(p_company_id uuid, p_chave text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_chave text := regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
  v_cuf text; v_cnpj text; v_modelo text; v_serie text; v_numero text; v_uf text;
  v_id uuid;
BEGIN
  -- Guard de acesso à empresa (igual às outras RPCs da tela).
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF length(v_chave) <> 44 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'chave_invalida',
      'mensagem', 'A chave de acesso precisa ter 44 dígitos.');
  END IF;

  -- Posições fixas do leiaute da chave de 44 dígitos da NF-e:
  -- cUF(1-2) AAMM(3-6) CNPJ(7-20) mod(21-22) série(23-25) nNF(26-34) tpEmis(35) cNF(36-43) cDV(44).
  v_cuf    := substr(v_chave, 1, 2);
  v_cnpj   := substr(v_chave, 7, 14);
  v_modelo := substr(v_chave, 21, 2);
  v_serie  := ltrim(substr(v_chave, 23, 3), '0');
  v_numero := ltrim(substr(v_chave, 26, 9), '0');
  IF v_serie = '' THEN v_serie := '0'; END IF;
  IF v_numero = '' THEN v_numero := '0'; END IF;
  v_uf := CASE v_cuf
    WHEN '11' THEN 'RO' WHEN '12' THEN 'AC' WHEN '13' THEN 'AM' WHEN '14' THEN 'RR' WHEN '15' THEN 'PA'
    WHEN '16' THEN 'AP' WHEN '17' THEN 'TO' WHEN '21' THEN 'MA' WHEN '22' THEN 'PI' WHEN '23' THEN 'CE'
    WHEN '24' THEN 'RN' WHEN '25' THEN 'PB' WHEN '26' THEN 'PE' WHEN '27' THEN 'AL' WHEN '28' THEN 'SE'
    WHEN '29' THEN 'BA' WHEN '31' THEN 'MG' WHEN '32' THEN 'ES' WHEN '33' THEN 'RJ' WHEN '35' THEN 'SP'
    WHEN '41' THEN 'PR' WHEN '42' THEN 'SC' WHEN '43' THEN 'RS' WHEN '50' THEN 'MS' WHEN '51' THEN 'MT'
    WHEN '52' THEN 'GO' WHEN '53' THEN 'DF' ELSE NULL END;

  -- Idempotência: nota já existe (mesma empresa + chave) → devolve a existente, não duplica.
  SELECT id INTO v_id FROM public.erp_nfe_recebidas
   WHERE company_id = p_company_id AND chave_acesso = v_chave
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ja_existia', true, 'id', v_id,
      'numero', v_numero, 'serie', v_serie, 'chave', v_chave);
  END IF;

  INSERT INTO public.erp_nfe_recebidas
    (company_id, chave_acesso, numero, serie, modelo, emitente_cnpj, emitente_uf,
     status, status_manifestacao, origem, created_at, updated_at)
  VALUES
    (p_company_id, v_chave, v_numero, v_serie, v_modelo, v_cnpj, v_uf,
     'resumo', 'pendente', 'chave_manual', now(), now())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'ja_existia', false, 'id', v_id,
    'numero', v_numero, 'serie', v_serie, 'chave', v_chave);
END $function$;

REVOKE ALL ON FUNCTION public.fn_nfe_recebida_upsert_por_chave(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nfe_recebida_upsert_por_chave(uuid, text) TO authenticated, service_role;

-- RD-95: "?" das novidades desta tela — o campo "buscar por chave" (PART B) e a ação "DANFE" (PART A, abre o DANFE direto).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
VALUES
 ('compras.docs_recebidos.buscar_por_chave', '/dashboard/compras/documentos-recebidos', 'Recebimento DF-e', 'gestao_empresarial',
  'Buscar nota pela chave',
  'Cole ou digite os 44 dígitos da chave de acesso da NF-e e clique em "Puxar nota". Traz a nota mesmo sem ter o XML em mãos.',
  'Registra a nota pela chave e dispara a ciência na SEFAZ (Distribuição DF-e) para destravar o XML completo (itens e duplicatas).',
  'Fornecedor passou só a chave de 44 dígitos: cole aqui e puxe a nota, sem esperar o ciclo automático.',
  'A chave tem exatamente 44 dígitos. Se a SEFAZ responder "não encontrada/sem permissão", confira a chave ou a habilitação DF-e.', 27),

 ('compras.docs_recebidos.acao_danfe', '/dashboard/compras/documentos-recebidos', 'Ações da nota', 'gestao_empresarial',
  'DANFE',
  'Clique para abrir o DANFE da nota em PDF (nova aba), montado a partir do XML já recebido.',
  'Mostra a representação gráfica da NF-e para conferência e impressão, sem sair da tela.',
  'Nota com XML já baixado: clique em DANFE para ver o espelho da nota em PDF.',
  'Se o XML ainda não chegou, o DANFE não abre: o botão cai na consulta da SEFAZ pela chave. Puxe o XML primeiro.', 28)
ON CONFLICT (chave) DO NOTHING;
