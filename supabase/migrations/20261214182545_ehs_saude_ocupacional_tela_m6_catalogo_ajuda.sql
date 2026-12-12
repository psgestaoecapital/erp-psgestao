-- PS EHS · M6 Saúde ocupacional — EHS-2 fatia 4: registrar a tela no menu/catálogo + ajuda RD-95
--
-- A tela /dashboard/ehs/saude-ocupacional (ASO: lista + situação de vencimento + importar ASO externo)
-- precisa aparecer no menu (module_catalog) e no catálogo auditável (system_screens), e cada campo/coluna/
-- filtro/ação precisa de "?" (RD-95) com a chave existindo em erp_ajuda_campo.
--
-- Aditiva e idempotente: só INSERT ... ON CONFLICT DO NOTHING / WHERE NOT EXISTS. NÃO altera RLS, permissão
-- nem dado de cliente. NÃO referencia ehs_aso/fn_ehs_aso_* (independente da ordem de merge com #8987/#8996).
-- ehs_modulo NÃO-NULO ('documentacao') — a tela só surge para o tenant com o módulo (não vaza p/ todos).
-- Vale para: EHS (saúde ocupacional de qualquer vertical com trabalhadores — genérico por empresa).
-- Code: auditor_pdca_2

-- 1) Menu (module_catalog) -----------------------------------------------------------------------
INSERT INTO public.module_catalog
  (id, nome, rota, ativo, grupo, icone, ordem, subgrupo, descricao, is_shared, so_ps, legacy, so_demo, diferencial, rbac_isento, ehs_modulo)
VALUES
  ('ehs_saude_ocupacional', 'Saúde ocupacional (ASO)', '/dashboard/ehs/saude-ocupacional', true, 'compliance',
   'Stethoscope', 11, 'docs_regulatorios',
   'ASO (Atestado de Saúde Ocupacional): lista, situação de vencimento e importação de exame feito fora, casando o trabalhador pelo CPF. Base do S-2220.',
   true, false, false, false, false, false, 'documentacao')
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, ativo = EXCLUDED.ativo, nome = EXCLUDED.nome,
  descricao = EXCLUDED.descricao, ehs_modulo = EXCLUDED.ehs_modulo, icone = EXCLUDED.icone,
  subgrupo = EXCLUDED.subgrupo, ordem = EXCLUDED.ordem;

-- 2) Catálogo auditável (system_screens) ---------------------------------------------------------
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, auditavel_robo, estado_real, prioridade_monitoramento, auditada_ok)
VALUES
  ('dashboard.ehs_saude_ocupacional', '/dashboard/ehs/saude-ocupacional', 'compliance', 'Saúde ocupacional (ASO)',
   'Lista de ASO com situação de vencimento (vigente/a vencer/vencido) e importação de ASO externo casando por CPF.',
   true, 'parcial', 'alta', false)
ON CONFLICT (id) DO NOTHING;

-- 3) Ajuda de campo (RD-95) — uma linha por "?" renderizado na tela ------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.saude-ocupacional.pagina', '/dashboard/ehs/saude-ocupacional', 'Saúde ocupacional (ASO)',
   'Acompanhe aqui os ASO dos trabalhadores e importe o exame feito em clínica de fora.',
   'Mostra quem está apto e quando cada ASO vence, e é a base do S-2220 do eSocial.',
   'Ver os ASO que vencem nos próximos 30 dias e convocar o trabalhador.',
   'Deixar o ASO vencer e perder a validade do exame para o eSocial.', 'ehs', 10),
  ('ehs.saude-ocupacional.kpi_total', '/dashboard/ehs/saude-ocupacional', 'Total de ASO',
   'Nada a preencher — é a contagem de ASO cadastrados da empresa.',
   'Dá o tamanho da base de ASO para acompanhar a cobertura.',
   '28 ASO na empresa.', 'Confundir total de ASO com total de trabalhadores.', 'ehs', 20),
  ('ehs.saude-ocupacional.kpi_vigente', '/dashboard/ehs/saude-ocupacional', 'Vigentes',
   'Nada a preencher — ASO dentro da validade.',
   'Mostra quantos trabalhadores estão com ASO válido.',
   '20 ASO vigentes.', 'Achar que vigente quer dizer apto — são coisas diferentes.', 'ehs', 30),
  ('ehs.saude-ocupacional.kpi_a_vencer', '/dashboard/ehs/saude-ocupacional', 'A vencer (30 dias)',
   'Nada a preencher — ASO que vence nos próximos 30 dias.',
   'Antecipa a convocação do exame antes de vencer.',
   '3 ASO a vencer este mês.', 'Esperar vencer para convocar.', 'ehs', 40),
  ('ehs.saude-ocupacional.kpi_vencido', '/dashboard/ehs/saude-ocupacional', 'Vencidos',
   'Nada a preencher — ASO com a validade expirada.',
   'Aponta risco: trabalhador sem ASO válido não deveria estar liberado.',
   '1 ASO vencido para regularizar.', 'Deixar vencido sem providência.', 'ehs', 50),
  ('ehs.saude-ocupacional.kpi_inaptos', '/dashboard/ehs/saude-ocupacional', 'Inaptos',
   'Nada a preencher — ASO com conclusão inapto.',
   'Destaca os casos que exigem decisão de RH/medicina.',
   '0 inaptos.', 'Ignorar um inapto e liberar o trabalho.', 'ehs', 60),
  ('ehs.saude-ocupacional.filtro_situacao', '/dashboard/ehs/saude-ocupacional', 'Filtrar por situação',
   'Escolha a situação dos ASO que quer ver: vigentes, a vencer, vencidos ou sem validade.',
   'Afunila a lista para a situação que você quer tratar agora.',
   'Filtrar só "a vencer" para convocar exames.',
   'Esquecer o filtro ligado e achar que a lista está incompleta.', 'ehs', 70),
  ('ehs.saude-ocupacional.col_trabalhador', '/dashboard/ehs/saude-ocupacional', 'Trabalhador',
   'Nada a preencher — nome do trabalhador (ou o CPF, quando o ASO ainda não foi vinculado a um cadastro).',
   'Identifica de quem é o ASO.',
   'Maria da Silva.', 'Confundir dois trabalhadores com nomes parecidos — confira o CPF.', 'ehs', 80),
  ('ehs.saude-ocupacional.col_tipo', '/dashboard/ehs/saude-ocupacional', 'Tipo',
   'Nada a preencher — tipo do exame (admissional, periódico, retorno, mudança de função, pontual, demissional).',
   'Diz em que momento o exame foi feito.',
   'Periódico.', 'Lançar admissional como periódico.', 'ehs', 90),
  ('ehs.saude-ocupacional.col_data', '/dashboard/ehs/saude-ocupacional', 'Data do exame',
   'Nada a preencher — data em que o exame foi realizado.',
   'Base para calcular a validade e o prazo do eSocial.',
   '01/12/2026.', 'Trocar a data do exame pela data de hoje.', 'ehs', 100),
  ('ehs.saude-ocupacional.col_medico', '/dashboard/ehs/saude-ocupacional', 'Médico',
   'Nada a preencher — médico responsável e o CRM.',
   'Identifica quem assinou o ASO (exigido no S-2220).',
   'Dra. Ana · CRM 12345/SP.', 'ASO sem médico/CRM — o eSocial recusa.', 'ehs', 110),
  ('ehs.saude-ocupacional.col_conclusao', '/dashboard/ehs/saude-ocupacional', 'Conclusão',
   'Nada a preencher — resultado: apto, inapto ou apto com restrição.',
   'Diz se o trabalhador pode exercer a função.',
   'Apto.', 'Liberar quem está inapto.', 'ehs', 120),
  ('ehs.saude-ocupacional.col_vencimento', '/dashboard/ehs/saude-ocupacional', 'Vencimento',
   'Nada a preencher — data do próximo exame (quando houver periodicidade).',
   'Controla quando convocar o próximo ASO.',
   '01/12/2027.', 'ASO sem vencimento ficar fora do controle de convocação.', 'ehs', 130),
  ('ehs.saude-ocupacional.col_situacao', '/dashboard/ehs/saude-ocupacional', 'Situação',
   'Nada a preencher — vigente, a vencer, vencido ou sem validade.',
   'Sinaliza a prioridade de ação sobre cada ASO.',
   'A vencer.', 'Confundir situação (validade) com conclusão (apto/inapto).', 'ehs', 140),
  ('ehs.saude-ocupacional.acao_importar', '/dashboard/ehs/saude-ocupacional', 'Importar ASO externo',
   'Use quando o exame foi feito numa clínica de fora: informe os dados do ASO e o CPF do trabalhador.',
   'Registra o ASO já casando o trabalhador pelo CPF da empresa (base do S-2220).',
   'Importar o ASO periódico de um trabalhador feito numa clínica parceira.',
   'Digitar o CPF errado e o ASO não casar com o trabalhador.', 'ehs', 150),
  ('ehs.saude-ocupacional.cpf', '/dashboard/ehs/saude-ocupacional', 'CPF do trabalhador',
   'Digite o CPF do trabalhador (só números ou com pontuação).',
   'É por ele que o ASO é casado com o cadastro do trabalhador.',
   '123.456.789-00.', 'CPF incompleto ou com dígito trocado — o ASO não casa.', 'ehs', 160),
  ('ehs.saude-ocupacional.tipo', '/dashboard/ehs/saude-ocupacional', 'Tipo do exame',
   'Escolha o tipo: admissional, periódico, retorno ao trabalho, mudança de função, pontual ou demissional.',
   'Classifica o ASO para o eSocial e para a validade.',
   'Periódico.', 'Marcar o tipo errado muda a regra de prazo.', 'ehs', 170),
  ('ehs.saude-ocupacional.data_exame', '/dashboard/ehs/saude-ocupacional', 'Data do exame',
   'Informe a data em que o exame foi feito.',
   'Base da validade e do prazo do S-2220 (dia 15 do mês seguinte).',
   '01/12/2026.', 'Usar a data de hoje em vez da data real do exame.', 'ehs', 180),
  ('ehs.saude-ocupacional.conclusao', '/dashboard/ehs/saude-ocupacional', 'Conclusão',
   'Escolha o resultado do ASO: apto, inapto ou apto com restrição.',
   'Define se o trabalhador pode exercer a função.',
   'Apto.', 'Deixar sem conclusão — o ASO fica incompleto.', 'ehs', 190),
  ('ehs.saude-ocupacional.medico_nome', '/dashboard/ehs/saude-ocupacional', 'Médico',
   'Nome do médico responsável pelo exame.',
   'Compõe o ASO e o evento S-2220.',
   'Dra. Ana Souza.', 'Deixar o médico em branco.', 'ehs', 200),
  ('ehs.saude-ocupacional.medico_crm', '/dashboard/ehs/saude-ocupacional', 'CRM',
   'Número do CRM do médico.',
   'Identifica o profissional no eSocial.',
   '12345.', 'Informar o CRM sem a UF ao lado.', 'ehs', 210),
  ('ehs.saude-ocupacional.medico_crm_uf', '/dashboard/ehs/saude-ocupacional', 'UF do CRM',
   'A sigla do estado do CRM (2 letras).',
   'Completa a identificação do médico.',
   'SP.', 'Digitar o nome do estado por extenso.', 'ehs', 220),
  ('ehs.saude-ocupacional.vencimento', '/dashboard/ehs/saude-ocupacional', 'Vencimento',
   'Data do próximo exame, quando houver periodicidade (opcional).',
   'Alimenta o controle de convocação.',
   '01/12/2027.', 'Deixar sem vencimento quando o exame é periódico.', 'ehs', 230)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
