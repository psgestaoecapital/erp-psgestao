-- Hub Catálogo · F3 "uma só fonte de custo" — mudar o preço de um PRODUTO recalcula o CPU dos serviços (CEO/Tryo 03/12).
--
-- PROBLEMA (RD-38, provado no dado na DEMO Construtora b0700000-…0006):
--   O custo_unitario_total do serviço = soma do BOM. Ele já é mantido em dia por 3 gatilhos existentes:
--     • trg_bom_recalcular_servico (projetos_servicos_bom): editar a composição recalcula o serviço;
--     • trg_insumo_custo_alterado (m16_insumos): mudar current_cost recalcula os serviços que usam o insumo;
--     • trg_mao_obra_custo_alterado (projetos_mao_obra): mudar o custo/hora recalcula os serviços.
--   FALTAVA o mesmo para PRODUTO (erp_produtos): não há gatilho, então mudar o preço de custo de um produto
--   usado no BOM NÃO recalculava o serviço, e o custo_unitario_total ficava DEFASADO (ex.: LÃ DE VIDRO / Forro na
--   Tryo: total no banco ≠ soma do BOM mostrada na tela).
--   Prova na DEMO (serviço "Preparo mecânico do substrato", produto "Banda acústica", em BEGIN…ROLLBACK):
--     baseline total = 32,55 ; HOJE sem gatilho, preço médio 21→42 → total continua 32,55 (defasado);
--     COM este gatilho, preço médio 21→42 → total recalcula para 54,60 (= soma do BOM correta). 0 escrita em cliente.
--
-- FIX: gatilho em erp_produtos espelhando o de insumo/mão de obra. ADITIVO (função + gatilho NOVOS; sem schema novo,
--   sem tocar dado). Só dispara o recálculo quando o CUSTO EFETIVO do produto muda — isto é, o valor que a fórmula de
--   custo usa: COALESCE(NULLIF(preco_custo_medio,0), preco_custo, 0) — evitando recálculo à toa quando a mudança não
--   afeta o CPU. O recálculo atinge só os serviços que referenciam o produto (lookup pelo índice
--   ix_projetos_servicos_bom_produto; vazio e barato para produto que não está em nenhum BOM, o caso comum numa
--   entrada de estoque). Idempotente (CREATE OR REPLACE + DROP TRIGGER IF EXISTS).

CREATE OR REPLACE FUNCTION public.fn_trg_produto_custo_alterado()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  -- só recalcula quando o custo EFETIVO (o que a fórmula do BOM usa) muda
  IF COALESCE(NULLIF(NEW.preco_custo_medio, 0), NEW.preco_custo, 0)
     IS DISTINCT FROM
     COALESCE(NULLIF(OLD.preco_custo_medio, 0), OLD.preco_custo, 0) THEN
    PERFORM fn_projetos_recalcular_custo_servico(servico_id)
    FROM (
      SELECT DISTINCT servico_id
      FROM projetos_servicos_bom
      WHERE produto_id = NEW.id
    ) sub;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_produto_custo_alterado ON public.erp_produtos;
CREATE TRIGGER trg_produto_custo_alterado
  AFTER UPDATE ON public.erp_produtos
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_produto_custo_alterado();
