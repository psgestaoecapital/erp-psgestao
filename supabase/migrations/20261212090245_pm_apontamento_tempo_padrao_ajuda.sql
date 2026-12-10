-- RD-95 · tela 135 (P&M · Tempo medido) · req de05cacd · /dashboard/pm/apontamento-horas
-- Nova seção "Tempo padrão por serviço e etapa (aprendido · 4 semanas)": a agência aprende o próprio
-- tempo padrão pela mediana das etapas concluídas (fn_pm_servico_etapa_tempo_padrao, já na main). Esta
-- migration só cadastra o "?" da seção. Aditiva e idempotente (ON CONFLICT (chave) DO NOTHING).

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT '/dashboard/pm/apontamento-horas','pm.apontamento.tempo_padrao','P&M','pm',1,'Tempo padrão por serviço e etapa','publicado',1,
  'Não se preenche — é calculado sozinho pela mediana das etapas concluídas nas últimas 4 semanas, por serviço e etapa.',
  'Mostra quanto cada etapa de cada serviço costuma levar na SUA agência, para estimar prazo e capacidade sem chutar números de mercado.',
  'Post feed · Criação: 4,2h (9 medições); Revisão interna: 1,2h.',
  'Confiar numa etapa com poucas medições — abaixo de 4 ela aparece como "aprendendo" e ainda não é um padrão.'
ON CONFLICT (chave) DO NOTHING;
