-- PS EHS · Marca do prestador — req 6d721ebe (M18: Modelos próprios · marca do prestador)
--                               + req 6962197d (M21: Marca do prestador)
-- O prestador de EHS (clínica/empresa de SST) define a SUA marca uma vez: nome de exibição, logo, cor
-- da marca, responsável técnico (nome + registro) e rodapé legal. Essa marca é a fonte única usada pelos
-- MODELOS PRÓPRIOS de documento (laudos/ASO/relatórios) e pelo PORTAL do cliente (M21), em vez de cada
-- lugar inventar o seu cabeçalho.
-- Aditiva: cria 1 tabela (RLS por company_id, REVOKE anon/PUBLIC) + 2 RPCs SECURITY DEFINER + ajuda + tela.
-- RD-108: a diferença entre prestadores é CONFIGURAÇÃO por company_id, nunca código por empresa.
-- Code: desenvolvedor_5_g

-- 1) Tabela da marca do prestador (uma linha por empresa) -----------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_prestador_marca (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
  nome_exibicao       text,          -- nome do prestador como aparece no documento/portal
  logo_url            text,          -- URL do logo da marca
  cor_primaria        text,          -- cor da marca em hex (DADO aplicado ao PDF/portal, não token de UI)
  responsavel_tecnico text,          -- nome do responsável técnico (RT) que assina os laudos
  rt_registro         text,          -- registro do RT no conselho (ex.: CREA, CRM, CRMV)
  rodape_documento    text,          -- texto de rodapé legal dos documentos
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_por      uuid
);

COMMENT ON TABLE public.ehs_prestador_marca IS
  'Marca do prestador de EHS por empresa (nome, logo, cor, RT, rodapé). Fonte única dos modelos próprios de documento (M18) e do portal do cliente (M21).';
COMMENT ON COLUMN public.ehs_prestador_marca.cor_primaria IS
  'Cor da marca em hex (dado do cliente aplicado no cabeçalho do documento/portal). NÃO é token de tema da UI.';

ALTER TABLE public.ehs_prestador_marca ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_prestador_marca FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_prestador_marca TO authenticated;

-- Leitura só da própria empresa; escrita só pela RPC SECURITY DEFINER abaixo (nenhuma policy de escrita).
DROP POLICY IF EXISTS ehs_prestador_marca_sel ON public.ehs_prestador_marca;
CREATE POLICY ehs_prestador_marca_sel ON public.ehs_prestador_marca
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Ler a marca (com valores de partida vindos do cadastro da empresa) ---------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_prestador_marca_obter(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row  ehs_prestador_marca%ROWTYPE;
  v_nome text;
  v_logo text;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  SELECT * INTO v_row FROM ehs_prestador_marca WHERE company_id = p_company_id;
  SELECT razao_social, logo_url INTO v_nome, v_logo FROM companies WHERE id = p_company_id;

  RETURN jsonb_build_object(
    'ok', true,
    'configurada', v_row.id IS NOT NULL,
    'marca', jsonb_build_object(
      'nome_exibicao',       coalesce(v_row.nome_exibicao, v_nome),
      'logo_url',            coalesce(v_row.logo_url, v_logo),
      'cor_primaria',        v_row.cor_primaria,
      'responsavel_tecnico', v_row.responsavel_tecnico,
      'rt_registro',         v_row.rt_registro,
      'rodape_documento',    v_row.rodape_documento,
      'atualizado_em',       v_row.atualizado_em
    )
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_prestador_marca_obter(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_prestador_marca_obter(uuid) TO authenticated;

-- 3) Salvar a marca (upsert por empresa; valida empresa e usuário) --------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_prestador_marca_salvar(p_company_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_cor  text := nullif(btrim(p_payload->>'cor_primaria'), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Faça login para salvar a marca.');
  END IF;
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Selecione a empresa antes de salvar a marca.');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Você não tem acesso a esta empresa.');
  END IF;
  -- a cor é um dado aplicado em PDF/portal: aceita só hex (#RGB ou #RRGGBB)
  IF v_cor IS NOT NULL AND v_cor !~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'A cor da marca precisa estar no formato hexadecimal (ex.: #1F6B3B).');
  END IF;

  INSERT INTO ehs_prestador_marca AS m (
    company_id, nome_exibicao, logo_url, cor_primaria,
    responsavel_tecnico, rt_registro, rodape_documento, atualizado_em, atualizado_por
  ) VALUES (
    p_company_id,
    nullif(btrim(p_payload->>'nome_exibicao'), ''),
    nullif(btrim(p_payload->>'logo_url'), ''),
    v_cor,
    nullif(btrim(p_payload->>'responsavel_tecnico'), ''),
    nullif(btrim(p_payload->>'rt_registro'), ''),
    nullif(btrim(p_payload->>'rodape_documento'), ''),
    now(), v_uid
  )
  ON CONFLICT (company_id) DO UPDATE SET
    nome_exibicao       = excluded.nome_exibicao,
    logo_url            = excluded.logo_url,
    cor_primaria        = excluded.cor_primaria,
    responsavel_tecnico = excluded.responsavel_tecnico,
    rt_registro         = excluded.rt_registro,
    rodape_documento    = excluded.rodape_documento,
    atualizado_em       = now(),
    atualizado_por      = v_uid;

  RETURN fn_ehs_prestador_marca_obter(p_company_id);
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_prestador_marca_salvar(uuid, jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_prestador_marca_salvar(uuid, jsonb) TO authenticated;

-- 4) "?" (RD-95) de cada campo/ação da tela -------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('ehs.marca.painel', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Marca do prestador',
  'A identidade do seu negócio de SST — usada no cabeçalho dos documentos que você emite e no portal do cliente.',
  'Definir a marca uma única vez para que todo laudo, ASO e relatório saia com a sua cara, sem reconfigurar em cada lugar.',
  'Clínica Demo Saúde Ocupacional, logo verde, RT Dra. Ana (CRM 12345).', 'Deixar cada documento com um cabeçalho diferente.', 'compliance', 1, 'publicado'),
 ('ehs.marca.nome_exibicao', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Nome de exibição',
  'O nome do prestador como deve aparecer nos documentos e no portal (pode ser diferente da razão social).',
  'Mostrar ao cliente o nome comercial, não o nome interno do cadastro.',
  'Demo Saúde Ocupacional.', 'Repetir a razão social inteira quando o cliente conhece o nome fantasia.', 'compliance', 2, 'publicado'),
 ('ehs.marca.logo_url', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Logo',
  'O endereço (URL) da imagem do seu logo. Se ficar em branco, usamos o logo do cadastro da empresa.',
  'Carimbar o logo no topo dos documentos e no portal do cliente.',
  'https://.../logo-clinica.png', 'Colar o texto do nome no lugar do endereço da imagem.', 'compliance', 3, 'publicado'),
 ('ehs.marca.cor_primaria', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Cor da marca',
  'A cor principal da sua marca, em hexadecimal (ex.: #1F6B3B). É aplicada no cabeçalho dos documentos e no portal.',
  'Dar identidade visual aos documentos e ao portal, na cor do seu negócio.',
  '#1F6B3B (verde).', 'Digitar o nome da cor ("verde") em vez do código hexadecimal.', 'compliance', 4, 'publicado'),
 ('ehs.marca.responsavel_tecnico', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Responsável técnico',
  'O nome do profissional responsável técnico que assina os laudos e documentos.',
  'Identificar quem responde tecnicamente pelos documentos emitidos.',
  'Dra. Ana Médica do Trabalho.', 'Deixar em branco em laudo que exige responsável técnico.', 'compliance', 5, 'publicado'),
 ('ehs.marca.rt_registro', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Registro do responsável',
  'O número de registro do responsável técnico no conselho de classe (CRM, CREA, CRMV…).',
  'Comprovar a habilitação de quem assina, exigida pela fiscalização.',
  'CRM/SP 123456.', 'Informar o CPF no lugar do registro no conselho.', 'compliance', 6, 'publicado'),
 ('ehs.marca.rodape_documento', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Rodapé do documento',
  'O texto fixo que aparece no rodapé dos documentos (endereço, contato, aviso legal).',
  'Padronizar o rodapé de todo documento emitido, com os dados de contato e o aviso legal.',
  'Rua Demo, 100 — contato@demo.com — documento emitido pelo sistema PS.', 'Usar o rodapé para informação que muda a cada documento.', 'compliance', 7, 'publicado'),
 ('ehs.marca.salvar', '/dashboard/ehs/marca-prestador', 'Marca do prestador', 'Salvar marca',
  'Guarda as informações da marca para esta empresa.',
  'Aplicar a marca a partir de agora nos documentos e no portal do cliente.',
  'Clicar em Salvar após ajustar a cor.', 'Sair da tela sem salvar e achar que a marca foi aplicada.', 'compliance', 8, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 5) catálogo de telas (a tela existe em system_screens) ------------------------------------------
INSERT INTO public.system_screens (id, rota, area, titulo, descricao_funcional, estado_real, prioridade_monitoramento, auditavel_robo)
VALUES (
  'dashboard.ehs_marca_prestador', '/dashboard/ehs/marca-prestador', 'ehs',
  'Marca do prestador',
  'M18/M21: o prestador de EHS define a sua marca (nome de exibição, logo, cor, responsável técnico e rodapé) uma única vez, com prévia de como fica no cabeçalho do documento. Fonte única dos modelos próprios de documento e do portal do cliente.',
  'parcial', 'media', true
)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, area = EXCLUDED.area, titulo = EXCLUDED.titulo,
  descricao_funcional = EXCLUDED.descricao_funcional, atualizado_em = now();
