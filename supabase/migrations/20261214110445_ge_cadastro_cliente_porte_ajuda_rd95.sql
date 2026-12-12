-- GE · Cadastro de cliente · classificação "Porte" (req c9ac1386 · Origem/Segmento/Porte/Região) · RD-95
-- "?" do novo campo Porte no PessoaForm (grava em erp_clientes.porte, coluna já existente).
-- Aditiva e idempotente: só acrescenta a chave de ajuda se ela ainda não existir.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('cadastros.pessoa.porte', '/dashboard/cadastros/pessoa', 'Dados comerciais do cliente', 'Porte do cliente',
   'Escolha o porte do cliente: Microempresa, Pequeno, Médio ou Grande.',
   'Classifica a carteira por tamanho — ajuda a filtrar relatórios e a priorizar atendimento, junto com Origem e Segmento.',
   'Pequeno',
   'Confundir porte (tamanho da empresa) com regime tributário — são campos diferentes.',
   'cadastros', 37, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
