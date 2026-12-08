-- Gestão Empresarial · Fiscal · radar RTC item 3 (CEO 03-04/12) — TELA do CEO para as alíquotas da Reforma Tributária por ano.
-- EC 132/2023 + LC 214/2025. A camada de escrita guardada (fn_reforma_parametro_listar/_salvar/_excluir, só admin) já
-- está na main (#7722, migration 20261207130045). Esta migration é ADITIVA e IDEMPOTENTE e só:
--   1) registra a tela /dashboard/fiscal/reforma-tributaria em system_screens (para o usuário enxergá-la);
--   2) semeia os textos de ajuda "?" (RD-95) de cada indicador/coluna/campo/ação da tela.
-- Sem DDL de estrutura, sem alterar função/view/policy, sem tocar em dado de cliente. Só seed em tabelas de catálogo.
-- PROVA (RD-38, lido no banco antes desta migration): public.fiscal_reforma_parametro tem 1 linha (ano 2026, CBS 0,9%
-- + IBS-UF 0,1%, "a confirmar"). A tela lista exatamente essa linha; a #7696 (linha 2027) soma quando entrar na main.

-- 1) Tela em system_screens (idempotente por rota)
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT '/dashboard/fiscal/reforma-tributaria', 'gestao_empresarial', 'Reforma Tributária — alíquotas por ano',
       'Tela do administrador para cadastrar e manter as alíquotas de CBS e IBS (Estado/Município) de cada ano de transição da Reforma Tributária (EC 132/2023, LC 214/2025). Lista todos os anos, marca quais ainda estão "a confirmar" (sem resolução oficial) e permite incluir, editar e excluir pela camada de escrita guardada (só administrador grava).',
       'fiscal', 'pronto', true, 'alta'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/fiscal/reforma-tributaria');

-- 2) Ajuda de campo "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.reforma_parametro.tela','/dashboard/fiscal/reforma-tributaria','Reforma Tributária','Reforma Tributária — alíquotas por ano',
  'Tela do administrador: cadastre as alíquotas de CBS e IBS (Estado e Município) de cada ano de transição da Reforma Tributária.',
  'O sistema usa estas alíquotas para calcular os tributos da Reforma nos documentos e simulações. Preencha o ano quando o Senado publicar a resolução; enquanto não publicar, vale a referência do TCU, marcada como "a confirmar".',
  '2026 · CBS 0,9% + IBS 0,1%.',
  'Deixar sem cadastrar o ano vigente: o cálculo da Reforma fica sem alíquota para aquele ano.',
  'gestao_empresarial',1,'publicado'),
 ('fiscal.reforma_parametro.kpi_anos','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Indicadores','Anos cadastrados',
  'Quantidade de anos que já têm alíquotas cadastradas.',
  'Mostra de forma rápida a cobertura do período de transição (2026 em diante).',
  '2', 'Confundir com os anos ainda pendentes — aqui é o total já cadastrado.','gestao_empresarial',2,'publicado'),
 ('fiscal.reforma_parametro.kpi_vigente','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Indicadores','Ano vigente',
  'Soma das alíquotas (CBS + IBS Estado + IBS Município) do ano atual.',
  'Dá a carga total da Reforma neste ano num número só.',
  '1,0%', 'Achar que é a alíquota cheia de 2033 — no período de transição os percentuais são reduzidos.','gestao_empresarial',3,'publicado'),
 ('fiscal.reforma_parametro.kpi_a_confirmar','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Indicadores','A confirmar',
  'Quantos anos ainda estão com alíquota provisória (sem resolução oficial publicada).',
  'Lembra o que precisa ser revisado assim que o número oficial sair.',
  '1', 'Tratar o valor "a confirmar" como definitivo.','gestao_empresarial',4,'publicado'),
 ('fiscal.reforma_parametro.col_ano','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','Ano',
  'Ano de referência das alíquotas (ano de transição da Reforma).',
  'Cada ano tem suas próprias alíquotas; o cálculo usa o ano do documento.',
  '2027', 'Cadastrar duas vezes o mesmo ano — editar o existente em vez de criar outro.','gestao_empresarial',5,'publicado'),
 ('fiscal.reforma_parametro.col_cbs','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','CBS',
  'Alíquota da CBS (Contribuição sobre Bens e Serviços, federal) do ano, em %.',
  'Entra no cálculo da parte federal da Reforma.',
  '0,9%', 'Informar em número inteiro quando o valor é fracionado (ex.: 0,9).','gestao_empresarial',6,'publicado'),
 ('fiscal.reforma_parametro.col_ibs_uf','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','IBS — Estado',
  'Parte estadual do IBS (Imposto sobre Bens e Serviços) do ano, em %.',
  'Entra no cálculo da parte estadual da Reforma.',
  '0,1%', 'Somar a parte estadual e a municipal numa coluna só — elas são separadas.','gestao_empresarial',7,'publicado'),
 ('fiscal.reforma_parametro.col_ibs_mun','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','IBS — Município',
  'Parte municipal do IBS (Imposto sobre Bens e Serviços) do ano, em %.',
  'Entra no cálculo da parte municipal da Reforma.',
  '0,0%', 'Deixar em branco quando o município ainda não tem parte definida — informe 0,0%.','gestao_empresarial',8,'publicado'),
 ('fiscal.reforma_parametro.col_situacao','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','Situação',
  'Se a alíquota do ano é definitiva ("Confirmada") ou provisória ("A confirmar").',
  'Avisa quando o número ainda pode mudar (falta a resolução oficial).',
  'A confirmar', 'Confiar num número "a confirmar" para fechar previsões de longo prazo.','gestao_empresarial',9,'publicado'),
 ('fiscal.reforma_parametro.col_observacao','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','Observação',
  'Anotação livre sobre a origem do número (fonte, resolução, estimativa).',
  'Registra de onde veio a alíquota, para auditoria futura.',
  'Sem resolução do Senado — referência do TCU (a confirmar).',
  'Deixar sem a fonte quando o valor é provisório.','gestao_empresarial',10,'publicado'),
 ('fiscal.reforma_parametro.col_atualizado','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Colunas','Atualizado em',
  'Data da última vez que a alíquota do ano foi salva.',
  'Ajuda a saber se o número já foi revisado depois da resolução oficial.',
  '05/12/2026', 'Confundir com a data de vigência da alíquota.','gestao_empresarial',11,'publicado'),
 ('fiscal.reforma_parametro.form','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','Alíquotas do ano',
  'Preencha o ano e as três alíquotas (CBS, IBS Estado e IBS Município).',
  'É o que o sistema usa para calcular os tributos da Reforma naquele ano.',
  '2027 · CBS 11,3% · IBS 0,0% · 0,0%',
  'Informar percentuais acima de 100 ou com sinal negativo.','gestao_empresarial',12,'publicado'),
 ('fiscal.reforma_parametro.campo_ano','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','Ano',
  'O ano de transição ao qual estas alíquotas se aplicam (2025 a 2100).',
  'Cada ano guarda um conjunto de alíquotas; o cálculo usa o ano do documento.',
  '2027', 'Repetir um ano já cadastrado — para mudar, edite o existente.','gestao_empresarial',13,'publicado'),
 ('fiscal.reforma_parametro.campo_cbs','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','CBS (%)',
  'A alíquota da CBS (federal) do ano, em % (use vírgula para fração).',
  'Define a parte federal da Reforma no cálculo.',
  '0,9', 'Digitar o símbolo % no campo — informe só o número (ex.: 0,9).','gestao_empresarial',14,'publicado'),
 ('fiscal.reforma_parametro.campo_ibs_uf','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','IBS — Estado (%)',
  'A parte estadual do IBS do ano, em % (use vírgula para fração).',
  'Define a parte estadual da Reforma no cálculo.',
  '0,1', 'Somar aqui a parte municipal — ela vai no campo seguinte.','gestao_empresarial',15,'publicado'),
 ('fiscal.reforma_parametro.campo_ibs_mun','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','IBS — Município (%)',
  'A parte municipal do IBS do ano, em % (use vírgula para fração).',
  'Define a parte municipal da Reforma no cálculo.',
  '0,0', 'Deixar vazio quando ainda não há parte municipal — informe 0,0.','gestao_empresarial',16,'publicado'),
 ('fiscal.reforma_parametro.campo_observacao','/dashboard/fiscal/reforma-tributaria','Reforma Tributária · Formulário','Observação',
  'Anotação livre: a fonte do número (resolução, estimativa, referência oficial).',
  'Deixa registrado de onde veio a alíquota, para conferência depois.',
  'Sem resolução do Senado — referência do TCU (a confirmar).',
  'Deixar sem a fonte quando o valor ainda é provisório.','gestao_empresarial',17,'publicado')
ON CONFLICT (chave) DO NOTHING;
