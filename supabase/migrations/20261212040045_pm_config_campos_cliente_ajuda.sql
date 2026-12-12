-- P&M · Configurações (tela 17, rota /dashboard/pm/configuracoes) · req 01cb4f46 (blueprint_tela_requisito)
-- "ref. mercado: Campos adicionais, datas personalizadas e grupos/segmentação no cadastro de pessoa."
--
-- Fatia 1 (SÓ-TELA): nova aba "Campos do cliente" que gerencia os CAMPOS ADICIONAIS do cadastro de
-- cliente da agência. O backend já existe (agency_cliente_campo_def + fn_agency_cliente_campo_def_listar/
-- salvar/excluir, SECURITY DEFINER guardadas por empresa); faltava a tela para o usuário criar/editar os
-- campos sem ajuda técnica. Esta migration só SEMEIA as chaves de ajuda "?" (RD-95) dos campos da aba.
-- Nenhuma regra nova, nenhum número muda, não toca dado de cliente.
-- ADITIVO/idempotente. RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.config.campo_rotulo', 'Configurações · Campos do cliente',
  'Rótulo do campo',
  'O nome que aparece para a equipe no cadastro do cliente (ex.: Segmento, Data de aniversário, Limite de desconto). É o texto que o usuário lê ao lado do campo.',
  'Define como o campo adicional é mostrado na ficha do cliente, para a equipe preencher a informação extra que a agência precisa guardar.',
  'Segmento de mercado.',
  'Deixar o rótulo em branco: informe pelo menos um nome legível para a equipe.',
  1, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_chave', 'Configurações · Campos do cliente',
  'Identificador (chave)',
  'Um nome curto só com letras minúsculas, números e "_" que o sistema usa por baixo para guardar o campo (ex.: segmento, data_aniversario). Começa por letra e não muda depois de criado.',
  'É a identificação interna do campo. Mantê-la estável garante que os valores já preenchidos continuem ligados ao campo certo.',
  'segmento ou data_aniversario.',
  'Usar espaços, acentos ou maiúsculas, ou repetir uma chave que já existe na agência — o sistema recusa para não duplicar.',
  2, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_tipo', 'Configurações · Campos do cliente',
  'Tipo do campo',
  'Escolha o tipo da informação: Texto (livre), Número, Data, Lista (opções fixas) ou Sim/Não. Quando escolher Lista, informe as opções separadas por vírgula.',
  'Controla como a equipe preenche o campo na ficha do cliente e garante que o valor fique no formato certo (uma data é uma data, um número é um número).',
  'Data — para "Data de aniversário"; Lista com "Pequeno, Médio, Grande" — para "Porte".',
  'Escolher Lista e não informar nenhuma opção: sem opções a equipe não tem o que selecionar.',
  3, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_opcoes', 'Configurações · Campos do cliente',
  'Opções da lista',
  'Quando o tipo for Lista, digite as opções separadas por vírgula. Cada opção vira um item para a equipe escolher na ficha do cliente.',
  'Define as escolhas fixas de um campo do tipo Lista, para padronizar o preenchimento e evitar texto livre com variações.',
  'Pequeno, Médio, Grande.',
  'Repetir a mesma opção ou deixar vazio num campo do tipo Lista.',
  4, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_obrigatorio', 'Configurações · Campos do cliente',
  'Obrigatório',
  'Ligue se a equipe tiver de preencher este campo sempre que cadastrar ou editar um cliente. Deixe desligado quando o campo for opcional.',
  'Garante que informações essenciais da agência não fiquem em branco no cadastro do cliente.',
  'Marcar "Segmento" como obrigatório para toda ficha de cliente ter o segmento informado.',
  'Tornar obrigatório um campo que nem todo cliente tem como informar, travando o cadastro à toa.',
  5, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_ativo', 'Configurações · Campos do cliente',
  'Ativo / inativo',
  'Deixe ATIVO o campo que deve aparecer na ficha do cliente. Desative (em vez de excluir) o que não usa mais, para preservar os valores já preenchidos.',
  'Controla quais campos adicionais ficam visíveis sem apagar o histórico já informado nas fichas dos clientes.',
  'Desativar "Campanha de origem" quando a agência deixa de controlar essa informação.',
  'Excluir um campo em uso: prefira desativar para não perder os valores já preenchidos.',
  6, '/dashboard/pm/configuracoes'),
 ('pm.config.campo_novo', 'Configurações · Campos do cliente',
  'Novo campo do cliente',
  'Informe o rótulo, a chave e o tipo do novo campo adicional e confirme. Ele passa a aparecer na ficha de todos os clientes da agência para a equipe preencher.',
  'Cadastra um campo adicional do cliente sem precisar de ajuda técnica, para a agência guardar a informação extra que o seu fluxo exige.',
  'Rótulo "Segmento", chave "segmento", tipo Lista com "B2B, B2C, Governo".',
  'Confirmar sem rótulo, sem chave válida ou sem opções num campo do tipo Lista.',
  7, '/dashboard/pm/configuracoes')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
