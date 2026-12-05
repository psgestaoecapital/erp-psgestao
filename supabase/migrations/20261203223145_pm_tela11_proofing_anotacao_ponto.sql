-- P&M · tela 11 (Aprovação Cliente) · proofing — req 7d2ff506 / ce752535 [doc V32 · PM-N · I3]
-- "Proofing: anotação no PONTO da arte/vídeo, comparação v1 × v2 e trava após aprovar."
--
-- Esta fatia é a FUNDAÇÃO de dados do proofing (gravação + leitura). O que já existe e NÃO é duplicado aqui:
--   • agency_job_peca_final  → acervo de peças FINAIS aprovadas (versões v1, v2…), já com RPCs próprias;
--   • agency_anotacoes       → comentário SOLTO do job (sem âncora, sem versão) — não serve para proofing no ponto.
-- O que faltava (status_baseline = ausente): anotação ANCORADA a um PONTO da peça (x,y na arte / timecode no vídeo),
-- amarrada à RODADA (versão sob revisão) para permitir o comparativo v1 × v2, e a TRAVA após o cliente aprovar.
--
-- Fronteira: nada de financeiro aqui. Aditiva e idempotente. RLS por company_id, nada para anônimo; gravação só
-- pelas RPCs SECURITY DEFINER que validam a empresa (fn_agency_assert) e o job recebido. A tela (overlay de pontos na
-- arte, player com marcas no vídeo e o v1 × v2 lado a lado) e a anotação do CLIENTE pelo link vêm nas fatias seguintes.

-- ── 1) tabela ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_peca_anotacao (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES public.companies(id)   ON DELETE CASCADE,
  job_id          uuid NOT NULL REFERENCES public.agency_jobs(id) ON DELETE CASCADE,
  rodada          integer NOT NULL DEFAULT 1,        -- versão sob revisão (v1, v2…): base do comparativo v1 × v2
  tipo            text    NOT NULL,                  -- 'arte' | 'video'
  pos_x           numeric,                           -- ponto na ARTE: fração 0..1 da largura
  pos_y           numeric,                           -- ponto na ARTE: fração 0..1 da altura
  tempo_segundos  numeric,                           -- ponto no VÍDEO: timecode em segundos (o x/y marca o quadro)
  texto           text    NOT NULL,                  -- o comentário no ponto
  autor_tipo      text    NOT NULL DEFAULT 'interno',-- 'interno' (equipe) | 'cliente' (pelo link de aprovação)
  autor_nome      text,                              -- nome livre (quando o cliente anota pelo link, sem login)
  resolvida       boolean NOT NULL DEFAULT false,
  resolvida_em    timestamptz,
  resolvida_por   uuid,
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid,
  CONSTRAINT agency_peca_anotacao_tipo_chk       CHECK (tipo IN ('arte','video')),
  CONSTRAINT agency_peca_anotacao_autor_chk      CHECK (autor_tipo IN ('interno','cliente')),
  CONSTRAINT agency_peca_anotacao_rodada_chk     CHECK (rodada >= 1),
  CONSTRAINT agency_peca_anotacao_texto_chk      CHECK (length(btrim(texto)) > 0),
  -- âncora válida: arte EXIGE ponto x/y (sem tempo); vídeo EXIGE timecode (x/y opcional p/ marcar o quadro).
  -- IS NOT NULL explícito para a âncora inválida dar FALSE (um CHECK passa quando o resultado é NULL — não basta o
  -- comparador numérico sozinho, que vira NULL com coluna nula).
  CONSTRAINT agency_peca_anotacao_ancora_chk CHECK (
    (tipo = 'arte'
       AND pos_x IS NOT NULL AND pos_y IS NOT NULL
       AND pos_x >= 0 AND pos_x <= 1 AND pos_y >= 0 AND pos_y <= 1
       AND tempo_segundos IS NULL)
    OR
    (tipo = 'video'
       AND tempo_segundos IS NOT NULL AND tempo_segundos >= 0
       AND (pos_x IS NULL OR (pos_x >= 0 AND pos_x <= 1))
       AND (pos_y IS NULL OR (pos_y >= 0 AND pos_y <= 1)))
  )
);
COMMENT ON TABLE public.agency_peca_anotacao IS
  'P&M · tela 11 · proofing: anotação ancorada a um ponto da peça (x,y na arte / timecode no vídeo), por rodada (versão), para o comparativo v1 × v2 e o fluxo de revisão. Gravação só pelas RPCs fn_agency_peca_anotacao_*.';
CREATE INDEX IF NOT EXISTS agency_peca_anotacao_company_idx ON public.agency_peca_anotacao (company_id);
CREATE INDEX IF NOT EXISTS agency_peca_anotacao_job_idx     ON public.agency_peca_anotacao (job_id, rodada);

-- ── 2) RLS: por empresa, nada para anônimo ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.agency_peca_anotacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_peca_anotacao FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS agency_peca_anotacao_ler ON public.agency_peca_anotacao;
CREATE POLICY agency_peca_anotacao_ler ON public.agency_peca_anotacao FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
-- leitura direta pelo app (RLS acima); gravação só pela RPC SECURITY DEFINER (sem INSERT/UPDATE/DELETE a authenticated)
GRANT SELECT ON public.agency_peca_anotacao TO authenticated;
GRANT ALL    ON public.agency_peca_anotacao TO service_role;

-- ── 3) adicionar anotação num ponto (equipe) ────────────────────────────────────────────────────────────────────
-- TRAVA APÓS APROVAR: se o cliente já aprovou o job (agency_jobs.aprovado_em_cliente), o proofing não aceita mais
-- anotação — o que foi aprovado não muda mais.
CREATE OR REPLACE FUNCTION public.fn_agency_peca_anotacao_add(
  p_job_id         uuid,
  p_rodada         integer,
  p_tipo           text,
  p_pos_x          numeric,
  p_pos_y          numeric,
  p_tempo_segundos numeric,
  p_texto          text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company   uuid;
  v_aprovado  timestamptz;
  v_rodada    integer;
  v_id        uuid;
BEGIN
  SELECT company_id, aprovado_em_cliente
    INTO v_company, v_aprovado
    FROM public.agency_jobs
   WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Job não encontrado.');
  END IF;
  PERFORM public.fn_agency_assert(v_company);

  IF v_aprovado IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'Este job já foi aprovado pelo cliente; o proofing está travado e não aceita novas anotações.');
  END IF;

  IF COALESCE(p_tipo, '') NOT IN ('arte', 'video') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de peça inválido (use "arte" ou "video").');
  END IF;
  IF length(btrim(COALESCE(p_texto, ''))) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Escreva a anotação antes de fixar o ponto.');
  END IF;

  IF p_tipo = 'arte' THEN
    IF p_pos_x IS NULL OR p_pos_y IS NULL OR p_pos_x < 0 OR p_pos_x > 1 OR p_pos_y < 0 OR p_pos_y > 1 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Marque um ponto na arte (clique sobre a peça) antes de salvar.');
    END IF;
  ELSE -- video
    IF p_tempo_segundos IS NULL OR p_tempo_segundos < 0 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Marque o momento do vídeo (o tempo em segundos) antes de salvar.');
    END IF;
  END IF;

  v_rodada := GREATEST(1, COALESCE(p_rodada, 1));

  INSERT INTO public.agency_peca_anotacao
    (company_id, job_id, rodada, tipo, pos_x, pos_y, tempo_segundos, texto, autor_tipo, criado_por)
  VALUES
    (v_company, p_job_id, v_rodada, p_tipo,
     p_pos_x,
     p_pos_y,
     CASE WHEN p_tipo = 'video' THEN p_tempo_segundos ELSE NULL END,
     btrim(p_texto), 'interno', auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'job_id', p_job_id, 'rodada', v_rodada);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_peca_anotacao_add(uuid, integer, text, numeric, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_anotacao_add(uuid, integer, text, numeric, numeric, numeric, text) TO authenticated, service_role;

-- ── 4) marcar/desmarcar como resolvida ──────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_peca_anotacao_resolver(
  p_id        uuid,
  p_resolvida boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company
    FROM public.agency_peca_anotacao WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Anotação não encontrada.');
  END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_peca_anotacao
     SET resolvida    = COALESCE(p_resolvida, true),
         resolvida_em = CASE WHEN COALESCE(p_resolvida, true) THEN now() ELSE NULL END,
         resolvida_por= CASE WHEN COALESCE(p_resolvida, true) THEN auth.uid() ELSE NULL END
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'resolvida', COALESCE(p_resolvida, true));
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_peca_anotacao_resolver(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_anotacao_resolver(uuid, boolean) TO authenticated, service_role;

-- ── 5) listar as anotações de um job (todas, ou de uma rodada) — base do v1 × v2 ────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_peca_anotacao_listar(
  p_job_id uuid,
  p_rodada integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_itens jsonb;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Job não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este job.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'rodada', rodada, 'tipo', tipo,
           'pos_x', pos_x, 'pos_y', pos_y, 'tempo_segundos', tempo_segundos,
           'texto', texto, 'autor_tipo', autor_tipo, 'autor_nome', COALESCE(autor_nome, ''),
           'resolvida', resolvida, 'criado_em', criado_em
         ) ORDER BY rodada, criado_em), '[]'::jsonb)
    INTO v_itens
    FROM public.agency_peca_anotacao
   WHERE job_id = p_job_id
     AND excluido_em IS NULL
     AND (p_rodada IS NULL OR rodada = p_rodada);

  RETURN jsonb_build_object('ok', true, 'job_id', p_job_id, 'anotacoes', v_itens);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_peca_anotacao_listar(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_anotacao_listar(uuid, integer) TO authenticated, service_role;

-- ── 6) ajuda "?" dos campos novos (RD-95) ───────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.proofing.anotacao_texto', '/dashboard/pm/aprovacao', 'Proofing', 'Anotação no ponto',
   'Escreva o que deve mudar exatamente naquele ponto da peça.',
   'Deixa o pedido de ajuste preso ao lugar certo da arte ou ao momento do vídeo — sem "ajusta ali em cima".',
   'Deixar o logo 10% maior.',
   'Comentário genérico sem marcar o ponto: a equipe não sabe onde é.',
   'pm', 60, 1, 'publicado'),
  ('pm.proofing.ponto', '/dashboard/pm/aprovacao', 'Proofing', 'Ponto na arte',
   'Clique sobre a peça no lugar exato do ajuste; o ponto fica marcado ali.',
   'Ancora a anotação na posição da arte (guardada como fração da largura e da altura, independente do tamanho da tela).',
   'Canto superior direito do post.',
   'Tentar salvar sem clicar na peça: a anotação de arte precisa de um ponto.',
   'pm', 61, 1, 'publicado'),
  ('pm.proofing.tempo', '/dashboard/pm/aprovacao', 'Proofing', 'Momento no vídeo',
   'Pause no quadro do ajuste; o momento (tempo em segundos) é marcado para a anotação.',
   'Ancora a anotação no instante certo do vídeo, para a equipe achar o quadro sem procurar.',
   '00:12 (segundo 12).',
   'Anotar o vídeo sem marcar o momento: fica sem referência de tempo.',
   'pm', 62, 1, 'publicado'),
  ('pm.proofing.rodada', '/dashboard/pm/aprovacao', 'Proofing', 'Versão (rodada)',
   'A versão sob revisão (v1, v2…). Normalmente é preenchida sozinha pela rodada atual do job.',
   'Separa as anotações por versão e permite comparar v1 × v2 lado a lado.',
   'v2 (segunda rodada de ajustes).',
   'Misturar anotações de versões diferentes na mesma rodada.',
   'pm', 63, 1, 'publicado'),
  ('pm.proofing.resolvida', '/dashboard/pm/aprovacao', 'Proofing', 'Resolvida',
   'Marque quando o ajuste daquele ponto já foi feito.',
   'Mostra o que já foi tratado e o que ainda falta antes de reenviar a peça ao cliente.',
   'Ajuste do logo: feito → resolvida.',
   'Dar a peça por pronta com anotações ainda em aberto.',
   'pm', 64, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- ── 7) PROVA RD-38 na DEMO P&M — anotações no job que já tem v1 e v2 de peça final ──────────────────────────────
-- Empresa de demonstração fixa da P&M (b0700000-…-002) e o job "Bom dia com café coado". Idempotente (NOT EXISTS pelo
-- texto). Nunca toca empresa de cliente real.
INSERT INTO public.agency_peca_anotacao (company_id, job_id, rodada, tipo, pos_x, pos_y, tempo_segundos, texto, autor_tipo, autor_nome)
SELECT j.company_id, j.id, s.rodada, s.tipo, s.pos_x, s.pos_y, s.tempo_segundos, s.texto, s.autor_tipo, s.autor_nome
FROM public.agency_jobs j
JOIN public.companies c ON c.id = j.company_id AND c.is_demo = true
CROSS JOIN (VALUES
    (1, 'arte',  0.82::numeric, 0.15::numeric, NULL::numeric, 'Deixar o logo um pouco maior no canto.',        'cliente', 'Cliente (demo)'),
    (1, 'arte',  0.30::numeric, 0.70::numeric, NULL::numeric, 'Trocar a cor da legenda para o verde da marca.', 'interno', NULL),
    (2, 'arte',  0.30::numeric, 0.70::numeric, NULL::numeric, 'Cor da legenda ajustada nesta v2.',               'interno', NULL)
  ) AS s(rodada, tipo, pos_x, pos_y, tempo_segundos, texto, autor_tipo, autor_nome)
WHERE j.id = '8d0fe1cd-1bee-4de8-9546-f3a049ad7bb4'
  AND j.company_id = 'b0700000-0000-4000-a000-000000000002'
  AND NOT EXISTS (
    SELECT 1 FROM public.agency_peca_anotacao a
     WHERE a.job_id = j.id AND a.rodada = s.rodada AND a.texto = s.texto
  );
