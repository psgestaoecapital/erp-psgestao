-- 20261214050045 · aud8claudeps · EHS · /dashboard/ehs/setores (RD-95)
-- ONDA EHS: o formulário "Novo/Editar setor" tinha os campos "Nome" e "Descrição" SEM o "?"
-- (AjudaCampo). Esta migration é ADITIVA e idempotente: só acrescenta as 2 chaves de ajuda
-- que faltavam para esses campos em erp_ajuda_campo (texto de ajuda em linguagem do usuário).
-- Não toca estrutura, não toca dado de cliente. ON CONFLICT reaplica o texto (reexecutável).

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ehs.setores.form_nome',
   '/dashboard/ehs/setores',
   'Novo setor',
   'Nome',
   'Escreva o nome do setor como ele é conhecido na empresa.',
   'Identifica o setor nas listas, no inventário de riscos (PGR) e nos documentos de SST. Um nome claro evita setores repetidos com grafias diferentes.',
   'Almoxarifado · Produção · Expedição · Manutenção.',
   'Criar dois setores para a mesma área com nomes parecidos ("Produção" e "Produçao"): confira a lista antes de cadastrar um novo.',
   'ehs', 20, 1, 'publicado'),
  ('ehs.setores.form_descricao',
   '/dashboard/ehs/setores',
   'Novo setor',
   'Descrição (opcional)',
   'Descreva, em poucas palavras, o que é feito no setor e o que o diferencia dos demais.',
   'Ajuda quem monta o inventário de riscos a entender o ambiente do setor. É opcional: pode deixar em branco e preencher depois.',
   '"Área de armazenagem de materiais e separação de pedidos."',
   'Repetir o nome do setor no lugar da descrição — use este campo para contexto, não para repetir o rótulo.',
   'ehs', 21, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status;
