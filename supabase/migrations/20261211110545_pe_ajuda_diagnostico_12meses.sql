-- PE — ajuda "?" (RD-95) dos campos novos do Diagnóstico automático de 12 meses (tela 1A).
-- Acompanha a tela que lê fn_pe_diagnostico_gerar/ler. Aditiva e idempotente (ON CONFLICT por chave).
-- Linguagem do usuário: o que é, para que serve, exemplo e erro comum. Rota compartilhada do planejamento.
insert into public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
values
  ('pe.diagnostico.painel', '/dashboard/_compartilhado/planejamento', 'Diagnóstico',
   'Onde estamos — últimos 12 meses',
   'Nada a preencher: o sistema traz sozinho os números reais da empresa dos últimos 12 meses fechados, mês a mês.',
   'Dá o ponto de partida do planejamento sem começar em planilha branca — cada cartão mostra o número, a variação e a série, e você toca para ver o gráfico grande na reunião.',
   'Receita, produção, pessoas e logística, cada um com o total, a média por mês e a seta de variação.',
   'Achar que é para digitar: aqui ninguém digita; se faltar número, o cartão diz por que e aponta onde ver.',
   'industrial', 25, 'publicado'),
  ('pe.diagnostico.atualizar', '/dashboard/_compartilhado/planejamento', 'Diagnóstico',
   'Atualizar números',
   'Clique para recalcular o retrato de 12 meses com os lançamentos mais recentes.',
   'Garante que a reunião use o dado mais fresco; mostra até que dia cada bloco tem informação ("dado até").',
   'Lançou as notas de ontem e quer o retrato já contando com elas: clique em Atualizar números.',
   'Clicar toda hora: o retrato muda pouco no mesmo dia; atualize quando novos lançamentos entrarem.',
   'industrial', 26, 'publicado'),
  ('pe.diagnostico.virar_fofa', '/dashboard/_compartilhado/planejamento', 'Diagnóstico',
   'Virar ponto da FOFA',
   'Transforma o número do cartão num ponto da FOFA, já com a evidência anexada; ajuste o quadrante e o texto antes de salvar.',
   'Liga o diagnóstico à análise: uma força/fraqueza nasce com o dado que a prova, não com achismo.',
   'Receita caiu 8% vs. os 6 meses anteriores → vira uma Fraqueza, com a variação registrada como evidência.',
   'Mudar o texto a ponto de perder a evidência: edite o texto, mas mantenha o número que originou o ponto.',
   'industrial', 27, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
