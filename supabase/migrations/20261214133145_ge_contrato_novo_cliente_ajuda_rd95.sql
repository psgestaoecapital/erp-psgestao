-- GE · Contratos · chamado #14960 (cliente novo sem sair da tela) · RD-95
-- "?" do campo Cliente do modal "Novo Contrato" em /dashboard/contratos.
-- Aditiva e idempotente: só acrescenta a chave de ajuda se ela ainda não existir.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.contrato.novo.cliente', '/dashboard/contratos', 'Contratos', 'Cliente do contrato',
   'Busque o cliente pelo nome ou CPF/CNPJ. Não achou? Clique em "Cadastrar cliente" na própria lista e informe nome e documento — o cliente é criado e já fica escolhido, sem sair desta tela.',
   'Define para quem é o contrato. O cadastro rápido evita abrir outra tela quando o cliente ainda não existe.',
   'Padaria do João — ou 12.345.678/0001-90',
   'Deixar sem cliente: o contrato precisa de um cliente escolhido para ser incluído.',
   'gestao_empresarial', 2, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
