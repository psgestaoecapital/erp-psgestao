-- Hub de Projetos · tela 321 (diário de obra) · visita técnica — FRONT (ajuda + seed SÓ-DEMO)
-- Banco da visita (tabela projetos_obra_visita + fn_obra_visita_listar/salvar/excluir) já na main
-- (20261208110145_hub_obra_visita_tecnica.sql). Esta migration é a parte de dados do FRONT:
--   1) ajuda RD-95 ("?") dos campos/ações do card de Visitas técnicas, na rota do Diário (RDO);
--   2) 1 visita SÓ-DEMO (guardada por is_demo) para o card ser demonstrável (RD-38).
-- ADITIVA: só INSERT idempotente em erp_ajuda_campo e em projetos_obra_visita (DEMO). Nada alterado/removido.
-- Nenhum dado de cliente real é tocado (o seed só entra se a empresa da obra for is_demo=true).
-- Plano de volta:
--   DELETE FROM public.projetos_obra_visita WHERE id = 'b0700000-0000-4000-a000-00000000d101';
--   DELETE FROM public.erp_ajuda_campo WHERE chave LIKE 'projetos.obra_visita.%';

-- 1) Ajuda RD-95 -------------------------------------------------------------
-- Rota = a do Diário de Obra (RDO): o card de Visitas vive nessa tela, então reaproveita a mesma
-- chamada fn_ajuda_campo_listar('/dashboard/projetos/obras/[id]/rdo').
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.obra_visita.historico', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Visitas técnicas',
  'A lista das visitas técnicas desta obra (acompanhamento e inspeção), da mais recente para a mais antiga, com data, responsável e um resumo.',
  'Ter o registro de quem esteve na obra, quando e o que foi observado — para o relatório ao cliente e a defesa técnica.',
  '01/12/2026 · Inspeção do forro das salas', 'Confundir com a visita comercial de oportunidade (funil): esta é da execução da obra.', 'hub_projetos', 20, 1, 'publicado'),
 ('projetos.obra_visita.novo', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Nova visita',
  'Abre o formulário para registrar uma visita técnica feita na obra.',
  'Registrar uma visita de acompanhamento ou inspeção logo depois dela, com fotos.',
  'Nova visita', 'Deixar para registrar dias depois e esquecer o que foi observado.', 'hub_projetos', 21, 1, 'publicado'),
 ('projetos.obra_visita.data', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Dia da visita',
  'A data em que a visita aconteceu. Não pode ser uma data futura.',
  'Situar a visita na linha do tempo da obra e no relatório semanal ao cliente.',
  '01/12/2026', 'Marcar uma data futura — a visita é de um dia que já aconteceu.', 'hub_projetos', 22, 1, 'publicado'),
 ('projetos.obra_visita.responsavel', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Quem fez a visita',
  'O nome de quem conduziu a visita (engenheiro, mestre de obras, fiscal).',
  'Deixar claro quem respondeu pela inspeção — é o registro técnico da obra.',
  'Engenheiro responsável', 'Deixar em branco: a visita precisa de um responsável.', 'hub_projetos', 23, 1, 'publicado'),
 ('projetos.obra_visita.participantes', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Quem mais participou',
  'As outras pessoas presentes na visita (cliente, fornecedor, equipe). Opcional.',
  'Guardar quem acompanhou a inspeção, caso precise confirmar depois.',
  'Cliente e mestre de obras', 'Listar a equipe inteira — basta quem de fato participou da visita.', 'hub_projetos', 24, 1, 'publicado'),
 ('projetos.obra_visita.objetivo', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Objetivo da visita',
  'Por que a visita foi feita: o que se foi verificar ou acompanhar.',
  'Explicar o motivo da ida à obra no relatório.',
  'Inspeção do forro das salas 201 e 202', 'Misturar objetivo com o que foi observado — o observado vai no campo de baixo.', 'hub_projetos', 25, 1, 'publicado'),
 ('projetos.obra_visita.observacoes', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'O que foi observado',
  'O que se viu na obra: andamento, qualidade, problemas, não conformidades.',
  'Formar o corpo do relatório da visita e registrar pendências para cobrar.',
  'Forro concluído nas salas 201 e 202; falta acabamento na 203.', 'Anotar só "tudo ok" — descreva o que foi verificado.', 'hub_projetos', 26, 1, 'publicado'),
 ('projetos.obra_visita.proximos_passos', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Próximos passos',
  'O que ficou combinado: o que precisa ser feito e por quem, após a visita. Opcional.',
  'Transformar a visita em ação — virar cobrança na próxima visita.',
  'Agendar vistoria final para 08/12', 'Deixar vago ("resolver pendências") sem dizer o quê.', 'hub_projetos', 27, 1, 'publicado'),
 ('projetos.obra_visita.fotos', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Fotos da visita',
  'Fotos tiradas na visita (até 10). No celular, abre a câmera direto.',
  'Mostrar o estado da obra no dia e dar prova visual ao relatório.',
  '3 fotos do forro', 'Enviar mais de 10 fotos de uma vez — o limite é 10 por visita.', 'hub_projetos', 28, 1, 'publicado'),
 ('projetos.obra_visita.salvar', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Salvar visita',
  'Grava a visita técnica na obra, com as fotos enviadas.',
  'Guardar o registro para o diário e o relatório ao cliente.',
  'Salvar visita', 'Sair da tela antes de salvar — o registro se perde.', 'hub_projetos', 29, 1, 'publicado'),
 ('projetos.obra_visita.excluir', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas', 'Excluir visita',
  'Remove a visita da lista. A exclusão é lógica e fica registrada (quem e quando).',
  'Tirar uma visita lançada por engano, sem apagar o rastro.',
  'Excluir', 'Excluir para corrigir — para corrigir, abra a visita e edite.', 'hub_projetos', 30, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, atualizado_em = now();

-- 2) Seed SÓ-DEMO (RD-38): 1 visita demonstrável na obra DEMO-OB-001 (Construtora Modelo - DEMO).
-- Guardado por is_demo=true: nunca escreve em empresa real. Id fixo + ON CONFLICT → idempotente.
INSERT INTO public.projetos_obra_visita
  (id, company_id, obra_id, data, responsavel, participantes, objetivo, observacoes, proximos_passos, fotos)
SELECT
  'b0700000-0000-4000-a000-00000000d101'::uuid, o.company_id, o.id,
  '2026-12-01'::date, 'Engenheiro responsável', 'Cliente e mestre de obras',
  'Inspeção do forro e das divisórias das salas 201 e 202',
  'Forro concluído nas salas 201 e 202; divisória da 203 pendente de acabamento. Instalações elétricas conferidas.',
  'Agendar vistoria final para 08/12 e cobrar o acabamento da sala 203 do subempreiteiro.',
  '{}'::text[]
FROM public.projetos_obras o
JOIN public.companies c ON c.id = o.company_id
WHERE o.id = '11a80fcc-0c9c-492b-b993-08df3a74fd77'::uuid
  AND c.is_demo = true
ON CONFLICT (id) DO NOTHING;
