-- P&M · Fees (/dashboard/pm/contratos) · tela 124 · req 2f0014b0 (modelos prontos):
-- o "Montar contrato" da Cobrança abria esta tela SEM levar o modelo escolhido. Agora a tela
-- lê ?modelo_pronto=<id> e mostra as cláusulas do modelo de contrato como PONTO DE PARTIDA
-- (o dado carrega — critério b). RD-95: o indicador/ação novo ganha "?" com texto do banco.
-- Migração ADITIVA e idempotente (seed de ajuda).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.contratos.modelo_partida','/dashboard/pm/contratos','Contratos · Modelos','Modelo de contrato escolhido',
  'Aviso de leitura: aparece quando você escolhe um modelo pronto de contrato na tela de Cobrança e clica em "Montar contrato". Traz as cláusulas prontas do modelo.',
  'Carrega o modelo escolhido até aqui para você não começar do zero: use as cláusulas como ponto de partida ao elaborar o contrato de fee na Gestão Empresarial. Nada é criado ou enviado ao cliente aqui.',
  'Modelo "Prestação de serviços — mensal": Objeto, Vigência, Valor e pagamento, Propriedade do material.',
  'Esperar que o contrato seja criado automaticamente aqui: o contrato de fee nasce na Gestão Empresarial; este aviso só mostra o que copiar.',
  'pm',25,'publicado')
ON CONFLICT (chave) DO NOTHING;
