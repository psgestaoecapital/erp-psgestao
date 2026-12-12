-- RD-95: os dois filtros do topo da tela /dashboard/custo-industrial (Regime tributário e Produto)
-- ganham o "?" do componente padrão AjudaCampo. Auditoria do Eng. Chefe 11/12: a tela tinha "?" em
-- 0 de 2 campos. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE); só semeia texto de ajuda,
-- não toca estrutura nem dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('custo_industrial.regime',
   '/dashboard/custo-industrial', 'Filtros do topo', 'Regime tributário',
   'Escolha o regime da empresa: Lucro Real ou Lucro Presumido. É o regime que define como os tributos são calculados na simulação.',
   'Muda toda a conta de tributos da tela: no Lucro Real há crédito de PIS/COFINS sobre as compras (não cumulativo); no Presumido não há esse crédito (cumulativo). A carga e as margens mudam conforme o regime.',
   'Ex.: escolha "Lucro Real" para ver o efeito dos créditos de PIS/COFINS sobre a matéria-prima.',
   'Comparar margens entre dois produtos deixando regimes diferentes selecionados — fixe o regime antes de comparar.',
   'industria', 1, 'publicado'),
  ('custo_industrial.produto',
   '/dashboard/custo-industrial', 'Filtros do topo', 'Produto',
   'Selecione o produto cujo custo e carga tributária você quer analisar. A tela recalcula todos os quadros para o produto escolhido.',
   'Troca o produto base de toda a análise (mapa de custos, ficha técnica, tributos, DRE e simulador) sem sair da tela.',
   'Ex.: escolha "Linguiça Calabresa 1kg" para ver o waterfall de custo por kg desse item.',
   'Ler os números de um quadro sem conferir qual produto está selecionado no topo — todos os quadros seguem este filtro.',
   'industria', 2, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
