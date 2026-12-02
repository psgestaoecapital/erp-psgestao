-- P&M · tela 108 (IA preditiva) · requisito 8b4af015
-- "Sugestão de responsável e prazo pela carga": ao abrir um job novo, sugere quem está com menos
--  carga na equipe e em que data ele consegue entregar, a partir da carga REAL de horas em aberto.
--
-- Função de LEITURA PURA (RD-38): por membro ATIVO da equipe (agency_equipe), soma as horas que
-- ainda faltam nos jobs ativos sob a responsabilidade dele (horas estimadas − realizadas), divide
-- pela jornada diária para estimar em quantos dias a fila atual se esvazia e em que data ele fica
-- livre. Com p_horas (horas do job novo), projeta também o prazo em que esse job ficaria pronto.
-- O membro de menor carga vem primeiro: é a sugestão.
-- 100% aditiva: cria uma função nova, não toca tabela nem linha existente. Escopo por company_id.
-- Fronteira financeira preservada: não lê nem grava financeiro (só horas e jornada). Nada retroativo.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_sugestao_responsavel(
  p_company_id uuid,
  p_horas numeric DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb; v_sugerido jsonb; v_horas numeric := GREATEST(COALESCE(p_horas, 0), 0);
BEGIN
  -- Guarda de empresa (mesmo padrão de fn_pm_projecao_ritmo): usuário logado só vê a própria empresa.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH membros AS (
    SELECT e.id, e.user_id, e.nome, e.cargo, e.setor,
           GREATEST(COALESCE(NULLIF(e.jornada_horas_dia, 0), 8), 1) AS jornada
      FROM public.agency_equipe e
     WHERE e.company_id = p_company_id
       AND e.ativo = true
       AND e.excluido_em IS NULL
  ), carga AS (
    SELECT m.id,
           COALESCE(sum(GREATEST(COALESCE(jb.horas_estimadas, 0) - COALESCE(jb.horas_realizadas, 0), 0)), 0) AS carga_horas,
           count(jb.id) AS jobs_ativos
      FROM membros m
      LEFT JOIN public.agency_jobs jb
        ON jb.company_id = p_company_id
       AND jb.excluido_em IS NULL
       AND jb.status NOT IN ('concluida','publicado','entregue','finalizado','cancelado','arquivado')
       AND (
             (m.user_id IS NOT NULL AND jb.responsavel_id = m.user_id)
          OR (m.user_id IS NULL AND jb.responsavel_id IS NULL AND jb.responsavel_nome = m.nome)
           )
     GROUP BY m.id
  ), calc AS (
    SELECT m.id, m.user_id, m.nome, m.cargo, m.setor, m.jornada,
           c.carga_horas, c.jobs_ativos,
           CEIL(c.carga_horas / m.jornada)::int AS dias_fila,
           (current_date + CEIL(c.carga_horas / m.jornada)::int) AS livre_em,
           CASE WHEN v_horas > 0
                THEN (current_date + CEIL((c.carga_horas + v_horas) / m.jornada)::int)
                ELSE NULL END AS prazo_sugerido
      FROM membros m JOIN carga c ON c.id = m.id
  )
  SELECT jsonb_agg(jsonb_build_object(
           'equipe_id',     id,
           'user_id',       user_id,
           'nome',          COALESCE(nome, '(sem nome)'),
           'cargo',         cargo,
           'setor',         setor,
           'jornada_dia',   jornada,
           'carga_horas',   carga_horas,
           'jobs_ativos',   jobs_ativos,
           'dias_fila',     dias_fila,
           'livre_em',      livre_em,
           'prazo_sugerido', prazo_sugerido,
           'rota',          '/dashboard/pm/equipe')
           ORDER BY carga_horas ASC, jornada DESC, nome ASC)
    INTO v_lista
    FROM calc;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  -- Sugestão = o primeiro da lista ordenada (menor carga). NULL se não há equipe ativa.
  v_sugerido := CASE WHEN jsonb_array_length(v_lista) > 0 THEN v_lista->0 ELSE NULL END;

  RETURN jsonb_build_object(
           'ok', true,
           'gerado_em', now(),
           'horas_novo_job', CASE WHEN v_horas > 0 THEN v_horas ELSE NULL END,
           'total_membros', jsonb_array_length(v_lista),
           'sugerido', v_sugerido,
           'membros', v_lista);
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_sugestao_responsavel(uuid, numeric) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_sugestao_responsavel(uuid, numeric) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do bloco "Sugestão de responsável" em /dashboard/pm/ia-preditiva. Aditiva e idempotente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  (
    'pm.ia_preditiva.sug',
    '/dashboard/pm/ia-preditiva',
    'Sugestão de responsável',
    'Sugestão de responsável',
    'Não se preenche: é calculado. Mostra, por pessoa da equipe ativa, a carga de horas em aberto e a data em que ela fica livre, com a de menor carga na frente.',
    'Ajuda a decidir para quem mandar o próximo job sem sobrecarregar ninguém e a combinar um prazo que a pessoa consegue cumprir.',
    'Ana: 12 h em fila, livre em 20/12. João: 40 h, livre em 05/01.',
    'Achar que some quem está sem job: quem está com 0 h em aberto aparece primeiro, é justamente a melhor sugestão.',
    'pm', 40, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.sug_carga',
    '/dashboard/pm/ia-preditiva',
    'Sugestão de responsável',
    'Carga em aberto',
    'Não se preenche: é calculado. Soma das horas que ainda faltam nos jobs ativos sob a responsabilidade da pessoa (horas estimadas menos as já lançadas).',
    'Mede quanto trabalho a pessoa ainda tem na fila, para equilibrar a distribuição.',
    '12 h',
    'Confundir com horas já trabalhadas: aqui é o que FALTA fazer, não o que já foi feito.',
    'pm', 41, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.sug_livre',
    '/dashboard/pm/ia-preditiva',
    'Sugestão de responsável',
    'Livre em',
    'Não se preenche: é calculado. Data em que a fila atual da pessoa deve se esvaziar (carga em aberto ÷ jornada diária da equipe).',
    'Diz a partir de quando a pessoa tem folga para pegar um job novo sem estourar.',
    '20/12',
    'Ler como prazo do job novo: é quando ela termina o que já tem; o prazo do novo job aparece em "Prazo sugerido".',
    'pm', 42, 1, 'publicado'
  ),
  (
    'pm.ia_preditiva.sug_prazo',
    '/dashboard/pm/ia-preditiva',
    'Sugestão de responsável',
    'Prazo sugerido',
    'Não se preenche: é calculado quando você informa as horas do job novo. Data em que o novo job ficaria pronto se entrar na fila da pessoa (carga atual + horas do job ÷ jornada).',
    'Dá um prazo realista para combinar com o cliente, já contando a fila que a pessoa tem.',
    'Job de 8 h para a Ana → pronto em 22/12.',
    'Esperar um prazo sem informar as horas do job: sem as horas estimadas o cálculo não aparece.',
    'pm', 43, 1, 'publicado'
  )
on conflict (chave) do update set
  rota = excluded.rota,
  grupo = excluded.grupo,
  rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher,
  para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo,
  erro_comum = excluded.erro_comum,
  vertical = excluded.vertical,
  ordem = excluded.ordem,
  versao = excluded.versao,
  status = excluded.status;
