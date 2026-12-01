-- Conserto de cadência do conector de manutenção (Produttivo).
-- Problema (achado 30/11): cada rodada termina ~2 min depois de começar e grava
-- ultima_sync_em no FIM. Com a folga de só 30 s, o cron seguinte (a cada
-- cadencia_min) via "última há (cadencia - 2) min" e PULAVA a empresa — a carga
-- andava de hora em hora em vez de a cada 30 min (ex.: cron das :37 pulado,
-- works parou na página 104 de 107).
-- Conserto (Eng. Chefe 30/11): a empresa é "devida" quando ultima_sync_em é mais
-- antiga que (cadencia_min - 5) min, absorvendo a duração da rodada.
-- Aditiva e idempotente: só redefine a função (CREATE OR REPLACE), sem tocar
-- estrutura, dado de cliente, grants nem segurança (segue STABLE SECURITY
-- DEFINER com search_path fixo; REPLACE preserva owner e ACL).
CREATE OR REPLACE FUNCTION public.fn_manut_conector_empresas_devidas()
 RETURNS TABLE(company_id uuid, cadencia_min integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.company_id, coalesce(f.cadencia_min, 30)
    FROM (SELECT e.company_id FROM public.erp_credencial e
           WHERE e.provider = 'produttivo' AND e.escopo = 'empresa' AND e.ativo
             AND e.chave IN ('login','device_token','auth_token') AND e.company_id IS NOT NULL
           GROUP BY e.company_id HAVING count(DISTINCT e.chave) = 3) c
    LEFT JOIN public.manut_conector_config f ON f.company_id = c.company_id
   WHERE coalesce(f.ativo, true)
     -- Janela de (cadencia_min - 5) min: a rodada leva ~2 min e grava
     -- ultima_sync_em no fim; sem essa folga o cron seguinte achava "muito
     -- recente" e pulava (cadência de 30 min virava 60 na prática). O
     -- greatest(_, 1) evita janela não-positiva se a cadência for < 6.
     AND (f.ultima_sync_em IS NULL
          OR f.ultima_sync_em < now() - make_interval(mins => greatest(coalesce(f.cadencia_min, 30) - 5, 1)));
$function$;

-- Segurança (RD · guarda das funções): helper só do cron/serviço, nunca chamado
-- por quem não está logado. O CREATE OR REPLACE preserva a ACL, mas reafirmamos o
-- fechamento para o gate check-fn-guards e para que a régua não dependa do estado
-- anterior do objeto (idempotente).
REVOKE ALL ON FUNCTION public.fn_manut_conector_empresas_devidas() FROM anon, public;
