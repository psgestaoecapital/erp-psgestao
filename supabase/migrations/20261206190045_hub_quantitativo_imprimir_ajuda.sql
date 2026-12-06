-- Hub de Projetos · "Gerar quantitativo + 3 vias" (CEO 03/12, chamado #13250 / Tryo Gesso) — fatia PDF/impressão.
-- Acrescenta a AÇÃO "Imprimir / PDF (A4)" à tela 336 (src/app/dashboard/projetos/quantitativo): imprime a visão
-- vigente na tela (Documento interno OU Via do cliente) em A4, usando a impressão limpa já existente do dashboard
-- (globals.css @media print: esconde menu/cabeçalho e fixa @page A4). A Via do cliente impressa não leva custo nem
-- margem (a visão já esconde na tela); o cabeçalho e as colunas são os mesmos da visão escolhida — uma fonte, as vias.
--
-- Esta migration é SÓ DADO (RD-95), aditiva e idempotente: 1 texto de "?" para a ação de impressão. Não cria/altera
-- tabela, função, view, RLS nem toca dado de cliente. Nenhum nome de sistema de terceiros (RD-100).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.acao_imprimir', 16, 'Imprimir / PDF (A4)',
    'Clique para imprimir — ou salvar em PDF — a visão que está na tela: "Documento interno" (com custos e a conta aberta) ou "Via do cliente" (só materiais, quantidades e unidades, sem valores).',
    'Gera o documento em folha A4, com o cabeçalho e as colunas da visão escolhida, para entregar impresso ou em PDF. Escolha "Salvar como PDF" na janela de impressão do navegador.',
    'Com a "Via do cliente" na tela, a impressão sai sem custo nem margem; com "Documento interno", sai com a conta aberta de cada linha.',
    'Imprimir a visão "Documento interno" para entregar ao cliente — troque para a "Via do cliente" antes de imprimir, pois a impressão segue a visão que está na tela.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave
);
