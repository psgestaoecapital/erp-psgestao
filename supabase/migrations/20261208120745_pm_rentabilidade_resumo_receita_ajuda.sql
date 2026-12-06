-- P&M · tela 114 (Rentabilidade) · R2 (doc V32 · PM-R R2) — RESUMO DA RECEITA POR ENTREGA.
-- A tela passa a consolidar a "Receita por entrega" (já repartida do fee) somando por SERVIÇO ou por CLIENTE/FEE.
-- É só leitura e client-side (roll-up das linhas de fn_pm_receita_por_entrega); esta migration só semeia as chaves
-- de ajuda RD-95 ("?" dos campos do novo bloco). ADITIVA e IDEMPOTENTE: não cria/altera estrutura, função, permissão
-- nem dado de cliente; não toca fn_demo_reset. Code: desenvolvedor_5_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('pm.receita_entrega.resumo_dimensao','Receita por entrega','Somar por',
 'Escolha como consolidar a receita do mês: por serviço (ex.: Reels, Carrossel) ou por cliente/fee.',
 'Dá a visão somada da receita por entrega — por onde entra mais receita no mês, por tipo de serviço ou por cliente.',
 '"Serviço" para ver quanto cada formato representa; "Cliente / fee" para ver o peso de cada contrato.',
 'Comparar a soma por serviço com a soma por cliente e estranhar a diferença de linhas: o total em R$ é o mesmo nos dois.',
 11,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.resumo_grupo','Receita por entrega','Serviço ou cliente/fee',
 'Não se preenche. Cada linha é um serviço (quando somado por serviço) ou um cliente/fee (quando somado por cliente).',
 'Identifica o grupo cuja receita foi somada no período.',
 'Carrossel, Reels… ou Clínica Sorriso Vale, Café Serra Azul…',
 'Ver "(sem serviço)"/"(sem cliente)": são linhas sem esse dado; cadastre o escopo do contrato para abrir por serviço.',
 12,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.resumo_receita','Receita por entrega','Receita somada',
 'Valor automático. Soma da receita do mês atribuída a esse serviço (ou cliente/fee) após repartir o fee dos contratos.',
 'Mostra quanto cada serviço (ou cliente) representou da receita recorrente do mês.',
 'R$ 3.000,00 em Carrossel somando todos os contratos no mês.',
 'Somar grupos de meses diferentes: o resumo é sempre do mês de referência escolhido acima.',
 13,'/dashboard/pm/rentabilidade','pm','publicado'),
('pm.receita_entrega.resumo_participacao','Receita por entrega','Participação',
 'Valor automático. Quanto esse serviço (ou cliente/fee) representa da receita distribuída do mês, em porcentagem.',
 'Mostra a concentração da receita: quais serviços ou clientes puxam a maior fatia do mês.',
 'Clínica Sorriso Vale com 40,5% da receita do mês.',
 'Esperar que as participações somem mais ou menos de 100%: o total sempre fecha em 100% da receita distribuída.',
 14,'/dashboard/pm/rentabilidade','pm','publicado')
ON CONFLICT (chave) DO NOTHING;
