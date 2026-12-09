-- Hub · Diário de Obra (RDO) · legenda das fotos no consolidado (blueprint tela 321, reqs 887660bf + 10616e79).
-- SÓ-DEMO: semeia metadados (descrição + sugestão de IA + data/hora de captura) para as fotos já existentes
-- dos diários da empresa DEMO do Hub, para a galeria do "Diário consolidado por período" mostrar a legenda
-- de cada foto (a tela nova lê projetos_obra_rdo_foto, criada na #8212). Nenhuma estrutura é alterada: só
-- INSERT de dados, e SOMENTE na empresa DEMO (guarda por companies.is_demo). Idempotente (índice único
-- parcial rdo_id+caminho + WHERE NOT EXISTS). Não toca dado de cliente real (RD-55). Fora da DEMO: nada.
-- Plano de volta: DELETE das linhas semeadas (WHERE criado_por IS NULL e caminho nas URLs de amostra abaixo).

DO $$
DECLARE
  v_demo uuid;
BEGIN
  -- Empresa DEMO do Hub (só age se for mesmo DEMO; fora da DEMO a migration não faz nada).
  SELECT id INTO v_demo FROM public.companies
   WHERE id = 'b0700000-0000-4000-a000-000000000006'::uuid AND is_demo = true;
  IF v_demo IS NULL THEN
    RAISE NOTICE 'DEMO do Hub nao encontrada ou nao e is_demo; seed de legenda ignorado.';
    RETURN;
  END IF;

  -- Uma linha de metadados por foto já registrada no array projetos_obra_rdo.fotos dos diários da DEMO.
  -- capturada_em = meio-dia (12:00) da data do diário; descrição sugerida pela IA, sempre revisável.
  INSERT INTO public.projetos_obra_rdo_foto
    (company_id, obra_id, rdo_id, caminho, capturada_em, descricao, descricao_ia, descricao_ia_revisada)
  SELECT r.company_id, r.obra_id, r.id, f.caminho,
         (r.data::timestamp + time '12:00')::timestamptz,
         CASE
           WHEN f.ord = 1 THEN NULLIF(btrim(r.atividades), '')
           ELSE NULL
         END,
         'Registro fotográfico do diário de ' || to_char(r.data, 'DD/MM/YYYY')
           || CASE WHEN NULLIF(btrim(r.atividades), '') IS NOT NULL
                   THEN ' — ' || btrim(r.atividades) ELSE '' END,
         (f.ord = 1)                         -- a 1ª foto já tem a descrição do usuário (revisada); as demais ficam como sugestão a revisar
  FROM public.projetos_obra_rdo r
  CROSS JOIN LATERAL unnest(r.fotos) WITH ORDINALITY AS f(caminho, ord)
  WHERE r.company_id = v_demo
    AND r.excluido_em IS NULL
    AND r.fotos IS NOT NULL
    AND f.caminho IS NOT NULL
    AND btrim(f.caminho) <> ''
    AND NOT EXISTS (
      SELECT 1 FROM public.projetos_obra_rdo_foto x
       WHERE x.rdo_id = r.id AND x.caminho = f.caminho AND x.excluido_em IS NULL
    );
END $$;
