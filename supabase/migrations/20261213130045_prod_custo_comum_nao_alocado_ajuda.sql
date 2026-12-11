-- Indústria · Produção › Custo do produto (tela 79 · /dashboard/produtividade/custo-produto) · P0 Frioeste 10/12.
-- A correção do rateio dos passos comuns (PR #8471, fn__prod_custo_produto) passou a devolver, por origem, a parte
-- dos comuns AINDA NÃO alocada — os cortes da origem (ex.: a bola) que ainda não foram cadastrados. A tela agora
-- mostra esse valor como "Comuns ainda não distribuídos" e explica o que falta. O indicador novo precisa do "?"
-- (RD-95): esta migration cadastra a chave de ajuda.
-- ADITIVA e idempotente (ON CONFLICT (chave) DO NOTHING). Nenhuma estrutura, nenhum dado de cliente.
-- RD-52: arquivo em supabase/migrations + PR, acima da main, ≤ agora + 2 dias (faixa :45; renumerada 130045 acima do tip main 110045).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 (
  'producao.custo.nao_alocado',
  '/dashboard/produtividade/custo-produto',
  'Custo do produto',
  'Comuns ainda não distribuídos',
  'Não se preenche: é calculado. Mostra a parte dos passos comuns da origem (câmara, limpar osso etc.) que ainda não foi alocada a nenhum corte, porque nem todos os cortes da origem estão cadastrados.',
  'Deixa honesto o custo do corte: cada corte leva só a sua fração dos comuns (proporcional ao rendimento dele na origem inteira); o restante fica visível aqui, em vez de inflar o custo do único corte cadastrado. Cadastre os outros cortes da origem para zerar este valor.',
  'Ex.: só o coxão mole (≈19% da bola) está cadastrado → ele leva ≈19% dos comuns e ≈81% aparecem como não distribuídos até cadastrar os demais cortes.',
  'Pensar que este valor é um custo do corte: ele NÃO entra no custo por kg do corte; some sozinho quando os outros cortes da origem forem cadastrados.',
  'industria',
  80,
  'publicado'
 )
ON CONFLICT (chave) DO NOTHING;
