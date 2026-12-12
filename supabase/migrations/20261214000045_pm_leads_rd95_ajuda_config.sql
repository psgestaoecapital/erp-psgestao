-- P&M · Leads (/dashboard/pm/leads) — RD-95 "?" nos editores de configuração do funil e das origens.
-- Motivo (Auditoria 11/12): os modais "Configurar funil" (cor, rótulo, tipo da etapa) e "Origens do lead"
-- (nome da origem) tinham campos sem o "?". Um "?" no título cobre o grupo; o data-ajuda na tela marca o grupo
-- para a régua (padrão sancionado, ex.: fiscal/PessoaFiscalBusca).
-- ADITIVA: só insere 2 chaves de ajuda (erp_ajuda_campo). Nada de cliente é tocado, nenhuma função/RLS/permissão.
-- Reversão: DELETE das chaves 'pm.leads.config_etapas' e 'pm.leads.config_origens'.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Leads', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/pm/leads', 'pm', 'publicado'
FROM (VALUES
 ('pm.leads.config_etapas', 'Configurar funil',
  'Cada etapa do funil tem uma cor, um rótulo (nome que aparece no Kanban) e um tipo: aberta, Ganho ou Perda. Arraste para reordenar; use "Adicionar etapa" para criar uma nova.',
  'Define as colunas do Kanban de leads e quando um lead é considerado fechado (Ganho/Perda fecham o lead).',
  'Qualificação (aberta, azul) · Proposta (aberta, dourado) · Fechado (Ganho, verde).',
  'Marcar uma etapa do meio como Ganho/Perda: ela passaria a fechar o lead antes da hora.', 20),
 ('pm.leads.config_origens', 'Origens do lead',
  'Nome de cada origem de onde os leads chegam. Desative uma origem para escondê-la sem apagar o histórico; origem em uso não pode ser excluída.',
  'Organiza de onde vêm os leads e alimenta o filtro por origem e os indicadores do funil.',
  'Indicação · Feira · LinkedIn · Site.',
  'Excluir uma origem em uso: desative-a em vez de excluir, para manter o histórico dos leads.', 21)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
