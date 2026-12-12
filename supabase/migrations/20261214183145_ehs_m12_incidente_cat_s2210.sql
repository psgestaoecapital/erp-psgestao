-- PS EHS · M12 Incidentes · req 2228b505 "CAT: S-2210" (onda E7, ausente) — base legal eSocial S-2210 (RD-107)
-- Tela: /dashboard/ehs/incidentes
-- A Comunicação de Acidente de Trabalho (CAT) é obrigação legal (Lei 8.213/91 art. 22; eSocial evento S-2210).
-- Esta fatia abre a camada de dados sobre o ehs_incidente já existente: tabela-filha ehs_incidente_cat com os campos
-- do S-2210 (tipo de CAT, iniciativa, dados do acidente, parte atingida, agente, situação geradora, CID, óbito) +
-- o rastro da transmissão ao eSocial (recibo/data/status) + CRUD guardado por RPC. A UI (formulário da CAT no
-- detalhe do incidente e geração/transmissão do evento) entra na fatia 2.
-- IMPORTANTE (RD-107): nenhum valor legal é cravado — os CÓDIGOS do layout S-2210 (tipo de acidente, iniciativa etc.)
-- entram como PARÂMETRO/seleção na UI; aqui só guardamos a escolha do usuário. Enquanto a transmissão real ao eSocial
-- não é feita, o status fica "rascunho"/"pronta" e nada é apresentado como "transmitido" sem recibo.
-- Aditiva e idempotente: tabela/índices/funções/policy NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC
-- guardada (SECURITY DEFINER valida empresa e dono do incidente). RD-98: exclusão lógica com rastro. Seed só na DEMO.
-- Não altera/apaga dado de cliente real.
-- Code: auditor_pdca_1

-- 1) CAT do incidente (um incidente pode ter CAT inicial + reabertura + comunicação de óbito)
CREATE TABLE IF NOT EXISTS public.ehs_incidente_cat (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  incidente_id uuid NOT NULL REFERENCES public.ehs_incidente(id),
  tipo_cat text NOT NULL DEFAULT 'inicial' CHECK (tipo_cat IN ('inicial','reabertura','comunicacao_obito')),
  iniciativa text NOT NULL DEFAULT 'empregador' CHECK (iniciativa IN ('empregador','ordem_judicial','determinacao_orgao')),
  tipo_acidente text CHECK (tipo_acidente IS NULL OR tipo_acidente IN ('tipico','trajeto','doenca')),
  data_acidente date,
  hora_acidente time,
  houve_afastamento boolean NOT NULL DEFAULT false,
  parte_atingida text,
  agente_causador text,
  situacao_geradora text,
  cid text,                                        -- CID-10 (código do diagnóstico), quando houver lesão/doença
  local_acidente text,
  data_obito date,                                 -- só na comunicação de óbito
  observacoes text,
  -- rastro da transmissão ao eSocial (preenchido quando/se transmitida de fato)
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','pronta','transmitida')),
  recibo_esocial text,
  transmitida_em timestamptz,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz, excluido_por uuid, excluido_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_cat_incidente
  ON public.ehs_incidente_cat(company_id, incidente_id) WHERE ativo;

ALTER TABLE public.ehs_incidente_cat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_incidente_cat FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_incidente_cat TO authenticated;
DROP POLICY IF EXISTS ehs_incidente_cat_sel_por_empresa ON public.ehs_incidente_cat;
CREATE POLICY ehs_incidente_cat_sel_por_empresa ON public.ehs_incidente_cat
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Salvar (incluir/editar) — SECURITY DEFINER guardada (valida empresa + dono do incidente)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_cat_salvar(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_inc uuid := NULLIF(p_dados->>'incidente_id','')::uuid;
  v_tipo text := coalesce(NULLIF(btrim(p_dados->>'tipo_cat'),''),'inicial');
  v_ini text := coalesce(NULLIF(btrim(p_dados->>'iniciativa'),''),'empregador');
  v_tacc text := NULLIF(btrim(coalesce(p_dados->>'tipo_acidente','')),'');
  v_status text := coalesce(NULLIF(btrim(p_dados->>'status'),''),'rascunho');
  v_dono uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_tipo NOT IN ('inicial','reabertura','comunicacao_obito') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_cat_invalido'); END IF;
  IF v_ini NOT IN ('empregador','ordem_judicial','determinacao_orgao') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'iniciativa_invalida'); END IF;
  IF v_tacc IS NOT NULL AND v_tacc NOT IN ('tipico','trajeto','doenca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_acidente_invalido'); END IF;
  IF v_status NOT IN ('rascunho','pronta','transmitida') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;
  -- RD-107: só marca "transmitida" quando houver recibo do eSocial — a UI não pode induzir a crer que foi enviada
  IF v_status = 'transmitida' AND NULLIF(btrim(coalesce(p_dados->>'recibo_esocial','')),'') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'recibo_esocial_obrigatorio_para_transmitida'); END IF;

  IF v_id IS NULL THEN
    IF v_inc IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_obrigatorio'); END IF;
    SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = v_inc AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
    INSERT INTO ehs_incidente_cat
      (company_id, incidente_id, tipo_cat, iniciativa, tipo_acidente, data_acidente, hora_acidente,
       houve_afastamento, parte_atingida, agente_causador, situacao_geradora, cid, local_acidente, data_obito,
       observacoes, status, recibo_esocial, transmitida_em, criado_por)
    VALUES
      (v_comp, v_inc, v_tipo, v_ini, v_tacc,
       NULLIF(p_dados->>'data_acidente','')::date, NULLIF(p_dados->>'hora_acidente','')::time,
       coalesce((p_dados->>'houve_afastamento')::boolean, false),
       NULLIF(btrim(coalesce(p_dados->>'parte_atingida','')),''),
       NULLIF(btrim(coalesce(p_dados->>'agente_causador','')),''),
       NULLIF(btrim(coalesce(p_dados->>'situacao_geradora','')),''),
       NULLIF(btrim(coalesce(p_dados->>'cid','')),''),
       NULLIF(btrim(coalesce(p_dados->>'local_acidente','')),''),
       NULLIF(p_dados->>'data_obito','')::date,
       NULLIF(btrim(coalesce(p_dados->>'observacoes','')),''),
       v_status, NULLIF(btrim(coalesce(p_dados->>'recibo_esocial','')),''),
       CASE WHEN v_status='transmitida' THEN now() ELSE NULL END,
       auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_dono FROM ehs_incidente_cat WHERE id = v_id AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
    UPDATE ehs_incidente_cat SET
      tipo_cat = v_tipo, iniciativa = v_ini, tipo_acidente = v_tacc,
      data_acidente = NULLIF(p_dados->>'data_acidente','')::date,
      hora_acidente = NULLIF(p_dados->>'hora_acidente','')::time,
      houve_afastamento = coalesce((p_dados->>'houve_afastamento')::boolean, houve_afastamento),
      parte_atingida = NULLIF(btrim(coalesce(p_dados->>'parte_atingida','')),''),
      agente_causador = NULLIF(btrim(coalesce(p_dados->>'agente_causador','')),''),
      situacao_geradora = NULLIF(btrim(coalesce(p_dados->>'situacao_geradora','')),''),
      cid = NULLIF(btrim(coalesce(p_dados->>'cid','')),''),
      local_acidente = NULLIF(btrim(coalesce(p_dados->>'local_acidente','')),''),
      data_obito = NULLIF(p_dados->>'data_obito','')::date,
      observacoes = NULLIF(btrim(coalesce(p_dados->>'observacoes','')),''),
      status = v_status,
      recibo_esocial = NULLIF(btrim(coalesce(p_dados->>'recibo_esocial','')),''),
      transmitida_em = CASE WHEN v_status='transmitida' THEN coalesce(transmitida_em, now()) ELSE NULL END,
      atualizado_em = now()
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_cat_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_cat_salvar(jsonb) TO authenticated;

-- 3) Listar as CATs de um incidente — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_cat_listar(p_company_id uuid, p_incidente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_dono uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = p_incidente_id AND ativo;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'tipo_cat', c.tipo_cat, 'iniciativa', c.iniciativa, 'tipo_acidente', c.tipo_acidente,
      'data_acidente', c.data_acidente, 'hora_acidente', c.hora_acidente, 'houve_afastamento', c.houve_afastamento,
      'parte_atingida', c.parte_atingida, 'agente_causador', c.agente_causador, 'situacao_geradora', c.situacao_geradora,
      'cid', c.cid, 'local_acidente', c.local_acidente, 'data_obito', c.data_obito, 'observacoes', c.observacoes,
      'status', c.status, 'recibo_esocial', c.recibo_esocial, 'transmitida_em', c.transmitida_em
    ) ORDER BY c.criado_em DESC), '[]'::jsonb)
    INTO v
    FROM ehs_incidente_cat c
   WHERE c.company_id = p_company_id AND c.incidente_id = p_incidente_id AND c.ativo;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_cat_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_cat_listar(uuid, uuid) TO authenticated;

-- 4) Excluir (lógico, rastro, motivo obrigatório — RD-98)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_cat_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_incidente_cat WHERE id = p_id AND ativo;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_incidente_cat
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), excluido_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_cat_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_cat_excluir(uuid, text) TO authenticated;

-- 5) "?" de ajuda (RD-95)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.incidente.cat.tipo_cat', '/dashboard/ehs/incidentes', 'CAT (eSocial S-2210)', 'Tipo de CAT',
   'Escolha: inicial (primeiro registro do acidente/doença), reabertura (agravamento/novo afastamento do mesmo caso) ou comunicação de óbito.',
   'Define o tipo de evento S-2210 a enviar ao eSocial; cada tipo tem prazo e efeito próprios.',
   'CAT inicial no dia do corte na mão; reabertura se o afastamento voltar meses depois.',
   'Abrir CAT inicial de novo quando o certo é reabertura do mesmo acidente.',
   'compliance', 90, 'publicado'),
  ('ehs.incidente.cat.iniciativa', '/dashboard/ehs/incidentes', 'CAT (eSocial S-2210)', 'Iniciativa da CAT',
   'Quem está comunicando: o empregador, por ordem judicial ou por determinação de órgão competente.',
   'Campo obrigatório do layout S-2210.',
   'Empregador, no registro normal da ocorrência.',
   'Deixar como empregador quando a CAT foi aberta por determinação de órgão.',
   'compliance', 91, 'publicado'),
  ('ehs.incidente.cat.tipo_acidente', '/dashboard/ehs/incidentes', 'CAT (eSocial S-2210)', 'Tipo de acidente',
   'Classifique: típico (no trabalho), trajeto (casa-trabalho) ou doença ocupacional.',
   'Classificação legal exigida pelo eSocial e pelo INSS para o benefício.',
   'Típico para corte na produção; trajeto para colisão a caminho do trabalho.',
   'Marcar típico para um acidente ocorrido no trajeto.',
   'compliance', 92, 'publicado'),
  ('ehs.incidente.cat.cid', '/dashboard/ehs/incidentes', 'CAT (eSocial S-2210)', 'CID-10',
   'Informe o código CID-10 do diagnóstico, quando houver lesão ou doença (vem do atestado médico).',
   'Identifica a lesão/doença no evento S-2210; base para o nexo e o benefício.',
   'S61 para ferimento no punho e na mão.',
   'Digitar a descrição em vez do código CID-10.',
   'compliance', 93, 'publicado'),
  ('ehs.incidente.cat.status', '/dashboard/ehs/incidentes', 'CAT (eSocial S-2210)', 'Situação da CAT',
   'Rascunho (em preenchimento), pronta (revisada para enviar) ou transmitida (já enviada ao eSocial, com recibo).',
   'Controla o fluxo até o envio; "transmitida" só com o recibo do eSocial, para não dar a CAT como enviada sem prova.',
   'Pronta após a conferência; transmitida só quando chegar o recibo.',
   'Marcar transmitida sem ter o recibo do eSocial.',
   'compliance', 94, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 6) SEED só na DEMO (guardado por is_demo; idempotente)
INSERT INTO public.ehs_incidente_cat
  (company_id, incidente_id, tipo_cat, iniciativa, tipo_acidente, data_acidente, houve_afastamento,
   parte_atingida, agente_causador, situacao_geradora, cid, local_acidente, status)
SELECT i.company_id, i.id, 'inicial', 'empregador', 'tipico', coalesce(i.ocorrido_em::date, current_date), true,
  'Mão esquerda', 'Faca de desossa', 'Manuseio de faca sem proteção adequada', 'S61', 'Sala de cortes', 'rascunho'
FROM ehs_incidente i
JOIN companies c ON c.id = i.company_id
WHERE c.is_demo = true AND i.ativo
  AND i.company_id = 'b0700000-0000-4000-a000-00000000000b'
  AND NOT EXISTS (SELECT 1 FROM ehs_incidente_cat x WHERE x.incidente_id = i.id)
ORDER BY i.criado_em
LIMIT 1;

-- 7) PROVA RD-38
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_seed int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc WHERE proname IN
    ('fn_ehs_incidente_cat_salvar','fn_ehs_incidente_cat_listar','fn_ehs_incidente_cat_excluir');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_incidente_cat'
     AND column_name IN ('company_id','incidente_id','tipo_cat','iniciativa','status','cid','ativo');
  IF v_cols <> 7 THEN RAISE EXCEPTION 'RD-38: colunas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies WHERE schemaname='public' AND tablename='ehs_incidente_cat';
  IF v_pol < 1 THEN RAISE EXCEPTION 'RD-38: policy RLS ausente'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota='/dashboard/ehs/incidentes' AND grupo='CAT (eSocial S-2210)';
  IF v_aj < 5 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  SELECT count(*) INTO v_seed FROM ehs_incidente_cat WHERE company_id='b0700000-0000-4000-a000-00000000000b';
  IF v_seed < 1 THEN RAISE EXCEPTION 'RD-38: seed DEMO nao gerou CAT'; END IF;

  RAISE NOTICE 'RD-38 OK: 3 RPCs + tabela + policy + % ajudas; DEMO com % CAT', v_aj, v_seed;
END $$;
