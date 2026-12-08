-- Norma: RD-107 (CEO 06/12) · Prazos legais com "COMO RESOLVER"
-- O CEO ve no modo TV (/dashboard/dev) e na tela /dashboard/conformidade-legal so prazo e
-- cor; precisa da ORIENTACAO para resolver: proxima acao, responsavel e bloqueio.
-- F1 (esta migration, aditiva):
--   - erp_conformidade_legal ganha proxima_acao / responsavel / bloqueio (text, nullable);
--   - fn_conformidade_evento_registrar ganha p_proxima_acao / p_responsavel / p_bloqueio
--     opcionais; quando informados, o evento ATUALIZA essas colunas da norma (ultimo evento
--     manda). NULL mantem o valor atual; string vazia limpa.
-- Guarda da #7895 (service_role OU sessao de servico com auth.uid() nulo OU equipe PS)
-- mantida identica. REVOKE anon/PUBLIC; GRANT authenticated, service_role. Aditiva.

ALTER TABLE public.erp_conformidade_legal
  ADD COLUMN IF NOT EXISTS proxima_acao text,
  ADD COLUMN IF NOT EXISTS responsavel  text,
  ADD COLUMN IF NOT EXISTS bloqueio     text;

COMMENT ON COLUMN public.erp_conformidade_legal.proxima_acao IS 'RD-107: o que fazer para destravar a norma (linguagem do usuario).';
COMMENT ON COLUMN public.erp_conformidade_legal.responsavel  IS 'RD-107: quem toca agora (aud8claudeps, code-desenvolvedor-3, desenvolvedor_4_g, Eng. Chefe, CEO).';
COMMENT ON COLUMN public.erp_conformidade_legal.bloqueio     IS 'RD-107: o que impede o avanco agora, se houver.';

-- A assinatura cresce (3 params novos no fim). CREATE OR REPLACE nao troca lista de
-- argumentos: removemos a versao de 10 args e recriamos com 13 (unica funcao, sem overload
-- ambiguo). Corpo identico ao da #7895, so acrescenta a atualizacao das 3 colunas.
DROP FUNCTION IF EXISTS public.fn_conformidade_evento_registrar(uuid, text, text, text, integer, text, uuid, jsonb, timestamp with time zone, text);

CREATE OR REPLACE FUNCTION public.fn_conformidade_evento_registrar(
  p_conformidade_id uuid,
  p_etapa text,
  p_descricao text DEFAULT NULL::text,
  p_quem text DEFAULT NULL::text,
  p_pr_numero integer DEFAULT NULL::integer,
  p_patch_id text DEFAULT NULL::text,
  p_mensagem_id uuid DEFAULT NULL::uuid,
  p_evidencia jsonb DEFAULT '{}'::jsonb,
  p_ocorrido_em timestamp with time zone DEFAULT now(),
  p_situacao text DEFAULT NULL::text,
  p_proxima_acao text DEFAULT NULL::text,
  p_responsavel text DEFAULT NULL::text,
  p_bloqueio text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_sit text;
begin
  -- guarda: service_role OU sessao de servico (auth.uid() nulo) OU equipe PS
  if not (coalesce(auth.role(),'') = 'service_role' or auth.uid() is null or public.fn_dev_painel_pode_ver()) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  insert into public.erp_conformidade_legal_evento
    (conformidade_id,etapa,ocorrido_em,quem,descricao,pr_numero,patch_id,mensagem_id,evidencia)
  values
    (p_conformidade_id,p_etapa,coalesce(p_ocorrido_em,now()),p_quem,p_descricao,p_pr_numero,
     p_patch_id,p_mensagem_id,coalesce(p_evidencia,'{}'::jsonb))
  returning id into v_id;

  v_sit := coalesce(p_situacao, public.fn_conformidade_situacao_da_etapa(p_etapa));
  -- ultimo evento manda: NULL mantem, string vazia limpa.
  update public.erp_conformidade_legal
    set situacao      = coalesce(v_sit, situacao),
        proxima_acao  = coalesce(p_proxima_acao, proxima_acao),
        responsavel   = coalesce(p_responsavel, responsavel),
        bloqueio      = coalesce(p_bloqueio, bloqueio),
        atualizado_em = now()
    where id = p_conformidade_id;
  return v_id;
end;
$function$;

REVOKE ALL ON FUNCTION public.fn_conformidade_evento_registrar(uuid, text, text, text, integer, text, uuid, jsonb, timestamp with time zone, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conformidade_evento_registrar(uuid, text, text, text, integer, text, uuid, jsonb, timestamp with time zone, text, text, text, text) TO authenticated, service_role;

-- RD-107 item 4 (CEO 06/12): preenche a orientacao ("Para resolver") das 8 normas, pela
-- propria RPC (evento 'observacao', situacao-neutra) agora que a funcao/colunas existem neste
-- mesmo arquivo. Idempotente: so registra se a norma ainda nao tem essa proxima_acao. Mexe so
-- na trilha de conformidade (plataforma/equipe PS), nunca em dado de cliente.
DO $seed_rd107$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('7a52916e-8dd6-42b6-ac15-4b2d011bf537'::uuid, 'semear DEMO GE com 1 adiantamento no prazo e 1 vencido e provar o cálculo', 'aud8claudeps'),
    ('120de6a8-ecbe-4dbb-9212-1cc4dad50f67'::uuid, 'publicar #7873 e auditar na DEMO Construtora', 'aud8claudeps'),
    ('ef9d15d7-fb10-44c6-aa70-a786d97c3601'::uuid, 'etapa 1 na main (#7892); fazer a etapa 2 (emissão)', 'aud8claudeps'),
    ('fc0e208f-fff5-4319-8678-5608d0276144'::uuid, 'implementar a partir dos PDFs em docs/fiscal/nt (#7887)', 'aud8claudeps'),
    ('5b7fe939-e24f-4f1d-b24d-070709a5e766'::uuid, 'catálogo na main (#7915); fazer o cadastro do funcionário com aviso dos vínculos a ajustar', 'code-desenvolvedor-3'),
    ('103b87e5-9ff3-4b06-9e1d-504f0e0f987f'::uuid, 'entrada/saída por veículo e bloqueio da venda', 'desenvolvedor_4_g'),
    ('454703d3-02de-4182-ba2a-17f1cdd83b65'::uuid, 'semear DEMO com notas e folha e provar RBT12/Fator R', 'aud8claudeps'),
    ('5ae3bc58-722f-4db2-96c6-428f6185ae25'::uuid, 'confirmar o valor na tela Reforma Tributária quando o Senado publicar (até 15/12)', 'CEO')
  ) AS t(id, acao, resp)
  LOOP
    IF EXISTS (SELECT 1 FROM public.erp_conformidade_legal c WHERE c.id = r.id)
       AND NOT EXISTS (SELECT 1 FROM public.erp_conformidade_legal c WHERE c.id = r.id AND c.proxima_acao IS NOT DISTINCT FROM r.acao) THEN
      PERFORM public.fn_conformidade_evento_registrar(
        p_conformidade_id := r.id,
        p_etapa := 'observacao',
        p_descricao := r.acao,
        p_quem := 'auditor_pdca_2',
        p_proxima_acao := r.acao,
        p_responsavel := r.resp);
    END IF;
  END LOOP;
END $seed_rd107$;
