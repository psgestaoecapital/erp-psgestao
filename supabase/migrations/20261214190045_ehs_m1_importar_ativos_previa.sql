-- EHS · M1 Estrutura e cadastros · req 17961e43 (importar a relação de ativos) + 97bb25c0 (importação assistida com prévia)
-- Fatia 1 (prévia, SÓ LEITURA): confere a relação de trabalhadores ativos colada do portal do eSocial ou da folha
-- contra os ativos já cadastrados (casa por CPF, só dígitos) e devolve a ação prevista de cada linha
-- (novo / já existe / atualiza / CPF inválido / duplicado no arquivo), antes de gravar qualquer coisa.
-- A gravação vem na fatia 2 (RPC própria). Não altera a ESTRUTURA de compliance_funcionarios (núcleo = Dev 3);
-- aqui só lê. Aditiva e idempotente (CREATE OR REPLACE).
-- RD-38 (provado na DEMO EHS b0700000-0000-4000-a000-00000000000b, 27 ativos / 27 CPFs distintos):
--   linha com CPF já cadastrado e mesma função/setor -> ja_existe; CPF novo -> novo; CBO/função diferente -> atualiza;
--   CPF com menos de 11 dígitos -> cpf_invalido; CPF repetido no próprio arquivo -> duplicado_arquivo.

CREATE OR REPLACE FUNCTION public.fn_ehs_importar_ativos_previa(
  p_company_id uuid,
  p_linhas jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_resultado jsonb;
  v_resumo jsonb;
BEGIN
  -- guarda de empresa fail-closed: só empresa do usuário (ou admin)
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  IF p_linhas IS NULL OR jsonb_typeof(p_linhas) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'linhas_invalidas');
  END IF;

  WITH bruto AS (
    SELECT (ord)::int AS linha,
           NULLIF(btrim(el->>'nome'), '')      AS nome,
           NULLIF(btrim(el->>'cargo'), '')     AS cargo,
           NULLIF(btrim(el->>'funcao'), '')    AS funcao,
           NULLIF(btrim(el->>'cbo'), '')       AS cbo,
           NULLIF(btrim(el->>'setor'), '')     AS setor,
           NULLIF(btrim(el->>'matricula'), '') AS matricula,
           regexp_replace(COALESCE(el->>'cpf', ''), '\D', '', 'g') AS cpf
    FROM jsonb_array_elements(p_linhas) WITH ORDINALITY AS t(el, ord)
  ),
  marcada AS (
    SELECT b.*,
           (length(b.cpf) = 11) AS cpf_ok,
           ROW_NUMBER() OVER (PARTITION BY b.cpf ORDER BY b.linha) AS ocorr,
           f.id AS existente_id, f.funcao AS ex_funcao, f.cbo AS ex_cbo,
           f.cargo AS ex_cargo, f.setor AS ex_setor, f.ativo AS ex_ativo
    FROM bruto b
    LEFT JOIN compliance_funcionarios f
      ON f.company_id = p_company_id
     AND length(b.cpf) = 11
     AND regexp_replace(COALESCE(f.cpf, ''), '\D', '', 'g') = b.cpf
  ),
  classificada AS (
    SELECT m.*,
      CASE
        WHEN NOT m.cpf_ok THEN 'cpf_invalido'
        WHEN m.ocorr > 1 THEN 'duplicado_arquivo'
        WHEN m.existente_id IS NULL THEN 'novo'
        WHEN (m.funcao IS NOT NULL AND m.funcao IS DISTINCT FROM m.ex_funcao)
          OR (m.cbo    IS NOT NULL AND m.cbo    IS DISTINCT FROM m.ex_cbo)
          OR (m.cargo  IS NOT NULL AND m.cargo  IS DISTINCT FROM m.ex_cargo)
          OR (m.setor  IS NOT NULL AND m.setor  IS DISTINCT FROM m.ex_setor)
          OR (m.ex_ativo IS FALSE)
          THEN 'atualiza'
        ELSE 'ja_existe'
      END AS acao
    FROM marcada m
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      'linha', linha, 'cpf', cpf, 'nome', nome, 'funcao', funcao,
      'cbo', cbo, 'setor', setor, 'matricula', matricula, 'acao', acao
    ) ORDER BY linha),
    jsonb_build_object(
      'total',             count(*),
      'novo',              count(*) FILTER (WHERE acao = 'novo'),
      'atualiza',          count(*) FILTER (WHERE acao = 'atualiza'),
      'ja_existe',         count(*) FILTER (WHERE acao = 'ja_existe'),
      'cpf_invalido',      count(*) FILTER (WHERE acao = 'cpf_invalido'),
      'duplicado_arquivo', count(*) FILTER (WHERE acao = 'duplicado_arquivo')
    )
  INTO v_resultado, v_resumo
  FROM classificada;

  RETURN jsonb_build_object(
    'ok', true,
    'resumo', COALESCE(v_resumo, jsonb_build_object(
      'total', 0, 'novo', 0, 'atualiza', 0, 'ja_existe', 0, 'cpf_invalido', 0, 'duplicado_arquivo', 0)),
    'linhas', COALESCE(v_resultado, '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_ehs_importar_ativos_previa(uuid, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_ehs_importar_ativos_previa(uuid, jsonb) TO authenticated;

-- RD-95: "?" dos campos/indicadores da nova tela de importação assistida
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.importar_ativos.empresa', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Empresa',
   'Escolha a empresa que vai receber os trabalhadores da relação.',
   'A importação cria e confere os trabalhadores sempre dentro de uma empresa só; a prévia casa os CPFs com os ativos dessa empresa.',
   'A empresa da obra ou do estabelecimento cujo relatório do eSocial você exportou.',
   'Importar para a empresa errada e trazer gente que é de outro estabelecimento.',
   'compliance', 9, 'publicado'),
  ('ehs.importar_ativos.cabecalho', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Importar a relação de ativos',
   'Cole aqui a relação de trabalhadores ativos exportada do portal do eSocial ou da folha, uma pessoa por linha.',
   'Traz de uma vez quem já está ativo para o EHS quando não há acesso ao download automático, sempre com prévia antes de gravar.',
   'Uma lista com CPF, nome, função, CBO e setor de cada trabalhador ativo.',
   'Colar um PDF: cole o texto em linhas, com os campos separados por ponto e vírgula, vírgula ou tabulação.',
   'compliance', 10, 'publicado'),
  ('ehs.importar_ativos.colar', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Relação colada',
   'Uma pessoa por linha, com os campos na ordem CPF; Nome; Função; CBO; Setor; Matrícula. Separe por ponto e vírgula, vírgula ou tabulação.',
   'É a origem da importação; a prévia confere cada linha contra quem já está cadastrado, casando pelo CPF.',
   '555.000.001-60; Ana Paula; Operador de abate; 8485-10; Abate; 00123',
   'Juntar dois trabalhadores na mesma linha; cada pessoa fica em uma linha só.',
   'compliance', 11, 'publicado'),
  ('ehs.importar_ativos.cabecalho_linha', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Primeira linha é cabeçalho',
   'Marque se a primeira linha tem os nomes das colunas (CPF, Nome, …) em vez de um trabalhador.',
   'Evita que o título das colunas seja lido como se fosse uma pessoa.',
   'Marque quando a primeira linha for "CPF;Nome;Função;CBO;Setor".',
   'Deixar marcado sem ter cabeçalho faz perder o primeiro trabalhador da lista.',
   'compliance', 12, 'publicado'),
  ('ehs.importar_ativos.kpi_novo', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Novos',
   'Indicador: quantas linhas têm CPF que ainda não está cadastrado nesta empresa.',
   'Mostra quantos trabalhadores seriam criados ao confirmar a importação.',
   '12 novos de uma relação de 30.',
   'Confundir novo com atualiza: novo é CPF que não existe ainda.',
   'compliance', 13, 'publicado'),
  ('ehs.importar_ativos.kpi_atualiza', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'A atualizar',
   'Indicador: linhas cujo CPF já existe, mas com função, CBO, cargo ou setor diferente do cadastrado (ou com o trabalhador inativo).',
   'Mostra quantos cadastros seriam completados ou corrigidos com o que veio na relação.',
   '5 a atualizar porque o CBO estava em branco.',
   'Esperar que atualizar apague dados: a prévia só mostra; nada é gravado nesta etapa.',
   'compliance', 14, 'publicado'),
  ('ehs.importar_ativos.kpi_ja_existe', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Já cadastrados',
   'Indicador: linhas cujo CPF já existe e com os mesmos dados — não mudariam nada.',
   'Mostra quanto da relação já está em dia, para focar só no que falta.',
   '10 já cadastrados, nada a fazer neles.',
   'Reimportar achando que vai duplicar: quem já existe igual é só ignorado.',
   'compliance', 15, 'publicado'),
  ('ehs.importar_ativos.kpi_pendencia', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Com pendência',
   'Indicador: linhas que não dá para importar como estão — CPF inválido (menos de 11 dígitos) ou CPF repetido no próprio arquivo.',
   'Aponta o que corrigir na relação antes de gravar, para não entrar lixo no cadastro.',
   '2 com pendência: um CPF com 9 dígitos e um repetido.',
   'Ignorar a pendência e gravar assim mesmo; corrija a linha e cole de novo.',
   'compliance', 16, 'publicado'),
  ('ehs.importar_ativos.col_situacao', '/dashboard/ehs/funcionarios/importar', 'Importar ativos', 'Situação',
   'A ação prevista para a linha: novo, a atualizar, já cadastrado, CPF inválido ou duplicado no arquivo.',
   'Deixa claro, linha a linha, o que a importação faria antes de você confirmar.',
   'Linha com "a atualizar" porque o CBO virá preenchido.',
   'Tratar "já cadastrado" como erro: significa que aquela linha não muda nada.',
   'compliance', 17, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- RD-38: prova no próprio deploy (conta a função e as ajudas)
DO $$
DECLARE v_fn int; v_aj int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'fn_ehs_importar_ativos_previa';
  IF v_fn < 1 THEN RAISE EXCEPTION 'RD-38: RPC fn_ehs_importar_ativos_previa nao criada'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota = '/dashboard/ehs/funcionarios/importar';
  IF v_aj < 9 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  RAISE NOTICE 'RD-38 OK: RPC de prévia criada + % ajudas da tela de importar ativos', v_aj;
END $$;
