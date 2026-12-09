-- Hub · Gestão de Obras · Medições (tela 320) — req ead5da04 (blueprint_tela_requisito).
-- "Painel de medições: em que etapa cada medição está, há quantos dias está parada, com quem, valor;
--  total a pagar previsto por semana; medições devolvidas e motivos."
--
-- O resumo que já existe na tela agrega só por STATUS (aprovada/rascunho) e não diz EM QUE ETAPA do
-- fluxo de aprovação (lancamento → aceite_contratado → engenharia → gestao_pessoas → diretoria →
-- financeiro) cada medição está, com quem está parada, há quantos dias, nem quais foram devolvidas.
-- Esta migration publica a leitura que falta: fn_obra_medicoes_painel(obra) devolve, por medição, a
-- etapa pendente atual (= a linha com decisao IS NULL de maior ordem, igual à lógica do fn_obra_medicao_
-- etapa_decidir), o responsável dessa etapa, desde quando está parada nela, e se foi devolvida (motivo).
-- SOMENTE LEITURA, aditiva, sem tocar o caminho financeiro (o título a pagar/receber segue nascendo pelo
-- trigger do núcleo ao aprovar). RLS/guarda por empresa (fn__guarda_empresa), REVOKE anon/PUBLIC.
--
-- RD-38: provado na DEMO Construtora Modelo (b0700000-…0006): medições 101/102/103 (obras 11a80fcc,
-- ecef61b7, 51db2096) aparecem paradas há 18 dias nas etapas Engenharia/Gestão de pessoas/Diretoria,
-- com o responsável "Administrador"; a medição 1 (aprovada, sem etapas) não tem etapa pendente.
-- RD-52: arquivo em supabase/migrations + PR (acima do tip da main, dentro de agora + 2 dias).

CREATE OR REPLACE FUNCTION public.fn_obra_medicoes_painel(p_obra_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_out jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501'; END IF;
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Obra não encontrada.'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  SELECT COALESCE(jsonb_agg(linha ORDER BY (linha->>'numero')::int DESC), '[]'::jsonb) INTO v_out
  FROM (
    SELECT jsonb_build_object(
             'id',                m.id,
             'numero',            m.numero,
             'status',            m.status,
             'valor_total',       m.valor_total,
             'valor_liquido',     m.valor_liquido,
             'papel',             m.papel,
             'competencia',       m.competencia,
             'etapa_atual',       pend.etapa,
             'etapa_label',       CASE pend.etapa
                                    WHEN 'lancamento'        THEN 'Lançamento'
                                    WHEN 'aceite_contratado' THEN 'Aceite do contratado'
                                    WHEN 'engenharia'        THEN 'Engenharia'
                                    WHEN 'gestao_pessoas'    THEN 'Gestão de pessoas'
                                    WHEN 'diretoria'         THEN 'Diretoria'
                                    WHEN 'financeiro'        THEN 'Financeiro'
                                    ELSE NULL END,
             'etapa_ordem',       pend.ordem,
             'prazo_em',          pend.prazo_em,
             'responsavel_id',    pend.responsavel_user_id,
             'responsavel_nome',  u.full_name,
             'parada_desde',      COALESCE(pend.criado_em, m.criado_em),
             'dias_parada',       floor(extract(epoch FROM (now() - COALESCE(pend.criado_em, m.criado_em))) / 86400)::int,
             'devolvida',         (dev.motivo IS NOT NULL OR dev.ordem IS NOT NULL),
             'motivo_devolucao',  dev.motivo
           ) AS linha
    FROM public.projetos_obra_medicao m
    LEFT JOIN LATERAL (
      SELECT e.etapa, e.ordem, e.prazo_em, e.responsavel_user_id, e.criado_em
      FROM public.projetos_obra_medicao_etapa e
      WHERE e.medicao_id = m.id AND e.decisao IS NULL
      ORDER BY e.ordem DESC LIMIT 1
    ) pend ON true
    LEFT JOIN public.users u ON u.id = pend.responsavel_user_id
    LEFT JOIN LATERAL (
      SELECT e.ordem, e.motivo
      FROM public.projetos_obra_medicao_etapa e
      WHERE e.medicao_id = m.id AND e.decisao = 'devolvido'
      ORDER BY e.ordem DESC LIMIT 1
    ) dev ON true
    WHERE m.obra_id = p_obra_id AND m.excluido_em IS NULL
  ) s;

  RETURN jsonb_build_object('ok', true, 'obra_id', p_obra_id, 'company_id', v_company, 'medicoes', v_out);
END $function$;

REVOKE ALL ON FUNCTION public.fn_obra_medicoes_painel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_medicoes_painel(uuid) TO authenticated, service_role;

-- RD-95: "?" dos novos indicadores do painel de fluxo.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'hub_projetos', 'publicado'
FROM (VALUES
 ('projetos.medicao.painel_etapa', 'Medições (painel de fluxo)',
  'Em que etapa a medição está',
  'Nada a preencher — é indicador. Mostra a etapa do fluxo de aprovação em que cada medição está parada (Lançamento, Aceite do contratado, Engenharia, Gestão de pessoas, Diretoria, Financeiro).',
  'Ver de relance onde cada medição travou, sem abrir uma por uma. A etapa é a que ainda não foi decidida; quando todas são aprovadas a medição vira aprovada e some do painel de pendências.',
  'Uma medição em "Engenharia" ainda espera a engenharia deferir antes de seguir para a gestão de pessoas.',
  'Confundir o status (rascunho/aprovada) com a etapa: o status é o geral; a etapa é o passo do fluxo em que ela está agora.',
  1, '/dashboard/projetos/obras/[id]/medicoes'),
 ('projetos.medicao.painel_responsavel', 'Medições (painel de fluxo)',
  'Com quem está parada',
  'Nada a preencher — é indicador. Mostra o responsável pela etapa atual, ou seja, quem precisa decidir para a medição andar.',
  'Saber a quem cobrar quando uma medição está parada há dias, sem adivinhar.',
  'Medição parada há 18 dias na etapa Engenharia, com o responsável "Administrador": é com ele a próxima decisão.',
  'Achar que é quem lançou a medição: é quem responde pela etapa atual, que pode ser outra pessoa.',
  2, '/dashboard/projetos/obras/[id]/medicoes'),
 ('projetos.medicao.painel_semana', 'Medições (painel de fluxo)',
  'Previsto a pagar por semana',
  'Nada a preencher — é indicador. Soma o valor das medições em andamento agrupado pela semana do prazo da etapa atual; sem prazo definido, cai em "a confirmar".',
  'Antecipar quanto deve sair de caixa por semana se as medições em andamento forem aprovadas, para o fluxo de caixa não ser surpreendido.',
  'Duas medições com prazo na mesma semana somam o previsto daquela semana; as sem prazo ficam em "a confirmar" até alguém definir o prazo.',
  'Tratar o previsto como certo: ele só vira título a pagar quando a medição é aprovada no financeiro.',
  3, '/dashboard/projetos/obras/[id]/medicoes'),
 ('projetos.medicao.painel_devolvida', 'Medições (painel de fluxo)',
  'Medições devolvidas e motivos',
  'Nada a preencher — é indicador. Destaca as medições que foram devolvidas em alguma etapa e o motivo registrado na devolução.',
  'Não deixar uma medição devolvida cair no esquecimento: mostra o que precisa ser corrigido para ela voltar a andar.',
  'Medição devolvida na etapa Diretoria com o motivo "faltou a CND municipal" — corrija o documento e reenvie.',
  'Ignorar o motivo e reenviar sem corrigir: ela será devolvida de novo na mesma etapa.',
  4, '/dashboard/projetos/obras/[id]/medicoes')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
