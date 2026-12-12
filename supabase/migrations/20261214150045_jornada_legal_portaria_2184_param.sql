-- RD-107 · Portaria MTE 2.184/2026 — FUNDAÇÃO de parâmetros (DSR avulso/tarefa-peça, valor-hora, compensação CCT/ACT)
-- (aditiva, NADA é recalculado: nenhum cálculo/escala/folha lê estes parâmetros ainda — as telas de folha/ponto
--  passam a LER em fatias seguintes, igual à fundação da Portaria 2.041 em 20261213151145).
--
-- Norma: Portaria MTE 2.184/2026 (DOU 11/12/2026) — ALTERA as Portarias MTE 2.041/2026 e 2.141/2026, no contexto
-- da EC 141/2026 (fim da escala 6x1) e do Decreto 13.173/2026. Vigência da portaria: 11/12/2026; os reajustes de
-- jornada/valor-hora acompanham a redução da jornada semanal (42h) a partir de 16/12/2026.
-- Fonte oficial: https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1
--
-- O QUE A 2.184 ACRESCENTA (resumo do radar RD-107, norma PORTARIA-MTE-2.184/2026):
--  • horista/diarista/tarefa/peça mantêm a REMUNERAÇÃO MENSAL — a unidade (valor-hora/dia/tarefa) é reajustada
--    em 16/12/2026 para compensar a redução da jornada semanal;
--  • DSR de TAREFA/PEÇA = produção da semana ÷ dias efetivamente trabalhados;
--  • DSR do trabalhador AVULSO = 19,05% (16/12/2026 a 15/12/2027) e 20% a partir de 16/12/2027;
--  • ACT/CCT pode compensar o repouso de empregados ALOJADOS e, por 180 dias, de OUTRAS categorias.
--
-- RD-107 §2: regra legal é PARÂMETRO com base legal citada, nunca número cravado no código. Parâmetro cujo
-- ENQUADRAMENTO ainda depende de confirmação (CCT/ACT) entra com a_confirmar=true e NÃO é aplicado em cálculo
-- até confirmação. A tabela/função já existem (20261213151145); esta PR só ACRESCENTA linhas (idempotente).

INSERT INTO public.erp_param_jornada_legal
  (chave, vigencia_inicio, vigencia_fim, valor_num, valor_texto, unidade, base_legal, link_oficial, a_confirmar, observacao)
VALUES
  -- DSR do trabalhador AVULSO: percentual sobre a remuneração (valor explícito na norma → confirmado)
  ('dsr_avulso_percentual', '2026-12-16', '2027-12-15', 19.05, NULL, 'percentual',
     'Portaria MTE 2.184/2026 (altera Portaria MTE 2.141/2026) — DSR do trabalhador avulso: 19,05% de 16/12/2026 a 15/12/2027',
     'https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1', false,
     'Percentual do repouso semanal remunerado do avulso, reflexo da jornada de 42h pós-EC 141.'),
  ('dsr_avulso_percentual', '2027-12-16', NULL, 20, NULL, 'percentual',
     'Portaria MTE 2.184/2026 (altera Portaria MTE 2.141/2026) — DSR do trabalhador avulso: 20% a partir de 16/12/2027',
     'https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1', false,
     'Acompanha a jornada de 40h a partir de 16/12/2027.'),

  -- DSR de TAREFA/PEÇA: fórmula explícita na norma → confirmado (regra textual, consumida no cálculo em fatia seguinte)
  ('dsr_tarefa_peca_regra', '2026-12-16', NULL, NULL, 'producao_semanal / dias_trabalhados', 'regra',
     'Portaria MTE 2.184/2026 — DSR de tarefa/peça = produção da semana dividida pelos dias efetivamente trabalhados',
     'https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1', false,
     'Base de cálculo do repouso para remuneração por tarefa/peça.'),

  -- VALOR-HORA/unidade reajustado em 16/12/2026 para manter a remuneração MENSAL (regra textual; o divisor
  -- salário-hora por vigência vive em erp_param_divisor_salario_hora, #8461)
  ('valor_hora_unidade_reajuste', '2026-12-16', NULL, NULL, 'manter_remuneracao_mensal', 'regra',
     'Portaria MTE 2.184/2026 — horista/diarista/tarefa/peça: unidade reajustada em 16/12/2026 para manter a remuneração mensal com a jornada de 42h',
     'https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1', false,
     'O divisor salário-hora por vigência é parametrizado em erp_param_divisor_salario_hora (#8461); esta linha registra a regra de manutenção do salário mensal.'),

  -- Compensação de repouso por ACT/CCT: enquadramento depende de instrumento coletivo → a_confirmar (evita alerta falso)
  ('repouso_compensacao_cct_act', '2026-12-11', NULL, NULL, 'alojados_sempre; outras_categorias_180_dias', 'regra',
     'Portaria MTE 2.184/2026 — ACT/CCT pode compensar o repouso de empregados alojados e, por 180 dias, de outras categorias',
     'https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=600&pagina=1', true,
     'Enquadramento depende do CCT/ACT da empresa e do prazo de 180 dias; confirmar antes de suprimir alerta de repouso semanal. Serve para NÃO acusar descumprimento falso quando há compensação prevista.')
ON CONFLICT (chave, vigencia_inicio) DO NOTHING;
