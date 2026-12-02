-- P&M · Tela 11 (aprovação/proofing) · req ce752535 "roteamento da revisão"
-- Uma anotação de revisão ABERTA (não resolvida) vira tarefa roteada para o
-- RESPONSÁVEL da peça/etapa: o job carrega responsavel_id; esta função devolve,
-- para o usuário autenticado, os jobs em que ELE é o responsável e que têm
-- anotações de proofing em aberto — a "revisão" é roteada a quem precisa agir.
--
-- Aditiva: só CREATE de função nova + seed de 1 chave de ajuda (RD-95) para o
-- cartão que a próxima PR de tela usará. Não altera dado existente.
-- Segurança: SECURITY DEFINER, valida login e vínculo com a empresa, filtra pelo
-- responsavel_id = auth.uid(); REVOKE anon/PUBLIC; GRANT só a authenticated.

CREATE OR REPLACE FUNCTION public.fn_pm_revisoes_pendentes(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_itens jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Faça login para ver suas revisões pendentes.');
  END IF;
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe a empresa.');
  END IF;
  IF NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta empresa.');
  END IF;

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'job_id',           s.job_id,
             'titulo',           s.titulo,
             'responsavel_id',   s.responsavel_id,
             'responsavel_nome', s.responsavel_nome,
             'abertas',          s.abertas,
             'ultima_em',        s.ultima_em,
             'ultima_texto',     s.ultima_texto,
             'rodada',           s.rodada
           ) ORDER BY s.ultima_em DESC), '[]'::jsonb)
    INTO v_itens
  FROM (
    SELECT j.id                                             AS job_id,
           j.titulo                                         AS titulo,
           j.responsavel_id                                 AS responsavel_id,
           COALESCE(j.responsavel_nome, '')                 AS responsavel_nome,
           count(a.id)                                      AS abertas,
           max(a.criado_em)                                 AS ultima_em,
           (ARRAY_AGG(a.texto ORDER BY a.criado_em DESC))[1] AS ultima_texto,
           max(a.rodada)                                    AS rodada
      FROM public.agency_jobs j
      JOIN public.agency_peca_anotacao a ON a.job_id = j.id
     WHERE j.company_id   = p_company_id
       AND j.excluido_em  IS NULL
       AND j.responsavel_id = v_uid
       AND a.excluido_em  IS NULL
       AND a.resolvida    = false
     GROUP BY j.id, j.titulo, j.responsavel_id, j.responsavel_nome
  ) s;

  RETURN jsonb_build_object(
    'ok',             true,
    'company_id',     p_company_id,
    'responsavel_id', v_uid,
    'revisoes',       v_itens
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_revisoes_pendentes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_revisoes_pendentes(uuid) TO authenticated, service_role;

-- RD-95: chave de ajuda do cartão "Revisões pendentes" (usada pela PR de tela seguinte).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.dia.revisoes_pendentes','/dashboard/pm/meu-dia','Revisões pendentes','Revisões pendentes',
  'Lista, para você, os trabalhos em que você é o responsável e que têm anotações de revisão (proofing) ainda em aberto.',
  'Roteia a revisão pedida na aprovação até quem precisa agir, sem você ter de abrir job por job para descobrir.',
  'Bom dia com café coado — 2 anotações abertas',
  'Deixar anotação aberta sem resolver: ela continua aparecendo aqui até ser marcada como resolvida na peça.',
  'pm',45,'publicado')
ON CONFLICT (chave) DO NOTHING;
