-- =====================================================================
-- Hub · Catálogo de serviço — ajuda RD-95 ("?") do "Custo total (direto)" da CPU
-- (fatia da tarefa "Catálogo: mão de obra e produtividade que batem", Eng. Chefe 03/12).
--
-- PROBLEMA (RD-38/RD-95): o "?" de projetos.catalogo.cpu.custo_total dizia que o custo total é
-- "material + mão de obra + equipamento", mas a função fn_servico_composicao_detalhe soma CINCO
-- baldes: material + mão de obra + equipamento + EPI + ferramentas
-- (v_ct = v_cm + v_cmo_efetivo + v_ceq + v_cepi + v_cfer). O "?" precisa mostrar a mesma conta
-- da tela; senão o usuário não entende de onde vem o número.
--
-- CORREÇÃO: atualiza SÓ o texto do "?" desse campo e bump de versao. Nada estrutural, nada de
-- dado de cliente (catálogo de ajuda global). Idempotente (ON CONFLICT (chave) DO UPDATE).
--
-- Prova RD-38 (DEMO Construtora b0700000-…0006, serviço DEMO-S01 "Forro de gesso acartonado",
-- projetos_servicos_bom somado por tipo):
--   insumo (material) = R$ 23,66 (5 linhas) · mao_obra = R$ 42,31 (2 linhas)
--   custo_total = 23,66 + 42,31 = R$ 65,97  (= projetos_servicos.custo_unitario_total da DEMO-S01)
--   não há linha de equipamento/EPI/ferramenta → esses baldes = R$ 0,00.
-- O exemplo do "?" usa ESSES números reais (antes dizia material 141,41 / total 183,72, que não
-- batiam com nenhum serviço da DEMO — corrigido para não induzir o usuário a erro, RD-107).
-- =====================================================================
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('projetos.catalogo.cpu.custo_total', '/dashboard/projetos/catalogo/[id]', 'Composição (CPU)',
   'Custo total (direto)',
   'Não é um campo de digitar: é a soma do custo de material + mão de obra + equipamento + EPI + ferramentas — o custo direto da unidade do serviço, sem impostos e sem margem.',
   'É a base sobre a qual se aplicam o BDI/impostos e a margem para chegar ao preço de venda. A mão de obra entra com encargos (ver o "?" do Custo mão de obra).',
   'Forro de gesso (DEMO-S01): material R$ 23,66 + mão de obra R$ 42,31 + equipamento R$ 0,00 + EPI R$ 0,00 + ferramentas R$ 0,00 = custo total R$ 65,97 por m².',
   'Custo total só reflete o BOM atual: ao alterar coeficientes ou custos de estoque, salve o BOM para o número recalcular. Buckets de EPI/ferramentas zerados costumam ser itens não classificados na composição.',
   'hub_projetos', 44, 2, 'publicado')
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
