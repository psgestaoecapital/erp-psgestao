-- P&M · Importador de pauta · tela 120 · AJUDA "?" (RD-95) do passo "Quem é quem" (responsáveis)
-- O passo de front ("Quem é quem": liga o nome do responsável escrito no sistema anterior ao membro da equipe,
-- via fn_pm_importacao_resolver_responsavel/#7528) usa o "?" na chave pm.importacao.responsaveis. Esta migration
-- só cadastra o texto de ajuda dessa chave, no mesmo padrão da chave pm.importacao.clientes (#7519).
-- 100% ADITIVO e idempotente: 1 INSERT com ON CONFLICT (chave) DO NOTHING. Não toca em linha/estrutura existente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.importacao.responsaveis', '/dashboard/pm/importar-sistema-anterior', 'Importar', 'Quem é quem (responsáveis)',
  'Nada a preencher: é uma prévia. O sistema compara o nome do responsável escrito na planilha com a sua equipe.',
  'Mostra quais responsáveis da planilha casam sozinhos com a sua equipe e quais precisam da sua escolha, antes de gravar. O responsável que não casa entra com o nome escrito até você ligar à pessoa certa.',
  'Na planilha vem "Gilberto" → casa sozinho com o Gilberto da sua equipe; "Gilbert" → aparece como parecido para você confirmar.',
  'Nomes muito diferentes do cadastro não casam sozinhos: confira os parecidos ou ajuste o nome na equipe.',
  'pm', 74, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
