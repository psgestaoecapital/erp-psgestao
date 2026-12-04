-- GE › Financeiro › Permutas — LEITOR DE CONTRATO COM IA · PR-A BANCO (CEO 03/12, URGENTE Tryo Gesso).
-- Objetivo do CEO: a empresa sobe o contrato (PDF/Word/Excel/foto), a IA lê de ponta a ponta, mostra o resumo com todos
-- os termos/obrigações/prazos/riscos e PREENCHE o controle da permuta. O usuário só confere e confirma.
--
-- O que esta migration faz (ADITIVA — só tabela/coluna/índice/função NOVOS; nenhum dado de empresa é escrito):
--   1) hub_permuta_documento: o arquivo enviado (bucket PRIVADO 'permutas-contratos'), o sha256 (o mesmo arquivo não é lido
--      duas vezes na mesma empresa), o status (enviado → lendo → lido|erro → aplicado|descartado) e a LEITURA da IA (jsonb
--      versionado 'permuta_leitura_v1', com RLS por empresa — CPF/RG das partes ficam só aqui). Nunca apaga (RD-30).
--   2) Colunas novas (todas opcionais) em hub_permuta: número, assinatura, sentido, valor total (R$ e em índice), índice
--      base, índice pós-chaves, só variação positiva, juros pós-chaves, SAC/PRICE, % por nota, multas, prazos, entrega,
--      tolerância, contrato vinculado, tabela congelada, foro e o documento de origem. E em _parte, _parcela e _aditivo
--      o necessário para receber o que a leitura traz (papel no contrato, contato, parcela em permuta/índice, diff).
--   3) hub_permuta_unidade (N imóveis por contrato), hub_permuta_preco_item (tabela de preços/orçamento anexo),
--      hub_permuta_obrigacao (agenda das obrigações das duas partes) e hub_permuta_alerta (riscos/inconsistências).
--   4) RPCs SECURITY DEFINER + fn__guarda_empresa, erro sempre com POR QUÊ + O QUE FAZER:
--        fn_permuta_documento_registrar / _marcar / _descartar / _listar  (upload, estado da leitura)
--        fn_permuta_leitura_validar(p_payload)        (as mesmas validações do aplicar, para a tela mostrar antes)
--        fn_permuta_aplicar_leitura(p_documento_id, p_payload)   (cria a permuta + filhos numa transação)
--        fn_permuta_aditivo_aplicar(p_documento_id, p_permuta_id, p_payload)  (só os campos aprovados, com antes/depois)
--        fn_permuta_obrigacoes(p_company_ids, p_permuta_id) · fn_permuta_obrigacao_marcar · fn_permuta_alerta_resolver
--   5) Feature de IA 'ia_permuta_contrato' no catálogo (teto de custo por empresa do aiGuardedCall).
--   6) "?" (RD-95) de cada campo/ação nova em erp_ajuda_campo.
--
-- Vínculo ao financeiro: os itens criados aqui (permuta, parcelas, aditivo) nascem 'pendente' em hub_permuta_vinculo_fin
-- pelos gatilhos AFTER INSERT da PR-2 da Permutas 2.0 (#7568). Esta migration NÃO depende dela: se ela ainda não entrou,
-- nada quebra; quando entrar, todo item novo criado pela leitura já nasce 'pendente' sem mudança aqui. A contagem de
-- pendentes devolvida pelo aplicar usa to_regclass (0 enquanto a tabela não existir).
--
-- RD-26 evolui hub_permuta* (não recria) · RD-30 nunca apaga (deleted_at / status 'descartado') · RD-38 prova no corpo da PR
-- (BEGIN…ROLLBACK na DEMO Construtora) · RLS por company_id, escrita só por RPC (fail-closed), REVOKE anon/PUBLIC.

-- ── 1) hub_permuta_documento ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_documento (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id             uuid REFERENCES public.hub_permuta(id) ON DELETE SET NULL,     -- null até aplicar
  documento_principal_id uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL, -- anexo lido junto
  storage_path           text NOT NULL,
  nome_arquivo           text NOT NULL CHECK (length(btrim(nome_arquivo)) > 0),
  mime                   text,
  tamanho                bigint CHECK (tamanho IS NULL OR tamanho >= 0),
  sha256                 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  tipo_doc               text NOT NULL DEFAULT 'contrato'
                         CHECK (tipo_doc IN ('contrato','aditivo','orcamento_anexo','notificacao','fichario','outro')),
  status                 text NOT NULL DEFAULT 'enviado'
                         CHECK (status IN ('enviado','lendo','lido','erro','aplicado','descartado')),
  leitura                jsonb,
  leitura_versao         text,
  leitura_modelo         text,
  leitura_custo_usd      numeric,
  lido_em                timestamptz,
  aplicado_em            timestamptz,
  aplicado_por           uuid,
  erro_msg               text,
  criado_por             uuid,
  criado_em              timestamptz NOT NULL DEFAULT now(),
  atualizado_em          timestamptz NOT NULL DEFAULT now(),
  deleted_at             timestamptz,
  deleted_by             uuid,
  delete_motivo          text
);
-- o mesmo arquivo (sha256) só uma vez por empresa → upload repetido responde "já foi lido em <data> · abrir"
CREATE UNIQUE INDEX IF NOT EXISTS ux_permuta_doc_sha ON public.hub_permuta_documento (company_id, sha256) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_doc_company ON public.hub_permuta_documento (company_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_doc_permuta ON public.hub_permuta_documento (permuta_id) WHERE permuta_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_doc_principal ON public.hub_permuta_documento (documento_principal_id) WHERE documento_principal_id IS NOT NULL;
COMMENT ON TABLE public.hub_permuta_documento IS
  'Leitor de contrato de permuta: arquivo no bucket privado permutas-contratos, sha256 único por empresa, leitura da IA '
  '(jsonb permuta_leitura_v1, com CPF/RG das partes — só aqui, RLS por empresa). Escrita só pelas RPCs fn_permuta_documento_* '
  'e fn_permuta_aplicar_leitura/fn_permuta_aditivo_aplicar. Nunca apaga (RD-30).';

-- ── 2) Colunas novas (opcionais) ─────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS numero_contrato          text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS data_assinatura          date;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS sentido                  text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS valor_total              numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS valor_total_em_indice    numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS indice_base_valor        numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS indice_base_mes          date;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS indice_pos_chaves        text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS so_variacao_positiva     boolean DEFAULT true;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS juros_pos_chaves_pct_am  numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS sistema_amortizacao      text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS pct_permuta_por_nota     numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS pct_dinheiro_por_nota    numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS multa_mora_pct           numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS juros_mora_pct_am        numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS honorarios_pct           numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS multa_rescisao_pct       numeric;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS prazo_execucao_inicio    date;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS prazo_execucao_fim       date;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS entrega_imovel_prevista  date;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS tolerancia_entrega_dias  integer;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS contrato_vinculado_id    uuid REFERENCES public.hub_permuta(id) ON DELETE SET NULL;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS tabela_precos_congelada  boolean;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS foro                     text;
ALTER TABLE public.hub_permuta ADD COLUMN IF NOT EXISTS documento_id             uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL;
ALTER TABLE public.hub_permuta DROP CONSTRAINT IF EXISTS hub_permuta_sentido_chk;
ALTER TABLE public.hub_permuta ADD CONSTRAINT hub_permuta_sentido_chk
  CHECK (sentido IS NULL OR sentido IN ('recebemos_imovel','compramos_imovel'));
ALTER TABLE public.hub_permuta DROP CONSTRAINT IF EXISTS hub_permuta_amortizacao_chk;
ALTER TABLE public.hub_permuta ADD CONSTRAINT hub_permuta_amortizacao_chk
  CHECK (sistema_amortizacao IS NULL OR sistema_amortizacao IN ('SAC','PRICE','nenhum'));
CREATE INDEX IF NOT EXISTS ix_hub_permuta_vinculado ON public.hub_permuta (contrato_vinculado_id) WHERE contrato_vinculado_id IS NOT NULL;

-- parte: papel exatamente como o contrato chama (contratada, permutante, vendedora…) + contato do representante
ALTER TABLE public.hub_permuta_parte   ADD COLUMN IF NOT EXISTS papel_contrato  text;
ALTER TABLE public.hub_permuta_parte   ADD COLUMN IF NOT EXISTS representante   text;
ALTER TABLE public.hub_permuta_parte   ADD COLUMN IF NOT EXISTS email           text;
ALTER TABLE public.hub_permuta_parte   ADD COLUMN IF NOT EXISTS telefone        text;
ALTER TABLE public.hub_permuta_parte   ADD COLUMN IF NOT EXISTS documento_id    uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL;
-- parcela: a parte abatida por permuta, o valor em índice e "n de N" (total_parcelas e valor_indice têm o MESMO nome/tipo
-- que a PR-2 da Permutas 2.0 cria; IF NOT EXISTS deixa as duas migrations rodarem em qualquer ordem)
ALTER TABLE public.hub_permuta_parcela ADD COLUMN IF NOT EXISTS total_parcelas  integer;
ALTER TABLE public.hub_permuta_parcela ADD COLUMN IF NOT EXISTS valor_indice    numeric;
ALTER TABLE public.hub_permuta_parcela ADD COLUMN IF NOT EXISTS valor_permuta   numeric;
ALTER TABLE public.hub_permuta_parcela ADD COLUMN IF NOT EXISTS tipo_contrato_original text;
ALTER TABLE public.hub_permuta_parcela ADD COLUMN IF NOT EXISTS documento_id    uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL;
-- aditivo lido de documento: o diff aprovado com antes/depois de cada campo alterado
ALTER TABLE public.hub_permuta_aditivo ADD COLUMN IF NOT EXISTS documento_id    uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL;
ALTER TABLE public.hub_permuta_aditivo ADD COLUMN IF NOT EXISTS diff            jsonb;

-- ── 3) Tabelas novas ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_unidade (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id         uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  edificio           text,
  endereco           text,
  unidade            text,
  vagas              text,
  area_privativa_m2  numeric CHECK (area_privativa_m2 IS NULL OR area_privativa_m2 >= 0),
  valor              numeric CHECK (valor IS NULL OR valor >= 0),
  valor_em_indice    numeric,
  entrega_prevista   date,
  observacao         text,
  documento_id       uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL,
  criado_por         uuid,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_em      timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  deleted_by         uuid,
  delete_motivo      text,
  CONSTRAINT hub_permuta_unidade_algo_chk CHECK (COALESCE(btrim(unidade),'') <> '' OR COALESCE(btrim(edificio),'') <> '' OR COALESCE(btrim(endereco),'') <> '')
);
CREATE INDEX IF NOT EXISTS ix_permuta_unidade_permuta ON public.hub_permuta_unidade (permuta_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_unidade_company ON public.hub_permuta_unidade (company_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.hub_permuta_preco_item (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id           uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  descricao            text NOT NULL CHECK (length(btrim(descricao)) > 0),
  unidade              text,
  quantidade_estimada  numeric,
  preco_unitario       numeric,
  total                numeric,
  desconto_pct         numeric CHECK (desconto_pct IS NULL OR (desconto_pct >= 0 AND desconto_pct <= 100)),
  congelado            boolean NOT NULL DEFAULT false,
  ordem                integer,
  documento_id         uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL,
  criado_por           uuid,
  criado_em            timestamptz NOT NULL DEFAULT now(),
  atualizado_em        timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  deleted_by           uuid,
  delete_motivo        text
);
CREATE INDEX IF NOT EXISTS ix_permuta_preco_permuta ON public.hub_permuta_preco_item (permuta_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.hub_permuta_obrigacao (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id                uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  lado                      text NOT NULL CHECK (lado IN ('nossa','deles')),
  tipo                      text NOT NULL DEFAULT 'outro' CHECK (tipo IN ('pagamento','entrega_servico','entrega_imovel','documento',
                              'medicao','nota_fiscal','producao_minima','garantia','cessao','escritura','multa','outro')),
  descricao                 text NOT NULL CHECK (length(btrim(descricao)) > 0),
  clausula_ref              text,
  data_limite               date,
  recorrencia               text CHECK (recorrencia IS NULL OR recorrencia ~ '^(mensal:([1-9]|[12][0-9]|3[01])|semanal:[1-7]|anual:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$'),
  antecedencia_alerta_dias  integer NOT NULL DEFAULT 7 CHECK (antecedencia_alerta_dias BETWEEN 0 AND 365),
  status                    text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','cumprida','atrasada','dispensada')),
  evidencia_obs             text,
  cumprida_em               timestamptz,
  cumprida_por              uuid,
  documento_id              uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL,
  criado_por                uuid,
  criado_em                 timestamptz NOT NULL DEFAULT now(),
  atualizado_em             timestamptz NOT NULL DEFAULT now(),
  deleted_at                timestamptz,
  deleted_by                uuid,
  delete_motivo             text,
  CONSTRAINT hub_permuta_obrigacao_dispensa_chk CHECK (status <> 'dispensada' OR length(btrim(COALESCE(evidencia_obs,''))) > 0)
);
CREATE INDEX IF NOT EXISTS ix_permuta_obrig_permuta ON public.hub_permuta_obrigacao (permuta_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_obrig_company ON public.hub_permuta_obrigacao (company_id, status) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.hub_permuta_alerta (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id     uuid REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  documento_id   uuid REFERENCES public.hub_permuta_documento(id) ON DELETE SET NULL,
  severidade     text NOT NULL DEFAULT 'atencao' CHECK (severidade IN ('info','atencao','critico')),
  origem         text NOT NULL DEFAULT 'leitura' CHECK (origem IN ('leitura','validacao','aditivo','manual')),
  descricao      text NOT NULL CHECK (length(btrim(descricao)) > 0),
  clausula_ref   text,
  resolvido      boolean NOT NULL DEFAULT false,
  resolvido_por  uuid,
  resolvido_em   timestamptz,
  nota           text,
  criado_por     uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  deleted_by     uuid,
  delete_motivo  text,
  CONSTRAINT hub_permuta_alerta_dono_chk CHECK (permuta_id IS NOT NULL OR documento_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_permuta_alerta_permuta ON public.hub_permuta_alerta (permuta_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_alerta_company ON public.hub_permuta_alerta (company_id, resolvido) WHERE deleted_at IS NULL;

-- RLS: leitura por empresa; escrita SÓ pelas RPCs (nenhuma policy de escrita = fail-closed). REVOKE anon/PUBLIC.
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hub_permuta_documento','hub_permuta_unidade','hub_permuta_preco_item','hub_permuta_obrigacao','hub_permuta_alerta'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_sel', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())', t || '_sel', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $rls$;

-- ── 4) Bucket PRIVADO dos contratos: path = <company_id>/<uuid>/<arquivo>. Sem policy de UPDATE/DELETE (RD-30). ───────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('permutas-contratos', 'permutas-contratos', false, 31457280,
        ARRAY['application/pdf','image/jpeg','image/png','image/webp','image/heic',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'application/vnd.ms-excel','text/csv','application/octet-stream'])
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS permuta_contrato_insert ON storage.objects;
CREATE POLICY permuta_contrato_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'permutas-contratos' AND (split_part(name,'/',1) IN (SELECT public.get_user_company_ids()::text) OR public.is_admin()));
DROP POLICY IF EXISTS permuta_contrato_select ON storage.objects;
CREATE POLICY permuta_contrato_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'permutas-contratos' AND (split_part(name,'/',1) IN (SELECT public.get_user_company_ids()::text) OR public.is_admin()));

-- ── 5) Feature de IA (teto por empresa no aiGuardedCall; DEMO não gasta crédito — fn_ia_empresa_pode_gastar) ──────────
INSERT INTO public.ia_feature_catalogo (feature, tipo, default_habilitado, custo_nivel)
VALUES ('ia_permuta_contrato', 'visao', true, 'alto')
ON CONFLICT (feature) DO NOTHING;

-- ── 6) Helpers internos ──────────────────────────────────────────────────────────────────────────────────────────────
-- erro padronizado: código + por quê + o que fazer (regra do CEO 01/12)
CREATE OR REPLACE FUNCTION public.fn__permuta_leitor_erro(p_codigo text, p_porque text, p_o_que_fazer text, p_extra jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('ok', false, 'erro', p_codigo, 'porque', p_porque, 'o_que_fazer', p_o_que_fazer,
                            'mensagem', p_porque || ' ' || p_o_que_fazer) || COALESCE(p_extra, '{}'::jsonb);
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_leitor_erro(text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_leitor_erro(text, text, text, jsonb) TO authenticated, service_role;

-- número de um jsonb (aceita número, "1.681.081,78", "R$ 400.000", "40,2%"); inválido → null
CREATE OR REPLACE FUNCTION public.fn__permuta_num(p jsonb)
 RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) = 'number' THEN RETURN (p #>> '{}')::numeric; END IF;
  IF jsonb_typeof(p) = 'object' THEN RETURN public.fn__permuta_num(p -> 'valor'); END IF;
  t := btrim(p #>> '{}');
  t := regexp_replace(t, '[^0-9,.\-]', '', 'g');
  IF t = '' OR t !~ '[0-9]' THEN RETURN NULL; END IF;
  IF t ~ ',' AND t ~ '\.' THEN
    IF strpos(reverse(t), ',') < strpos(reverse(t), '.') THEN t := replace(replace(t, '.', ''), ',', '.');
    ELSE t := replace(t, ',', ''); END IF;
  ELSIF t ~ ',' THEN t := replace(t, ',', '.');
  ELSIF t ~ '^-?\d{1,3}(\.\d{3})+$' THEN t := replace(t, '.', '');           -- "400.000" = quatrocentos mil
  END IF;
  RETURN t::numeric;
EXCEPTION WHEN others THEN RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_num(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_num(jsonb) TO authenticated, service_role;

-- data de um jsonb (aaaa-mm-dd ou dd/mm/aaaa); inválida ("39.09.2031") → null
CREATE OR REPLACE FUNCTION public.fn__permuta_data(p jsonb)
 RETURNS date LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
DECLARE t text; m text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) = 'object' THEN RETURN public.fn__permuta_data(p -> 'valor'); END IF;
  t := btrim(p #>> '{}');
  IF t ~ '^\d{4}-\d{2}-\d{2}' THEN RETURN make_date(substr(t,1,4)::int, substr(t,6,2)::int, substr(t,9,2)::int); END IF;
  m := regexp_match(t, '^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$');
  IF m IS NOT NULL THEN RETURN make_date(m[3]::int, m[2]::int, m[1]::int); END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_data(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_data(jsonb) TO authenticated, service_role;

-- R$ no formato brasileiro (independe do locale do banco): 1234567.8 → "1.234.567,80"
CREATE OR REPLACE FUNCTION public.fn__permuta_brl(p numeric)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT translate(to_char(round(COALESCE(p, 0), 2), 'FM999,999,999,990.00'), ',.', '.,');
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_brl(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_brl(numeric) TO authenticated, service_role;

-- texto de um jsonb ({valor:…} ou escalar), aparado; vazio → null
CREATE OR REPLACE FUNCTION public.fn__permuta_txt(p jsonb, p_max int DEFAULT 2000)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT NULLIF(left(btrim(CASE WHEN p IS NULL OR jsonb_typeof(p) = 'null' THEN ''
                               WHEN jsonb_typeof(p) = 'object' THEN COALESCE(p ->> 'valor', '')
                               ELSE p #>> '{}' END), p_max), '');
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_txt(jsonb, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_txt(jsonb, int) TO authenticated, service_role;

-- ── 7) Upload e estado da leitura ────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_documento_registrar(
  p_company_id uuid, p_storage_path text, p_nome_arquivo text, p_mime text, p_tamanho bigint, p_sha256 text,
  p_tipo_doc text DEFAULT 'contrato', p_permuta_id uuid DEFAULT NULL, p_documento_principal_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_sha text := lower(btrim(COALESCE(p_sha256,''))); v_tipo text := lower(btrim(COALESCE(p_tipo_doc,'contrato')));
        v_ex record; v_id uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF v_sha !~ '^[0-9a-f]{64}$' THEN
    RETURN public.fn__permuta_leitor_erro('arquivo_sem_assinatura',
      'Não consegui conferir a assinatura (sha256) do arquivo enviado.',
      'Envie o arquivo de novo pela tela; se repetir, tente outro navegador.');
  END IF;
  IF COALESCE(split_part(p_storage_path, '/', 1), '') <> p_company_id::text THEN
    RETURN public.fn__permuta_leitor_erro('caminho_invalido',
      'O arquivo não foi guardado na pasta desta empresa.',
      'Envie o arquivo de novo pela tela "Nova permuta pelo contrato".');
  END IF;
  IF COALESCE(btrim(p_nome_arquivo),'') = '' THEN
    RETURN public.fn__permuta_leitor_erro('nome_obrigatorio', 'O arquivo chegou sem nome.', 'Renomeie o arquivo e envie de novo.');
  END IF;
  IF v_tipo NOT IN ('contrato','aditivo','orcamento_anexo','notificacao','fichario','outro') THEN v_tipo := 'outro'; END IF;
  IF p_permuta_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hub_permuta WHERE id = p_permuta_id AND company_id = p_company_id AND deleted_at IS NULL) THEN
    RETURN public.fn__permuta_leitor_erro('permuta_nao_encontrada', 'A permuta indicada não é desta empresa ou foi excluída.',
      'Abra a ficha da permuta certa e suba o aditivo/anexo por ela.');
  END IF;
  IF p_documento_principal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hub_permuta_documento WHERE id = p_documento_principal_id AND company_id = p_company_id AND deleted_at IS NULL) THEN
    RETURN public.fn__permuta_leitor_erro('principal_nao_encontrado', 'O contrato principal deste anexo não foi encontrado.',
      'Envie o contrato e os anexos juntos, na mesma tela.');
  END IF;

  SELECT id, status, lido_em, criado_em, permuta_id, nome_arquivo INTO v_ex
    FROM public.hub_permuta_documento WHERE company_id = p_company_id AND sha256 = v_sha AND deleted_at IS NULL;
  IF FOUND THEN
    RETURN public.fn__permuta_leitor_erro('arquivo_repetido',
      'Este arquivo já foi enviado em ' || to_char(COALESCE(v_ex.lido_em, v_ex.criado_em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') ||
        ' (' || v_ex.nome_arquivo || ').',
      'Abra a leitura que já existe em vez de ler de novo — assim não se gasta a leitura duas vezes.',
      jsonb_build_object('documento_id', v_ex.id, 'status', v_ex.status, 'permuta_id', v_ex.permuta_id,
                         'lido_em', COALESCE(v_ex.lido_em, v_ex.criado_em)));
  END IF;

  INSERT INTO public.hub_permuta_documento (company_id, permuta_id, documento_principal_id, storage_path, nome_arquivo, mime,
                                            tamanho, sha256, tipo_doc, status, criado_por)
  VALUES (p_company_id, p_permuta_id, p_documento_principal_id, btrim(p_storage_path), left(btrim(p_nome_arquivo), 300),
          NULLIF(btrim(p_mime),''), p_tamanho, v_sha, v_tipo, 'enviado', auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'documento_id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_documento_registrar(uuid, text, text, text, bigint, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_documento_registrar(uuid, text, text, text, bigint, text, text, uuid, uuid) TO authenticated, service_role;

-- estado da leitura (chamado pela API com a sessão do usuário): lendo → lido (com a leitura) | erro (com a mensagem)
CREATE OR REPLACE FUNCTION public.fn_permuta_documento_marcar(
  p_documento_id uuid, p_status text, p_leitura jsonb DEFAULT NULL, p_modelo text DEFAULT NULL,
  p_custo_usd numeric DEFAULT NULL, p_erro_msg text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_doc record; v_st text := lower(btrim(COALESCE(p_status,'')));
BEGIN
  SELECT id, company_id, status INTO v_doc FROM public.hub_permuta_documento WHERE id = p_documento_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN public.fn__permuta_leitor_erro('documento_nao_encontrado', 'O arquivo não foi encontrado.', 'Envie o contrato de novo.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_doc.company_id);
  IF v_st NOT IN ('lendo','lido','erro') THEN
    RETURN public.fn__permuta_leitor_erro('status_invalido', 'Situação de leitura desconhecida.', 'Atualize a tela e tente de novo.');
  END IF;
  IF v_doc.status IN ('aplicado','descartado') THEN
    RETURN public.fn__permuta_leitor_erro('documento_fechado',
      'Este arquivo já foi ' || CASE v_doc.status WHEN 'aplicado' THEN 'aplicado na permuta' ELSE 'descartado' END || '.',
      'Para ler de novo, envie o arquivo como aditivo/anexo pela ficha da permuta.');
  END IF;
  IF v_st = 'lido' AND (p_leitura IS NULL OR COALESCE(p_leitura ->> 'versao','') <> 'permuta_leitura_v1') THEN
    RETURN public.fn__permuta_leitor_erro('leitura_invalida', 'A leitura chegou fora do formato esperado (permuta_leitura_v1).',
      'Clique em "Ler de novo". Se repetir, avise o suporte.');
  END IF;
  UPDATE public.hub_permuta_documento SET
    status = v_st,
    leitura = CASE WHEN v_st = 'lido' THEN p_leitura ELSE leitura END,
    leitura_versao = CASE WHEN v_st = 'lido' THEN p_leitura ->> 'versao' ELSE leitura_versao END,
    leitura_modelo = COALESCE(NULLIF(btrim(p_modelo),''), leitura_modelo),
    leitura_custo_usd = COALESCE(leitura_custo_usd, 0) + COALESCE(p_custo_usd, 0),
    lido_em = CASE WHEN v_st = 'lido' THEN now() ELSE lido_em END,
    erro_msg = CASE WHEN v_st = 'erro' THEN left(COALESCE(NULLIF(btrim(p_erro_msg),''), 'Não consegui ler o arquivo.'), 500)
                    WHEN v_st = 'lido' THEN NULL ELSE erro_msg END,
    atualizado_em = now()
  WHERE id = p_documento_id;
  RETURN jsonb_build_object('ok', true, 'documento_id', p_documento_id, 'status', v_st);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_documento_marcar(uuid, text, jsonb, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_documento_marcar(uuid, text, jsonb, text, numeric, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_documento_descartar(p_documento_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_doc record;
BEGIN
  SELECT id, company_id, status INTO v_doc FROM public.hub_permuta_documento WHERE id = p_documento_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN public.fn__permuta_leitor_erro('documento_nao_encontrado', 'O arquivo não foi encontrado.', 'Atualize a tela.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_doc.company_id);
  IF v_doc.status = 'aplicado' THEN
    RETURN public.fn__permuta_leitor_erro('documento_aplicado', 'Este contrato já preencheu uma permuta e não pode ser descartado.',
      'Se a permuta foi criada por engano, exclua a permuta na lista (fica no histórico).');
  END IF;
  -- RD-30: não apaga; marca descartado e libera o sha256 para reenviar o mesmo arquivo depois
  UPDATE public.hub_permuta_documento SET status = 'descartado', deleted_at = now(), deleted_by = auth.uid(),
         delete_motivo = NULLIF(btrim(p_motivo),''), atualizado_em = now()
   WHERE id = p_documento_id OR documento_principal_id = p_documento_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_documento_descartar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_documento_descartar(uuid, text) TO authenticated, service_role;

-- leituras da empresa (sem o jsonb pesado): para "continuar de onde parou" e para os documentos da ficha
CREATE OR REPLACE FUNCTION public.fn_permuta_documento_listar(p_company_ids uuid[], p_permuta_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_out jsonb;
BEGIN
  IF p_company_ids IS NULL OR cardinality(p_company_ids) = 0 THEN RETURN jsonb_build_object('ok', true, 'documentos', '[]'::jsonb); END IF;
  FOREACH v_id IN ARRAY p_company_ids LOOP PERFORM public.fn__guarda_empresa(v_id); END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', d.id, 'company_id', d.company_id, 'permuta_id', d.permuta_id, 'documento_principal_id', d.documento_principal_id,
           'nome_arquivo', d.nome_arquivo, 'mime', d.mime, 'tamanho', d.tamanho, 'tipo_doc', d.tipo_doc, 'status', d.status,
           'lido_em', d.lido_em, 'aplicado_em', d.aplicado_em, 'erro_msg', d.erro_msg, 'criado_em', d.criado_em,
           'titulo', d.leitura #>> '{documento,titulo,valor}',
           'resumo', d.leitura ->> 'resumo_executivo') ORDER BY d.criado_em DESC), '[]'::jsonb)
    INTO v_out
    FROM public.hub_permuta_documento d
   WHERE d.company_id = ANY (p_company_ids) AND d.deleted_at IS NULL
     AND (p_permuta_id IS NULL OR d.permuta_id = p_permuta_id)
     AND (p_permuta_id IS NOT NULL OR d.status IN ('enviado','lendo','lido','erro'));
  RETURN jsonb_build_object('ok', true, 'documentos', v_out);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_documento_listar(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_documento_listar(uuid[], uuid) TO authenticated, service_role;

-- ── 8) Validações (as mesmas da tela, aqui como fonte da verdade) ─────────────────────────────────────────────────────
-- p_payload = o que o usuário CONFERIU na prévia (nunca o JSON bruto da IA):
--   { permuta:{…campos de hub_permuta…}, partes:[…], unidades:[…], parcelas:[…], precos:[…], obrigacoes:[…], alertas:[…] }
-- Devolve { ok, bloqueios, problemas:[{codigo, severidade:'bloqueio'|'atencao', porque, o_que_fazer}] }.
CREATE OR REPLACE FUNCTION public.fn_permuta_leitura_validar(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
DECLARE
  p jsonb := COALESCE(p_payload -> 'permuta', '{}'::jsonb);
  v_total numeric := public.fn__permuta_num(p -> 'valor_total');
  v_perm numeric := COALESCE(public.fn__permuta_num(p -> 'valor_permuta'), 0);
  v_din numeric := COALESCE(public.fn__permuta_num(p -> 'valor_dinheiro'), 0);
  v_ind numeric := public.fn__permuta_num(p -> 'valor_total_em_indice');
  v_base numeric := public.fn__permuta_num(p -> 'indice_base_valor');
  v_pnota numeric := public.fn__permuta_num(p -> 'pct_permuta_por_nota');
  v_dnota numeric := public.fn__permuta_num(p -> 'pct_dinheiro_por_nota');
  v_ass date := public.fn__permuta_data(p -> 'data_assinatura');
  v_ini date := public.fn__permuta_data(p -> 'prazo_execucao_inicio');
  v_fim date := public.fn__permuta_data(p -> 'prazo_execucao_fim');
  v_ent date := public.fn__permuta_data(p -> 'entrega_imovel_prevista');
  v_soma_parc numeric := 0; v_n_parc_din int := 0; v_soma_un numeric := 0; v_n_un_valor int := 0;
  v_probs jsonb := '[]'::jsonb; r jsonb; v_venc date; v_val numeric; v_vi numeric; i int := 0;
  v_ant date; v_fora int := 0; v_sem_venc int := 0; v_campo text;
BEGIN
  -- 1) valor total
  IF v_total IS NULL OR v_total <= 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','valor_total_ausente','severidade','bloqueio',
      'porque','O contrato ficou sem o valor total.',
      'o_que_fazer','Preencha o valor total do contrato (está na cláusula de preço/valor).');
  ELSIF abs((v_perm + v_din) - v_total) > 0.05 THEN
    -- 2) Σ partes = total (tolerância R$ 0,05)
    v_probs := v_probs || jsonb_build_object('codigo','soma_partes','severidade','bloqueio',
      'porque', format('Permuta R$ %s + dinheiro R$ %s = R$ %s, mas o total é R$ %s (diferença R$ %s).',
        public.fn__permuta_brl(v_perm), public.fn__permuta_brl(v_din),
        public.fn__permuta_brl(v_perm+v_din), public.fn__permuta_brl(v_total),
        public.fn__permuta_brl(abs(v_perm+v_din-v_total))),
      'o_que_fazer','Confira no contrato quanto é pago em imóvel e quanto em dinheiro; a soma tem de fechar o total.');
  END IF;

  -- 3) Σ parcelas em dinheiro = parte em dinheiro; vencimentos válidos e em ordem
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'parcelas', '[]'::jsonb)) x LOOP
    i := i + 1;
    v_val := public.fn__permuta_num(r -> 'valor_dinheiro');
    v_venc := public.fn__permuta_data(r -> 'vencimento');
    IF v_val IS NOT NULL AND v_val > 0 THEN v_soma_parc := v_soma_parc + v_val; v_n_parc_din := v_n_parc_din + 1; END IF;
    IF v_venc IS NULL THEN v_sem_venc := v_sem_venc + 1;
    ELSE
      IF extract(year FROM v_venc) NOT BETWEEN 1990 AND 2100 THEN v_fora := v_fora + 1; END IF;
      IF v_ant IS NOT NULL AND v_venc < v_ant AND COALESCE(r ->> 'tipo','') NOT IN ('chaves','reforco','balao','final','permuta') THEN
        v_fora := v_fora + 1; END IF;
      IF COALESCE(r ->> 'tipo','') NOT IN ('chaves','reforco','balao','final','permuta') THEN v_ant := v_venc; END IF;
    END IF;
    -- 4b) parcela em índice × base ≈ valor em R$
    v_vi := public.fn__permuta_num(r -> 'valor_em_indice');
    IF v_vi IS NOT NULL AND v_base IS NOT NULL AND v_base > 0 AND COALESCE(v_val, 0) > 0
       AND abs(v_vi * v_base - v_val) > 0.005 * v_val THEN
      v_probs := v_probs || jsonb_build_object('codigo','parcela_indice_x_cotacao','severidade','atencao',
        'porque', format('Parcela %s: %s no índice × %s = R$ %s, mas a parcela diz R$ %s.', COALESCE(r ->> 'numero', i::text),
          replace(v_vi::text,'.',','), replace(v_base::text,'.',','), public.fn__permuta_brl(round(v_vi*v_base,2)), public.fn__permuta_brl(v_val)),
        'o_que_fazer','Confira a quantidade em índice e o valor da parcela no cronograma do contrato.');
    END IF;
  END LOOP;
  IF v_sem_venc > 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','parcela_sem_vencimento','severidade','bloqueio',
      'porque', v_sem_venc || ' parcela(s) ficaram sem data de vencimento válida.',
      'o_que_fazer','Preencha o vencimento de cada parcela (dd/mm/aaaa) ou tire a linha da prévia.');
  END IF;
  IF v_n_parc_din > 0 AND abs(v_soma_parc - v_din) > 0.05 THEN
    v_probs := v_probs || jsonb_build_object('codigo','soma_parcelas_dinheiro','severidade','bloqueio',
      'porque', format('As %s parcelas em dinheiro somam R$ %s, mas a parte em dinheiro é R$ %s (diferença R$ %s).', v_n_parc_din,
        public.fn__permuta_brl(v_soma_parc), public.fn__permuta_brl(v_din),
        public.fn__permuta_brl(abs(v_soma_parc-v_din))),
      'o_que_fazer','Confira o cronograma: falta ou sobra parcela, ou o valor de alguma está errado.');
  END IF;

  -- 4) valor em índice × cotação base ≈ valor em R$ (tolerância 0,5%)
  IF v_ind IS NOT NULL AND v_base IS NOT NULL AND v_total IS NOT NULL AND v_total > 0
     AND abs(v_ind * v_base - v_total) > 0.005 * v_total THEN
    v_probs := v_probs || jsonb_build_object('codigo','indice_x_cotacao','severidade','bloqueio',
      'porque', format('%s no índice × cotação base %s = R$ %s, longe do total de R$ %s (mais de 0,5%%).', replace(v_ind::text,'.',','), replace(v_base::text,'.',','),
        public.fn__permuta_brl(round(v_ind*v_base,2)), public.fn__permuta_brl(v_total)),
      'o_que_fazer','Confira a quantidade em índice e o valor do índice no mês-base (ex.: INCC-M fev/24 = 1.090,871).');
  END IF;
  IF (v_ind IS NOT NULL) <> (v_base IS NOT NULL) THEN
    v_probs := v_probs || jsonb_build_object('codigo','indice_incompleto','severidade','atencao',
      'porque','O contrato tem só um dos dois: a quantidade em índice ou o valor do índice no mês-base.',
      'o_que_fazer','Preencha os dois (ou nenhum) para o sistema conferir a conta e corrigir o saldo.');
  END IF;

  -- unidades: índice × base por imóvel e soma dos imóveis × parte em permuta
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'unidades', '[]'::jsonb)) x LOOP
    v_val := public.fn__permuta_num(r -> 'valor');
    v_vi := public.fn__permuta_num(r -> 'valor_em_indice');
    IF v_val IS NOT NULL THEN v_soma_un := v_soma_un + v_val; v_n_un_valor := v_n_un_valor + 1; END IF;
    IF v_vi IS NOT NULL AND v_base IS NOT NULL AND v_base > 0 AND COALESCE(v_val,0) > 0 AND abs(v_vi * v_base - v_val) > 0.005 * v_val THEN
      v_probs := v_probs || jsonb_build_object('codigo','unidade_indice_x_cotacao','severidade','bloqueio',
        'porque', format('Imóvel %s: %s no índice × %s = R$ %s, mas o valor do imóvel é R$ %s.', COALESCE(r ->> 'unidade','?'), replace(v_vi::text,'.',','), replace(v_base::text,'.',','),
          public.fn__permuta_brl(round(v_vi*v_base,2)), public.fn__permuta_brl(v_val)),
        'o_que_fazer','Confira o valor do imóvel e a quantidade em índice na cláusula do imóvel.');
    END IF;
  END LOOP;
  IF v_n_un_valor > 0 AND v_perm > 0 AND abs(v_soma_un - v_perm) > 0.05 THEN
    v_probs := v_probs || jsonb_build_object('codigo','soma_imoveis','severidade','atencao',
      'porque', format('Os imóveis somam R$ %s e a parte em permuta é R$ %s (diferença R$ %s).',
        public.fn__permuta_brl(v_soma_un), public.fn__permuta_brl(v_perm), public.fn__permuta_brl(abs(v_soma_un-v_perm))),
      'o_que_fazer','Pode ser torna, saldo para aditivo futuro ou erro do contrato. Confira e anote o motivo antes de confirmar.');
  END IF;

  -- regra por nota: % permuta + % dinheiro = 100
  IF v_pnota IS NOT NULL AND v_dnota IS NOT NULL AND abs(v_pnota + v_dnota - 100) > 0.1 THEN
    v_probs := v_probs || jsonb_build_object('codigo','pct_por_nota','severidade','bloqueio',
      'porque', format('Por nota: %s%% em permuta + %s%% em dinheiro = %s%%, não 100%%.', replace(v_pnota::text,'.',','), replace(v_dnota::text,'.',','), replace((v_pnota + v_dnota)::text,'.',',')),
      'o_que_fazer','Confira a cláusula da forma de pagamento de cada nota/medição.');
  END IF;

  -- 5) datas coerentes
  FOREACH v_campo IN ARRAY ARRAY['data_assinatura','prazo_execucao_inicio','prazo_execucao_fim','entrega_imovel_prevista','indice_base_mes'] LOOP
    IF COALESCE(p ->> v_campo, '') <> '' AND public.fn__permuta_data(p -> v_campo) IS NULL THEN
      v_probs := v_probs || jsonb_build_object('codigo','data_invalida','severidade','bloqueio','campo',v_campo,
        'porque', format('A data "%s" (%s) não existe no calendário.', p ->> v_campo, replace(v_campo,'_',' ')),
        'o_que_fazer','Confira a data no contrato (pode ser erro de digitação dele, ex.: 39/09/2031) e corrija aqui.');
    END IF;
  END LOOP;
  IF v_ini IS NOT NULL AND v_fim IS NOT NULL AND v_fim < v_ini THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_execucao','severidade','bloqueio',
      'porque','O fim da execução está antes do início.', 'o_que_fazer','Confira as datas de início e fim da obra/serviço.');
  END IF;
  IF v_ass IS NOT NULL AND v_ent IS NOT NULL AND v_ent < v_ass THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_entrega','severidade','bloqueio',
      'porque','A entrega do imóvel está antes da assinatura do contrato.', 'o_que_fazer','Confira a data de entrega (chaves).');
  END IF;
  IF v_ass IS NOT NULL AND v_fim IS NOT NULL AND v_fim < v_ass THEN
    v_probs := v_probs || jsonb_build_object('codigo','datas_assinatura','severidade','atencao',
      'porque','O fim da execução está antes da assinatura.', 'o_que_fazer','Confira se o contrato foi assinado depois de executado (regularização).');
  END IF;
  IF v_fora > 0 THEN
    v_probs := v_probs || jsonb_build_object('codigo','parcelas_fora_de_ordem','severidade','atencao',
      'porque', v_fora || ' parcela(s) com vencimento fora de ordem ou fora de 1990–2100.',
      'o_que_fazer','Confira o cronograma de parcelas.');
  END IF;

  RETURN jsonb_build_object('ok', true,
    'bloqueios', (SELECT count(*) FROM jsonb_array_elements(v_probs) e WHERE e ->> 'severidade' = 'bloqueio'),
    'problemas', v_probs);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_leitura_validar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_leitura_validar(jsonb) TO authenticated, service_role;

-- ── 9) Aplicar a leitura conferida: cria a permuta e tudo o que o contrato diz, numa transação ─────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_aplicar_leitura(p_documento_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_doc record; v_val jsonb; v_bloq int; v_conf boolean := COALESCE((p_payload ->> 'confirmar_divergencias')::boolean, false);
  v_just text := NULLIF(btrim(COALESCE(p_payload ->> 'justificativa','')), '');
  p jsonb := COALESCE(p_payload -> 'permuta', '{}'::jsonb);
  v_id uuid; v_perm numeric; v_din numeric; v_total numeric; v_tipo text; v_ativo text; v_u1 jsonb; v_vinc uuid;
  r jsonb; v_papel text; v_doc_parte text; v_ptipo text; v_n jsonb := '{}'::jsonb; v_k int; v_pend int := 0; v_ordem int := 0;
  v_sentido text; v_amort text;
BEGIN
  SELECT id, company_id, status, tipo_doc, permuta_id INTO v_doc
    FROM public.hub_permuta_documento WHERE id = p_documento_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public.fn__permuta_leitor_erro('documento_nao_encontrado', 'O contrato lido não foi encontrado.', 'Envie o contrato de novo.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_doc.company_id);
  IF v_doc.status = 'aplicado' THEN
    RETURN public.fn__permuta_leitor_erro('ja_aplicado', 'Este contrato já preencheu uma permuta.',
      'Abra a ficha da permuta que ele criou.', jsonb_build_object('permuta_id', v_doc.permuta_id));
  END IF;
  IF v_doc.status <> 'lido' THEN
    RETURN public.fn__permuta_leitor_erro('leitura_nao_concluida', 'O contrato ainda não foi lido (situação: ' || v_doc.status || ').',
      'Espere a leitura terminar ou clique em "Ler de novo".');
  END IF;
  IF v_doc.tipo_doc = 'aditivo' THEN
    RETURN public.fn__permuta_leitor_erro('use_aditivo', 'Este arquivo é um aditivo, não um contrato novo.',
      'Abra a ficha da permuta e use "Subir aditivo/anexo" para comparar e aplicar as mudanças.');
  END IF;

  -- valida ANTES de gravar
  v_val := public.fn_permuta_leitura_validar(p_payload);
  v_bloq := COALESCE((v_val ->> 'bloqueios')::int, 0);
  IF v_bloq > 0 AND NOT v_conf THEN
    RETURN public.fn__permuta_leitor_erro('validacao',
      v_bloq || ' conferência(s) não fecharam: ' || (SELECT string_agg(e ->> 'porque', ' ') FROM jsonb_array_elements(v_val -> 'problemas') e WHERE e ->> 'severidade' = 'bloqueio'),
      'Corrija os campos marcados na prévia. Se o próprio contrato tem a divergência, marque "Confirmar mesmo assim" e escreva o motivo.',
      jsonb_build_object('problemas', v_val -> 'problemas'));
  END IF;
  IF v_bloq > 0 AND (v_just IS NULL OR length(v_just) < 10) THEN
    RETURN public.fn__permuta_leitor_erro('justificativa_obrigatoria',
      'Para gravar com divergência é preciso dizer o motivo.',
      'Escreva em uma frase por que o contrato está assim (ex.: "diferença de R$ 2.040 é torna paga à parte").');
  END IF;

  v_total := public.fn__permuta_num(p -> 'valor_total');
  v_perm := COALESCE(public.fn__permuta_num(p -> 'valor_permuta'), 0);
  v_din := COALESCE(public.fn__permuta_num(p -> 'valor_dinheiro'), 0);
  v_tipo := CASE WHEN v_din = 0 AND v_perm > 0 THEN '100_permuta' WHEN v_perm = 0 AND v_din > 0 THEN '100_dinheiro' ELSE 'misto' END;
  v_u1 := (p_payload -> 'unidades') -> 0;
  v_ativo := COALESCE(public.fn__permuta_txt(p -> 'ativo_descr', 300),
                      NULLIF(btrim(concat_ws(' ', public.fn__permuta_txt(v_u1 -> 'unidade', 80), public.fn__permuta_txt(v_u1 -> 'edificio', 120))), ''),
                      public.fn__permuta_txt(p -> 'numero_contrato', 120), 'Contrato lido em ' || to_char(now(), 'DD/MM/YYYY'));
  v_sentido := CASE WHEN p ->> 'sentido' IN ('recebemos_imovel','compramos_imovel') THEN p ->> 'sentido' END;
  v_amort := CASE WHEN upper(COALESCE(p ->> 'sistema_amortizacao','')) IN ('SAC','PRICE') THEN upper(p ->> 'sistema_amortizacao')
                  WHEN p ->> 'sistema_amortizacao' = 'nenhum' THEN 'nenhum' END;
  v_vinc := CASE WHEN COALESCE(p ->> 'contrato_vinculado_id','') ~ '^[0-9a-f-]{36}$' THEN (p ->> 'contrato_vinculado_id')::uuid END;
  IF v_vinc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hub_permuta WHERE id = v_vinc AND company_id = v_doc.company_id AND deleted_at IS NULL) THEN
    RETURN public.fn__permuta_leitor_erro('vinculado_invalido', 'O contrato vinculado escolhido não é desta empresa.',
      'Escolha o contrato vinculado na lista da prévia (ou deixe em branco).');
  END IF;

  INSERT INTO public.hub_permuta (
    company_id, contratante, ativo_descr, tipo_contrato, pct_permuta, valor_permuta, valor_dinheiro, indice_reajuste, data_base,
    status, contrato_anexo, criado_por, unidade_edificio, unidade_numero, data_prevista_chaves,
    numero_contrato, data_assinatura, sentido, valor_total, valor_total_em_indice, indice_base_valor, indice_base_mes,
    indice_pos_chaves, so_variacao_positiva, juros_pos_chaves_pct_am, sistema_amortizacao, pct_permuta_por_nota,
    pct_dinheiro_por_nota, multa_mora_pct, juros_mora_pct_am, honorarios_pct, multa_rescisao_pct, prazo_execucao_inicio,
    prazo_execucao_fim, entrega_imovel_prevista, tolerancia_entrega_dias, contrato_vinculado_id, tabela_precos_congelada, foro,
    documento_id)
  VALUES (
    v_doc.company_id, public.fn__permuta_txt(p -> 'contratante', 300), v_ativo, v_tipo,
    CASE WHEN v_total > 0 THEN round(v_perm / v_total * 100, 4) END, v_perm, v_din,
    public.fn__permuta_txt(p -> 'indice_reajuste', 40), public.fn__permuta_data(p -> 'indice_base_mes'),
    'a_iniciar', NULL, auth.uid(),
    public.fn__permuta_txt(v_u1 -> 'edificio', 200), public.fn__permuta_txt(v_u1 -> 'unidade', 80),
    COALESCE(public.fn__permuta_data(p -> 'entrega_imovel_prevista'), public.fn__permuta_data(v_u1 -> 'entrega_prevista')),
    public.fn__permuta_txt(p -> 'numero_contrato', 120), public.fn__permuta_data(p -> 'data_assinatura'), v_sentido, v_total,
    public.fn__permuta_num(p -> 'valor_total_em_indice'), public.fn__permuta_num(p -> 'indice_base_valor'),
    public.fn__permuta_data(p -> 'indice_base_mes'), public.fn__permuta_txt(p -> 'indice_pos_chaves', 60),
    COALESCE((p ->> 'so_variacao_positiva')::boolean, true), public.fn__permuta_num(p -> 'juros_pos_chaves_pct_am'), v_amort,
    public.fn__permuta_num(p -> 'pct_permuta_por_nota'), public.fn__permuta_num(p -> 'pct_dinheiro_por_nota'),
    public.fn__permuta_num(p -> 'multa_mora_pct'), public.fn__permuta_num(p -> 'juros_mora_pct_am'),
    public.fn__permuta_num(p -> 'honorarios_pct'), public.fn__permuta_num(p -> 'multa_rescisao_pct'),
    public.fn__permuta_data(p -> 'prazo_execucao_inicio'), public.fn__permuta_data(p -> 'prazo_execucao_fim'),
    public.fn__permuta_data(p -> 'entrega_imovel_prevista'), public.fn__permuta_num(p -> 'tolerancia_entrega_dias')::int,
    v_vinc, (p ->> 'tabela_precos_congelada')::boolean, public.fn__permuta_txt(p -> 'foro', 200), p_documento_id)
  RETURNING id INTO v_id;

  -- partes (papel mapeado para o cadastro; o papel exato do contrato fica em papel_contrato).
  -- LGPD: só CNPJ vai para o cadastro da parte; CPF/RG de pessoa física ficam apenas na leitura (hub_permuta_documento).
  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'partes', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'nome', 300) IS NULL;
    v_papel := lower(COALESCE(public.fn__permuta_txt(r -> 'papel', 40), 'outro'));
    v_doc_parte := regexp_replace(COALESCE(public.fn__permuta_txt(r -> 'cnpj_cpf', 40), ''), '\D', '', 'g');
    INSERT INTO public.hub_permuta_parte (permuta_id, company_id, papel, nome, documento, obs, criado_por,
                                          papel_contrato, representante, email, telefone, documento_id)
    VALUES (v_id, v_doc.company_id,
            CASE v_papel WHEN 'contratante' THEN 'contratante' WHEN 'interveniente' THEN 'interveniente'
                         WHEN 'permutante' THEN 'proprietario' WHEN 'vendedora' THEN 'proprietario'
                         WHEN 'proprietario' THEN 'proprietario' WHEN 'procurador' THEN 'procurador' ELSE 'outro' END,
            public.fn__permuta_txt(r -> 'nome', 300),
            CASE WHEN length(v_doc_parte) = 14 THEN v_doc_parte END, NULL, auth.uid(),
            v_papel, public.fn__permuta_txt(r -> 'representante', 300), public.fn__permuta_txt(r -> 'email', 200),
            public.fn__permuta_txt(r -> 'telefone', 60), p_documento_id);
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('partes', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'unidades', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'unidade', 80) IS NULL AND public.fn__permuta_txt(r -> 'edificio', 200) IS NULL
              AND public.fn__permuta_txt(r -> 'endereco', 300) IS NULL;
    INSERT INTO public.hub_permuta_unidade (company_id, permuta_id, edificio, endereco, unidade, vagas, area_privativa_m2, valor,
                                            valor_em_indice, entrega_prevista, observacao, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id, public.fn__permuta_txt(r -> 'edificio', 200), public.fn__permuta_txt(r -> 'endereco', 300),
            public.fn__permuta_txt(r -> 'unidade', 80), public.fn__permuta_txt(r -> 'vagas', 120),
            public.fn__permuta_num(r -> 'area_privativa_m2'), public.fn__permuta_num(r -> 'valor'),
            public.fn__permuta_num(r -> 'valor_em_indice'), public.fn__permuta_data(r -> 'entrega_prevista'),
            public.fn__permuta_txt(r -> 'observacao', 500), p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('unidades', v_k);

  -- parcelas: valor = parte em DINHEIRO; a parte abatida por permuta fica em valor_permuta. Itens financeiros nascem
  -- 'pendente' no vínculo ao financeiro (gatilho da Permutas 2.0) — nada vai ao caixa sem o financeiro autorizar.
  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'parcelas', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_data(r -> 'vencimento') IS NULL;
    v_ptipo := lower(COALESCE(r ->> 'tipo', 'mensal'));
    INSERT INTO public.hub_permuta_parcela (permuta_id, company_id, tipo, numero, descricao, vencimento, valor, criado_por,
                                            total_parcelas, valor_indice, valor_permuta, tipo_contrato_original, documento_id)
    VALUES (v_id, v_doc.company_id,
            CASE v_ptipo WHEN 'entrada' THEN 'entrada' WHEN 'mensal' THEN 'mensal' WHEN 'chaves' THEN 'chaves'
                         WHEN 'reforco' THEN 'balao' WHEN 'balao' THEN 'balao' ELSE 'outro' END,
            public.fn__permuta_num(r -> 'numero')::int, public.fn__permuta_txt(r -> 'descricao', 300),
            public.fn__permuta_data(r -> 'vencimento'), COALESCE(public.fn__permuta_num(r -> 'valor_dinheiro'), 0), auth.uid(),
            public.fn__permuta_num(r -> 'total_parcelas')::int, public.fn__permuta_num(r -> 'valor_em_indice'),
            public.fn__permuta_num(r -> 'valor_permuta'), v_ptipo, p_documento_id);
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('parcelas', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'precos', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 500) IS NULL;
    v_ordem := v_ordem + 1;
    INSERT INTO public.hub_permuta_preco_item (company_id, permuta_id, descricao, unidade, quantidade_estimada, preco_unitario,
                                               total, desconto_pct, congelado, ordem, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id, public.fn__permuta_txt(r -> 'descricao', 500), public.fn__permuta_txt(r -> 'unidade', 20),
            public.fn__permuta_num(r -> 'quantidade'), public.fn__permuta_num(r -> 'preco_unitario'), public.fn__permuta_num(r -> 'total'),
            CASE WHEN public.fn__permuta_num(r -> 'desconto_pct') IS NOT NULL THEN LEAST(GREATEST(public.fn__permuta_num(r -> 'desconto_pct'), 0), 100) END,
            COALESCE((r ->> 'congelada')::boolean, (p ->> 'tabela_precos_congelada')::boolean, false), v_ordem, p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('precos', v_k);

  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'obrigacoes', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 1000) IS NULL;
    INSERT INTO public.hub_permuta_obrigacao (company_id, permuta_id, lado, tipo, descricao, clausula_ref, data_limite, recorrencia,
                                              antecedencia_alerta_dias, documento_id, criado_por)
    VALUES (v_doc.company_id, v_id,
            CASE WHEN r ->> 'lado' = 'deles' THEN 'deles' ELSE 'nossa' END,
            CASE WHEN r ->> 'tipo' IN ('pagamento','entrega_servico','entrega_imovel','documento','medicao','nota_fiscal','producao_minima',
                                       'garantia','cessao','escritura','multa') THEN r ->> 'tipo' ELSE 'outro' END,
            public.fn__permuta_txt(r -> 'descricao', 1000), public.fn__permuta_txt(r -> 'clausula', 60),
            public.fn__permuta_data(r -> 'data_limite'),
            CASE WHEN COALESCE(r ->> 'recorrencia','') ~ '^(mensal:([1-9]|[12][0-9]|3[01])|semanal:[1-7]|anual:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$'
                 THEN r ->> 'recorrencia' END,
            CASE WHEN public.fn__permuta_num(r -> 'antecedencia_alerta_dias') IS NULL THEN 7 ELSE LEAST(GREATEST(public.fn__permuta_num(r -> 'antecedencia_alerta_dias')::int, 0), 365) END, p_documento_id, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('obrigacoes', v_k);

  -- alertas: os da leitura (conferidos) + os da validação (atenção) + as divergências confirmadas com o motivo
  v_k := 0;
  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'alertas', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 1000) IS NULL;
    INSERT INTO public.hub_permuta_alerta (company_id, permuta_id, documento_id, severidade, origem, descricao, clausula_ref, criado_por)
    VALUES (v_doc.company_id, v_id, p_documento_id,
            CASE WHEN r ->> 'severidade' IN ('info','atencao','critico') THEN r ->> 'severidade' ELSE 'atencao' END, 'leitura',
            public.fn__permuta_txt(r -> 'descricao', 1000), public.fn__permuta_txt(r -> 'clausula', 60), auth.uid());
    v_k := v_k + 1;
  END LOOP;
  FOR r IN SELECT e FROM jsonb_array_elements(v_val -> 'problemas') e LOOP
    INSERT INTO public.hub_permuta_alerta (company_id, permuta_id, documento_id, severidade, origem, descricao, nota, criado_por)
    VALUES (v_doc.company_id, v_id, p_documento_id,
            CASE WHEN r ->> 'severidade' = 'bloqueio' THEN 'critico' ELSE 'atencao' END, 'validacao',
            (r ->> 'porque') || ' ' || (r ->> 'o_que_fazer'),
            CASE WHEN r ->> 'severidade' = 'bloqueio' THEN 'Confirmado com divergência: ' || v_just END, auth.uid());
    v_k := v_k + 1;
  END LOOP;
  v_n := v_n || jsonb_build_object('alertas', v_k);

  -- amarra o documento (e os anexos lidos junto) à permuta
  UPDATE public.hub_permuta_documento
     SET permuta_id = v_id, status = 'aplicado', aplicado_em = now(), aplicado_por = auth.uid(), atualizado_em = now()
   WHERE id = p_documento_id
      OR (documento_principal_id = p_documento_id AND deleted_at IS NULL AND status IN ('enviado','lendo','lido'));

  -- itens aguardando o financeiro (tabela da Permutas 2.0; 0 enquanto ela não existir)
  IF to_regclass('public.hub_permuta_vinculo_fin') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.hub_permuta_vinculo_fin WHERE permuta_id = $1 AND decisao = ''pendente''' INTO v_pend USING v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'permuta_id', v_id, 'criados', v_n, 'financeiro_pendente', v_pend,
                            'problemas', v_val -> 'problemas');
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_aplicar_leitura(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_aplicar_leitura(uuid, jsonb) TO authenticated, service_role;

-- ── 10) Aditivo: grava hub_permuta_aditivo + altera SÓ os campos aprovados no diff, com antes/depois ─────────────────
-- p_payload = { descricao, tipo:'fixo'|'indexado', valor, indice, data_base,
--               alteracoes:[{ alvo:'permuta'|'unidade', unidade_id?, campo, depois, aceitar:true|false }] }
CREATE OR REPLACE FUNCTION public.fn_permuta_aditivo_aplicar(p_documento_id uuid, p_permuta_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_doc record; v_company uuid; r jsonb; v_alvo text; v_campo text; v_depois text; v_antes text; v_tipo_col text;
  v_diff jsonb := '[]'::jsonb; v_uid uuid; v_aditivo uuid; v_tipo text; v_valor numeric; v_desc text; v_recusadas int := 0;
  c_permuta CONSTANT text[] := ARRAY['numero_contrato','data_assinatura','valor_total','valor_permuta','valor_dinheiro',
    'valor_total_em_indice','indice_reajuste','indice_base_valor','indice_base_mes','indice_pos_chaves','so_variacao_positiva',
    'juros_pos_chaves_pct_am','sistema_amortizacao','pct_permuta_por_nota','pct_dinheiro_por_nota','multa_mora_pct',
    'juros_mora_pct_am','honorarios_pct','multa_rescisao_pct','prazo_execucao_inicio','prazo_execucao_fim',
    'entrega_imovel_prevista','tolerancia_entrega_dias','data_prevista_chaves','unidade_edificio','unidade_numero',
    'unidade_tipo','tabela_precos_congelada','foro','contratante'];
  c_unidade CONSTANT text[] := ARRAY['edificio','endereco','unidade','vagas','area_privativa_m2','valor','valor_em_indice',
    'entrega_prevista','observacao'];
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN
    RETURN public.fn__permuta_leitor_erro('permuta_nao_encontrada', 'A permuta não foi encontrada ou foi excluída.', 'Atualize a lista e abra a ficha de novo.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  SELECT id, company_id, status INTO v_doc FROM public.hub_permuta_documento WHERE id = p_documento_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_doc.company_id <> v_company THEN
    RETURN public.fn__permuta_leitor_erro('documento_nao_encontrado', 'O aditivo lido não é desta empresa ou não foi encontrado.', 'Suba o aditivo de novo pela ficha.');
  END IF;
  IF v_doc.status = 'aplicado' THEN
    RETURN public.fn__permuta_leitor_erro('ja_aplicado', 'Este aditivo já foi aplicado.', 'Veja o histórico na aba Aditivos da ficha.');
  END IF;
  IF v_doc.status <> 'lido' THEN
    RETURN public.fn__permuta_leitor_erro('leitura_nao_concluida', 'O aditivo ainda não foi lido.', 'Espere a leitura terminar ou clique em "Ler de novo".');
  END IF;

  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'alteracoes', '[]'::jsonb)) x LOOP
    IF NOT COALESCE((r ->> 'aceitar')::boolean, false) THEN v_recusadas := v_recusadas + 1; CONTINUE; END IF;
    v_alvo := COALESCE(r ->> 'alvo', 'permuta'); v_campo := r ->> 'campo';
    v_depois := NULLIF(btrim(CASE WHEN jsonb_typeof(r -> 'depois') IN ('object') THEN r -> 'depois' ->> 'valor' ELSE r ->> 'depois' END), '');
    IF v_alvo = 'permuta' THEN
      IF NOT (v_campo = ANY (c_permuta)) THEN
        RETURN public.fn__permuta_leitor_erro('campo_nao_permitido', format('O campo "%s" não pode ser mudado por aditivo.', v_campo),
          'Recuse essa linha do diff e ajuste o campo na ficha, se for o caso.');
      END IF;
      SELECT format_type(a.atttypid, a.atttypmod) INTO v_tipo_col FROM pg_attribute a
       WHERE a.attrelid = 'public.hub_permuta'::regclass AND a.attname = v_campo AND NOT a.attisdropped;
      EXECUTE format('SELECT %I::text FROM public.hub_permuta WHERE id = $1', v_campo) INTO v_antes USING p_permuta_id;
      BEGIN
        IF v_tipo_col IN ('numeric','integer') THEN v_depois := public.fn__permuta_num(to_jsonb(v_depois))::text;
        ELSIF v_tipo_col = 'date' THEN v_depois := public.fn__permuta_data(to_jsonb(v_depois))::text; END IF;
        EXECUTE format('UPDATE public.hub_permuta SET %I = $1::%s, atualizado_em = now() WHERE id = $2', v_campo, v_tipo_col)
          USING v_depois, p_permuta_id;
      EXCEPTION WHEN others THEN
        RETURN public.fn__permuta_leitor_erro('valor_invalido', format('O novo valor "%s" não serve para o campo "%s".', COALESCE(v_depois,'(vazio)'), v_campo),
          'Corrija o valor na linha do diff (data dd/mm/aaaa, número com vírgula) ou recuse a linha.');
      END;
      v_diff := v_diff || jsonb_build_object('alvo','permuta','campo',v_campo,'antes',v_antes,'depois',v_depois,'clausula', r ->> 'clausula');
    ELSIF v_alvo = 'unidade' THEN
      v_uid := CASE WHEN COALESCE(r ->> 'unidade_id','') ~ '^[0-9a-f-]{36}$' THEN (r ->> 'unidade_id')::uuid END;
      IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.hub_permuta_unidade WHERE id = v_uid AND permuta_id = p_permuta_id AND deleted_at IS NULL) THEN
        RETURN public.fn__permuta_leitor_erro('unidade_nao_encontrada', 'O imóvel desta linha do diff não é desta permuta.',
          'Escolha o imóvel certo na linha do diff ou recuse a linha.');
      END IF;
      IF NOT (v_campo = ANY (c_unidade)) THEN
        RETURN public.fn__permuta_leitor_erro('campo_nao_permitido', format('O campo "%s" do imóvel não pode ser mudado por aditivo.', v_campo),
          'Recuse essa linha do diff.');
      END IF;
      SELECT format_type(a.atttypid, a.atttypmod) INTO v_tipo_col FROM pg_attribute a
       WHERE a.attrelid = 'public.hub_permuta_unidade'::regclass AND a.attname = v_campo AND NOT a.attisdropped;
      EXECUTE format('SELECT %I::text FROM public.hub_permuta_unidade WHERE id = $1', v_campo) INTO v_antes USING v_uid;
      BEGIN
        IF v_tipo_col IN ('numeric','integer') THEN v_depois := public.fn__permuta_num(to_jsonb(v_depois))::text;
        ELSIF v_tipo_col = 'date' THEN v_depois := public.fn__permuta_data(to_jsonb(v_depois))::text; END IF;
        EXECUTE format('UPDATE public.hub_permuta_unidade SET %I = $1::%s, atualizado_em = now() WHERE id = $2', v_campo, v_tipo_col)
          USING v_depois, v_uid;
      EXCEPTION WHEN others THEN
        RETURN public.fn__permuta_leitor_erro('valor_invalido', format('O novo valor "%s" não serve para o campo "%s".', COALESCE(v_depois,'(vazio)'), v_campo),
          'Corrija o valor na linha do diff ou recuse a linha.');
      END;
      v_diff := v_diff || jsonb_build_object('alvo','unidade','unidade_id',v_uid,'campo',v_campo,'antes',v_antes,'depois',v_depois,'clausula', r ->> 'clausula');
    END IF;
  END LOOP;

  v_desc := COALESCE(public.fn__permuta_txt(p_payload -> 'descricao', 300), 'Aditivo lido em ' || to_char(now(),'DD/MM/YYYY'));
  v_tipo := CASE WHEN p_payload ->> 'tipo' = 'indexado' AND public.fn__permuta_data(p_payload -> 'data_base') IS NOT NULL THEN 'indexado' ELSE 'fixo' END;
  v_valor := GREATEST(COALESCE(public.fn__permuta_num(p_payload -> 'valor'), 0), 0);
  INSERT INTO public.hub_permuta_aditivo (permuta_id, company_id, descricao, tipo, indice, data_base, valor, obs, criado_por, documento_id, diff)
  VALUES (p_permuta_id, v_company, v_desc, v_tipo,
          CASE WHEN v_tipo = 'indexado' THEN public.fn__permuta_txt(p_payload -> 'indice', 40) END,
          CASE WHEN v_tipo = 'indexado' THEN public.fn__permuta_data(p_payload -> 'data_base') END,
          v_valor, CASE WHEN v_recusadas > 0 THEN v_recusadas || ' mudança(s) do aditivo recusada(s) na conferência.' END,
          auth.uid(), p_documento_id, v_diff)
  RETURNING id INTO v_aditivo;

  FOR r IN SELECT x FROM jsonb_array_elements(COALESCE(p_payload -> 'alertas', '[]'::jsonb)) x LOOP
    CONTINUE WHEN public.fn__permuta_txt(r -> 'descricao', 1000) IS NULL;
    INSERT INTO public.hub_permuta_alerta (company_id, permuta_id, documento_id, severidade, origem, descricao, clausula_ref, criado_por)
    VALUES (v_company, p_permuta_id, p_documento_id,
            CASE WHEN r ->> 'severidade' IN ('info','atencao','critico') THEN r ->> 'severidade' ELSE 'atencao' END, 'aditivo',
            public.fn__permuta_txt(r -> 'descricao', 1000), public.fn__permuta_txt(r -> 'clausula', 60), auth.uid());
  END LOOP;

  UPDATE public.hub_permuta_documento SET permuta_id = p_permuta_id, status = 'aplicado', aplicado_em = now(),
         aplicado_por = auth.uid(), atualizado_em = now()
   WHERE id = p_documento_id;
  RETURN jsonb_build_object('ok', true, 'aditivo_id', v_aditivo, 'alteradas', jsonb_array_length(v_diff), 'recusadas', v_recusadas, 'diff', v_diff);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_aditivo_aplicar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_aditivo_aplicar(uuid, uuid, jsonb) TO authenticated, service_role;

-- ── 11) Agenda de obrigações (aba "Obrigações" + selo da lista) ──────────────────────────────────────────────────────
-- próxima data de uma obrigação: data_limite, ou a próxima ocorrência da recorrência a partir de hoje
CREATE OR REPLACE FUNCTION public.fn__permuta_obrigacao_proxima(p_data date, p_rec text, p_hoje date DEFAULT current_date)
 RETURNS date LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
DECLARE v_d int; v_m int; v_c date;
BEGIN
  IF p_rec IS NULL THEN RETURN p_data; END IF;
  IF p_rec LIKE 'mensal:%' THEN
    v_d := split_part(p_rec, ':', 2)::int;
    v_c := make_date(extract(year FROM p_hoje)::int, extract(month FROM p_hoje)::int,
                     LEAST(v_d, extract(day FROM (date_trunc('month', p_hoje) + interval '1 month - 1 day'))::int));
    IF v_c < p_hoje THEN
      v_c := (date_trunc('month', p_hoje) + interval '1 month')::date;
      v_c := make_date(extract(year FROM v_c)::int, extract(month FROM v_c)::int,
                       LEAST(v_d, extract(day FROM (date_trunc('month', v_c) + interval '1 month - 1 day'))::int));
    END IF;
    RETURN CASE WHEN p_data IS NOT NULL AND v_c > p_data THEN NULL ELSE v_c END;   -- data_limite = fim da recorrência
  ELSIF p_rec LIKE 'semanal:%' THEN
    v_d := split_part(p_rec, ':', 2)::int;                                         -- 1 = segunda … 7 = domingo
    RETURN p_hoje + ((v_d - extract(isodow FROM p_hoje)::int + 7) % 7);
  ELSIF p_rec LIKE 'anual:%' THEN
    v_m := split_part(split_part(p_rec, ':', 2), '-', 1)::int; v_d := split_part(split_part(p_rec, ':', 2), '-', 2)::int;
    v_c := make_date(extract(year FROM p_hoje)::int, v_m, LEAST(v_d, 28 + (CASE WHEN v_m = 2 THEN 0 ELSE 2 END)));
    IF v_c < p_hoje THEN v_c := (v_c + interval '1 year')::date; END IF;
    RETURN v_c;
  END IF;
  RETURN p_data;
EXCEPTION WHEN others THEN RETURN p_data;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_obrigacao_proxima(date, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_obrigacao_proxima(date, text, date) TO authenticated, service_role;

-- situação de cada obrigação (interno; o chamador guarda a empresa)
CREATE OR REPLACE FUNCTION public.fn__permuta_obrigacoes_sit(p_company_ids uuid[], p_permuta_id uuid)
 RETURNS TABLE (id uuid, permuta_id uuid, lado text, tipo text, descricao text, clausula_ref text, data_limite date,
                recorrencia text, proxima date, antecedencia_alerta_dias int, status text, situacao text,
                evidencia_obs text, cumprida_em timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT o.id, o.permuta_id, o.lado, o.tipo, o.descricao, o.clausula_ref, o.data_limite, o.recorrencia, x.proxima,
         o.antecedencia_alerta_dias, o.status,
         CASE WHEN o.status IN ('cumprida','dispensada') THEN o.status
              WHEN o.status = 'atrasada' OR (x.proxima IS NOT NULL AND x.proxima < current_date) THEN 'atrasada'
              WHEN x.proxima IS NOT NULL AND x.proxima <= current_date + o.antecedencia_alerta_dias THEN 'vencendo'
              ELSE 'em_dia' END,
         o.evidencia_obs, o.cumprida_em
    FROM public.hub_permuta_obrigacao o
    JOIN public.hub_permuta h ON h.id = o.permuta_id AND h.deleted_at IS NULL
    CROSS JOIN LATERAL (SELECT public.fn__permuta_obrigacao_proxima(o.data_limite, o.recorrencia) AS proxima) x
   WHERE o.company_id = ANY (p_company_ids) AND o.deleted_at IS NULL
     AND (p_permuta_id IS NULL OR o.permuta_id = p_permuta_id);
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_obrigacoes_sit(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__permuta_obrigacoes_sit(uuid[], uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_obrigacoes(p_company_ids uuid[], p_permuta_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_itens jsonb; v_por jsonb;
BEGIN
  IF p_company_ids IS NULL OR cardinality(p_company_ids) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'itens', '[]'::jsonb, 'por_permuta', '{}'::jsonb); END IF;
  FOREACH v_id IN ARRAY p_company_ids LOOP PERFORM public.fn__guarda_empresa(v_id); END LOOP;
  -- com p_permuta_id: todas as obrigações da ficha; sem: só as que pedem atenção (atrasada/vencendo) + o selo por permuta
  SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY (s.situacao = 'atrasada') DESC, (s.situacao = 'vencendo') DESC,
                            s.proxima NULLS LAST, s.lado, s.descricao), '[]'::jsonb)
    INTO v_itens
    FROM public.fn__permuta_obrigacoes_sit(p_company_ids, p_permuta_id) s
   WHERE p_permuta_id IS NOT NULL OR s.situacao IN ('atrasada','vencendo');
  SELECT COALESCE(jsonb_object_agg(q.permuta_id, jsonb_build_object('atrasadas', q.atr, 'vencendo', q.ven)), '{}'::jsonb)
    INTO v_por
    FROM (SELECT s.permuta_id, count(*) FILTER (WHERE s.situacao = 'atrasada') atr, count(*) FILTER (WHERE s.situacao = 'vencendo') ven
            FROM public.fn__permuta_obrigacoes_sit(p_company_ids, p_permuta_id) s GROUP BY s.permuta_id
          HAVING count(*) FILTER (WHERE s.situacao IN ('atrasada','vencendo')) > 0) q;
  RETURN jsonb_build_object('ok', true, 'itens', v_itens, 'por_permuta', v_por);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_obrigacoes(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_obrigacoes(uuid[], uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_obrigacao_marcar(p_id uuid, p_status text, p_evidencia text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_st text := lower(btrim(COALESCE(p_status,'')));
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_obrigacao WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN
    RETURN public.fn__permuta_leitor_erro('obrigacao_nao_encontrada', 'A obrigação não foi encontrada.', 'Atualize a aba Obrigações.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF v_st NOT IN ('aberta','cumprida','dispensada') THEN
    RETURN public.fn__permuta_leitor_erro('status_invalido', 'Situação desconhecida.', 'Escolha Cumprida, Dispensada ou Reabrir.');
  END IF;
  IF v_st = 'dispensada' AND length(btrim(COALESCE(p_evidencia,''))) < 5 THEN
    RETURN public.fn__permuta_leitor_erro('motivo_obrigatorio', 'Para dispensar uma obrigação é preciso dizer por quê.',
      'Escreva o motivo (ex.: "dispensada pelo aditivo 2, cláusula 3").');
  END IF;
  UPDATE public.hub_permuta_obrigacao SET status = v_st,
         evidencia_obs = COALESCE(NULLIF(btrim(p_evidencia),''), evidencia_obs),
         cumprida_em = CASE WHEN v_st = 'cumprida' THEN now() END,
         cumprida_por = CASE WHEN v_st = 'cumprida' THEN auth.uid() END,
         atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_obrigacao_marcar(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_obrigacao_marcar(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_permuta_alerta_resolver(p_id uuid, p_nota text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_alerta WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN
    RETURN public.fn__permuta_leitor_erro('alerta_nao_encontrado', 'O alerta não foi encontrado.', 'Atualize a ficha.');
  END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF length(btrim(COALESCE(p_nota,''))) < 5 THEN
    RETURN public.fn__permuta_leitor_erro('nota_obrigatoria', 'Para dar o alerta como resolvido é preciso dizer como.',
      'Escreva o que foi feito (ex.: "construtora confirmou SEM torna por e-mail de 04/12").');
  END IF;
  UPDATE public.hub_permuta_alerta SET resolvido = true, resolvido_por = auth.uid(), resolvido_em = now(),
         nota = btrim(p_nota) WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_alerta_resolver(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_alerta_resolver(uuid, text) TO authenticated, service_role;

-- ── 12) "?" (RD-95) de cada campo/ação nova ──────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/gestao-empresarial/permutas', v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, 'gestao_empresarial', v.ordem
FROM (VALUES
  -- leitor: envio e leitura
  ('ge.permutas.leitor.abrir','Leitor de contrato','Nova permuta pelo contrato','Clique e arraste o contrato (PDF, foto ou planilha Excel/CSV; arquivo do Word: salve como PDF antes). Pode mandar junto o orçamento anexo e os aditivos.','A IA lê o contrato inteiro e preenche a permuta: partes, imóveis, valores, parcelas, índice, preços e obrigações. Você só confere e confirma.','Contrato de 18 páginas da Âmbar + orçamento anexo em Excel.','Mandar só a primeira página: a IA precisa do contrato inteiro para achar todas as cláusulas.',400),
  ('ge.permutas.leitor.arquivos','Leitor de contrato','Arquivos do contrato','Arraste ou escolha um ou mais arquivos do MESMO contrato: o contrato, o orçamento/tabela de preços anexa e os aditivos.','Tudo o que vai junto é lido de uma vez, para a IA cruzar o contrato com o anexo de preços.','Contrato.pdf + Orcamento-anexo.xlsx.','Misturar contratos diferentes na mesma leitura: leia um contrato por vez.',401),
  ('ge.permutas.leitor.tipo_doc','Leitor de contrato','Tipo do arquivo','Diga o que é cada arquivo: contrato, aditivo, orçamento anexo, notificação ou fichário.','Ajuda a IA a saber qual arquivo manda e qual só complementa.','Orçamento-anexo.xlsx → "Orçamento anexo".','Marcar o aditivo como contrato: aditivo se sobe pela ficha da permuta.',402),
  ('ge.permutas.leitor.repetido','Leitor de contrato','Arquivo já lido','Aparece quando o mesmo arquivo (mesma assinatura digital) já foi enviado nesta empresa.','Evita ler e pagar duas vezes pelo mesmo contrato. Clique em "Abrir" para ver a leitura que já existe.','Este arquivo já foi enviado em 03/12/2026 · Abrir.','Renomear o arquivo não engana: o sistema compara o conteúdo.',403),
  ('ge.permutas.leitor.ler','Leitor de contrato','Ler o contrato','Clique depois de escolher os arquivos. A leitura leva de 30 segundos a 2 minutos, conforme o tamanho.','Manda o contrato para a IA ler do começo ao fim. A tela não trava: você pode continuar usando o sistema.','Contrato de 24 páginas ≈ 1 minuto e meio.','Fechar a janela no meio: a leitura continua e aparece em "Leituras em andamento".',404),
  ('ge.permutas.leitor.status','Leitor de contrato','Situação da leitura','Enviado → Lendo → Lido (ou Erro). Com erro, clique em "Ler de novo" — o arquivo não se perde.','Mostra em que ponto está a leitura de cada contrato enviado.','Lendo o contrato… (página 12 de 24).','Enviar de novo o mesmo arquivo com erro: use "Ler de novo".',405),
  -- painel "O que o contrato diz"
  ('ge.permutas.leitor.painel','O que o contrato diz','O que o contrato diz','Nada a preencher: é o resumo de TUDO o que a IA achou no contrato, com a cláusula de onde veio cada informação.','Para você entender o contrato em 2 minutos, sem ler as 20 páginas, e conferir antes de preencher a permuta.','Resumo, partes, imóveis, valores, índice, parcelas, obrigações, prazos, multas e alertas.','Achar que a IA decide: ela só lê. Quem confere e confirma é você.',410),
  ('ge.permutas.leitor.resumo','O que o contrato diz','Resumo em 5 linhas','Resumo do contrato em português simples, sem juridiquês.','Dá a visão geral do negócio antes dos detalhes.','"Vocês executam forro e gesso na obra X por R$ 1,68 mi; metade paga com apartamentos…"','Usar o resumo no lugar das cláusulas em caso de dúvida jurídica: confira a cláusula.',411),
  ('ge.permutas.leitor.sentido','O que o contrato diz','Sentido da permuta','"Vocês RECEBEM imóvel" (o imóvel paga o seu serviço/material) ou "Vocês COMPRAM imóvel" (vocês pagam o imóvel com serviço/material).','Define de que lado fica o crédito e o débito no financeiro.','Serviço de gesso pago com apartamento = Vocês RECEBEM imóvel.','Confundir quem é a construtora: olhe quem entrega o imóvel.',412),
  ('ge.permutas.leitor.partes','O que o contrato diz','Partes','Quem assina o contrato e em que papel (contratante, contratada, permutante, vendedora, interveniente, corretor, testemunha).','Cadastra as partes da permuta. CPF de pessoa física fica só na leitura, protegido (LGPD).','Contratante: Âmbar Empreendimentos · Contratada: Tryo Gessos.','Esquecer a interveniente ou a segunda contratada solidária.',413),
  ('ge.permutas.leitor.objeto','O que o contrato diz','Objeto','O que é contratado: serviço, material, obra, endereço, matrícula/CNO e quantitativos.','Mostra o que vocês têm de entregar.','16.000 m² de forro + 11.000 m de negativo.','Não conferir o quantitativo com o orçamento anexo.',414),
  ('ge.permutas.leitor.imoveis','O que o contrato diz','Imóveis','Cada imóvel do contrato: edifício, unidade, vagas, área, valor, valor em índice e entrega.','Um contrato pode ter vários imóveis; cada um vira uma unidade na permuta.','Apto 2901 R$ 1.393.920 · Apto 2601 R$ 1.277.760 · Flat 2004 R$ 608.320.','Somar a vaga separada como outro imóvel quando o contrato diz "apto + vaga".',415),
  ('ge.permutas.leitor.valores','O que o contrato diz','Valores e a conta','Valor total, parte em imóvel (permuta) e parte em dinheiro. O ✓ diz que a conta fecha; o ⚠ mostra a diferença.','Confere a aritmética do contrato antes de gravar.','R$ 1.000.000 = R$ 400.000 em permuta + R$ 600.000 em dinheiro ✓.','Ignorar o ⚠: diferença pode ser torna, erro do contrato ou saldo de aditivo.',416),
  ('ge.permutas.leitor.correcao','O que o contrato diz','Índice e como corrige','Qual índice corrige (INCC-M, INCC-DI, CUB/SC, IGP-M, IPCA), mês e valor base, se só corrige para cima e o que muda depois das chaves.','O saldo da permuta é corrigido por essa regra.','INCC-M só para cima até as chaves; depois IGP-M + 1% a.m.','Trocar o mês-base: é o mês da assinatura/proposta, não o do primeiro pagamento.',417),
  ('ge.permutas.leitor.parcelas','O que o contrato diz','Cronograma de parcelas','Cada parcela: número, tipo (entrada, mensal, reforço, chaves, final), vencimento, parte em dinheiro, parte em permuta e em índice.','As parcelas viram a agenda de cobrança/pagamento e vão para o financeiro aguardando autorização.','25 parcelas de 05/11/2024 a 05/11/2026.','Parcela de chaves sem data: preencha a data prevista de entrega.',418),
  ('ge.permutas.leitor.tabela_precos','O que o contrato diz','Tabela de preços','Itens do orçamento/tabela anexa: descrição, unidade, quantidade, preço, desconto e se o preço está congelado.','Dá valor às entregas (medições) que abatem a permuta.','Forro de gesso m² R$ 62,00 congelado até o habite-se.','Usar preço de tabela nova quando o contrato congelou os preços.',419),
  ('ge.permutas.leitor.obrig_nossas','O que o contrato diz','O que NÓS precisamos fazer','As obrigações da sua empresa, cada uma com prazo e cláusula.','Viram a agenda de obrigações da permuta, com aviso antes de vencer.','Medição até dia 25 · NF 5 dias antes do vencimento · documentos mensais (CNDT, FGTS…).','Esquecer obrigação recorrente (todo mês): ela aparece com a recorrência.',420),
  ('ge.permutas.leitor.obrig_deles','O que o contrato diz','O que ELES precisam fazer','As obrigações da outra parte, cada uma com prazo e cláusula.','Para cobrar o que foi combinado: entrega do imóvel, escritura, pagamento.','Entregar o apto em dez/2029 + 180 dias de tolerância.','Não acompanhar a entrega do imóvel até as chaves.',421),
  ('ge.permutas.leitor.prazos','O que o contrato diz','Prazos','Início e fim da execução, entrega do imóvel e tolerância, prazo de entrega de material, produção mínima e escritura.','Linha do tempo do contrato.','Material em 5 dias úteis · mínimo 600 m²/mês.','Contar dias corridos quando o contrato diz dias úteis.',422),
  ('ge.permutas.leitor.penalidades','O que o contrato diz','Multas e penalidades','Multa de mora, juros, honorários, multa de rescisão, multa por dia de atraso e teto.','Mostra o custo de atrasar ou romper o contrato.','Multa 0,5% ao dia até 10%.','Aplicar a multa de rescisão em atraso simples.',423),
  ('ge.permutas.leitor.retencoes','O que o contrato diz','Retenções','INSS, ISS e outras retenções que o contrato manda fazer na nota.','Afeta quanto entra de dinheiro de fato em cada nota.','ISS retido pela contratante.','Abater a permuta pelo valor líquido quando o contrato fala em bruto.',424),
  ('ge.permutas.leitor.cessao','O que o contrato diz','Cessão','Se o contrato pode ser cedido a terceiros, em que condição e com que taxa.','Importa para vender o imóvel ou o crédito antes das chaves.','Cessão permitida com taxa de 2%.','Ceder sem a anuência exigida.',425),
  ('ge.permutas.leitor.garantia','O que o contrato diz','Garantia','Prazo e o que a garantia cobre.','Obrigação que continua depois da obra.','Garantia de 5 anos do serviço.','Esquecer a garantia depois de encerrar a permuta.',426),
  ('ge.permutas.leitor.foro','O que o contrato diz','Foro','Cidade/comarca escolhida para resolver disputas.','Informação jurídica do contrato.','Foro de Chapecó/SC.','—',427),
  ('ge.permutas.leitor.alertas','O que o contrato diz','Alertas','Riscos e inconsistências que a IA achou (vermelho = crítico, amarelo = atenção), com a cláusula.','Para resolver antes que vire prejuízo: título que diz uma coisa e corpo outra, data impossível, conta que não fecha.','Título "COM TORNA" × corpo "SEM TORNA" · data 39/09/2031.','Confirmar a permuta sem ler os alertas vermelhos.',428),
  ('ge.permutas.leitor.ver_no_contrato','O que o contrato diz','Ver no contrato','Clique para ver o trecho exato e a cláusula de onde a informação veio.','Para conferir sem procurar no PDF.','Cláusula 4.2: "…pagará 50% em 25 parcelas…".','—',429),
  ('ge.permutas.leitor.confianca','O que o contrato diz','Confiança da leitura','Alta, média ou baixa. Baixa fica em amarelo: confira esse campo com atenção.','Mostra onde a IA teve dúvida (página borrada, cláusula ambígua).','Confiança baixa no CPF do representante.','Confirmar campo amarelo sem olhar o trecho.',430),
  ('ge.permutas.leitor.imprimir','O que o contrato diz','Imprimir o resumo','Gera o resumo pronto para imprimir ou salvar em PDF.','Para levar à reunião ou mandar ao jurídico.','—','—',431),
  -- prévia e aplicar
  ('ge.permutas.leitor.conferir','Conferir e preencher','Conferir e preencher','Abre a prévia de tudo o que será criado: permuta, partes, imóveis, parcelas, preços, obrigações e alertas.','Você corrige o que precisar antes de gravar. Nada é gravado até "Confirmar".','—','—',440),
  ('ge.permutas.leitor.previa','Conferir e preencher','Prévia','Os campos vêm preenchidos pela leitura. Edite o que estiver errado; campo amarelo = confiança baixa.','Garante que só entra no sistema o que você conferiu.','—','Confirmar sem olhar os campos amarelos.',441),
  ('ge.permutas.leitor.validacoes','Conferir e preencher','Conferências','As contas que o sistema faz antes de gravar: soma das partes = total, parcelas em dinheiro = parte em dinheiro, índice × cotação ≈ valor, datas coerentes.','Impede gravar contrato com conta que não fecha por erro de digitação.','Permuta 400.000 + dinheiro 600.000 = total 1.000.000 ✓.','Forçar a gravação sem entender a diferença.',442),
  ('ge.permutas.leitor.confirmar_divergencia','Conferir e preencher','Confirmar mesmo assim','Marque só quando o PRÓPRIO contrato tem a divergência, e escreva o motivo.','Grava a permuta e registra a divergência como alerta crítico, com o seu motivo.','"Diferença de R$ 2.040 é torna paga à parte (e-mail de 04/12)."','Usar para pular a conferência de um erro de digitação.',443),
  ('ge.permutas.leitor.justificativa','Conferir e preencher','Motivo da divergência','Uma frase dizendo por que o contrato está assim.','Fica no alerta da permuta, para quem auditar depois.','"Saldo de R$ 1.038.700 em serviços futuros via aditivo."','—',444),
  ('ge.permutas.leitor.confirmar','Conferir e preencher','Confirmar e criar a permuta','Grava tudo de uma vez e abre a ficha da permuta já preenchida.','Os itens financeiros (parcelas, chaves) aparecem em "Aguardando o financeiro" — nada vai ao caixa sem o financeiro autorizar.','—','—',445),
  -- campos novos da permuta
  ('ge.permutas.contrato.numero','Contrato','Número do contrato','O número que está no contrato.','Para achar o contrato e citar nas notas e cobranças.','SA202413.','—',450),
  ('ge.permutas.contrato.data_assinatura','Contrato','Data da assinatura','Data em que o contrato foi assinado (dd/mm/aaaa).','Marca o começo do contrato e confere as outras datas.','14/02/2024.','Usar a data do registro em cartório.',451),
  ('ge.permutas.contrato.valor_total','Contrato','Valor total','O valor total do contrato em R$.','É a soma da parte em imóvel e da parte em dinheiro.','R$ 1.681.081,78.','Colocar só a parte em dinheiro.',452),
  ('ge.permutas.contrato.valor_permuta','Contrato','Parte em permuta (imóvel)','Quanto do total é pago com imóvel.','Vira o saldo da conta-corrente do imóvel.','R$ 840.540,89 (50%).','—',453),
  ('ge.permutas.contrato.valor_dinheiro','Contrato','Parte em dinheiro','Quanto do total é pago em dinheiro (PIX, boleto, transferência).','Tem de bater com a soma das parcelas em dinheiro.','R$ 840.540,89 em 25 parcelas.','—',454),
  ('ge.permutas.contrato.valor_em_indice','Contrato','Valor em índice','Quantas unidades do índice valem o contrato (quando o contrato fala em índice).','Corrige o saldo pelo índice: unidades × cotação do mês.','636,3866 INCC-M.','Arredondar as casas decimais: use as do contrato.',455),
  ('ge.permutas.contrato.indice','Contrato','Índice de correção','O índice que corrige o contrato.','O saldo é atualizado por ele todo mês.','INCC-M, CUB/SC, IGP-M.','—',456),
  ('ge.permutas.contrato.indice_base_mes','Contrato','Mês-base do índice','O mês de referência do índice no contrato.','É a partir dele que a correção conta.','fev/2024.','Usar o mês da assinatura quando o contrato diz outro.',457),
  ('ge.permutas.contrato.indice_base_valor','Contrato','Valor do índice no mês-base','O número do índice no mês-base, como está no contrato.','Confere: valor em índice × este número ≈ valor em R$.','INCC-M fev/24 = 1.090,871.','—',458),
  ('ge.permutas.contrato.so_variacao_positiva','Contrato','Só variação positiva','Marque se o contrato diz que o índice só corrige para cima (deflação não reduz).','Evita reduzir o saldo em mês de índice negativo.','"Considerar somente as variações positivas".','—',459),
  ('ge.permutas.contrato.indice_pos_chaves','Contrato','Índice depois das chaves','O índice que vale depois da entrega das chaves, se mudar.','Troca a correção a partir das chaves.','IGP-M.','—',460),
  ('ge.permutas.contrato.juros_pos_chaves','Contrato','Juros depois das chaves','Juros ao mês depois das chaves.','Somam à correção no saldo financiado.','1% a.m.','—',461),
  ('ge.permutas.contrato.amortizacao','Contrato','Sistema de amortização','SAC, PRICE ou nenhum.','Define o cálculo das parcelas depois das chaves.','SAC.','—',462),
  ('ge.permutas.contrato.pct_por_nota','Contrato','Divisão por nota','Quanto de cada nota/medição abate a permuta e quanto é pago em dinheiro (somam 100%).','Divide cada nota emitida entre abatimento do imóvel e dinheiro a receber.','40,2% permuta / 59,8% boleto dia 05.','Aplicar a divisão do contrato inteiro em vez da divisão por nota.',463),
  ('ge.permutas.contrato.multa_mora','Contrato','Multa e juros de mora','Multa (%) e juros ao mês por atraso de pagamento.','Calcula o valor de cobrança em atraso.','Multa 2% + juros 1% a.m.','—',464),
  ('ge.permutas.contrato.honorarios','Contrato','Honorários','Percentual de honorários em cobrança.','—','20%.','—',465),
  ('ge.permutas.contrato.multa_rescisao','Contrato','Multa de rescisão','Percentual da multa se o contrato for rompido.','Mostra o risco de rescindir.','20%.','—',466),
  ('ge.permutas.contrato.execucao','Contrato','Prazo de execução','Datas de início e fim do serviço/obra.','Confere com as medições e o cronograma.','01/03/2026 a 30/11/2026.','—',467),
  ('ge.permutas.contrato.entrega','Contrato','Entrega do imóvel e tolerância','Data prevista de entrega (chaves) e os dias de tolerância.','Aviso antes da entrega e controle de atraso da construtora.','dez/2029 + 180 dias.','—',468),
  ('ge.permutas.contrato.vinculado','Contrato','Contrato vinculado','Escolha o contrato que este abate ou complementa.','Liga contratos que se compensam (ex.: serviço que abate as chaves de um compromisso de compra).','Serviço SA202413 abate as chaves do 1601 e do 1603.','—',469),
  ('ge.permutas.contrato.tabela_congelada','Contrato','Tabela de preços congelada','Marque se o contrato congela os preços da tabela.','Os preços da tabela não são reajustados.','Congelada até o habite-se.','—',470),
  ('ge.permutas.contrato.foro','Contrato','Foro','Comarca do foro.','—','Chapecó/SC.','—',471),
  -- tabelas da prévia (cabeçalho de coluna)
  ('ge.permutas.previa.parte_papel','Conferir e preencher','Papel da parte','Como o contrato chama a parte.','—','Contratada solidária.','—',480),
  ('ge.permutas.previa.parte_nome','Conferir e preencher','Nome da parte','Nome ou razão social.','—','Tryo Gessos Ltda.','—',481),
  ('ge.permutas.previa.parte_doc','Conferir e preencher','CNPJ/CPF','CNPJ da empresa. CPF de pessoa física fica só na leitura (LGPD).','—','12.345.678/0001-90.','—',482),
  ('ge.permutas.previa.unidade','Conferir e preencher','Imóvel','Edifício, unidade, vagas, área, valor, valor em índice e entrega de cada imóvel.','—','Apto 605 + vagas 117 e 129.','—',483),
  ('ge.permutas.previa.parcela','Conferir e preencher','Parcela','Número, tipo, vencimento, parte em dinheiro, parte em permuta e em índice.','—','3/10 · mensal · 05/03/2027 · R$ 60.000.','—',484),
  ('ge.permutas.previa.preco','Conferir e preencher','Item de preço','Descrição, unidade, quantidade, preço unitário, desconto e congelado.','—','Forro m² R$ 62,00.','—',485),
  ('ge.permutas.previa.obrigacao','Conferir e preencher','Obrigação','Lado (nossa/deles), tipo, descrição, cláusula, data ou recorrência (mensal:25 = todo dia 25).','—','Nossa · medição · todo dia 25 · cl. 6.1.','—',486),
  ('ge.permutas.previa.remover','Conferir e preencher','Tirar da prévia','Tira a linha do que será criado.','—','—','—',487),
  -- aditivo
  ('ge.permutas.leitor.aditivo_subir','Aditivo','Subir aditivo/anexo','Na ficha da permuta, envie o aditivo ou anexo novo.','A IA compara com o contrato vigente e mostra só o que mudou.','Aditivo 1 do Câmara You.','—',490),
  ('ge.permutas.leitor.aditivo_diff','Aditivo','O que o aditivo muda','Cada linha é uma mudança: antes → depois, com a cláusula. Aceite ou recuse linha por linha.','Só o que você aceitar muda na permuta; tudo fica no histórico com antes/depois.','Apto 1204 → 1203 · vaga 60 → 77 · entrega dez/2025 → set/2026.','Aceitar tudo sem olhar.',491),
  ('ge.permutas.leitor.aditivo_aplicar','Aditivo','Aplicar as mudanças aceitas','Grava o aditivo e muda só os campos aceitos.','Mantém o histórico antes/depois na aba Aditivos.','—','—',492),
  -- obrigações e alertas na ficha/lista
  ('ge.permutas.obrigacoes.aba','Obrigações','Obrigações','A agenda das obrigações do contrato, das duas partes.','Mostra o que vence, o que atrasou e o que já foi cumprido.','—','—',495),
  ('ge.permutas.obrigacoes.selo','Obrigações','Selo de obrigações','Na lista: quantas obrigações vencem em 7 dias e quantas estão atrasadas.','Para ver de longe qual permuta pede atenção.','2 atrasadas · 1 vencendo.','—',496),
  ('ge.permutas.obrigacoes.situacao','Obrigações','Situação','Em dia, vencendo (dentro do aviso), atrasada, cumprida ou dispensada.','—','—','—',497),
  ('ge.permutas.obrigacoes.marcar','Obrigações','Marcar cumprida / dispensar','Marque cumprida quando fizer; para dispensar, escreva o motivo.','Tira a obrigação dos avisos.','Cumprida: NF enviada em 20/12.','Dispensar sem motivo.',498),
  ('ge.permutas.alertas.resolver','Alertas','Dar alerta como resolvido','Escreva como o alerta foi resolvido.','Fica registrado quem resolveu, quando e como.','"Construtora confirmou SEM torna por e-mail."','—',499),
  ('ge.permutas.leitor.documentos','Leitor de contrato','Documentos da permuta','Os arquivos lidos desta permuta (contrato, anexos, aditivos).','Guarda o original junto da permuta.','—','—',500)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
