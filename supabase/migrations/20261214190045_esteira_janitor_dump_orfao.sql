-- Prevenção permanente (RD-109 · esteira · gilberto-esteira · 12/12/2026) — pg_dump ÓRFÃO derruba o deploy-migrations.
--
-- CAUSA PROVADA (RD-38, incidente 12/12 19:40–20:29Z): a prova-migration-pr roda `supabase db dump` pelo POOLER
-- (application_name=Supavisor). Quando o runner-side morre (timeout-minutes:15, kill, runner caído), o pooler mantém a
-- sessão upstream `idle in transaction` segurando ~1.500 travas AccessShareLock. O ALTER/DDL do deploy (ex.: ENABLE ROW
-- LEVEL SECURITY da #8970) precisa de ACCESS EXCLUSIVE, espera a trava e morre por statement_timeout (SQLSTATE 57014) →
-- deploy-migrations VERMELHO. A prevenção do item 2 (concurrency cancel-in-progress:false em prova-migration-pr.yml) NÃO
-- cobre o timeout/kill do runner via pooler. Dois órfãos (pids 26618/32351, ~1.545 travas cada) derrubaram o deploy ~50 min.
--
-- PREVENÇÃO: janitor por pg_cron (a cada 2 min) que termina SÓ sessões com a assinatura INEQUÍVOCA de pg_dump órfão:
--   state='idle in transaction' + application_name='Supavisor' + backend_type='client backend'
--   + xact_start mais velho que p_idle_min (default 3 min) + >= p_min_locks (default 800) travas AccessShareLock granted.
-- Uma transação de app normal NUNCA fica idle-in-transaction segurando centenas de AccessShareLocks por minutos; um
-- pg_dump saudável está 'active'/cíclico, nunca 'idle in transaction' por minutos. Assim a próxima tentativa do deploy
-- (retry ~5 min) pega a trava. NÃO afrouxa statement_timeout do deploy. Aditiva e idempotente.

-- 1) Log do que o janitor matou (auditoria/prova). Tabela nova no public nasce protegida.
CREATE TABLE IF NOT EXISTS public.erp_esteira_dump_orfao_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  morto_em      timestamptz NOT NULL DEFAULT now(),
  pid           integer      NOT NULL,
  xact_age      interval,
  locks_held    bigint,
  query_snippet text
);
ALTER TABLE public.erp_esteira_dump_orfao_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.erp_esteira_dump_orfao_log FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_esteira_dump_orfao_log FROM authenticated;

-- 2) Função janitor (SECURITY DEFINER — dona = postgres, para poder pg_terminate_backend; search_path fixo).
CREATE OR REPLACE FUNCTION public.fn_matar_dump_orfao(p_idle_min integer DEFAULT 3, p_min_locks integer DEFAULT 800)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT a.pid,
           now() - a.xact_start        AS xact_age,
           count(l.*)                  AS locks_held,
           left(a.query, 120)          AS q
    FROM pg_stat_activity a
    JOIN pg_locks l
      ON l.pid = a.pid
     AND l.granted
     AND l.locktype = 'relation'
     AND l.mode = 'AccessShareLock'
    WHERE a.datname = current_database()
      AND a.state = 'idle in transaction'
      AND a.application_name = 'Supavisor'
      AND a.backend_type = 'client backend'
      AND a.pid <> pg_backend_pid()
      AND a.xact_start < now() - make_interval(mins => greatest(p_idle_min, 1))
    GROUP BY a.pid, a.xact_start, a.query
    HAVING count(l.*) >= greatest(p_min_locks, 100)
  LOOP
    IF pg_terminate_backend(r.pid) THEN
      INSERT INTO public.erp_esteira_dump_orfao_log(pid, xact_age, locks_held, query_snippet)
      VALUES (r.pid, r.xact_age, r.locks_held, r.q);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_matar_dump_orfao(integer, integer) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_matar_dump_orfao(integer, integer) FROM authenticated;

-- 3) Agenda a cada 2 min (idempotente: re-agenda se já existir).
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'esteira-matar-dump-orfao') THEN
    PERFORM cron.unschedule('esteira-matar-dump-orfao');
  END IF;
  PERFORM cron.schedule('esteira-matar-dump-orfao', '*/2 * * * *',
                        'SELECT public.fn_matar_dump_orfao(3, 800)');
END
$cron$;
