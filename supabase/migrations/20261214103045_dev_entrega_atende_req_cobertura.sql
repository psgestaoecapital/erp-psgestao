-- Gráfico "Verticais rumo a 95%" avança a cada publicação (CEO 12/12/2026 09:15: "precisa checar se o gráfico de rumo a
-- verticais a 95% avança sozinho e seja a cada item publicado atualizado. Pois hoje não está").
--
-- Causa (Eng. Chefe, RD-38): o anel conta os requisitos ESSENCIAIS do blueprint cuja última cobertura
-- (blueprint_tela_cobertura) é 'atendido'. Só quem auditava gravava cobertura; desde 29/11 os auditores viraram
-- desenvolvedores, então 2.083 PRs publicadas em 14 dias não mexeram no anel — a publicação não tinha ligação nenhuma
-- com o requisito que ela entrega.
--
-- Agora: o Code declara no corpo da PR "Atende: req <8 hex>" (só requisito entregue POR INTEIRO; fatia parcial não entra).
-- O registrar-entrega grava esses ids em erp_dev_entrega.atende_req e, na linha 'publicada', este gatilho registra a
-- cobertura 'atendido' com a evidência da PR. O anel (fn_dev_tv_graficos, lido ao vivo a cada 30 s) avança na hora. A
-- reauditoria diária confere essas coberturas e grava 'parcial'/'quebrado' quando não for verdade — a última avaliação manda.
-- Aditiva: coluna nova, função nova, gatilho novo. Não toca dado de cliente.

ALTER TABLE public.erp_dev_entrega ADD COLUMN IF NOT EXISTS atende_req text[];

CREATE OR REPLACE FUNCTION public.fn__dev_entrega_cobertura_publicada()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ref text;
  v_req uuid;
  v_n int;
BEGIN
  IF NEW.evento <> 'publicada' OR NEW.atende_req IS NULL OR cardinality(NEW.atende_req) = 0 THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.atende_req IS NOT DISTINCT FROM NEW.atende_req THEN
    RETURN NEW;
  END IF;
  FOREACH v_ref IN ARRAY NEW.atende_req[1:50] LOOP
    v_ref := lower(trim(v_ref));
    CONTINUE WHEN v_ref !~ '^[0-9a-f]{8}(-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$';
    -- prefixo precisa apontar para UM requisito só (ambíguo = ignora, nunca chuta)
    SELECT count(*), min(id::text)::uuid INTO v_n, v_req
      FROM public.blueprint_tela_requisito WHERE id::text LIKE v_ref || '%';
    CONTINUE WHEN v_n <> 1;
    -- já atendido na última avaliação, ou esta PR já registrou → nada a fazer (idempotente)
    CONTINUE WHEN (SELECT c.status FROM public.blueprint_tela_cobertura c
                    WHERE c.requisito_id = v_req ORDER BY c.avaliado_em DESC LIMIT 1) = 'atendido';
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.blueprint_tela_cobertura c
                           WHERE c.requisito_id = v_req AND c.evidencia LIKE 'PR #' || NEW.pr_numero || ' publicada%');
    INSERT INTO public.blueprint_tela_cobertura (requisito_id, status, evidencia, avaliado_em)
    VALUES (v_req, 'atendido',
            'PR #' || NEW.pr_numero || ' publicada em ' || to_char(coalesce(NEW.ocorrido_em, now()) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI')
              || ' — o Code declarou "Atende" no corpo da PR (' || coalesce(NEW.code, 'não identificado') || '); a reauditoria diária confirma. '
              || coalesce(NEW.url, ''),
            coalesce(NEW.ocorrido_em, now()));
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- nunca derruba o registro da entrega por causa da cobertura
  RAISE WARNING 'fn__dev_entrega_cobertura_publicada ignorado (PR #%): %', NEW.pr_numero, SQLERRM;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn__dev_entrega_cobertura_publicada() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_dev_entrega_cobertura_publicada ON public.erp_dev_entrega;
CREATE TRIGGER trg_dev_entrega_cobertura_publicada
  AFTER INSERT OR UPDATE OF atende_req ON public.erp_dev_entrega
  FOR EACH ROW EXECUTE FUNCTION public.fn__dev_entrega_cobertura_publicada();
