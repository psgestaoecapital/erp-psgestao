-- P&M · /dashboard/pm/margem-job — RD-95: "?" nos 2 indicadores novos do painel "Custo do mês por fonte".
-- A tela passa a ler fn_pm_job_margem (#6625) e mostrar: (1) o custo de terceiros NÃO vinculado do mês (títulos de
-- fornecedor sem elo a nenhum job/evento, para a agência ver o que falta ligar) e (2) o selo da mídia aguardando a
-- Z3 (pm.pi_autorizado ainda não existe — RD-38: dado indisponível explícito, não estima nem zera em silêncio).
-- ADITIVA (RD-94.1-c): só texto de ajuda novo em erp_ajuda_campo; não altera tabela/função nem toca dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.margem.nao_vinculado', 'Margem por job', 'Custo de terceiros não vinculado no mês',
  'Nada a preencher: soma os títulos a pagar do mês corrente que ainda não foram ligados a nenhum job (nem a evento).',
  'Mostra quanto de custo de fornecedor do mês ainda está fora da margem por job — o que falta vincular para a rentabilidade ficar completa. Enquanto não vincular, esse valor não entra no custo de nenhum job.',
  'R$ 3.907,40 em 7 títulos de novembro ainda sem job — ao vincular cada um ao seu job, o custo some daqui e entra na margem.',
  'Achar que a margem já está completa ignorando este valor: títulos não vinculados ficam de fora do custo do job.', 50, '/dashboard/pm/margem-job'),
 ('pm.margem.midia', 'Margem por job', 'Custo de mídia (PI)',
  'Nada a preencher: o custo de mídia vem do PI (pedido de inserção) autorizado, que ainda não existe no sistema (Z3).',
  'Hoje a mídia entra na margem como "dado ainda não disponível" (RD-38): o sistema não estima nem zera em silêncio. Quando o PI autorizado passar a gerar o título na GE, este valor passa a somar no custo do job.',
  'Enquanto a Z3 não entra, a linha fica "aguardando PI autorizado (Z3)" sem número.',
  'Tratar a mídia como R$ 0: o valor não é zero, é desconhecido até o PI autorizado existir.', 60, '/dashboard/pm/margem-job')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
