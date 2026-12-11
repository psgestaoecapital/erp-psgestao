-- Hub de Projetos · Quantitativo (tela 336): texto do "?" (RD-95) da caixa "Mostrar valores" do documento interno
-- (pedido do CEO em 11/12/2026, na Tryo: o relatório interno sai só com quantidades; valores só quando marcado).
-- Só dado, aditivo e idempotente. Sem nome de sistema de terceiros (RD-100).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.mostrar_valores', 16, 'Mostrar valores',
    'Desmarcado (padrão): o documento — interno e via do cliente — mostra só os materiais e as quantidades. Marcado: aparecem custo unitário, custo total e a conta aberta de cada linha. A escolha fica guardada neste aparelho.',
    'Permite entregar o quantitativo para a equipe de obra e para compras sem expor custos, e ver os valores só quando for analisar o orçamento.',
    'Para mandar a lista ao encarregado: deixe desmarcado e use "Imprimir / PDF". Para conferir a margem: marque "Mostrar valores".',
    'Imprimir com "Mostrar valores" marcado e entregar para quem não deve ver custos: confira a caixa antes de imprimir.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- (11/12, mesma tarde) Estoque × compra e base do cálculo: textos do "?" das colunas novas.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.col_estoque', 44, 'Em estoque',
    'Não se preenche: é o saldo atual do produto no estoque da empresa, na mesma unidade da conta.',
    'Cruza o que a obra precisa com o que já existe: a coluna "Comprar" desconta este saldo e mostra só o que falta, em embalagens inteiras.',
    'A obra precisa de 0,6 CX de parafuso e há 2 CX em estoque: aparece "tem em estoque" e nada a comprar.',
    'Saldo zerado porque as entradas de compra não foram lançadas no estoque: lance as notas de compra para o cruzamento valer.'),
  ('projetos.quantitativo.base_calculo', 43, 'Base do cálculo',
    'Não se preenche: lista os serviços do catálogo que estão no orçamento, com a medida de cada um (m², metro, unidade).',
    'Mostra de onde saem as quantidades: medida do serviço × consumo de cada material na composição do catálogo (com a perda). Vale para qualquer serviço — forro, drywall, piso, pintura, elétrica, alvenaria.',
    'Forro ST 100 m² × 1,08 m² de placa por m² = 108 m² de placa → 50 placas de 2,16 m².',
    'Serviço sem composição no catálogo não gera material: cadastre a composição (materiais e consumo por unidade) no catálogo de serviços.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
