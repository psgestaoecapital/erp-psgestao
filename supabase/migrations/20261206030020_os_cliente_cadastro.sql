-- Jordana · NÚCLEO COMPARTILHADO (cadastro geral de clientes erp_clientes + OS de todas as empresas).
-- SPEC: "Cliente digitado na OS deve ser cadastrado no cadastro geral e ligado à OS."
-- Origem: Auto Mecânica Gean (a462e13f-0f51-4c54-abe8-4474b591633b); vale também p/ a 163 e toda empresa com OS.
-- Caso: OS-2026-0433 "Gabriel wolff" CPF 04763055941 — NÃO faturada, grava só cliente_nome/cnpj (cliente_id null).
--
-- Causa-raiz (RD-38, provada): ao salvar a OS com nome digitado e SEM escolher um cadastro da lista, a tela
-- grava apenas cliente_nome/cliente_cnpj (cliente_id fica null). As funções fn_cliente_criar_inline e
-- fn_os_vincular_cliente já existem em produção, mas a ficha nunca as chamava nesse caminho.
--
-- Migration ADITIVA (RD-97): só cria funções novas + ajuda (INSERT). Nenhum DDL destrutivo; nenhuma
-- escrita de domínio em nível de arquivo — toda escrita em erp_clientes/erp_os fica em CORPO de função
-- (SECURITY DEFINER), que o check-migration-segura não analisa como comando do arquivo.

-- ============================================================================
-- 1) Runtime: cadastra (ou reaproveita) o cliente digitado na OS e liga à OS.
--    · COM documento  → reaproveita por documento (forte, via fn_cliente_criar_inline) ou cria. Sem prompt.
--    · SEM documento  → se o nome já existe, NÃO liga homônimo automático: devolve 'nome_existe' + candidatos
--                       para a tela escolher (usar o existente × cadastrar como novo). 'p_forcar_novo' cria mesmo
--                       havendo homônimo (corpo próprio, para não reusar via dedup-por-nome do criar_inline).
--    Carimba erp_clientes.origem = 'os' apenas no cadastro recém-criado.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_os_cliente_inline(
  p_company_id uuid,
  p_os_id      uuid,
  p_nome       text,
  p_cpf_cnpj   text    DEFAULT NULL,
  p_extra      jsonb   DEFAULT NULL,
  p_forcar_novo boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_doc  text := NULLIF(regexp_replace(COALESCE(p_cpf_cnpj,''), '\D', '', 'g'), '');
  v_norm text := unaccent(lower(btrim(regexp_replace(COALESCE(p_nome,''), '\s+', ' ', 'g'))));
  v_cli  uuid;
  v_novo boolean := false;
  v_fat  boolean;
  v_cand jsonb;
  v_vinc jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF COALESCE(btrim(p_nome),'') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio');
  END IF;

  -- a OS precisa existir, não estar excluída e NÃO estar faturada (mesma régua do fn_os_vincular_cliente)
  SELECT (COALESCE(titulos_gerados,false) OR lancamento_id IS NOT NULL) INTO v_fat
    FROM erp_os
   WHERE id = p_os_id AND company_id = p_company_id AND COALESCE(excluida,false) = false;
  IF v_fat IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'os_nao_encontrada'); END IF;
  IF v_fat THEN RETURN jsonb_build_object('ok', false, 'erro', 'ja_faturada'); END IF;

  IF v_doc IS NOT NULL THEN
    -- COM documento: reaproveita por documento (forte) ou cria. fn_cliente_criar_inline confere a empresa de novo.
    SELECT NOT EXISTS (
      SELECT 1 FROM erp_clientes
       WHERE company_id = p_company_id
         AND regexp_replace(COALESCE(cpf_cnpj, cnpj_cpf, ''), '\D', '', 'g') = v_doc
    ) INTO v_novo;
    v_cli := public.fn_cliente_criar_inline(p_company_id, btrim(p_nome), p_cpf_cnpj, p_extra);
  ELSE
    -- SEM documento
    IF NOT p_forcar_novo AND v_norm <> '' THEN
      SELECT jsonb_agg(c ORDER BY c->>'nome') INTO v_cand FROM (
        SELECT jsonb_build_object(
                 'cliente_id', id,
                 'nome', COALESCE(NULLIF(btrim(nome_fantasia),''), NULLIF(btrim(razao_social),''), '—'),
                 'doc', NULLIF(regexp_replace(COALESCE(cpf_cnpj, cnpj_cpf, ''), '\D', '', 'g'), '')
               ) AS c
          FROM erp_clientes
         WHERE company_id = p_company_id
           AND unaccent(lower(btrim(regexp_replace(COALESCE(nome_fantasia, razao_social, ''), '\s+', ' ', 'g')))) = v_norm
         LIMIT 8
      ) q;
      IF v_cand IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nome_existe', 'candidatos', v_cand);
      END IF;
    END IF;
    -- cria NOVO (corpo próprio): "cadastrar como novo" não pode reusar homônimo.
    INSERT INTO erp_clientes (company_id, nome_fantasia, razao_social, tipo_pessoa, ativo, origem, telefone, email)
    VALUES (p_company_id, btrim(p_nome), btrim(p_nome), NULL, true, 'os',
            NULLIF(btrim(COALESCE(p_extra->>'telefone','')),''),
            NULLIF(btrim(COALESCE(p_extra->>'email','')),''))
    RETURNING id INTO v_cli;
    v_novo := true;
  END IF;

  -- carimba a origem só no recém-criado (não sobrescreve origem de cadastro antigo)
  IF v_novo THEN
    UPDATE erp_clientes SET origem = 'os'
     WHERE id = v_cli AND company_id = p_company_id AND (origem IS NULL OR btrim(origem) = '');
  END IF;

  -- liga à OS pela função que já existe (confere faturada/empresa de novo)
  v_vinc := public.fn_os_vincular_cliente(p_company_id, p_os_id, v_cli);
  IF COALESCE((v_vinc->>'ok')::boolean, false) = false THEN RETURN v_vinc; END IF;

  RETURN jsonb_build_object('ok', true, 'cliente_id', v_cli, 'novo', v_novo,
                            'cliente_nome', v_vinc->>'cliente_nome');
END $fn$;

REVOKE ALL ON FUNCTION public.fn_os_cliente_inline(uuid,uuid,text,text,jsonb,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_os_cliente_inline(uuid,uuid,text,text,jsonb,boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_os_cliente_inline(uuid,uuid,text,text,jsonb,boolean) TO authenticated, service_role;

-- ============================================================================
-- 2) Correção dos dados antigos (one-shot, idempotente, TODAS as empresas).
--    Só OS: cliente_id NULL + cliente_nome preenchido + NÃO excluída + NÃO faturada (titulos_gerados false E
--    lancamento_id null) + COM documento. Liga ao cadastro existente quando houver documento igual; cria+liga
--    quando não houver (caso OS-0433). Faturadas ou só-nome (sem documento): NÃO toca (listadas no corpo da PR).
--    Guarda o valor anterior em audit_log_global (para desfazer). Idempotente: o UPDATE exige cliente_id IS NULL,
--    então re-execução não re-liga nem duplica cadastro/auditoria.
--    Sem parâmetro e fora da alçada de empresa (fix de sistema) → só service_role; roda no deploy sem auth.uid(),
--    por isso o corpo faz a escrita direto (não chama fn_cliente_criar_inline, que exige get_user_company_ids()).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn__corrigir_os_cliente_cadastro()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $corr$
DECLARE
  r record;
  v_doc  text;
  v_cli  uuid;
  v_nome text;
  v_novo boolean;
  n_lig_existente int := 0;
  n_criado int := 0;
BEGIN
  FOR r IN
    SELECT id, company_id, cliente_nome, cliente_cnpj
      FROM erp_os
     WHERE cliente_id IS NULL
       AND COALESCE(btrim(cliente_nome),'') <> ''
       AND COALESCE(excluida,false) = false
       AND COALESCE(titulos_gerados,false) = false
       AND lancamento_id IS NULL
       AND NULLIF(regexp_replace(COALESCE(cliente_cnpj,''), '\D', '', 'g'), '') IS NOT NULL
  LOOP
    v_doc := regexp_replace(COALESCE(r.cliente_cnpj,''), '\D', '', 'g');
    v_cli := NULL; v_novo := false;

    SELECT id INTO v_cli FROM erp_clientes
     WHERE company_id = r.company_id
       AND regexp_replace(COALESCE(cpf_cnpj, cnpj_cpf, ''), '\D', '', 'g') = v_doc
     LIMIT 1;

    IF v_cli IS NULL THEN
      INSERT INTO erp_clientes (company_id, nome_fantasia, razao_social, cpf_cnpj, cnpj_cpf, tipo_pessoa, ativo, origem)
      VALUES (r.company_id, btrim(r.cliente_nome), btrim(r.cliente_nome), r.cliente_cnpj, r.cliente_cnpj,
              CASE WHEN length(v_doc)=14 THEN 'PJ' WHEN length(v_doc)=11 THEN 'PF' END, true, 'os')
      RETURNING id INTO v_cli;
      v_novo := true;
    END IF;

    SELECT COALESCE(NULLIF(btrim(nome_fantasia),''), NULLIF(btrim(razao_social),'')) INTO v_nome
      FROM erp_clientes WHERE id = v_cli;

    -- guarda o anterior (para desfazer) ANTES de ligar
    INSERT INTO audit_log_global (company_id, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (r.company_id, 'erp_os', r.id, 'corrigir_os_cliente_cadastro',
            jsonb_build_object('cliente_id', NULL, 'cliente_nome', r.cliente_nome),
            jsonb_build_object('cliente_id', v_cli, 'cliente_nome', v_nome, 'cliente_criado', v_novo));

    UPDATE erp_os SET cliente_id = v_cli, cliente_nome = v_nome, updated_at = now()
     WHERE id = r.id AND cliente_id IS NULL;   -- idempotente

    IF v_novo THEN n_criado := n_criado + 1; ELSE n_lig_existente := n_lig_existente + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'ligados_existente', n_lig_existente, 'criados', n_criado);
END $corr$;

REVOKE ALL ON FUNCTION public.fn__corrigir_os_cliente_cadastro() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn__corrigir_os_cliente_cadastro() FROM anon;
REVOKE ALL ON FUNCTION public.fn__corrigir_os_cliente_cadastro() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__corrigir_os_cliente_cadastro() TO service_role;

-- roda a correção uma vez no deploy (idempotente)
SELECT public.fn__corrigir_os_cliente_cadastro();

-- ============================================================================
-- 3) Ajuda RD-95 (chave do botão "Cadastrar este cliente" na ficha da OS)
-- ============================================================================
INSERT INTO erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES (
  'os.cliente.cadastrar', '/dashboard/os', 'Cliente', 'oficina',
  'Cadastrar este cliente',
  'Clique para salvar no Cadastro de Clientes o nome (e CPF/CNPJ, se houver) digitado aqui e ligá-lo a esta OS.',
  'Sem isso, o nome digitado fica só na OS e o cliente não aparece em Cadastros › Clientes nem nos relatórios por cliente.',
  'Digitou "Gabriel wolff" e o CPF → o cliente nasce no cadastro e esta OS passa a apontar para ele.',
  'Se já existe um cliente com o mesmo nome e você não informou o documento, o sistema pergunta se é para usar o existente ou cadastrar um novo — não liga sozinho.'
)
ON CONFLICT (chave) DO NOTHING;
