-- RD-95 · tela 135 (P&M · Tempo medido) · req de05cacd · /dashboard/pm/apontamento-horas
-- Fatia de fechamento do req de05cacd: o requisito pede que o tempo padrão aprendido seja "usado no preço
-- sugerido, na previsão de estouro e na prova do ganho 4–5×". O backend já usa (fn_pm_preco_sugerido com
-- fonte_horas='tempo_padrao' e fn_pm_projecao_ritmo com estimativa_fonte='tempo_padrao', ambos na main), mas a
-- tela 135 só MOSTRAVA o número. Esta migration cadastra o "?" do novo rodapé que explica e liga (1 toque) o
-- tempo padrão ao preço sugerido e à previsão de estouro. Aditiva e idempotente (ON CONFLICT (chave) DO NOTHING).

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT '/dashboard/pm/apontamento-horas','pm.apontamento.tempo_padrao_usos','P&M','pm',2,'Onde o tempo padrão é usado','publicado',1,
  'Não se preenche — é só uma explicação. O tempo padrão aprendido por serviço é a soma das etapas maduras (4+ medições).',
  'Mostra que o tempo padrão não fica só nesta tela: ele vira a base de horas do preço sugerido quando o serviço ainda não tem horas apontadas, a estimativa da previsão de estouro quando o job não tem uma informada, e a referência para provar o ganho 4–5× com IA.',
  'Post feed · total aprendido 11,8h → é a base de horas que o Preço sugerido usa enquanto o serviço não tem apontamentos.',
  'Achar que o número é só informativo — clique em "preço sugerido" ou "previsão de estouro" para ver o mesmo tempo em uso.'
ON CONFLICT (chave) DO NOTHING;
