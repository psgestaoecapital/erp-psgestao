-- P&M · Tela 128 (Briefing) · req 4934fb45 · fatia 2 (banco): datas comemorativas do segmento.
-- Complementa fn_pm_briefing_contexto (kit da marca + entregas) com um calendário de datas comemorativas/
-- de marketing relevantes para o SEGMENTO do cliente (agency_clientes.segmento). No editor de briefing a
-- equipe passa a enxergar "o que vem aí" (ex.: Dia do Cliente, Dia das Crianças) para pautar a produção.
--
-- 100% ADITIVO/IDEMPOTENTE: tabela de REFERÊNCIA GLOBAL nova (catálogo curado, dado NÃO pessoal, sem company_id —
-- mesma classe de erp_ajuda_campo/feriados) + 1 RPC NOVA de leitura. Nada de UPDATE/DELETE/backfill em linha
-- existente; não toca dado de cliente. O seed é um calendário de marketing genérico (sem nome de terceiros · RD-100).
-- Segurança: RLS ON, REVOKE anon/PUBLIC, SELECT só para authenticated (gated por ativo/is_admin, como erp_ajuda_campo);
--            a RPC é SECURITY DEFINER e valida cliente + acesso à empresa (mesma régua de fn_pm_briefing_contexto).

-- 1) Catálogo global de datas comemorativas / de marketing
CREATE TABLE IF NOT EXISTS public.erp_pm_data_comemorativa (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome           text     NOT NULL,
  mes            smallint NOT NULL CHECK (mes BETWEEN 1 AND 12),
  dia            smallint NOT NULL CHECK (dia BETWEEN 1 AND 31),
  -- palavras-chave de segmento (minúsculas); VAZIO = vale para qualquer segmento (data universal)
  segmentos      text[]   NOT NULL DEFAULT '{}',
  sugestao_pauta text,
  ativo          boolean  NOT NULL DEFAULT true,
  ordem          smallint NOT NULL DEFAULT 100,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_pm_data_comemorativa_nome_ok CHECK (btrim(nome) <> '')
);

-- seed idempotente pela identidade natural (nome + dia do ano)
CREATE UNIQUE INDEX IF NOT EXISTS erp_pm_data_comemorativa_unica
  ON public.erp_pm_data_comemorativa (lower(nome), mes, dia);

ALTER TABLE public.erp_pm_data_comemorativa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_pm_data_comemorativa FROM anon;
REVOKE ALL ON public.erp_pm_data_comemorativa FROM PUBLIC;
GRANT SELECT ON public.erp_pm_data_comemorativa TO authenticated;
DROP POLICY IF EXISTS erp_pm_data_comemorativa_sel ON public.erp_pm_data_comemorativa;
CREATE POLICY erp_pm_data_comemorativa_sel ON public.erp_pm_data_comemorativa
  FOR SELECT TO authenticated
  USING (ativo OR public.is_admin());

-- 2) Seed: calendário de marketing com DATAS FIXAS (universais + por segmento, palavra-chave minúscula).
--    Nada de datas móveis (Páscoa, Dia das Mães/Pais, Black Friday) para não precisar de cálculo por ano.
INSERT INTO public.erp_pm_data_comemorativa (nome, mes, dia, segmentos, sugestao_pauta, ordem) VALUES
  ('Ano Novo',                          1,  1,  '{}',                                  'Mensagem de recomeço e metas do ano para a marca.', 10),
  ('Dia Internacional da Mulher',       3,  8,  '{}',                                  'Homenagem e campanha com protagonismo feminino.', 20),
  ('Dia do Consumidor',                 3,  15, '{varejo,comercio,loja,moda,ecommerce}', 'Ofertas e relacionamento com o cliente.', 30),
  ('Dia Mundial da Saúde',              4,  7,  '{saude,clinica,odontologia,estetica,farmacia,academia,fitness}', 'Conteúdo de prevenção e bem-estar.', 40),
  ('Dia do Café',                       4,  14, '{alimentacao,cafe,cafeteria,restaurante,gastronomia,padaria}', 'Pauta sensorial do produto e rotina do cliente.', 50),
  ('Dia do Meio Ambiente',              6,  5,  '{}',                                  'Posicionamento de sustentabilidade da marca.', 60),
  ('Dia do Rock',                       7,  13, '{entretenimento,bar,evento,musica}',  'Campanha de atitude e cultura pop.', 70),
  ('Dia do Cliente',                    9,  15, '{}',                                  'Ação de fidelização e agradecimento à base.', 80),
  ('Dia do Dentista',                   10, 25, '{odontologia,saude,clinica}',         'Autoridade do profissional e cuidado do paciente.', 90),
  ('Dia do Professor',                  10, 15, '{educacao,escola,curso,ensino}',      'Valorização de quem ensina e provas sociais.', 100),
  ('Dia Mundial dos Animais',           10, 4,  '{pet,petshop,veterinaria,veterinario}', 'Conteúdo afetivo com tutores e mascotes.', 110),
  ('Dia das Crianças',                  10, 12, '{alimentacao,varejo,educacao,pet,entretenimento}', 'Campanha lúdica voltada ao público infantil e famílias.', 120),
  ('Dia Mundial da Alimentação',        10, 16, '{alimentacao,restaurante,gastronomia,padaria,cafe}', 'Pauta de origem, qualidade e cardápio.', 130),
  ('Dia da Beleza',                     11, 4,  '{beleza,estetica,salao,cosmeticos}',  'Transformação, autoestima e antes/depois.', 140),
  ('Natal',                             12, 25, '{}',                                  'Campanha de fim de ano, agradecimento e presentes.', 150)
ON CONFLICT (lower(nome), mes, dia) DO NOTHING;

-- 3) RPC de leitura: próximas datas comemorativas do segmento do cliente, dentro de uma janela (dias).
CREATE OR REPLACE FUNCTION public.fn_pm_datas_comemorativas(
  p_cliente_id uuid,
  p_dias       integer DEFAULT 90
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_seg     text;
  v_dias    integer := GREATEST(COALESCE(p_dias, 90), 1);
  v_datas   jsonb;
BEGIN
  IF p_cliente_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_obrigatorio',
      'mensagem', 'Informe o cliente para carregar as datas comemorativas.');
  END IF;

  -- mesma régua de fn_pm_briefing_contexto: empresa vem do cliente, acesso fail-closed.
  -- segmento é texto livre: normaliza acento + caixa para casar com as palavras-chave do catálogo
  -- (ex.: "Alimentação" -> "alimentacao", "Saúde" -> "saude"), sem depender da extensão unaccent.
  SELECT company_id,
         translate(lower(btrim(COALESCE(segmento, ''))),
                   'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')
    INTO v_company, v_seg
    FROM public.agency_clientes
   WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_nao_encontrado',
      'mensagem', 'Cliente não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso',
      'mensagem', 'Sem acesso a este cliente.');
  END IF;

  SELECT COALESCE(jsonb_agg(d ORDER BY (d->>'data')::date ASC), '[]'::jsonb)
    INTO v_datas
  FROM (
    SELECT jsonb_build_object(
             'nome',           c.nome,
             'mes',            c.mes,
             'dia',            c.dia,
             'data',           prox.data,
             'dias_ate',       (prox.data - current_date),
             'sugestao_pauta', c.sugestao_pauta,
             'geral',          (cardinality(c.segmentos) = 0)
           ) AS d
      FROM public.erp_pm_data_comemorativa c
      CROSS JOIN LATERAL (
        -- próxima ocorrência da data fixa (este ano se ainda não passou; senão, ano que vem)
        SELECT CASE
                 WHEN make_date(extract(year FROM current_date)::int, c.mes, c.dia) >= current_date
                   THEN make_date(extract(year FROM current_date)::int, c.mes, c.dia)
                 ELSE make_date(extract(year FROM current_date)::int + 1, c.mes, c.dia)
               END AS data
      ) prox
     WHERE c.ativo
       AND prox.data <= current_date + v_dias
       AND (
             cardinality(c.segmentos) = 0
             OR v_seg <> '' AND EXISTS (
                  SELECT 1 FROM unnest(c.segmentos) kw
                   WHERE v_seg LIKE '%' || translate(lower(btrim(kw)),
                           'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') || '%'
                )
           )
  ) s;

  RETURN jsonb_build_object(
    'ok',         true,
    'cliente_id', p_cliente_id,
    'segmento',   NULLIF(v_seg, ''),
    'dias',       v_dias,
    'datas',      v_datas,
    'n_datas',    jsonb_array_length(v_datas)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_datas_comemorativas(uuid, integer) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_datas_comemorativas(uuid, integer) TO authenticated;
