-- RD-107 · Ato Conjunto RFB/CGIBS nº 11, de 09/12/2026 (DOU 11/12/2026 p.117)
-- Norma: ATO-CONJUNTO-RFB-CGIBS-11/2026 · RFB/CGIBS · 09/12/2026
-- Link oficial: https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=515&pagina=117
-- Vigência 11/12/2026 · Prazo ERP 01/01/2027.
--
-- FATIA 3 (anexos com prazo de guarda + base do checklist de compra do vendedor): o Ato Conjunto exige que a
-- comprovação do valor inicial do redutor (laudo NBR 14653 + ART/RRT, IPTU, ITBI/ITCMD+IPCA, referência do ITBI,
-- VTN do ITR, transações equivalentes) seja GUARDADA pelo vendedor até a prescrição; na COMPRA, o adquirente deve
-- EXIGIR e ARQUIVAR a documentação do vendedor pelo mesmo prazo. Esta fatia abre a camada de dados do anexo por
-- registro de redutor (fatia 1: fiscal_imovel_redutor_ajuste): tabela-filha + bucket privado por empresa + RPCs
-- guardadas. A UI de upload/lista na tela /dashboard/fiscal/redutor-imovel entra na fatia 4 (mesma trilha).
--
-- RD-107 "não induzir a erro": o PRAZO de guarda legal ("até a prescrição") NÃO é cravado em número — fica como
-- "a confirmar" (guarda_confirmada=false, prazo_guarda_ate NULL) até o usuário/contador definir; a tela explica.
-- ADITIVA e idempotente: tabela/índices/funções/bucket/policies NOVOS; RLS por empresa, REVOKE anon/PUBLIC;
-- escrita só por RPC guardada. Não altera/apaga nenhum dado de cliente existente. Isolamento por empresa (RD-38):
-- o 1º segmento do path do arquivo é o company_id; a policy exige que ele esteja entre as empresas do usuário.
-- Code: auditor_pdca_1

-- 1) Anexo de comprovação por registro de redutor (vários por imóvel: laudo, IPTU, ITBI, doc do vendedor...)
CREATE TABLE IF NOT EXISTS public.fiscal_imovel_redutor_anexo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  redutor_id uuid NOT NULL REFERENCES public.fiscal_imovel_redutor_ajuste(id),
  -- Tipo da comprovação (mesmos tipos da fatia 1) ou documento exigido do vendedor na compra, ou outro.
  tipo text NOT NULL CHECK (tipo IN
    ('laudo_nbr14653','iptu','itbi_itcmd_ipca','referencia_itbi','vtn_itr','transacoes_equivalentes',
     'documento_vendedor','outro')),
  -- Origem: 'proprio' = comprovante do próprio imóvel (venda); 'vendedor' = doc que o adquirente exigiu do vendedor.
  origem text NOT NULL DEFAULT 'proprio' CHECK (origem IN ('proprio','vendedor')),
  anexo_path text NOT NULL,                      -- caminho no bucket privado (<company_id>/<redutor_id>/<uuid>.<ext>)
  anexo_nome text NOT NULL,                       -- nome original do arquivo, só para exibição
  -- Guarda legal: "até a prescrição" (RD-107: não cravar número). NULL = a confirmar.
  prazo_guarda_ate date,
  guarda_confirmada boolean NOT NULL DEFAULT false,  -- false = prazo "a confirmar"
  observacao text,
  criado_por uuid, created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz, deleted_by uuid, delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_fiscal_imovel_redutor_anexo_redutor
  ON public.fiscal_imovel_redutor_anexo(company_id, redutor_id) WHERE deleted_at IS NULL;

ALTER TABLE public.fiscal_imovel_redutor_anexo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_imovel_redutor_anexo FROM anon, PUBLIC;
GRANT SELECT ON public.fiscal_imovel_redutor_anexo TO authenticated;
DROP POLICY IF EXISTS fiscal_imovel_redutor_anexo_sel_por_empresa ON public.fiscal_imovel_redutor_anexo;
CREATE POLICY fiscal_imovel_redutor_anexo_sel_por_empresa ON public.fiscal_imovel_redutor_anexo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Bucket PRIVADO (public=false), limite 20 MB, só imagem/PDF. Idempotente.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'fiscal-redutor-anexos', 'fiscal-redutor-anexos', false, 20971520,
  ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']
)
ON CONFLICT (id) DO NOTHING;

-- 3) Policies por empresa (1º segmento do path = company_id). SELECT (abrir por link assinado) + INSERT (enviar).
-- Sem UPDATE/DELETE no storage: não há upsert/move e a exclusão é lógica na tabela (o arquivo fica como trilha).
DROP POLICY IF EXISTS fiscal_redutor_anexos_select ON storage.objects;
CREATE POLICY fiscal_redutor_anexos_select ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'fiscal-redutor-anexos' AND (
      is_admin() OR (storage.foldername(name))[1] IN (SELECT get_user_company_ids()::text)
    )
  );

DROP POLICY IF EXISTS fiscal_redutor_anexos_insert ON storage.objects;
CREATE POLICY fiscal_redutor_anexos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'fiscal-redutor-anexos' AND (
      is_admin() OR (storage.foldername(name))[1] IN (SELECT get_user_company_ids()::text)
    )
  );

-- 4) Listar os anexos de um registro de redutor (SECURITY DEFINER guardada: valida empresa + dono do registro)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_anexo_listar(p_company_id uuid, p_redutor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_dono uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  -- o redutor tem de ser da MESMA empresa (não vaza anexo de outro registro/empresa)
  SELECT company_id INTO v_dono FROM fiscal_imovel_redutor_ajuste WHERE id = p_redutor_id AND deleted_at IS NULL;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'tipo', a.tipo, 'origem', a.origem,
      'anexo_path', a.anexo_path, 'anexo_nome', a.anexo_nome,
      'prazo_guarda_ate', a.prazo_guarda_ate, 'guarda_confirmada', a.guarda_confirmada,
      'pendente_prazo', (NOT a.guarda_confirmada),
      'observacao', a.observacao, 'created_at', a.created_at
    ) ORDER BY a.created_at DESC), '[]'::jsonb)
    INTO v
    FROM fiscal_imovel_redutor_anexo a
   WHERE a.company_id = p_company_id AND a.redutor_id = p_redutor_id AND a.deleted_at IS NULL;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_listar(uuid, uuid) TO authenticated;

-- 5) Registrar um anexo já enviado ao bucket (SECURITY DEFINER guardada: valida empresa, dono e o prefixo do path)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_anexo_registrar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_red  uuid := NULLIF(p_dados->>'redutor_id','')::uuid;
  v_tipo text := NULLIF(btrim(coalesce(p_dados->>'tipo','')),'');
  v_orig text := coalesce(NULLIF(btrim(coalesce(p_dados->>'origem','')),''),'proprio');
  v_path text := NULLIF(btrim(coalesce(p_dados->>'anexo_path','')),'');
  v_nome text := NULLIF(btrim(coalesce(p_dados->>'anexo_nome','')),'');
  v_prazo date := NULLIF(p_dados->>'prazo_guarda_ate','')::date;
  v_guarda boolean := coalesce((p_dados->>'guarda_confirmada')::boolean, false);
  v_dono uuid; v_result uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_red IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'redutor_obrigatorio'); END IF;
  SELECT company_id INTO v_dono FROM fiscal_imovel_redutor_ajuste WHERE id = v_red AND deleted_at IS NULL;
  IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF v_tipo IS NULL OR v_tipo NOT IN
     ('laudo_nbr14653','iptu','itbi_itcmd_ipca','referencia_itbi','vtn_itr','transacoes_equivalentes','documento_vendedor','outro') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido'); END IF;
  IF v_orig NOT IN ('proprio','vendedor') THEN RETURN jsonb_build_object('ok', false, 'erro', 'origem_invalida'); END IF;
  IF v_path IS NULL OR v_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'arquivo_obrigatorio'); END IF;
  -- o path tem de começar pelo company_id da empresa (mesma trava da policy do storage)
  IF split_part(v_path, '/', 1) <> v_comp::text THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'path_fora_da_empresa'); END IF;

  INSERT INTO fiscal_imovel_redutor_anexo
    (company_id, redutor_id, tipo, origem, anexo_path, anexo_nome, prazo_guarda_ate, guarda_confirmada,
     observacao, criado_por)
  VALUES
    (v_comp, v_red, v_tipo, v_orig, v_path, v_nome, v_prazo, v_guarda,
     NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
  RETURNING id INTO v_result;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_registrar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_registrar(jsonb) TO authenticated;

-- 6) Excluir o anexo (soft delete rastreável, motivo obrigatório; arquivo fica no bucket como trilha)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_anexo_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM fiscal_imovel_redutor_anexo WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE fiscal_imovel_redutor_anexo
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_anexo_excluir(uuid, text) TO authenticated;

-- 7) "?" de ajuda (RD-95) dos campos do anexo
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('fiscal.redutor_imovel.anexo', '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Anexar comprovante',
   'Clique para enviar o documento que comprova o valor (laudo NBR 14653 com ART/RRT, IPTU, ITBI/ITCMD, VTN do ITR, transações equivalentes) ou a documentação exigida do vendedor na compra. Aceita imagem (JPG, PNG, WEBP, HEIC) ou PDF, até 20 MB.',
   'Guarda a prova do valor do redutor junto do imóvel. A norma exige guardar até a prescrição; numa fiscalização, o documento está a um clique. O arquivo fica num cofre por empresa — só quem é da sua empresa abre.',
   'Laudo de avaliação NBR 14653 em PDF do apartamento 702.',
   'Marcar o tipo de comprovação no cadastro e não anexar o documento correspondente aqui.',
   'construcao', 13, 'publicado'),
  ('fiscal.redutor_imovel.anexo_tipo', '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Tipo do documento',
   'Qual prova é este arquivo: laudo NBR 14653, IPTU, ITBI/ITCMD + IPCA, referência do ITBI, VTN do ITR, transações equivalentes, documento do vendedor ou outro.',
   'Organiza as provas por tipo e deixa claro o que sustenta o valor do redutor.',
   'Laudo NBR 14653 (ART/RRT).', 'Anexar sem dizer o tipo e depois não saber o que cada arquivo prova.',
   'construcao', 14, 'publicado'),
  ('fiscal.redutor_imovel.anexo_origem', '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Origem (próprio / do vendedor)',
   'Escolha "do vendedor" quando o documento foi exigido do vendedor na COMPRA do imóvel; "próprio" quando é a comprovação do seu próprio imóvel na venda.',
   'Separa a documentação que o adquirente deve exigir e arquivar (checklist de compra) da sua própria comprovação.',
   'Na compra de uma unidade, marque "do vendedor" para o laudo que ele entregou.',
   'Misturar o documento do vendedor com a comprovação do próprio imóvel.',
   'construcao', 15, 'publicado'),
  ('fiscal.redutor_imovel.anexo_prazo', '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Prazo de guarda',
   'Até quando guardar este documento. A norma diz "até a prescrição"; o prazo em anos depende do caso — enquanto não confirmar, fica "a confirmar".',
   'Lembra até quando a prova deve ser mantida, para não descartar antes do prazo legal.',
   'Deixe "a confirmar" até o contador definir o prazo; depois marque a data.',
   'Cravar um prazo sem base e descartar o documento cedo demais.',
   'construcao', 16, 'publicado'),
  ('fiscal.redutor_imovel.anexo_excluir', '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Excluir anexo',
   'Remove o anexo do registro, com motivo obrigatório (o arquivo fica guardado como trilha).',
   'Mantém o histórico de quem removeu e por quê, sem apagar a prova do cofre.',
   'Arquivo enviado em duplicidade.', 'Excluir sem informar o motivo.',
   'construcao', 17, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 8) Marca a feature como mais completa (anexos entram); estado continua "parcial" (falta a UI de upload, fatia 4)
UPDATE public.feature_catalog
   SET percentual_pronto = GREATEST(percentual_pronto, 40),
       descricao_tecnica = 'fiscal_imovel_redutor_ajuste + anexos (fiscal_imovel_redutor_anexo, bucket fiscal-redutor-anexos) + RPCs listar/salvar/excluir e anexo_listar/registrar/excluir; tela /dashboard/fiscal/redutor-imovel'
 WHERE id = 'F.fiscal.redutor_imovel';

-- 9) PROVA RD-38 — falha a migration se a estrutura esperada divergir
DO $$
DECLARE v_cols int; v_fn int; v_bucket int; v_pol int; v_aj int;
BEGIN
  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='fiscal_imovel_redutor_anexo'
     AND column_name IN ('company_id','redutor_id','tipo','origem','anexo_path','prazo_guarda_ate','guarda_confirmada');
  IF v_cols <> 7 THEN RAISE EXCEPTION 'RD-38: colunas esperadas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_fn FROM pg_proc
   WHERE proname IN ('fn_fiscal_imovel_redutor_anexo_listar','fn_fiscal_imovel_redutor_anexo_registrar','fn_fiscal_imovel_redutor_anexo_excluir');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes RPC de anexo ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_bucket FROM storage.buckets WHERE id='fiscal-redutor-anexos';
  IF v_bucket <> 1 THEN RAISE EXCEPTION 'RD-38: bucket fiscal-redutor-anexos ausente'; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies
   WHERE schemaname='storage' AND tablename='objects'
     AND policyname IN ('fiscal_redutor_anexos_select','fiscal_redutor_anexos_insert');
  IF v_pol <> 2 THEN RAISE EXCEPTION 'RD-38: policies do bucket ausentes (achou %)', v_pol; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo
   WHERE rota='/dashboard/fiscal/redutor-imovel' AND grupo='Anexos do redutor';
  IF v_aj < 5 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) dos anexos incompleta (achou %)', v_aj; END IF;

  RAISE NOTICE 'RD-38 OK: fiscal_imovel_redutor_anexo + bucket + 2 policies + 3 RPCs + % chaves de ajuda', v_aj;
END $$;
