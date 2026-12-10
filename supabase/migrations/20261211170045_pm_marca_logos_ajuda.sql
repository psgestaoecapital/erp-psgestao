-- P&M · Kit da marca (PRIORIDADE 01/07 · req 4b6149b2 · fatia logos): "?" (RD-95) do campo "Logos" da aba "Marca"
-- no cadastro do cliente (tela de Produção, rota /dashboard/producao). A coluna `logos` já existe na fundação
-- (migration 20261201160145) como lista {nome, url}; esta fatia liga a UI. Texto na linguagem do usuário.
-- Aditivo e idempotente (só acrescenta a chave nova do catálogo de ajuda; não altera dado de cliente).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.marca.logos','/dashboard/producao','Marca do cliente','Logos','Os logos oficiais da marca, cada um com um nome e o link do arquivo na nuvem.','Deixa o logo certo à mão para a criação e a revisão das peças do cliente.','Logo principal · https://…','Colar um link que pede login ou está quebrado — use um link que abre direto.','pm',45,'publicado')
ON CONFLICT (chave) DO NOTHING;
