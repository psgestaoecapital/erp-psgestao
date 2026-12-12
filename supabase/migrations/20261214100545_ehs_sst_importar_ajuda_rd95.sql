-- 20261214050245 · aud8claudeps · EHS · /dashboard/ehs/sst (RD-95)
-- ONDA EHS: a prévia de importação de setores do ponto (passo 1 do SST/LTCAT) tinha a coluna
-- de seleção (checkbox) SEM o "?" (AjudaCampo). Esta migration é ADITIVA e idempotente: só
-- acrescenta 1 chave de ajuda em erp_ajuda_campo. Não toca estrutura nem dado de cliente.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ehs.sst.importar_selecionar',
   '/dashboard/ehs/sst',
   'Importar setores do ponto',
   'Selecionar setor para importar',
   'Marque os setores do ponto eletrônico que você quer cadastrar aqui. Os que já existem aparecem marcados e travados.',
   'Importa só os setores que você escolher para a base de SST (cadeia setor → posto/função → risco/EPI do LTCAT), sem trazer lixo do ponto.',
   'Marque "Expedição" e "Manutenção" (novos) e deixe de fora linhas que não são setor de verdade.',
   'Importar tudo sem conferir: desmarque o que não for um setor real antes de clicar em Importar.',
   'ehs', 1, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status;
