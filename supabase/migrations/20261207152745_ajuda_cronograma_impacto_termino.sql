-- Hub §317 (tela 317 · req 170666ce "Atraso em tarefa mostra o impacto no término da obra"):
-- chave de ajuda RD-95 do novo indicador "Impacto no término" (atraso/antecipação do término
-- previsto da obra frente à linha de base, em dias).
-- Aditiva e idempotente: só insere/atualiza a linha de ajuda; não toca estrutura nem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'projetos.cronograma.ind_impacto_termino',
  '/dashboard/projetos/obras/[id]/cronograma',
  'Cronograma da obra',
  'Impacto no término',
  'Nada a preencher: o sistema calcula.',
  'Quanto o término previsto da obra (o fim da última tarefa) está atrasado ou adiantado frente à linha de base. Mede o efeito acumulado dos atrasos das tarefas no fim da obra, não só o atraso de cada uma.',
  '+12 d: a última tarefa termina 12 dias depois do que a linha de base previa. "No prazo": o término bate com a base.',
  'Confundir com "Fora da linha de base" (quantas tarefas atrasaram): aqui é o impacto no término final da obra, em dias.',
  'hub_construcao',
  23,
  1,
  'publicado'
)
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  ordem           = EXCLUDED.ordem,
  status          = EXCLUDED.status;
