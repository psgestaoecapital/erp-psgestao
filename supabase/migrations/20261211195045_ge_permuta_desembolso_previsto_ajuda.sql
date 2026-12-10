-- HUB-2 fatia 3 (CEO 03/12 "Permutas × Hub × Financeiro: desembolso previsto").
-- Ajuda RD-95 ("?") do painel "Desembolso previsto" da ficha da permuta (rota viva
-- /dashboard/gestao-empresarial/permutas): a aba que mostra, mês a mês, o desembolso previsto
-- do contrato pelas parcelas (hub_permuta_parcela) e o indicador "A desembolsar".
-- Aditiva, idempotente e só TEXTO de ajuda: NÃO toca dado de cliente, estrutura (DDL),
-- RLS/permissão nem dinheiro (a projeção na tela é só leitura; não lança título).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'gestao_empresarial', 'publicado'
FROM (VALUES
 ('ge.permutas.desembolso.aba', 'Desembolso previsto',
  'Desembolso previsto (mês a mês)',
  'Nada a preencher — é uma visão de leitura. As parcelas vêm do contrato lido ou do fichário.',
  'Mostra, mês a mês, quanto esta permuta deve desembolsar: o total previsto (todas as parcelas), o que já foi pago (parcela baixada) e o que ainda falta pagar (a desembolsar). É a base do fluxo de caixa previsto — só entra no fluxo da empresa quando você liga "Incluir no fluxo previsto".',
  'Um contrato com 10 parcelas de R$ 60.000 aparece como 10 meses de R$ 60.000; ao baixar a parcela de fevereiro, fevereiro passa a mostrar "pago R$ 60.000" e o total "a desembolsar" cai R$ 60.000.',
  'Achar que esta tela lança conta a pagar: ela só projeta pelas parcelas do contrato; nenhum título é criado aqui.',
  506, '/dashboard/gestao-empresarial/permutas'),
 ('ge.permutas.desembolso.a_desembolsar', 'Desembolso previsto',
  'A desembolsar',
  'Nada a preencher — é um indicador calculado.',
  'Soma das parcelas desta permuta que ainda não foram baixadas (pagas). É o quanto falta sair do caixa por este contrato; o "já desembolsado" abate o previsto total.',
  'Previsto total R$ 600.000, já desembolsado R$ 60.000 → a desembolsar R$ 540.000.',
  'Comparar com o previsto total sem olhar o já desembolsado: o que importa para o caixa futuro é só o "a desembolsar".',
  507, '/dashboard/gestao-empresarial/permutas')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
