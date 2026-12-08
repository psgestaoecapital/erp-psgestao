-- =====================================================================
-- Hub · Catálogo de serviço — ajuda RD-95 ("?") do "Custo material" da CPU
-- (fatia da tarefa "Catálogo: mão de obra e produtividade que batem", Eng. Chefe 03/12).
--
-- PROBLEMA (RD-38/RD-95): o "?" de projetos.catalogo.cpu.custo_material (versão 1) não citava a
-- PERDA % — o consumo de cada insumo já embute a perda, e o usuário não via isso na conta — e o
-- exemplo ("1,05 m² de piso a R$ 134,68/m² ≈ R$ 141,41") era genérico, sem bater com nenhum
-- serviço real. O "?" precisa mostrar a MESMA conta da tela, com a perda e um número do banco,
-- em linha com os "?" irmãos de Custo mão de obra e Custo total (mesma DEMO-S01).
--
-- CORREÇÃO: atualiza SÓ o texto do "?" desse campo (o_que_preencher/para_que_serve/exemplo/
-- erro_comum) e bump de versao. Nada estrutural, nada de dado de cliente (catálogo de ajuda
-- global). Idempotente (ON CONFLICT (chave) DO UPDATE).
--
-- Prova RD-38 (DEMO Construtora b0700000-…0006, serviço DEMO-S01 "Forro de gesso acartonado",
-- projetos_servicos_bom tipo='insumo'):
--   5 insumos, todos com perda_pct = 5,00% · sum(custo_total) = R$ 23,66/m²
--   (com mão de obra R$ 42,31 → custo_total da CPU R$ 65,97 = projetos_servicos.custo_unitario_total).
-- =====================================================================
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('projetos.catalogo.cpu.custo_material', '/dashboard/projetos/catalogo/[id]', 'CPU',
   'Custo material',
   'Não é um campo de digitar: é a soma do custo de todos os itens de material da composição (BOM). Cada linha = custo de estoque do insumo × consumo por unidade do serviço, e o consumo já embute a perda % informada na linha.',
   'Entra no custo direto da CPU, base para o preço de venda. O custo de cada insumo vem do custo de estoque; a perda % cobre recorte, quebra e sobra. Mudou o custo de estoque ou a perda? Salve o BOM para o número recalcular.',
   'Forro de gesso (DEMO-S01): 5 insumos de material, cada um com 5% de perda, somam R$ 23,66 por m² (com a mão de obra R$ 42,31 → custo total R$ 65,97 por m²).',
   'Se vier R$ 0,00, os insumos de material do BOM estão sem custo de estoque — cadastre o custo no estoque. Perda % em branco conta como 0% (sem perda), o que costuma subestimar o material.',
   'hub_projetos', 10, 2, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  ordem           = EXCLUDED.ordem,
  versao          = erp_ajuda_campo.versao + 1,
  status          = EXCLUDED.status,
  atualizado_em   = now();
