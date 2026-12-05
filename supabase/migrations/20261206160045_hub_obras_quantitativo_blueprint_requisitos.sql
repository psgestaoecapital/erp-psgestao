-- CEO 03/12 (urgente) — "Gerar quantitativo e 3 vias" para quem orça pelo catálogo de serviços
-- (prestadoras de serviço e empreiteiras). Antes da primeira PR de tela, os requisitos ficam
-- registrados no BLUEPRINT VIVO (blueprint_tela_requisito, vertical hub_projetos, tela 336),
-- para os Codes e a auditoria seguirem a mesma fonte. A área REUSA o estoque, a composição de
-- serviço (BOM), a solicitação de compra, o RDO e o resultado por obra já existentes — nada aqui
-- recria estrutura existente.
-- RD-100: linguagem de engenharia/empreitada, sem nome de terceiros nem de pessoas.
-- Aditiva e idempotente (guarda NOT EXISTS pela chave natural vertical+tela_num+requisito).
-- Code: auditor_pdca_2

INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Botão "Gerar quantitativo" no orçamento e na obra contratada (obra › Materiais): a partir dos itens de serviço do catálogo, gera o quantitativo de materiais e mão de obra da obra.',
   'tela', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Cálculo automático: para cada item de serviço, quantidade (m², ml, un) × composição (insumo × consumo por unidade × (1 + perda%)) + horas de mão de obra por função. Consolidar por insumo (soma de todos os serviços) e arredondar NO TOTAL para a unidade de compra (fator de conversão/embalagem do produto), mostrando a conta aberta.',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Dois quantitativos do mesmo documento com versões (QTD-AAAA-NNNN v1, v2…): "de orçamento" (metragem estimada, para vender) e "executivo" (após fechar, com a medição da obra; é o que vai para estoque e equipe). Botão "Gerar quantitativo executivo" a partir do de orçamento, editável, e tela de diferença entre versões por insumo (quantidade e R$).',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Uma fonte, três visões: as 3 vias são visões do mesmo quantitativo vigente, não cópias. Revisou → as três mudam juntas mostrando a versão; via já entregue/impressa fica registrada com a versão em que saiu.',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Via ESTOQUE / CARREGAMENTO: lista de separação por insumo e local de estoque, com saldo atual, quantidade a separar e o que falta comprar (botão "gerar solicitação de compra"); conferência "separado / carregado" com nome, data e assinatura; carregamento parcial em várias viagens.',
   'tela', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Via OBRA: controle da equipe na obra com previsto, recebido (por carregamento), aplicado e sobra/devolução, com baixa pelo celular (mesmo padrão do RDO) e alerta quando o aplicado passa do previsto.',
   'tela', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Via CLIENTE: lista de materiais da obra por serviço/ambiente, com quantidades e unidades, SEM custos nem margens e com a marca da empresa. Configurável por contrato: "memorial descritivo" (marcas, tipos e especificações, sem quantidades) ou "lista completa de materiais".',
   'tela', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Cada via: tela + PDF (A4) + compartilhar link (cliente sem login, com token, só leitura).',
   'bloco', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Contabilização em 3 passos, reusando as estruturas de estoque existentes (movimentações e locais), sem estoque paralelo: (a) saída do estoque → "material em obra" (ainda ativo da empresa, por obra/local, ao custo médio da saída); (b) aplicação (baixa da equipe ou medição) → custo da obra (centro de custo da obra), mesmo custo; (c) sobra → retorno ao estoque pelo mesmo valor.',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Painel de perda real × perda da composição, por insumo e por serviço (perda = aplicado − previsto), com sugestão de corrigir a perda do serviço no catálogo (ex.: de 8% para 12%). O usuário aprova; nada muda sozinho.',
   'kpi', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Entrega direta: a via estoque aceita duas origens por linha — "do estoque" (separação/carregamento) ou "entrega direta do fornecedor na obra" (vinculada ao pedido de compra da obra) — ambas contando no recebido da obra.',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Avisos que bloqueiam ou alertam antes de gerar: serviço do catálogo sem composição ou sem mão de obra, insumo sem custo, unidade incompatível (m² × peça sem fator de conversão) e itens duplicados "(cópia)".',
   'guard', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Ligação com o resto: o quantitativo vira o "previsto" da obra (materiais e horas), base do desembolso previsto do fluxo de caixa e do resultado por obra.',
   'regra', 'essencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Romaneio com canhoto: recebimento na obra assinado pelo celular (nome, data/hora e foto opcional); divergência de recebimento vira pendência.',
   'bloco', 'diferencial', 'ausente'),
  ('hub_projetos', 336, 'PS · Gestão de Obras · Quantitativo e 3 vias', '/dashboard/projetos/obras/[id]/materiais',
   'Horas de mão de obra do quantitativo → prazo estimado (m²/dia por montador, da tabela de produtividade do Hub) e equipe sugerida.',
   'regra', 'diferencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
