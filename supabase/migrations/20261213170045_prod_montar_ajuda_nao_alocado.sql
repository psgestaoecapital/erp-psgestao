-- Produção · Montar produto (P0 Frioeste 10/12, CEO com o gerente de produção):
-- a tela "Custo do produto" já mostra "Comuns ainda não distribuídos" (não-alocado) — PR #8664 (campo
-- custo_comum_nao_alocado_peca de fn__prod_custo_produto). Esta migration só acrescenta o texto do "?"
-- (RD-95) para o MESMO indicador agora espelhado na tela "Montar produto" (/dashboard/produtividade/montar).
-- Aditiva e idempotente: só INSERT na chave nova em erp_ajuda_campo; nada é alterado nem removido.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/produtividade/montar', 'Montar produto', 'industria', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('producao.montar.r_nao_alocado', 34, 'Comuns ainda não distribuídos',
   'Não se preenche: é calculado. Mostra a parte dos passos comuns da origem (câmara, limpar osso etc.) que ainda não foi alocada a nenhum corte, porque nem todos os cortes da origem estão cadastrados.',
   'Deixa honesto o custo do corte: cada corte leva só a sua fração dos comuns (proporcional ao rendimento dele na origem inteira); o restante fica visível aqui, em vez de inflar o custo do único corte cadastrado. Cadastre os outros cortes da origem para zerar este valor.',
   'Ex.: só o coxão mole (≈19% da bola) está cadastrado → ele leva ≈19% dos comuns e ≈81% aparecem como não distribuídos até cadastrar os demais cortes.',
   'Pensar que este valor é um custo do corte: ele NÃO entra no custo por peça do corte; some sozinho quando os outros cortes da origem forem cadastrados.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
