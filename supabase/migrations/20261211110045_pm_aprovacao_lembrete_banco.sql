-- P&M · Aprovação (tela 11) · req e975cb2f + c3e03273 — lembrete 1 dia útil antes do aprovacao_prazo.
-- Fatia BANCO (a tela vem em PR separada): registra o lembrete e gera um AVISO INTERNO ao responsável do
-- job, com o texto pronto para o WhatsApp. NÃO envia nada ao cliente — o envio só ocorre pelo canal que a
-- agência conectou (tela 111, credencial dela, RD-42); a tela mostra o estado honesto quando não há canal.
--
-- QUANDO: a partir do último dia útil ANTES do prazo (inclui o fim de semana até o prazo). Sem cron: a função
-- é chamada pela tela de Aprovação ao carregar; gera os lembretes vencidos de forma IDEMPOTENTE.
-- IDEMPOTÊNCIA: 1 lembrete por (empresa, job, prazo) — UNIQUE na tabela; chamadas repetidas não duplicam.
--
-- SEGURANÇA / RD-94.1: migration ADITIVA (tabela nova + função nova). RLS por company_id, sem policy
-- permissiva, REVOKE anon e PUBLIC, GRANT SELECT só a authenticated. A escrita só acontece pela função
-- SECURITY DEFINER, que valida a empresa (get_user_company_ids) e o usuário (auth.uid). Nada retroativo:
-- só age em jobs com aprovacao_prazo (gravado no envio do link, pós-merge) e ainda não aprovados.

BEGIN;

-- 1) Ledger do lembrete (também guarda o texto do WhatsApp para a tela copiar).
CREATE TABLE IF NOT EXISTS public.agency_job_aprovacao_lembrete (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id          uuid        NOT NULL REFERENCES public.agency_jobs(id) ON DELETE CASCADE,
  prazo           date        NOT NULL,
  responsavel_id  uuid,
  notificacao_id  uuid,
  texto_whatsapp  text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_agency_job_aprovacao_lembrete UNIQUE (company_id, job_id, prazo)
);

COMMENT ON TABLE public.agency_job_aprovacao_lembrete IS
  'P&M aprovação (tela 11): lembrete 1 dia útil antes do aprovacao_prazo. 1 linha por (empresa, job, prazo); guarda o aviso interno gerado e o texto pronto para o WhatsApp. Escrita só via fn_pm_aprovacao_lembrete_gerar.';

CREATE INDEX IF NOT EXISTS ix_agency_job_aprovacao_lembrete_company
  ON public.agency_job_aprovacao_lembrete (company_id, prazo);

ALTER TABLE public.agency_job_aprovacao_lembrete ENABLE ROW LEVEL SECURITY;

-- Leitura só da própria empresa; nenhuma policy de escrita (escrita é pela função SECURITY DEFINER).
DROP POLICY IF EXISTS agency_job_aprovacao_lembrete_sel ON public.agency_job_aprovacao_lembrete;
CREATE POLICY agency_job_aprovacao_lembrete_sel
  ON public.agency_job_aprovacao_lembrete
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.agency_job_aprovacao_lembrete FROM anon, PUBLIC;
GRANT SELECT ON public.agency_job_aprovacao_lembrete TO authenticated;

-- 2) Geração idempotente dos lembretes vencidos + leitura dos ativos para a tela.
CREATE OR REPLACE FUNCTION public.fn_pm_aprovacao_lembrete_gerar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_hoje    date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_limite  date;              -- último dia útil antes do prazo cai dentro de (v_hoje, v_limite]
  v_gerados integer := 0;
  r         record;
  v_texto   text;
  v_prazo_br text;
  v_notif   uuid;
  v_cliente text;
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem permissao');
  END IF;

  v_limite := public.fn_proximo_dia_util(v_hoje + 1);

  -- Jobs cujo prazo está na janela do lembrete e que ainda não foram aprovados pelo cliente.
  FOR r IN
    SELECT j.id, j.titulo, j.responsavel_id, j.responsavel_nome, j.aprovacao_prazo AS prazo,
           c.nome AS cliente_nome
      FROM public.agency_jobs j
      LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.company_id = j.company_id
     WHERE j.company_id = p_company_id
       AND j.excluido_em IS NULL
       AND j.aprovacao_prazo IS NOT NULL
       AND j.aprovacao_token IS NOT NULL            -- link já enviado ao cliente
       AND j.aprovado_em_cliente IS NULL            -- ainda não aprovado
       AND j.aprovacao_prazo > v_hoje               -- não vencido
       AND j.aprovacao_prazo <= v_limite            -- a 1 dia útil (ou menos) do prazo
  LOOP
    v_prazo_br := to_char(r.prazo, 'DD/MM/YYYY');
    v_texto := 'Olá' || CASE WHEN r.cliente_nome IS NOT NULL THEN ', ' || r.cliente_nome ELSE '' END
      || '! O material do job "' || COALESCE(r.titulo, 'sem título')
      || '" está aguardando a sua aprovação. O prazo é ' || v_prazo_br
      || '. É só conferir e aprovar pelo link que enviamos. Qualquer ajuste, responda por aqui. Obrigado!';

    -- Guarda de idempotência: 1 linha por (empresa, job, prazo). Só o 1º insert gera o aviso interno.
    v_notif := NULL;
    INSERT INTO public.agency_job_aprovacao_lembrete (company_id, job_id, prazo, responsavel_id, texto_whatsapp)
    VALUES (p_company_id, r.id, r.prazo, r.responsavel_id, v_texto)
    ON CONFLICT ON CONSTRAINT uq_agency_job_aprovacao_lembrete DO NOTHING;

    IF FOUND THEN
      v_gerados := v_gerados + 1;
      -- Aviso interno ao responsável (se houver). destinatario_id é NOT NULL, então só grava com responsável.
      IF r.responsavel_id IS NOT NULL THEN
        INSERT INTO public.erp_notificacao_usuario
          (company_id, destinatario_id, tipo, titulo, mensagem, link, origem_tipo, origem_id, autor_id)
        VALUES
          (p_company_id, r.responsavel_id, 'pm_aprovacao_lembrete',
           'Aprovação vence em breve: ' || COALESCE(r.titulo, 'job'),
           'O prazo de aprovação do cliente é ' || v_prazo_br || '. Há um texto pronto para o WhatsApp na tela de Aprovação.',
           '/dashboard/pm/aprovacao', 'agency_job', r.id, v_uid)
        RETURNING id INTO v_notif;

        UPDATE public.agency_job_aprovacao_lembrete
           SET notificacao_id = v_notif
         WHERE company_id = p_company_id AND job_id = r.id AND prazo = r.prazo;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'gerados', v_gerados,
    'lembretes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'job_id', l.job_id,
               'titulo', j.titulo,
               'cliente_nome', c.nome,
               'prazo', l.prazo,
               'responsavel_nome', j.responsavel_nome,
               'notificado', (l.notificacao_id IS NOT NULL),
               'texto_whatsapp', l.texto_whatsapp
             ) ORDER BY l.prazo)
        FROM public.agency_job_aprovacao_lembrete l
        JOIN public.agency_jobs j ON j.id = l.job_id AND j.excluido_em IS NULL
        LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.company_id = l.company_id
       WHERE l.company_id = p_company_id
         AND j.aprovado_em_cliente IS NULL
         AND l.prazo >= v_hoje
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_aprovacao_lembrete_gerar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_aprovacao_lembrete_gerar(uuid) TO authenticated;

COMMIT;
