-- P&M · chamado #14613 (agência piloto) — "Modelos salvos" no Novo job: 4 modelos PADRÃO de job + os da empresa.
-- 1) pm_modelo_pronto (catálogo do sistema, sem company_id) passa a aceitar o tipo 'job' e ganha a chave única
--    (tipo, nome) para o seed idempotente com ON CONFLICT.
-- 2) Seed dos 4 modelos padrão: Externa — captação de foto e vídeo · Edição de vídeo · Edição de fotos · Post de rede
--    social. Conteúdo de PARTIDA (peça + roteiro do briefing); a agência completa ao usar. Sem dado de cliente (RD-100).
-- 3) agency_job_modelo: modelos "Da minha empresa" (o job atual salvo como modelo), por empresa, com RLS.
-- 4) fn_pm_job_modelos_listar → {padrao:[…], empresa:[…]}; fn_pm_job_modelo_salvar / fn_pm_job_modelo_excluir.
-- Aditiva e idempotente; nenhum dado de cliente é alterado.

-- 1) catálogo aceita 'job' + chave única para o seed
ALTER TABLE public.pm_modelo_pronto DROP CONSTRAINT IF EXISTS pm_modelo_pronto_tipo_check;
ALTER TABLE public.pm_modelo_pronto ADD CONSTRAINT pm_modelo_pronto_tipo_check
  CHECK (tipo IN ('contrato', 'proposta', 'escopo', 'orcamento', 'job'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_pm_modelo_pronto_tipo_nome ON public.pm_modelo_pronto (tipo, nome);

-- a listagem do catálogo aceita o tipo novo (mesma assinatura, mesma regra)
CREATE OR REPLACE FUNCTION public.fn_pm_modelo_pronto_listar(p_tipo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_modelos jsonb;
BEGIN
  IF p_tipo IS NOT NULL AND p_tipo NOT IN ('contrato', 'proposta', 'escopo', 'orcamento', 'job') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de modelo inválido.');
  END IF;
  SELECT COALESCE(jsonb_agg(m ORDER BY m.tipo, m.ordem, m.nome), '[]'::jsonb) INTO v_modelos
  FROM (
    SELECT id, tipo, nome, descricao, conteudo, tags, ordem
    FROM public.pm_modelo_pronto
    WHERE ativo AND (p_tipo IS NULL OR tipo = p_tipo)
  ) m;
  RETURN jsonb_build_object('ok', true, 'modelos', v_modelos);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pm_modelo_pronto_listar(text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_modelo_pronto_listar(text) TO authenticated, service_role;

-- 2) seed dos 4 modelos padrão de job (idempotente: ON CONFLICT pela chave tipo+nome)
INSERT INTO public.pm_modelo_pronto (tipo, nome, descricao, conteudo, tags, ordem)
VALUES
 ('job', 'Externa — captação de foto e vídeo',
  'Saída da equipe de audiovisual para captar fotos e vídeos no cliente.',
  jsonb_build_object('tipo', 'video', 'titulo', 'Externa — captação de foto e vídeo', 'descricao',
    E'**Objetivo da captação:** \n**Local e endereço:** \n**Data e horário:** \n**Contato no local:** \n**O que captar (fotos):** \n**O que captar (vídeos / reels):** \n**Pessoas e produtos que aparecem:** \n**Formato e orientação (vertical/horizontal):** \n**Equipamentos:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'externa'], 10),
 ('job', 'Edição de vídeo',
  'Edição de vídeo ou reels a partir do material captado.',
  jsonb_build_object('tipo', 'video', 'titulo', 'Edição de vídeo', 'descricao',
    E'**Onde está o material bruto:** \n**Duração final:** \n**Formato (reels/feed/stories/YouTube):** \n**Roteiro ou sequência das cenas:** \n**Textos e legendas na tela:** \n**Trilha sonora:** \n**Logo, vinheta e assinatura:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'edicao'], 20),
 ('job', 'Edição de fotos',
  'Seleção e tratamento das fotos captadas.',
  jsonb_build_object('tipo', 'outro', 'titulo', 'Edição de fotos', 'descricao',
    E'**Onde estão as fotos:** \n**Quantidade de fotos tratadas:** \n**Estilo do tratamento (cor, luz, recorte):** \n**Formatos de entrega:** \n**Uso das fotos (feed, site, impresso):** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'fotos'], 30),
 ('job', 'Post de rede social',
  'Post para rede social: arte, texto da imagem e legenda.',
  jsonb_build_object('tipo', 'post_rede_social', 'titulo', 'Post de rede social', 'descricao',
    E'**Rede(s) e formato (feed/carrossel/stories):** \n**Data de publicação:** \n**Objetivo do post:** \n**Texto da imagem:** \n**Legenda:** \n**Hashtags:** \n**Imagens/fotos a usar:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'social'], 40)
ON CONFLICT (tipo, nome) DO UPDATE
  SET descricao = EXCLUDED.descricao, conteudo = EXCLUDED.conteudo, tags = EXCLUDED.tags, ordem = EXCLUDED.ordem, ativo = true;

-- 3) modelos de job da EMPRESA
CREATE TABLE IF NOT EXISTS public.agency_job_modelo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  nome          text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 120),
  conteudo      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { tipo, titulo, descricao }
  ativo         boolean NOT NULL DEFAULT true,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em   timestamptz,
  excluido_por  uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_agency_job_modelo_nome ON public.agency_job_modelo (company_id, lower(btrim(nome))) WHERE excluido_em IS NULL;
ALTER TABLE public.agency_job_modelo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agency_job_modelo FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.agency_job_modelo TO authenticated;
DROP POLICY IF EXISTS agency_job_modelo_sel ON public.agency_job_modelo;
CREATE POLICY agency_job_modelo_sel ON public.agency_job_modelo FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
-- (sem policy de escrita: grava só por fn_pm_job_modelo_salvar / fn_pm_job_modelo_excluir)

-- 4) listar (padrão do sistema + da empresa) numa chamada
CREATE OR REPLACE FUNCTION public.fn_pm_job_modelos_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN jsonb_build_object('ok', true,
    'padrao', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'descricao', m.descricao, 'conteudo', m.conteudo) ORDER BY m.ordem, m.nome)
                          FROM public.pm_modelo_pronto m WHERE m.ativo AND m.tipo = 'job'), '[]'::jsonb),
    'empresa', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'conteudo', e.conteudo, 'criado_em', e.criado_em) ORDER BY e.nome)
                           FROM public.agency_job_modelo e WHERE e.company_id = p_company_id AND e.ativo AND e.excluido_em IS NULL), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_modelos_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_modelos_listar(uuid) TO authenticated, service_role;

-- salvar o job do formulário como modelo da empresa (nome repetido na empresa → atualiza o conteúdo)
CREATE OR REPLACE FUNCTION public.fn_pm_job_modelo_salvar(p_company_id uuid, p_nome text, p_conteudo jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE v_nome text := left(btrim(COALESCE(p_nome, '')), 120); v_id uuid; v_cont jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF length(v_nome) < 2 THEN RETURN jsonb_build_object('ok', false, 'erro', 'nome_curto', 'mensagem', 'Dê um nome ao modelo (ex.: "Post carrossel do cliente X").'); END IF;
  IF p_conteudo IS NULL OR jsonb_typeof(p_conteudo) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'erro', 'conteudo_invalido', 'mensagem', 'Preencha o job antes de salvar como modelo.'); END IF;
  -- só o que um modelo carrega (sem cliente, prazo nem responsável)
  v_cont := jsonb_strip_nulls(jsonb_build_object(
    'tipo', NULLIF(btrim(COALESCE(p_conteudo->>'tipo', '')), ''),
    'titulo', NULLIF(left(btrim(COALESCE(p_conteudo->>'titulo', '')), 300), ''),
    'descricao', NULLIF(left(COALESCE(p_conteudo->>'descricao', ''), 20000), '')));
  IF v_cont = '{}'::jsonb THEN RETURN jsonb_build_object('ok', false, 'erro', 'conteudo_vazio', 'mensagem', 'O modelo ficaria vazio: escolha a peça ou escreva o briefing antes de salvar.'); END IF;
  SELECT id INTO v_id FROM agency_job_modelo WHERE company_id = p_company_id AND lower(btrim(nome)) = lower(v_nome) AND excluido_em IS NULL;
  IF v_id IS NULL THEN
    INSERT INTO agency_job_modelo (company_id, nome, conteudo, criado_por) VALUES (p_company_id, v_nome, v_cont, auth.uid()) RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'acao', 'criado');
  END IF;
  UPDATE agency_job_modelo SET conteudo = v_cont, ativo = true, atualizado_em = now() WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'acao', 'alterado');
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_modelo_salvar(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_modelo_salvar(uuid, text, jsonb) TO authenticated, service_role;

-- excluir um modelo da empresa (vai para a lixeira: excluido_em; o padrão do sistema não se exclui)
CREATE OR REPLACE FUNCTION public.fn_pm_job_modelo_excluir(p_modelo_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE v_comp uuid;
BEGIN
  SELECT company_id INTO v_comp FROM agency_job_modelo WHERE id = p_modelo_id AND excluido_em IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'modelo_nao_encontrado', 'mensagem', 'Este modelo não existe mais. Os modelos padrão do sistema não podem ser excluídos.'); END IF;
  PERFORM public.fn__guarda_empresa(v_comp);
  UPDATE agency_job_modelo SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_modelo_id;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.fn_pm_job_modelo_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_modelo_excluir(uuid) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95)
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.job.modelos', 'Produção', 'Modelos salvos',
  'Toque num modelo para começar o job com a peça e o roteiro do briefing já preenchidos. Depois é só completar.',
  '"Padrão do sistema" traz os 4 modelos de toda agência (externa de foto e vídeo, edição de vídeo, edição de fotos e post de rede social); "Da minha empresa" traz os que a sua equipe salvou.',
  'Post de rede social: já vem com Rede e formato, Data de publicação, Texto da imagem, Legenda e Hashtags no briefing.',
  'Aplicar o modelo depois de escrever o briefing: o modelo não apaga o que você já escreveu — ele só preenche o que está vazio.', 2, '/dashboard/producao'),
 ('pm.job.modelo_salvar', 'Produção', 'Salvar como modelo da empresa',
  'Dê um nome e salve: a peça, o título e o briefing deste job viram um modelo da sua empresa.',
  'Para o próximo job igual começar pronto. Não guarda cliente, prazo nem responsável.',
  '"Carrossel institucional" com o roteiro de 5 cards que a equipe sempre usa.',
  'Salvar com o nome de um modelo que já existe: o conteúdo dele é atualizado.', 3, '/dashboard/producao')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, rota = EXCLUDED.rota;
