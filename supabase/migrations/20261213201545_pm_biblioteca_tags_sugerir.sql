-- P&M · tela 133 Biblioteca de ativos · req 34215aaf (fatia: marcação AUTOMÁTICA, sem custo).
-- A marcação manual + busca por marcação já estão na main (fn_agency_peca_tags_gravar, fn_agency_biblioteca_pecas_listar).
-- A marcação automática por IA (chave de IA do cliente) segue dependendo da decisão do CEO (req 1bd92da6). Enquanto
-- isso, esta fatia entrega a marcação automática SEM custo: sugere palavras-chave a partir do que a própria peça já
-- tem (título, descrição, job e cliente de origem) — o usuário revisa e salva. Zero chamada externa, zero token (RD-42).
-- Aditiva e SÓ-LEITURA: nova função SECURITY DEFINER guardada por empresa; não altera coluna nem dado de cliente.

CREATE OR REPLACE FUNCTION public.fn_agency_peca_tags_sugerir(p_peca_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company   uuid;
  v_texto     text;
  v_tags_atu  text[];
  v_sugestoes text[];
  -- palavras gramaticais (pt/en) que não servem de marcação; termos de marketing (feed, post, natal…) ficam
  v_stop text[] := ARRAY[
    'de','da','do','das','dos','e','o','a','os','as','um','uma','uns','umas','para','por','com','sem','no','na',
    'nos','nas','em','que','se','ao','aos','ou','ja','la','ca','sua','seu','suas','seus','este','esta','isso',
    'the','of','and','for','with','to','in','on','version','versao','peca','final','arte','arquivo',
    -- palavras de processo/versão (não são tema da peça): descrevem o fluxo, não o conteúdo
    'primeira','segunda','terceira','aprovada','aprovado','revisao','cliente','clientes'
  ];
BEGIN
  SELECT pf.company_id,
         -- texto-fonte: título + descrição da peça + job + cliente de origem
         concat_ws(' ',
           pf.titulo,
           COALESCE(pf.descricao, ''),
           COALESCE(NULLIF(btrim(j.titulo), ''), j.numero, ''),
           COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), '')
         ),
         COALESCE(pf.tags, '{}'::text[])
    INTO v_company, v_texto, v_tags_atu
    FROM public.agency_job_peca_final pf
    JOIN public.agency_jobs j ON j.id = pf.job_id
    LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id
   WHERE pf.id = p_peca_id;

  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Peça não encontrada.');
  END IF;
  -- valida que o usuário é da empresa da peça (levanta exceção se não for)
  PERFORM public.fn_agency_assert(v_company);

  -- tokeniza: minúsculas, sem acento, só palavras com 3+ letras, descarta números, stopwords e o que já é marcação
  WITH palavras AS (
    SELECT w, count(*) AS n, max(length(w)) AS len, min(ord) AS ord
    FROM (
      SELECT translate(lower(t), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') AS w, ord
      FROM regexp_split_to_table(v_texto, '[^[:alnum:]]+') WITH ORDINALITY AS u(t, ord)
    ) q
    WHERE length(w) >= 3
      AND w !~ '^[0-9]+$'
      AND NOT (w = ANY (v_stop))
      AND NOT (w = ANY (v_tags_atu))
    GROUP BY w
  )
  SELECT COALESCE(array_agg(w ORDER BY n DESC, len DESC, ord), '{}'::text[])
    INTO v_sugestoes
    FROM (SELECT w, n, len, ord FROM palavras ORDER BY n DESC, len DESC, ord LIMIT 5) s;

  RETURN jsonb_build_object('ok', true, 'id', p_peca_id, 'sugestoes', v_sugestoes);
END;
$function$;

-- CREATE OR REPLACE reabre o padrão de privilégios do Supabase (anon/PUBLIC). Tranca de novo (RD-segurança):
-- a função é SECURITY DEFINER e guardada por empresa; só o usuário autenticado a chama.
REVOKE ALL ON FUNCTION public.fn_agency_peca_tags_sugerir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_tags_sugerir(uuid) TO authenticated, service_role;

-- RD-95: ajuda do controle novo da tela 133 (aditiva, idempotente).
INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES
  ('/dashboard/pm/biblioteca','pm.biblioteca.sugerir','Biblioteca de ativos','pm',18,'Sugerir marcações','publicado',1,
    'Nada — é um botão. Ao clicar, o sistema lê o título, a descrição, o job e o cliente da peça e propõe até 5 palavras-chave; você revisa, tira ou acrescenta antes de salvar.',
    'Marca a peça automaticamente, sem digitar, a partir do que ela já tem — assim ela entra na busca e dá para reaproveitar em vez de produzir de novo.',
    'Clique em Sugerir: numa peça "Promoção de Natal — feed" ele propõe promocao, natal, feed.',
    'Salvar sem revisar: a sugestão é um ponto de partida; confira se as palavras são mesmo as que você usaria para achar a peça depois.')
ON CONFLICT (chave) DO NOTHING;
