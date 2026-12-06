-- Norma: RD-107 (CEO 05/12) · trilha de conformidade legal rastreavel
-- Conserto da guarda: aud8claudeps e o radar diario chamam fn_conformidade_registrar /
-- fn_conformidade_evento_registrar pela conexao de servico do MCP. Nessa sessao auth.uid()
-- e nulo e auth.role() nao e 'service_role', entao a guarda antiga
-- ("service_role OR fn_dev_painel_pode_ver()") recusava: nenhum Code conseguia registrar
-- norma nem evento, e a RD-107 ficava sem trilha.
--
-- Correcao (CREATE OR REPLACE, MESMO CORPO, so a linha da guarda muda): aceita tambem a
-- sessao de servico (auth.uid() IS NULL) — mesmo padrao ja aprovado em
-- fn_blueprint_cobertura_registrar (migration 20261207190045, CEO 05/12).
-- Usuario autenticado de cliente continua barrado: tem auth.uid() e nao e equipe PS.
-- REVOKE anon/PUBLIC mantido; GRANT authenticated, service_role mantido. Aditiva.

CREATE OR REPLACE FUNCTION public.fn_conformidade_registrar(
  p_codigo text,
  p_titulo text,
  p_orgao text DEFAULT NULL::text,
  p_tipo text DEFAULT 'outro'::text,
  p_tema text DEFAULT 'outro'::text,
  p_publicado_em date DEFAULT NULL::date,
  p_vigencia date DEFAULT NULL::date,
  p_prazo_erp date DEFAULT NULL::date,
  p_fonte_url text DEFAULT NULL::text,
  p_resumo text DEFAULT NULL::text,
  p_o_que_o_erp_faz text DEFAULT NULL::text,
  p_verticais text[] DEFAULT '{}'::text[],
  p_modulos text[] DEFAULT '{}'::text[],
  p_prioridade text DEFAULT 'media'::text,
  p_radar_contexto_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid;
begin
  -- guarda: service_role OU sessao de servico (auth.uid() nulo) OU equipe PS
  if not (coalesce(auth.role(),'') = 'service_role' or auth.uid() is null or public.fn_dev_painel_pode_ver()) then
    raise exception 'acesso negado: somente equipe PS';
  end if;
  insert into public.erp_conformidade_legal
    (codigo,titulo,orgao,tipo,tema,publicado_em,vigencia,prazo_erp,fonte_url,resumo,
     o_que_o_erp_faz,verticais,modulos,prioridade,radar_contexto_id)
  values
    (p_codigo,p_titulo,p_orgao,coalesce(p_tipo,'outro'),coalesce(p_tema,'outro'),p_publicado_em,
     p_vigencia,p_prazo_erp,p_fonte_url,p_resumo,p_o_que_o_erp_faz,coalesce(p_verticais,'{}'),
     coalesce(p_modulos,'{}'),coalesce(p_prioridade,'media'),p_radar_contexto_id)
  on conflict (codigo, coalesce(orgao,'')) do update set
    titulo = excluded.titulo,
    tipo = excluded.tipo,
    tema = excluded.tema,
    publicado_em = coalesce(excluded.publicado_em, public.erp_conformidade_legal.publicado_em),
    vigencia = coalesce(excluded.vigencia, public.erp_conformidade_legal.vigencia),
    prazo_erp = coalesce(excluded.prazo_erp, public.erp_conformidade_legal.prazo_erp),
    fonte_url = coalesce(excluded.fonte_url, public.erp_conformidade_legal.fonte_url),
    resumo = coalesce(excluded.resumo, public.erp_conformidade_legal.resumo),
    o_que_o_erp_faz = coalesce(excluded.o_que_o_erp_faz, public.erp_conformidade_legal.o_que_o_erp_faz),
    verticais = excluded.verticais,
    modulos = excluded.modulos,
    prioridade = excluded.prioridade,
    radar_contexto_id = coalesce(excluded.radar_contexto_id, public.erp_conformidade_legal.radar_contexto_id),
    atualizado_em = now()
  returning id into v_id;
  return v_id;
end;
$function$;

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
  p_situacao text DEFAULT NULL::text)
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
  if v_sit is not null then
    update public.erp_conformidade_legal
      set situacao = v_sit, atualizado_em = now()
      where id = p_conformidade_id;
  else
    update public.erp_conformidade_legal
      set atualizado_em = now()
      where id = p_conformidade_id;
  end if;
  return v_id;
end;
$function$;

REVOKE ALL ON FUNCTION public.fn_conformidade_registrar(text, text, text, text, text, date, date, date, text, text, text, text[], text[], text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conformidade_registrar(text, text, text, text, text, date, date, date, text, text, text, text[], text[], text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_conformidade_evento_registrar(uuid, text, text, text, integer, text, uuid, jsonb, timestamp with time zone, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conformidade_evento_registrar(uuid, text, text, text, integer, text, uuid, jsonb, timestamp with time zone, text) TO authenticated, service_role;
