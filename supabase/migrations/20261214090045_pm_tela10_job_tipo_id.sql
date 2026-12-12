-- P&M · tela 10 (req 3fb74697) · fatia 2 — ligar o job ao Tipo de item
--
-- A aba "Tipos de item" das Configurações (tabela public.agency_job_tipo + RPCs
-- fn_agency_job_tipo_listar / fn_agency_job_tipo_salvar) já existe. Esta fatia liga cada JOB a um tipo:
--   1) coluna aditiva agency_jobs.agency_job_tipo_id (FK para agency_job_tipo);
--   2) RPC guardada fn_agency_job_tipo_definir para o usuário escolher/limpar o tipo do job na Pauta;
--   3) ajuda ("?") do novo controle (RD-95).
--
-- ADITIVA e IDEMPOTENTE (RD-52). Não altera estrutura existente além de ADD COLUMN IF NOT EXISTS; não mexe em RLS
-- nem escreve em dado de cliente (a classificação do job é feita pelo usuário em tempo real, pela RPC guardada).
-- Code: desenvolvedor_5_g

-- 1) Coluna aditiva: tipo de item do job (NULL = sem tipo). FK para o catálogo da própria agência.
ALTER TABLE public.agency_jobs
  ADD COLUMN IF NOT EXISTS agency_job_tipo_id uuid REFERENCES public.agency_job_tipo(id);

CREATE INDEX IF NOT EXISTS idx_agency_jobs_tipo
  ON public.agency_jobs (company_id, agency_job_tipo_id);

-- 2) RPC guardada: define (ou limpa, com NULL) o tipo de item de um job.
--    SECURITY DEFINER valida a empresa do job (fn_agency_assert = usuário é da empresa) e que o tipo, quando vier,
--    pertence à MESMA empresa do job. Nunca cruza empresa.
CREATE OR REPLACE FUNCTION public.fn_agency_job_tipo_definir(
  p_job_id uuid,
  p_agency_job_tipo_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
BEGIN
  SELECT j.company_id INTO v_company FROM public.agency_jobs j WHERE j.id = p_job_id;
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Job não encontrado (ele pode ter sido removido). Recarregue a pauta e tente de novo.';
  END IF;

  -- valida que o usuário é da empresa do job (levanta exceção se não for)
  PERFORM public.fn_agency_assert(v_company);

  IF p_agency_job_tipo_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.agency_job_tipo t
      WHERE t.id = p_agency_job_tipo_id AND t.company_id = v_company
    ) THEN
      RAISE EXCEPTION 'Tipo de item não encontrado nesta agência (recarregue a lista e tente de novo).';
    END IF;
  END IF;

  UPDATE public.agency_jobs j
     SET agency_job_tipo_id = p_agency_job_tipo_id,
         updated_at = now()
   WHERE j.id = p_job_id AND j.company_id = v_company;

  RETURN jsonb_build_object('ok', true, 'job_id', p_job_id, 'agency_job_tipo_id', p_agency_job_tipo_id);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_job_tipo_definir(uuid, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_tipo_definir(uuid, uuid) TO authenticated;

-- 3) Ajuda ("?") do seletor de tipo na Pauta (RD-95) — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.pauta.job_tipo_item',
  '/dashboard/pm/pauta', 'Pauta · Job', 'Tipo de item',
  'Escolha o tipo de trabalho/entrega deste job (ex.: Post de social media, Peça de design, Vídeo). Os tipos são cadastrados em Configurações · Tipos de item; deixe em branco se ainda não souber.',
  'Classifica o job por natureza do trabalho. Serve para separar a produção por tipo de entrega e, mais adiante, ligar cada tipo ao seu modelo de etapas.',
  'Reels, Carrossel, Campanha.',
  'Não encontrar o tipo desejado na lista — cadastre-o antes em Configurações · Tipos de item (só os ativos aparecem aqui).',
  'pm', 33, 1, 'publicado')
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
