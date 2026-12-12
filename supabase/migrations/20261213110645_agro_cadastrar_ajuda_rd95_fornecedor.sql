-- RD-95: o campo Fornecedor do Cabeçalho do manejo (/dashboard/agro/rebanho/cadastrar) era o único
-- rótulo da seção sem "?" — ganha o AjudaCampo, igual aos irmãos. Aditiva e idempotente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.rebanho.cadastrar.fornecedor',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Fornecedor',
   'De quem os animais foram comprados (vendedor, fazenda ou leilão). Aparece só quando a origem é "Comprado".',
   'Registra a procedência da compra para a rastreabilidade sanitária (GTA), a conferência do custo de aquisição e o histórico de fornecedores.',
   'Ex.: "Fazenda Boa Vista" ou "Leilão Agropecuária 03/2026".',
   'Deixar o fornecedor em branco num lançamento de compra: a procedência some e a rastreabilidade sanitária fica incompleta.',
   'agro', 15, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
