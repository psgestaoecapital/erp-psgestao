-- P&M · tela 10 (req 3fb74697) · Tipos de item/job — ajuda ("?") dos campos da nova aba
-- "Tipos de item" das Configurações do P&M e semente SÓ-DEMO para a agência de demonstração.
--
-- A tabela public.agency_job_tipo e as RPCs fn_agency_job_tipo_listar / fn_agency_job_tipo_salvar já existem
-- (entregues antes). Esta migration é ADITIVA e IDEMPOTENTE (RD-52): só acrescenta linhas de AJUDA (tabela de
-- referência global, RD-95) e semeia tipos de item na empresa DEMO da P&M. Não cria/altera estrutura, RLS, grant
-- nem toca dado de empresa real — toda escrita de dado é guardada por is_demo (SÓ-DEMO).
-- Code: desenvolvedor_5_g

-- 1) Ajuda dos campos da aba "Tipos de item" (RD-95: todo campo tem "?") — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.config.job_tipo_nome',
  '/dashboard/pm/configuracoes', 'Configurações · Tipos de item', 'Nome do tipo de item',
  'O nome do tipo de trabalho/entrega que a agência produz (ex.: post de social media, peça de design, vídeo). O código interno é gerado a partir do nome.',
  'Classifica cada job por tipo de entrega. Serve para separar a produção por natureza do trabalho e, mais adiante, ligar cada tipo ao seu modelo de etapas.',
  'Post de social media.',
  'Repetir o mesmo nome/código de um tipo que já existe na agência — o sistema recusa para não duplicar.',
  'pm', 30, 1, 'publicado'),
 ('pm.config.job_tipo_ativo',
  '/dashboard/pm/configuracoes', 'Configurações · Tipos de item', 'Ativo / inativo',
  'Deixe ATIVO o tipo que deve aparecer para escolher nos jobs. Desative (em vez de excluir) o que não usa mais, para preservar o histórico dos jobs antigos.',
  'Controla quais tipos ficam disponíveis sem apagar o que já foi usado — o rastro dos jobs antigos é preservado.',
  'Desativar "Impresso" quando a agência deixa de fazer peças gráficas impressas.',
  'Excluir um tipo em uso: prefira desativar para não perder o histórico.',
  'pm', 31, 1, 'publicado'),
 ('pm.config.job_tipo_nova',
  '/dashboard/pm/configuracoes', 'Configurações · Tipos de item', 'Novo tipo de item',
  'Digite o nome do novo tipo de item e confirme. Ele passa a aparecer na lista para ser usado nos jobs.',
  'Cadastra um novo tipo de entrega da agência sem precisar de ajuda técnica.',
  'Reels, Carrossel, Stories.',
  'Deixar o nome em branco — informe pelo menos um nome com letras ou números.',
  'pm', 32, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  status          = EXCLUDED.status,
  atualizado_em   = now();

-- 2) Semente SÓ-DEMO: tipos de item na agência de demonstração (Agência (P&M) - DEMO).
--    Guardada DUPLAMENTE por is_demo + id fixo da DEMO; idempotente por NOT EXISTS (código único por empresa).
--    Nunca escreve em empresa real.
INSERT INTO public.agency_job_tipo (company_id, codigo, nome, ordem, ativo)
SELECT c.id, v.codigo, v.nome, v.ordem, true
FROM public.companies c
CROSS JOIN (VALUES
  ('post_social', 'Post de social media', 1),
  ('design',      'Peça de design',        2),
  ('video',       'Vídeo',                 3),
  ('campanha',    'Campanha',              4)
) AS v(codigo, nome, ordem)
WHERE c.id = 'b0700000-0000-4000-a000-000000000002'::uuid
  AND c.is_demo = true
  AND NOT EXISTS (
    SELECT 1 FROM public.agency_job_tipo t
    WHERE t.company_id = c.id AND lower(t.codigo) = lower(v.codigo)
  );
