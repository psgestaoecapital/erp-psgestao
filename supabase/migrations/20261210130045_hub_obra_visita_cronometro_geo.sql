-- Tela 321 · Diário de obra / Visitas técnicas (req ab86a094 · Hub de Projetos)
-- Fatia BANCO do cronômetro da visita (iniciar/pausar/encerrar) + localização com
-- consentimento LGPD do próprio titular. A UI e a RPC de gravação (SECURITY DEFINER)
-- vêm em fatias seguintes; esta só prepara a estrutura.
--
-- ADITIVA PURA e IDEMPOTENTE: apenas ADD COLUMN IF NOT EXISTS; defaults constantes
-- (sem reescrita de tabela, sem backfill de dado de cliente). A tabela
-- public.projetos_obra_visita já tem RLS por company_id (policy projetos_obra_visita_ler)
-- e NÃO concede nada a anon — nenhuma policy/grant é alterada aqui.

ALTER TABLE public.projetos_obra_visita
  ADD COLUMN IF NOT EXISTS inicio_em             timestamptz,
  ADD COLUMN IF NOT EXISTS fim_em                timestamptz,
  ADD COLUMN IF NOT EXISTS pausas                jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS duracao_minutos       integer,
  ADD COLUMN IF NOT EXISTS geo_lat               numeric(9,6),
  ADD COLUMN IF NOT EXISTS geo_lng               numeric(9,6),
  ADD COLUMN IF NOT EXISTS geo_precisao_m        numeric,
  ADD COLUMN IF NOT EXISTS geo_consentimento_em  timestamptz;

COMMENT ON COLUMN public.projetos_obra_visita.inicio_em            IS 'Início do cronômetro da visita (quando o responsável começou em campo).';
COMMENT ON COLUMN public.projetos_obra_visita.fim_em               IS 'Fim do cronômetro da visita (quando encerrou em campo).';
COMMENT ON COLUMN public.projetos_obra_visita.pausas               IS 'Lista de pausas do cronômetro: [{"inicio":"...","fim":"..."}]; o tempo pausado não conta na duração.';
COMMENT ON COLUMN public.projetos_obra_visita.duracao_minutos      IS 'Duração efetiva da visita em minutos (fim - início - pausas); gravada pela RPC na fatia seguinte.';
COMMENT ON COLUMN public.projetos_obra_visita.geo_lat              IS 'Latitude registrada no início da visita — SÓ com consentimento do titular (LGPD).';
COMMENT ON COLUMN public.projetos_obra_visita.geo_lng              IS 'Longitude registrada no início da visita — SÓ com consentimento do titular (LGPD).';
COMMENT ON COLUMN public.projetos_obra_visita.geo_precisao_m       IS 'Precisão da localização em metros, informada pelo dispositivo.';
COMMENT ON COLUMN public.projetos_obra_visita.geo_consentimento_em IS 'Momento em que o próprio titular consentiu em registrar a localização (LGPD); sem isto, geo_lat/geo_lng ficam nulos.';

-- Ajuda de campo (RD-95) dos campos novos da tela 321 · Visitas técnicas.
-- Idempotente por chave (UNIQUE). A UI que exibe o "?" entra na fatia de tela.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('projetos.obra_visita.cronometro', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Cronômetro da visita',
   'Toque em Iniciar ao chegar na obra, Pausar se precisar interromper e Encerrar ao sair.',
   'Mede o tempo real da visita técnica — a duração entra no registro e no relatório ao cliente, sem você anotar à mão.',
   'Iniciar 09:10 · Pausar 09:40–09:55 · Encerrar 10:30 → 65 min',
   'Esquecer de encerrar: a visita fica com o cronômetro aberto e a duração não fecha.',
   'hub_projetos', 31, 1, 'publicado'),
  ('projetos.obra_visita.duracao', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Duração da visita',
   'Preenche sozinho pelo cronômetro (início até o fim, descontando as pausas). Não precisa digitar.',
   'Mostra quanto tempo a visita durou de fato, para o histórico técnico e o relatório.',
   '65 min',
   'Digitar um valor diferente do cronômetro: a duração vem do tempo medido.',
   'hub_projetos', 32, 1, 'publicado'),
  ('projetos.obra_visita.localizacao', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Localização da visita',
   'Autorize o uso da sua localização para registrar onde a visita começou. É opcional e só grava com a sua autorização.',
   'Comprova que a visita aconteceu no local da obra. Sem autorização, a visita é salva normalmente, só sem o ponto no mapa.',
   '-23.5614, -46.6565 (±12 m)',
   'Negar a localização e esperar o ponto no mapa: sem autorização nada de localização é guardado (LGPD).',
   'hub_projetos', 33, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- RPC de gravação da visita (CREATE OR REPLACE da função SECURITY DEFINER existente):
-- passa a gravar o cronômetro (inicio/fim/pausas → duração calculada no servidor) e a
-- localização SÓ quando o próprio titular consente (LGPD). Mantém todas as validações
-- anteriores (empresa vem da obra via fn__guarda_empresa, data não futura, responsável
-- obrigatório, objetivo/observação, limite e pasta das fotos). Aditivo: nenhum campo antigo
-- muda de comportamento; os novos são opcionais (visita sem cronômetro continua válida).
CREATE OR REPLACE FUNCTION public.fn_obra_visita_salvar(p_obra_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_id      uuid := NULLIF(p_dados->>'id','')::uuid;
  v_data    date := (p_dados->>'data')::date;
  v_resp    text := NULLIF(btrim(p_dados->>'responsavel'),'');
  v_part    text := NULLIF(btrim(p_dados->>'participantes'),'');
  v_obj     text := NULLIF(btrim(p_dados->>'objetivo'),'');
  v_obs     text := NULLIF(btrim(p_dados->>'observacoes'),'');
  v_prox    text := NULLIF(btrim(p_dados->>'proximos_passos'),'');
  v_fotos   text[] := COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_dados->'fotos','[]'::jsonb)) x), '{}'::text[]);
  -- cronômetro
  v_inicio  timestamptz := NULLIF(p_dados->>'inicio_em','')::timestamptz;
  v_fim     timestamptz := NULLIF(p_dados->>'fim_em','')::timestamptz;
  v_pausas  jsonb       := COALESCE(p_dados->'pausas','[]'::jsonb);
  v_pausado interval    := '0'::interval;
  v_dur     integer;
  -- localização (LGPD: só com consentimento do titular)
  v_geo_consent boolean := COALESCE((p_dados->>'geo_consentimento')::boolean, false);
  v_lat     numeric := NULLIF(p_dados->>'geo_lat','')::numeric;
  v_lng     numeric := NULLIF(p_dados->>'geo_lng','')::numeric;
  v_prec    numeric := NULLIF(p_dados->>'geo_precisao_m','')::numeric;
  v_geo_em  timestamptz;
BEGIN
  -- empresa vem SEMPRE da obra, nunca do cliente
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Obra não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  IF v_data IS NULL THEN RAISE EXCEPTION 'Informe a data da visita'; END IF;
  IF v_data > current_date THEN RAISE EXCEPTION 'A visita é de um dia que já aconteceu — a data não pode ser futura'; END IF;
  IF v_resp IS NULL THEN RAISE EXCEPTION 'Informe quem fez a visita (responsável)'; END IF;
  IF v_obs IS NULL AND v_obj IS NULL THEN RAISE EXCEPTION 'Conte o objetivo ou o que foi observado na visita'; END IF;
  IF cardinality(v_fotos) > 10 THEN RAISE EXCEPTION 'No máximo 10 fotos por visita'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_fotos) f WHERE f NOT LIKE v_company::text || '/visita/' || p_obra_id::text || '/%') THEN
    RAISE EXCEPTION 'Foto fora da pasta desta obra';
  END IF;

  -- cronômetro: fim não pode ser antes do início; duração = (fim - início) - pausas, em minutos
  IF v_inicio IS NOT NULL AND v_fim IS NOT NULL THEN
    IF v_fim < v_inicio THEN RAISE EXCEPTION 'O fim da visita não pode ser antes do início'; END IF;
    IF jsonb_typeof(v_pausas) <> 'array' THEN v_pausas := '[]'::jsonb; END IF;
    SELECT COALESCE(sum((NULLIF(e->>'fim','')::timestamptz) - (NULLIF(e->>'inicio','')::timestamptz)), '0'::interval)
      INTO v_pausado
      FROM jsonb_array_elements(v_pausas) e
     WHERE NULLIF(e->>'inicio','') IS NOT NULL AND NULLIF(e->>'fim','') IS NOT NULL;
    v_dur := GREATEST(0, round(extract(epoch FROM ((v_fim - v_inicio) - v_pausado)) / 60.0))::int;
  ELSE
    IF jsonb_typeof(v_pausas) <> 'array' THEN v_pausas := '[]'::jsonb; END IF;
  END IF;

  -- localização: só guarda com consentimento do titular E coordenadas presentes (LGPD)
  IF v_geo_consent AND v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
    v_geo_em := now();
  ELSE
    v_lat := NULL; v_lng := NULL; v_prec := NULL; v_geo_em := NULL;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_visita
      (company_id, obra_id, data, responsavel, participantes, objetivo, observacoes, proximos_passos, fotos, criado_por,
       inicio_em, fim_em, pausas, duracao_minutos, geo_lat, geo_lng, geo_precisao_m, geo_consentimento_em)
    VALUES (v_company, p_obra_id, v_data, v_resp, v_part, v_obj, v_obs, v_prox, v_fotos, auth.uid(),
       v_inicio, v_fim, v_pausas, v_dur, v_lat, v_lng, v_prec, v_geo_em)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_visita
       SET data = v_data, responsavel = v_resp, participantes = v_part, objetivo = v_obj,
           observacoes = v_obs, proximos_passos = v_prox, fotos = v_fotos, atualizado_em = now(),
           inicio_em = v_inicio, fim_em = v_fim, pausas = v_pausas, duracao_minutos = v_dur,
           geo_lat = v_lat, geo_lng = v_lng, geo_precisao_m = v_prec, geo_consentimento_em = v_geo_em
     WHERE id = v_id AND obra_id = p_obra_id AND company_id = v_company AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Visita não encontrada para esta obra'; END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_obra_visita_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_visita_salvar(uuid, jsonb) TO authenticated, service_role;
