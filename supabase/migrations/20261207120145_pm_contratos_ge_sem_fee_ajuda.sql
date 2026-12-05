-- P&M · Fees (/dashboard/pm/contratos) · divergência #3 da auditoria do CEO (04/12):
-- contrato ATIVO na Gestão Empresarial que ainda não virou fee aqui sumia da tela.
-- Agora aparece num aviso read-only com a ação de vincular. RD-95: o indicador novo
-- ganha "?" com texto do banco. Migração ADITIVA e idempotente (seed de ajuda).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.contratos.ge_sem_fee','/dashboard/pm/contratos','Contratos · Indicadores','Contrato na GE sem fee',
  'Lista de leitura: contratos que estão ATIVOS na Gestão Empresarial mas ainda não têm um fee vinculado nesta tela.',
  'Garante que um contrato ativo e faturando não suma da P&M — você vê quais faltam amarrar e clica em Vincular para criar/ligar o fee.',
  'CTR-2026-0004 · R$ 7.200,00/mês · sem cliente vinculado · Vincular →',
  'Deixar um contrato ativo sem fee: o escopo e a produção do mês não entram no contratado × realizado nem no MRR.',
  'pm',24,'publicado')
ON CONFLICT (chave) DO NOTHING;
