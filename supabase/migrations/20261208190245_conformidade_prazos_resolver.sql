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
