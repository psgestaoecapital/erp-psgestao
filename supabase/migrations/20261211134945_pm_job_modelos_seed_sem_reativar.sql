-- P&M · chamado #14613 — follow-up da revisão da #8286: o seed dos modelos padrão de job NÃO reativa modelo desativado.
-- A #8286 semeou os 4 modelos com ON CONFLICT ... DO UPDATE SET ..., ativo = true — rodar o seed de novo religaria um
-- modelo que o produto desligou (ativo = false). A partir daqui o seed dos modelos padrão de job atualiza só o conteúdo
-- (descrição, conteúdo, etiquetas, ordem) e deixa `ativo` como está; modelo novo nasce ativo pelo padrão da coluna.
-- Mesmo conteúdo da #8286 (idempotente). Catálogo de referência do sistema (sem company_id, sem dado de cliente).

INSERT INTO public.pm_modelo_pronto (tipo, nome, descricao, conteudo, tags, ordem)
VALUES
 ('job', 'Externa — captação de foto e vídeo',
  'Saída da equipe de audiovisual para captar fotos e vídeos no cliente.',
  jsonb_build_object('tipo', 'video', 'titulo', 'Externa — captação de foto e vídeo', 'descricao',
    E'**Objetivo da captação:** \n**Local e endereço:** \n**Data e horário:** \n**Contato no local:** \n**O que captar (fotos):** \n**O que captar (vídeos / reels):** \n**Pessoas e produtos que aparecem:** \n**Formato e orientação (vertical/horizontal):** \n**Equipamentos:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'externa'], 10),
 ('job', 'Edição de vídeo',
  'Edição de vídeo ou reels a partir do material captado.',
  jsonb_build_object('tipo', 'video', 'titulo', 'Edição de vídeo', 'descricao',
    E'**Onde está o material bruto:** \n**Duração final:** \n**Formato (reels/feed/stories/YouTube):** \n**Roteiro ou sequência das cenas:** \n**Textos e legendas na tela:** \n**Trilha sonora:** \n**Logo, vinheta e assinatura:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'edicao'], 20),
 ('job', 'Edição de fotos',
  'Seleção e tratamento das fotos captadas.',
  jsonb_build_object('tipo', 'outro', 'titulo', 'Edição de fotos', 'descricao',
    E'**Onde estão as fotos:** \n**Quantidade de fotos tratadas:** \n**Estilo do tratamento (cor, luz, recorte):** \n**Formatos de entrega:** \n**Uso das fotos (feed, site, impresso):** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'audiovisual', 'fotos'], 30),
 ('job', 'Post de rede social',
  'Post para rede social: arte, texto da imagem e legenda.',
  jsonb_build_object('tipo', 'post_rede_social', 'titulo', 'Post de rede social', 'descricao',
    E'**Rede(s) e formato (feed/carrossel/stories):** \n**Data de publicação:** \n**Objetivo do post:** \n**Texto da imagem:** \n**Legenda:** \n**Hashtags:** \n**Imagens/fotos a usar:** \n**Referências:** \n**Observações:** '),
  ARRAY['job', 'social'], 40)
ON CONFLICT (tipo, nome) DO UPDATE
  SET descricao = EXCLUDED.descricao, conteudo = EXCLUDED.conteudo, tags = EXCLUDED.tags, ordem = EXCLUDED.ordem;   -- sem mexer em ativo

-- Ajuda "?" das confirmações novas da tela (excluir modelo · substituir modelo de mesmo nome)
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.job.modelo_excluir', 'Produção', 'Excluir modelo da empresa',
  'Confirme para excluir o modelo da sua empresa. Os modelos padrão do sistema não são excluídos.',
  'Tira o modelo da lista "Da minha empresa". Os jobs já criados a partir dele não mudam.',
  'Excluir "Carrossel institucional" que a equipe não usa mais.',
  'Excluir achando que apaga os jobs criados com ele: os jobs continuam iguais.', 4, '/dashboard/producao'),
 ('pm.job.modelo_substituir', 'Produção', 'Substituir modelo de mesmo nome',
  'Já existe um modelo da empresa com esse nome: confirme para trocar o conteúdo dele pelo deste job, ou mude o nome.',
  'Evita perder um modelo por engano ao salvar com um nome repetido.',
  'Salvar "Post padrão" de novo com o roteiro novo: confirme "Substituir".',
  'Confirmar sem querer: o conteúdo antigo do modelo é trocado — use outro nome para manter os dois.', 5, '/dashboard/producao')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, rota = EXCLUDED.rota;
