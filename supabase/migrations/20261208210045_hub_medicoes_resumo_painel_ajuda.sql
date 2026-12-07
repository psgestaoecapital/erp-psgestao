-- Hub de Projetos · tela 320 (Medição) · Resumo das medições (painel) — FRONT (ajuda RD-95)
-- Requisito blueprint ead5da04 (ausente): "Painel de medições: ... valor; total a pagar/receber".
-- Esta fatia é só o FRONT: um resumo com 3 indicadores no topo da lista de medições da obra,
-- calculado dos dados JÁ carregados pela tela (projetos_obra_medicao + erp_receber, leitura).
-- Nenhuma escrita nova no financeiro: a tela segue só MOSTRANDO (RD-35: financeiro pela GE).
-- Esta migration entrega apenas a ajuda "?" (RD-95) dos 3 novos indicadores do resumo.
-- ADITIVA e idempotente: só INSERT ... ON CONFLICT (chave) DO NOTHING em erp_ajuda_campo.
-- Nada alterado/removido; nenhum dado de cliente real é tocado.
-- Plano de volta:
--   DELETE FROM public.erp_ajuda_campo WHERE chave IN
--     ('projetos.medicao.resumo_aprovado','projetos.medicao.resumo_rascunho','projetos.medicao.resumo_receber');

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.medicao.resumo_aprovado', '/dashboard/projetos/obras/[id]/medicoes', 'Medições · Resumo', 'Aprovadas',
  'Indicador de leitura: a soma do valor de todas as medições já APROVADAS desta obra, e quantas são.',
  'Ver, de relance, quanto do escopo já foi medido e aprovado (o que pode virar faturamento ao cliente) sem abrir medição por medição.',
  '1 medição aprovada · R$ 84.500,00', 'Confundir com o total do contrato: aqui é só o que já foi medido e aprovado, não o contratado.', 'hub_projetos', 1, 1, 'publicado'),
 ('projetos.medicao.resumo_rascunho', '/dashboard/projetos/obras/[id]/medicoes', 'Medições · Resumo', 'Aguardando aprovação',
  'Indicador de leitura: a soma do valor das medições ainda em RASCUNHO (não aprovadas), e quantas são.',
  'Enxergar o que está parado esperando aprovação — medição em rascunho não gera título a receber nem trava o acumulado.',
  '2 em rascunho · R$ 73.700,00', 'Achar que o valor em rascunho já conta como faturamento: só a medição aprovada gera a conta a receber.', 'hub_projetos', 2, 1, 'publicado'),
 ('projetos.medicao.resumo_receber', '/dashboard/projetos/obras/[id]/medicoes', 'Medições · Resumo', 'Conta a receber gerada',
  'Indicador de leitura: a soma dos títulos a receber na Gestão Empresarial já gerados pelas medições aprovadas desta obra, e quantos são.',
  'Fazer a ponte com o financeiro: quanto das medições aprovadas já virou título a receber do cliente (o restante tem o botão "Gerar conta a receber").',
  '1 título · R$ 84.500,00', 'Esperar que o valor bata com o aprovado quando há retenção: o título nasce pelo líquido (bruto menos INSS/ISS/IRRF).', 'hub_projetos', 3, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
