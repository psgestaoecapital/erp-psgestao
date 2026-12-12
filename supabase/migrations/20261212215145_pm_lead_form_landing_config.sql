-- P&M · tela 126 (Leads) · req e4923987 · fatia 4a (BANCO) — CONSTRUTOR DA LANDING do formulário público
--
-- Hoje a página pública /p/lead/[token] tem título ("Deixe seu contato"), texto de chamada e campos FIXOS.
-- O requisito e4923987 pede que, POR LINK, a agência configure: título, texto de chamada, cor de destaque e
-- logo da marca, e escolha quais campos aparecem (telefone, empresa, mensagem) e se são obrigatórios.
--
-- Esta fatia (banco, authenticated-only) só GRAVA a configuração no próprio token (agency_lead_form_token) e a
-- devolve no fn_pm_lead_form_token_listar para a UI de gestão (/dashboard/pm/leads). A LEITURA ANÔNIMA da
-- configuração pela página pública e o render vêm numa fatia própria (acesso anônimo = mudança sensível,
-- revisao-eng-chefe + OK). Nada aqui é exposto ao anon.
--
-- Segurança: colunas ADITIVAS com DEFAULT; CHECK em cor (hex) e logo (http(s)) para render seguro; escrita só
-- pela RPC SECURITY DEFINER que valida a empresa dona do token (fn_agency_assert). REVOKE anon/PUBLIC. Idempotente.

-- 1) Colunas de configuração da landing (aditivas) ----------------------------------------------------------
ALTER TABLE public.agency_lead_form_token
  ADD COLUMN IF NOT EXISTS titulo               text,
  ADD COLUMN IF NOT EXISTS subtitulo            text,
  ADD COLUMN IF NOT EXISTS cor_destaque         text,
  ADD COLUMN IF NOT EXISTS logo_url             text,
  ADD COLUMN IF NOT EXISTS mostrar_telefone     boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS telefone_obrigatorio boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mostrar_empresa      boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS empresa_obrigatorio  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mostrar_mensagem     boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS mensagem_obrigatorio boolean NOT NULL DEFAULT false;

-- Render seguro: cor só em #rrggbb; logo só em URL http(s); textos com teto de tamanho.
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_lead_form_token_cor_destaque_chk') THEN
    ALTER TABLE public.agency_lead_form_token
      ADD CONSTRAINT agency_lead_form_token_cor_destaque_chk
      CHECK (cor_destaque IS NULL OR cor_destaque ~ '^#[0-9a-fA-F]{6}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_lead_form_token_logo_url_chk') THEN
    ALTER TABLE public.agency_lead_form_token
      ADD CONSTRAINT agency_lead_form_token_logo_url_chk
      CHECK (logo_url IS NULL OR logo_url ~* '^https?://[^[:space:]]{1,500}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_lead_form_token_titulo_chk') THEN
    ALTER TABLE public.agency_lead_form_token
      ADD CONSTRAINT agency_lead_form_token_titulo_chk
      CHECK (titulo IS NULL OR char_length(titulo) <= 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_lead_form_token_subtitulo_chk') THEN
    ALTER TABLE public.agency_lead_form_token
      ADD CONSTRAINT agency_lead_form_token_subtitulo_chk
      CHECK (subtitulo IS NULL OR char_length(subtitulo) <= 300);
  END IF;
END
$do$;

-- 2) SALVAR configuração: só membro da empresa dona do token (authenticated) ---------------------------------
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_token_config_salvar(
  p_id                   uuid,
  p_titulo               text DEFAULT NULL,
  p_subtitulo            text DEFAULT NULL,
  p_cor_destaque         text DEFAULT NULL,
  p_logo_url             text DEFAULT NULL,
  p_mostrar_telefone     boolean DEFAULT true,
  p_telefone_obrigatorio boolean DEFAULT false,
  p_mostrar_empresa      boolean DEFAULT true,
  p_empresa_obrigatorio  boolean DEFAULT false,
  p_mostrar_mensagem     boolean DEFAULT true,
  p_mensagem_obrigatorio boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_comp uuid;
  v_cor  text := NULLIF(btrim(COALESCE(p_cor_destaque, '')), '');
  v_logo text := NULLIF(btrim(COALESCE(p_logo_url, '')), '');
  v_tit  text := NULLIF(btrim(COALESCE(p_titulo, '')), '');
  v_sub  text := NULLIF(btrim(COALESCE(p_subtitulo, '')), '');
BEGIN
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'id_obrigatorio',
      'mensagem', 'Gere um link antes de personalizar o formulário.');
  END IF;

  SELECT company_id INTO v_comp FROM public.agency_lead_form_token WHERE id = p_id;
  IF v_comp IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'token_nao_encontrado',
      'mensagem', 'Este link não foi encontrado. Recarregue a página.');
  END IF;
  PERFORM public.fn_agency_assert(v_comp);  -- só membro da empresa dona do token (fail-closed)

  IF v_cor IS NOT NULL AND v_cor !~ '^#[0-9a-fA-F]{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cor_invalida',
      'mensagem', 'Use uma cor no formato #RRGGBB (ex.: #C8941A).');
  END IF;
  IF v_logo IS NOT NULL AND v_logo !~* '^https?://[^[:space:]]{1,500}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'logo_invalido',
      'mensagem', 'O endereço da logo precisa começar com http:// ou https://.');
  END IF;
  IF v_tit IS NOT NULL AND char_length(v_tit) > 120 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_longo',
      'mensagem', 'O título do formulário deve ter no máximo 120 caracteres.');
  END IF;
  IF v_sub IS NOT NULL AND char_length(v_sub) > 300 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'subtitulo_longo',
      'mensagem', 'O texto de chamada deve ter no máximo 300 caracteres.');
  END IF;

  UPDATE public.agency_lead_form_token
     SET titulo               = v_tit,
         subtitulo            = v_sub,
         cor_destaque         = v_cor,
         logo_url             = v_logo,
         mostrar_telefone     = COALESCE(p_mostrar_telefone, true),
         telefone_obrigatorio = COALESCE(p_telefone_obrigatorio, false),
         mostrar_empresa      = COALESCE(p_mostrar_empresa, true),
         empresa_obrigatorio  = COALESCE(p_empresa_obrigatorio, false),
         mostrar_mensagem     = COALESCE(p_mostrar_mensagem, true),
         mensagem_obrigatorio = COALESCE(p_mensagem_obrigatorio, false)
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'id', p_id);
END;
$function$;

-- 3) LISTAR: agora devolve também a configuração da landing (corpo vivo + campos novos) ----------------------
CREATE OR REPLACE FUNCTION public.fn_pm_lead_form_token_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_obrigatorio');
  END IF;
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'token', t.token, 'ativo', t.ativo, 'limite_hora', t.limite_hora,
    'rotulo', t.rotulo, 'criado_em', t.criado_em, 'revogado_em', t.revogado_em,
    'titulo', t.titulo, 'subtitulo', t.subtitulo, 'cor_destaque', t.cor_destaque, 'logo_url', t.logo_url,
    'mostrar_telefone', t.mostrar_telefone, 'telefone_obrigatorio', t.telefone_obrigatorio,
    'mostrar_empresa', t.mostrar_empresa, 'empresa_obrigatorio', t.empresa_obrigatorio,
    'mostrar_mensagem', t.mostrar_mensagem, 'mensagem_obrigatorio', t.mensagem_obrigatorio
  ) ORDER BY t.criado_em DESC), '[]'::jsonb) INTO v_rows
  FROM public.agency_lead_form_token t
  WHERE t.company_id = p_company_id;

  RETURN jsonb_build_object('ok', true, 'tokens', v_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_lead_form_token_config_salvar(uuid, text, text, text, text, boolean, boolean, boolean, boolean, boolean, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_token_config_salvar(uuid, text, text, text, text, boolean, boolean, boolean, boolean, boolean, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_pm_lead_form_token_listar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_lead_form_token_listar(uuid) TO authenticated;

-- 4) Ajuda de campo (RD-95) para os campos novos do construtor da landing -----------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.leads.form_publico_titulo', 'Formulário público · Aparência', 'Título da página',
  'O título grande que o visitante vê no topo do formulário.',
  'Dá o tom da captação: fale com quem vai preencher, não é o nome interno do link.',
  'Vamos criar algo juntos?', 'Deixar o texto interno do link (ex.: "Campanha Instagram") como título para o cliente.',
  10, '/dashboard/pm/leads'),
 ('pm.leads.form_publico_subtitulo', 'Formulário público · Aparência', 'Texto de chamada',
  'A frase curta abaixo do título que explica o que acontece depois do envio.',
  'Reduz o medo de preencher: diz que é rápido e que você retorna.',
  'Preencha seus dados e retornamos em até 1 dia útil.', 'Escrever um texto longo: o visitante não lê.',
  11, '/dashboard/pm/leads'),
 ('pm.leads.form_publico_cor', 'Formulário público · Aparência', 'Cor de destaque',
  'A cor do botão e dos destaques, no formato #RRGGBB (ex.: #C8941A). Deixe vazio para usar o dourado padrão.',
  'Aproxima o formulário da marca da agência/cliente.',
  '#1F7A3D (verde) para uma marca verde.', 'Digitar o nome da cor ("dourado") em vez do código #RRGGBB.',
  12, '/dashboard/pm/leads'),
 ('pm.leads.form_publico_logo', 'Formulário público · Aparência', 'Logo (endereço da imagem)',
  'O endereço (URL) de uma imagem já publicada na web, começando com http:// ou https://.',
  'Mostra a marca no topo do formulário, dando confiança a quem preenche.',
  'https://site.com/logo.png', 'Colar o arquivo do computador: aqui vai só o endereço (link) da imagem.',
  13, '/dashboard/pm/leads'),
 ('pm.leads.form_publico_campos', 'Formulário público · Campos', 'Campos do formulário',
  'Marque quais campos aparecem (telefone, empresa, mensagem) e quais são obrigatórios. Nome sempre aparece e é obrigatório.',
  'Formulário curto converte mais: peça só o essencial para o seu atendimento.',
  'Mostrar telefone (obrigatório), ocultar empresa.', 'Tornar tudo obrigatório e afastar quem só queria deixar o contato.',
  14, '/dashboard/pm/leads')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
