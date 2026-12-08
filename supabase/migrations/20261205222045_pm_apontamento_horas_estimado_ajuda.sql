-- P&M · tela 12 (Apontamento de Horas · /dashboard/pm/apontamento-horas) — "?" (RD-95) do novo indicador
-- "Horas × estimado" por job, em tempo real, com alerta em 80% do estimado.
-- Aditiva e idempotente (upsert por chave). Sem dado de empresa.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.apontamento.horas_estimado','/dashboard/pm/apontamento-horas','Indicadores','Horas × estimado do job',
   'Nada a preencher: escolha um job acima e este indicador mostra sozinho quanto já foi lançado contra as horas estimadas do job.',
   'Avisar cedo quando o job se aproxima do que foi orçado em horas: fica em atenção ao passar de 80% do estimado e em vermelho quando estoura, para você renegociar ou segurar antes de comer a margem.',
   'Job estimado em 12 h com 10 h lançadas aparece como "10 h de 12 h · 83%" em atenção; ao passar de 12 h, mostra quanto estourou.',
   'Achar que é meta do dia: é o acumulado do job inteiro. Jobs sem horas estimadas não mostram a barra — defina a estimativa no job.',
   'pm',22,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
