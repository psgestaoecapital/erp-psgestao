-- RD-95: "?" na seleção de áreas (cabeçalho "selecionar todas" + caixa por linha) da tela /dashboard/agro/areas.
-- Aditiva e idempotente: insere a chave de ajuda agro.areas.selecionar (texto do banco, lido por fn_ajuda_campo_listar).
-- A mesma chave cobre a caixa do cabeçalho e as caixas de cada linha (ambas dentro da <table>).
INSERT INTO erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('agro.areas.selecionar',
   '/dashboard/agro/areas',
   'Agro · Áreas',
   'Selecionar áreas',
   'Marque a caixa de cada área (ou a caixa do cabeçalho para marcar todas as ativas de uma vez) para escolher quais áreas receberão a atribuição de linha de negócio em lote.',
   'Permite agir sobre várias áreas ao mesmo tempo: depois de marcar, use "Atribuir linha aos selecionados" para alocar ou desalocar a linha de negócio de todas as áreas marcadas sem editar uma por uma.',
   'Ex.: marcar os três piquetes e atribuir a linha "Gado"; ou marcar a caixa do topo para selecionar todas as áreas ativas da lista.',
   'Marcar áreas e esquecer de clicar em "Atribuir" não muda nada; já aplicar com a seleção errada altera a linha de áreas que você não queria — confira os itens marcados antes de confirmar.',
   'agro',
   13,
   1,
   'publicado')
ON CONFLICT (chave) DO NOTHING;
