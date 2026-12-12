-- EHS · RBAC parte B (proposta erp_contexto_projeto 183525d8, aprovada pelo CEO 12/12 12:01).
-- Caixa code-desenvolvedor-3 · NÚCLEO (RBAC/permissão) → só o dev do núcleo.
-- Continuação da parte A (#8957, fn_acessos_papeis_rbac mapeia 'compliance' → vertical 'ehs').
--
-- O QUE FAZ (ADITIVA, idempotente, sem DDL de estrutura, sem tocar dado de cliente):
--   cadastra os 15 papéis da vertical 'ehs' em public.rbac_papel. Hoje a vertical 'ehs'
--   NÃO tem papel próprio (prova RD-38: SELECT count(*) FROM rbac_papel WHERE vertical='ehs' → 0),
--   então uma empresa só-EHS não tinha papéis de EHS para atribuir. A MATRIZ de acesso
--   (áreas × nível) e o escopo por linha (RLS/RPC) vêm nas partes C–F (PRs separadas).
--
-- camada (valores válidos já existentes): direcao, gerencia, especialista, supervisao, operacao.
-- pode_liberar_ate: só o diretor libera (até 'gerencia'); os demais ficam NULL (spec).
-- exige_registro = true onde há registro profissional (engenheiro, médico, enfermagem).
--
-- CONVENÇÃO DE NOMES (RD-100: sem nome de terceiro; RD-108: genérico para toda empresa):
--   nomes visíveis em linguagem do usuário; "EHS" é a marca própria da vertical.
--
-- Idempotência: ON CONFLICT (slug) DO UPDATE reaplica os atributos (re-rodar não duplica
--   nem diverge). Não desativa papel algum.

INSERT INTO public.rbac_papel (slug, vertical, camada, area, nome, descricao, pode_liberar_ate, exige_registro, ativo)
VALUES
  ('ehs_diretor',                'ehs', 'direcao',      'ehs',       'Diretor de EHS',                 'Direção / gestão de EHS: visão geral, aprovações e liberação de acessos até gerência.',                      'gerencia', false, true),
  ('ehs_engenheiro_seguranca',   'ehs', 'gerencia',     'seguranca', 'Engenheiro de Segurança',        'Engenheiro / coordenador de segurança do trabalho; assina e transmite eventos de SST.',                      NULL,       true,  true),
  ('ehs_medico_trabalho',        'ehs', 'gerencia',     'saude',     'Médico do Trabalho',             'Responsável pelo PCMSO e pela saúde ocupacional; único acesso aos dados clínicos.',                           NULL,       true,  true),
  ('ehs_enfermagem',             'ehs', 'especialista', 'saude',     'Enfermagem do Trabalho',         'Enfermagem ocupacional; acessa saúde apenas por delegação do médico, com trilha.',                            NULL,       true,  true),
  ('ehs_tecnico_seguranca',      'ehs', 'especialista', 'seguranca', 'Técnico de Segurança',           'Técnico de segurança do trabalho; opera riscos, EPI, treinamentos e campo.',                                  NULL,       false, true),
  ('ehs_rh_dp',                  'ehs', 'gerencia',     'rh',        'RH / Departamento Pessoal',      'RH / departamento pessoal; funcionários, pausas, jornada e indicadores.',                                     NULL,       false, true),
  ('ehs_higienista_ergonomista', 'ehs', 'especialista', 'seguranca', 'Higienista / Ergonomista',       'Higienista ocupacional / ergonomista externo; avaliações de risco e ergonomia.',                              NULL,       false, true),
  ('ehs_psicologo_psicossocial', 'ehs', 'especialista', 'saude',     'Psicólogo do Psicossocial',      'Psicólogo responsável pelo fator psicossocial; resultado só por grupo (mínimo de respostas).',               NULL,       false, true),
  ('ehs_analista_ambiental',     'ehs', 'especialista', 'ambiental', 'Analista Ambiental',             'Analista de meio ambiente; licenças, resíduos e indicadores ambientais.',                                     NULL,       false, true),
  ('ehs_supervisor_area',        'ehs', 'supervisao',   'ehs',       'Supervisor de Área',             'Supervisor / líder de área; acompanha a própria equipe (sem ver fora dela).',                                 NULL,       false, true),
  ('ehs_cipa_brigada',           'ehs', 'operacao',     'ehs',       'CIPA / Brigada',                 'Membro da CIPA / brigada de emergência; campo, incidentes e inspeções.',                                      NULL,       false, true),
  ('ehs_trabalhador',            'ehs', 'operacao',     'ehs',       'Trabalhador',                    'Trabalhador no aplicativo; vê e preenche apenas os próprios dados.',                                          NULL,       false, true),
  ('ehs_terceiro',               'ehs', 'operacao',     'ehs',       'Prestador Terceirizado',         'Prestador terceirizado pelo portal; restrito à própria empresa terceira, com prazo de acesso.',              NULL,       false, true),
  ('ehs_cliente_consultoria',    'ehs', 'operacao',     'ehs',       'Cliente da Consultoria de SST',  'Cliente da consultoria de SST pelo portal; vê apenas a própria empresa.',                                     NULL,       false, true),
  ('ehs_auditor_leitura',        'ehs', 'especialista', 'ehs',       'Auditor / Consultor (só leitura)','Auditor / consultor apenas leitura, com prazo de acesso; nunca edita.',                                      NULL,       false, true)
ON CONFLICT (slug) DO UPDATE SET
  vertical         = EXCLUDED.vertical,
  camada           = EXCLUDED.camada,
  area             = EXCLUDED.area,
  nome             = EXCLUDED.nome,
  descricao        = EXCLUDED.descricao,
  pode_liberar_ate = EXCLUDED.pode_liberar_ate,
  exige_registro   = EXCLUDED.exige_registro,
  ativo            = EXCLUDED.ativo;

-- ACEITE (pós-merge, provado no dado):
--   SELECT count(*) FROM public.rbac_papel WHERE vertical='ehs';  -- → 15
--   SELECT count(*) FROM public.rbac_papel WHERE vertical='ehs' AND exige_registro;  -- → 3
--   SELECT count(*) FROM public.rbac_papel WHERE vertical='ehs' AND pode_liberar_ate IS NOT NULL;  -- → 1 (ehs_diretor)
