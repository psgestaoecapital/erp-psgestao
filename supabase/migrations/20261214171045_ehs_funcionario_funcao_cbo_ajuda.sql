-- EHS · M1 Estrutura e cadastros (req d9613588: "Funções e cargos: CBO e descrição das atividades (PPP e eSocial)").
-- Aditiva/idempotente: só cadastra o texto de ajuda ("?", RD-95) dos campos Função e CBO do cadastro de trabalhador.
-- As colunas funcao/cbo já existem em compliance_funcionarios; esta PR apenas liga os dois campos na tela
-- (modal de novo funcionário) e no texto de ajuda. Nenhuma mudança de estrutura, nenhum dado de cliente.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('ehs.funcionario.form_funcao','/dashboard/ehs/funcionarios','Novo funcionário','Função','A função que o trabalhador exerce na prática, com a descrição das atividades (a mesma que vai no PPP e no eSocial).','Define as exigências de saúde e segurança herdadas pela função (riscos, EPI, exames e treinamentos) e alimenta o PPP e o eSocial.','Soldador — solda de estruturas metálicas em bancada','Confundir a função real com o cargo do contrato: o cargo é o título; a função é o que a pessoa faz no posto.','ehs',52,'publicado'),
 ('ehs.funcionario.form_cbo','/dashboard/ehs/funcionarios','Novo funcionário','CBO','O código da Classificação Brasileira de Ocupações (6 dígitos) correspondente à função.','É exigido pelo eSocial (S-2200/S-2206) e usado na conciliação ERP × eSocial; também apoia o enquadramento de riscos da função.','724310','Deixar em branco quando a função já tem CBO definido, ou digitar o código de outra ocupação.','ehs',53,'publicado')
ON CONFLICT (chave) DO NOTHING;
