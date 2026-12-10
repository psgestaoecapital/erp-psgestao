-- P&M · Produção/Jobs (tela 101) · req acfa5bf5 (blueprint_tela_requisito acfa5bf5)
-- "Pré-preencher contato/responsável herdados do cliente; editável só quando muda; só registro novo."
--
-- Fatia CONTATO do Job: a tela de Produção (/dashboard/producao) passa a guardar o "Contato do cliente"
-- no job. Hoje agency_jobs já tem responsavel_id (herança de responsável saiu na mesma PR, front-only);
-- faltava a coluna de contato. Esta migration só ACRESCENTA a coluna (aditiva) e a ajuda "?" do campo.
--
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da última da main).
-- Aditiva e idempotente: ADD COLUMN IF EXISTS / ON CONFLICT DO NOTHING. Não altera RLS (a coluna herda a
-- RLS por company_id já existente de agency_jobs), não mexe em dinheiro, não é salário/custo (sem GRANT por
-- coluna). Nenhum dado de cliente é alterado.

-- 1) Coluna de contato do cliente no job (texto livre: nome, e-mail ou telefone).
ALTER TABLE public.agency_jobs ADD COLUMN IF NOT EXISTS contato text;
COMMENT ON COLUMN public.agency_jobs.contato IS
  'P&M (req acfa5bf5): contato do cliente para este job. Pré-preenchido do cadastro do cliente '
  '(agency_clientes.contato_principal) quando vazio; editável. Texto livre (nome, e-mail ou telefone).';

-- 2) Ajuda "?" (RD-95) do campo novo "Contato do cliente" no formulário de job.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.job.contato', 'Produção',
  'Contato do cliente',
  'Quem fala pelo cliente neste job (nome, e-mail ou telefone). Já vem preenchido com o contato do cadastro do cliente — troque se neste job o contato for outro.',
  'Evita redigitar o contato em cada job: ao escolher o cliente, o contato principal do cadastro é herdado automaticamente (só quando o campo está vazio — nunca apaga o que você digitou). Fica salvo no job para quem for executar saber com quem falar.',
  'Cliente "Padaria do Zé" tem contato principal "maria@padaria.com" no cadastro: ao criar o job e escolher esse cliente, o contato já aparece preenchido. Se quem acompanha este job for o João, troque para "joao@padaria.com".',
  'Apagar o contato herdado achando que é obrigatório redigitar: ele já vem do cadastro do cliente e pode ficar como está.',
  9, '/dashboard/producao')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
