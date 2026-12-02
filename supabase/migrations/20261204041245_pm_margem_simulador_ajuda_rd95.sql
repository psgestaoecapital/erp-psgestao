-- RD-95: ajuda ("?") dos campos novos do Simulador de cenários (what-if) da tela Margem por Job (tela 13).
-- Companheira da PR de tela (front) — "tela numa PR, banco em outra" (CEO 29/11). Aditiva e idempotente.
-- Os demais campos do simulador reusam chaves já existentes (pm.margem.col_job/col_valor/col_custo/kpi_lucro/kpi_margem).
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
VALUES
  ('pm.margem.sim_tela', '/dashboard/pm/margem-job', 'Margem por job', 'pm',
   'Simulador de cenários (e se?)',
   'Nada é salvo aqui. Escolha um job e mude o preço (orçamento), o custo (contratação) e a meta de margem para ver o resultado.',
   'Testar, antes de fechar, se um preço ou uma contratação protege a margem do job — sem alterar o job.',
   'Simular o job "Landing page" com preço R$ 8.128,20 e custo R$ 4.064,10 para ver a margem chegar a 50%.',
   'Achar que o simulador grava o novo preço: ele é só de leitura; para mudar o job de verdade, edite o job.',
   10),
  ('pm.margem.sim_meta', '/dashboard/pm/margem-job', 'Margem por job', 'pm',
   'Meta de margem (%)',
   'A margem percentual que você quer garantir no job (ex.: 50). Aceita de 0 a 99.',
   'Serve de alvo do simulador: a partir dela ele calcula o preço mínimo e o custo máximo para o job ficar no verde.',
   '50 para pedir metade de margem; 30 para uma meta mais folgada.',
   'Digitar o valor em reais no lugar do percentual — aqui é só o número da margem, sem R$.',
   11),
  ('pm.margem.sim_preco_min', '/dashboard/pm/margem-job', 'Margem por job', 'pm',
   'Preço mínimo para a meta',
   'Campo calculado: o menor preço que, mantendo o custo atual, faz o job bater a meta de margem. Você não digita.',
   'Mostra na hora quanto cobrar para proteger a margem — a conta é preço = custo ÷ (1 − meta).',
   'Custo R$ 4.064,10 e meta 50% → preço mínimo R$ 8.128,20.',
   'Cobrar abaixo desse preço e ainda esperar a meta: abaixo dele a margem fica menor que a meta.',
   12)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, vertical = EXCLUDED.vertical, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, ordem = EXCLUDED.ordem,
  versao = public.erp_ajuda_campo.versao + 1, atualizado_em = now();
