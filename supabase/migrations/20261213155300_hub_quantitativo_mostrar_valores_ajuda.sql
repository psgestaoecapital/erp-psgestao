-- Hub de Projetos · Quantitativo (tela 336): texto do "?" (RD-95) da caixa "Mostrar valores" do documento interno
-- (pedido do CEO em 11/12/2026, na Tryo: o relatório interno sai só com quantidades; valores só quando marcado).
-- Só dado, aditivo e idempotente. Sem nome de sistema de terceiros (RD-100).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.mostrar_valores', 16, 'Mostrar valores',
    'Desmarcado (padrão): o documento interno mostra só os materiais e as quantidades. Marcado: aparecem custo unitário, custo total e a conta aberta de cada linha. A escolha fica guardada neste aparelho.',
    'Permite entregar o quantitativo para a equipe de obra e para compras sem expor custos, e ver os valores só quando for analisar o orçamento.',
    'Para mandar a lista ao encarregado: deixe desmarcado e use "Imprimir / PDF". Para conferir a margem: marque "Mostrar valores".',
    'Imprimir com "Mostrar valores" marcado e entregar para quem não deve ver custos: confira a caixa antes de imprimir.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
