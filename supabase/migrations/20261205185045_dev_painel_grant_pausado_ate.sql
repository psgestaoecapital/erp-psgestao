-- Aba "Codes" (CEO 03/12, conserto da #7578): erp_agente_rotina tem SELECT POR COLUNA para authenticated (agente, aciona,
-- atualizado_em). A coluna nova pausado_ate não entrou nesse grant, então a tela não conseguia lê-la, caía no modo antigo e
-- Dev 1/Dev 2 (pausados até 04/12 16:00) apareciam como "Travado". Só acrescenta a leitura DESTA coluna à equipe que já lê a
-- tabela (a RLS fn_dev_painel_pode_ver continua decidindo quem vê as linhas). Nada ao anon.
GRANT SELECT (pausado_ate) ON public.erp_agente_rotina TO authenticated;
