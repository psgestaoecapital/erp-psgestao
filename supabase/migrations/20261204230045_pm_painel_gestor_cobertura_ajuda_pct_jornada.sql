-- P&M · tela 12 · req 4fc0e873 · RD-95
-- Atualiza a ajuda ("?") do indicador "Cobertura de apontamento" do Painel do gestor
-- para explicar o novo % da jornada (cobertura por pessoa = horas ÷ jornada×dias úteis).
-- Idempotente: só UPDATE do texto de um registro já existente (0 linhas se ausente).
-- Sem DDL, sem dado de cliente. Reusa a chave existente pm.painel_gestor.cobertura.

UPDATE public.erp_ajuda_campo
SET
  o_que_preencher = 'Lista a equipe e, na janela escolhida, mostra por pessoa: horas e dias apontados, o % da jornada coberto (horas ÷ jornada diária × dias úteis da janela) e quem está sem apontamento.',
  para_que_serve  = 'Mede a disciplina e a cobertura do apontamento: destaca em vermelho quem não lançou horas e mostra, em % da jornada, quem está longe da carga esperada no período.',
  exemplo         = '"31% da jornada" = apontou ~12,5 h das 40 h esperadas na semana (8 h/dia × 5 dias úteis). Acima de 100% = apontou mais que a jornada.',
  erro_comum      = 'Cobrar quem está "sem apontamento" ou com % baixo sem conferir a janela e a jornada cadastrada na equipe: sem jornada, o % não aparece. Troque para 7/30 dias antes de concluir.',
  atualizado_em   = now()
WHERE chave = 'pm.painel_gestor.cobertura';
