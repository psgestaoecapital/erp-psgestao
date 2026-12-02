-- P&M · Biblioteca de ativos — listar as peças finais de TODOS os jobs, com filtro por cliente (PRIORIDADE 08/12 · f2887e33 · fatia 08-C)
--
-- A fundação (tabela agency_job_peca_final + fn_agency_peca_final_adicionar + fn_agency_pecas_job_listar POR JOB) já está
-- em produção (migration 20261202004645). Esta fatia só ACRESCENTA a leitura TRANSVERSAL que a página
-- /dashboard/pm/biblioteca precisa: as peças finais de todos os jobs da empresa, com o título do job e o nome do cliente,
-- e a lista de clientes que têm peça (para o filtro). Nenhuma escrita; nada de cliente é tocado.
--
-- Leitura por empresa (company_id IN get_user_company_ids()), SECURITY DEFINER, REVOKE anon. Aditiva e idempotente.
-- Faixa Dev 5 (segundos :45), acima da última da main.

CREATE OR REPLACE FUNCTION public.fn_agency_biblioteca_pecas_listar(p_cliente_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_empresas uuid[];
  v_admin    boolean := public.is_admin();
  v_pecas    jsonb;
  v_clientes jsonb;
BEGIN
  SELECT array_agg(id) INTO v_empresas FROM (SELECT public.get_user_company_ids() AS id) q;

  -- peças finais de todos os jobs visíveis à pessoa (histórico vivo: todas as versões), opcionalmente de um cliente só
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pf.id,
           'job_id', pf.job_id,
           'job_titulo', COALESCE(NULLIF(btrim(j.titulo), ''), j.numero, 'Job'),
           'cliente_id', j.cliente_id,
           'cliente_nome', COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente'),
           'versao', pf.versao,
           'titulo', pf.titulo,
           'descricao', COALESCE(pf.descricao, ''),
           'link_nuvem', pf.link_nuvem,
           'arquivo_nome', COALESCE(pf.arquivo_nome, ''),
           'aprovado_por', COALESCE(pf.aprovado_por, ''),
           'aprovado_em', pf.aprovado_em
         ) ORDER BY c.nome NULLS LAST, j.titulo NULLS LAST, pf.versao DESC), '[]'::jsonb)
    INTO v_pecas
    FROM public.agency_job_peca_final pf
    JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
    LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
   WHERE (v_admin OR pf.company_id = ANY(v_empresas))
     AND (p_cliente_id IS NULL OR j.cliente_id = p_cliente_id);

  -- clientes que têm pelo menos uma peça final (para montar o filtro, sem precisar de outra chamada)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.cliente_id, 'nome', t.nome) ORDER BY t.nome), '[]'::jsonb)
    INTO v_clientes
    FROM (
      SELECT DISTINCT j.cliente_id,
             COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente') AS nome
        FROM public.agency_job_peca_final pf
        JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
        LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
       WHERE (v_admin OR pf.company_id = ANY(v_empresas))
         AND j.cliente_id IS NOT NULL
    ) t;

  RETURN jsonb_build_object('ok', true, 'pecas', v_pecas, 'clientes', v_clientes);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid) TO authenticated, service_role;

-- ── ajuda "?" (RD-95) dos campos da Biblioteca ──────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
VALUES
  ('pm.biblioteca.tela', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Biblioteca de ativos',
   'Esta é a vista de todas as peças finais aprovadas, de todos os jobs, para você reaproveitar em vez de produzir de novo.',
   'Reúne num lugar só o acervo aprovado de cada cliente (todas as versões), para achar e reusar rápido a arte certa.',
   'Procurar o "Bom dia com café coado" de um cliente e abrir a versão aprovada mais recente.',
   'Achar que falta peça: só aparece aqui o que já foi marcado como peça final no job.',
   'pm'),
  ('pm.biblioteca.filtro_cliente', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Cliente',
   'Escolha um cliente para ver só as peças finais dele. Deixe em "Todos os clientes" para ver o acervo inteiro.',
   'Filtra a lista pelo cliente, para focar no acervo de uma marca sem o ruído das outras.',
   'Selecionar "Café Serra Azul" e ver só as peças aprovadas desse cliente.',
   'Estranhar uma lista vazia com o filtro ligado: aquele cliente ainda não tem peça final marcada.',
   'pm'),
  ('pm.biblioteca.col_peca', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Peça',
   'Mostra o título da peça final e a versão (v1, v2, …). Não se preenche aqui: vem do que foi marcado no job.',
   'Identifica a arte e qual versão é, já que uma peça nova vira v2, v3… sem apagar as anteriores.',
   'Post — Bom dia com café coado (v2).',
   'Confundir versões: a v2 é a mais nova; a v1 continua guardada no histórico.',
   'pm'),
  ('pm.biblioteca.col_cliente', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Cliente / Job',
   'Mostra de qual cliente e de qual job é a peça. Não se preenche aqui: vem do job.',
   'Liga a peça ao cliente e ao trabalho de origem, para você saber de onde ela veio.',
   'Café Serra Azul · Campanha de inverno.',
   'Procurar a peça pelo cliente errado: confira o nome do cliente na coluna.',
   'pm'),
  ('pm.biblioteca.col_aprovacao', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Aprovação',
   'Mostra quem aprovou a peça e quando. Não se preenche aqui: vem do registro da aprovação no job.',
   'Dá rastro de quem aprovou cada versão e a data, para auditoria e confiança no acervo.',
   'Ana (atendimento) · 29/11/2026.',
   'Cobrar aprovação de quem não aprovou: o nome aqui é o registrado na hora da aprovação.',
   'pm'),
  ('pm.biblioteca.abrir_peca', '/dashboard/pm/biblioteca', 'Biblioteca',
   'Abrir peça',
   'Abre o arquivo da peça na fonte (o link de nuvem onde a arte está guardada).',
   'Leva você direto ao arquivo original para baixar ou reaproveitar, sem copiar o arquivo para outro lugar.',
   'Clicar em "Abrir" e ver a arte aprovada na nuvem do cliente.',
   'Esperar o arquivo aqui dentro: a Biblioteca aponta para a fonte na nuvem, não guarda uma cópia.',
   'pm')
ON CONFLICT (chave) DO NOTHING;
