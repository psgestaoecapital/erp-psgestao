-- conserto-main (Eng. Chefe 09/12, P0): main VERMELHA — o @pos falha desde 17:41Z no spec
-- e2e/jornadas/aceitacao/seguranca-search-path-prb.spec.ts porque fn_seguranca_rls_auditar().ok = false com UM achado:
--   tabela_sem_rls_com_anon: ["_omie_cutover_capture"]
--
-- ORIGEM: public._omie_cutover_capture foi criada FORA do repositório (nenhuma migration a cria; nenhum código do repo,
-- função, gatilho ou cron do banco a lê ou grava — conferido em 09/12 por busca no código e em pg_proc/cron.job/pg_trigger).
-- É uma tabela de captura avulsa de um teste de cutover (1 linha, kind 'etl_ok', 09/12 18:22Z), com RLS DESLIGADA e
-- SELECT/INSERT/UPDATE/DELETE liberados para anon — exposição real, a chave anon é pública.
--
-- O que esta migration faz (idempotente; não apaga a tabela nem o dado — RD-30):
--   * liga a RLS (sem policy = ninguém além de service_role/dono lê ou grava pela API);
--   * tira TODO privilégio de anon, authenticated e PUBLIC na tabela e na sequência do id;
--   * deixa acesso só para service_role (quem precisar gravar captura de cutover usa a chave de serviço, no servidor).
-- Tudo guardado por to_regclass: se a tabela não existir no banco que recebe a migration, não faz nada.
DO $$
BEGIN
  IF to_regclass('public._omie_cutover_capture') IS NOT NULL THEN
    ALTER TABLE public._omie_cutover_capture ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public._omie_cutover_capture FROM anon, authenticated, PUBLIC;
    GRANT ALL ON TABLE public._omie_cutover_capture TO service_role;
    COMMENT ON TABLE public._omie_cutover_capture IS
      'Captura avulsa de teste do cutover (criada fora do repositório). RLS ligada e acesso só service_role desde o conserto-main de 09/12 (fn_seguranca_rls_auditar). Não apagar sem decisão (RD-30).';
  END IF;
  IF to_regclass('public._omie_cutover_capture_id_seq') IS NOT NULL THEN
    REVOKE ALL ON SEQUENCE public._omie_cutover_capture_id_seq FROM anon, authenticated, PUBLIC;
    GRANT ALL ON SEQUENCE public._omie_cutover_capture_id_seq TO service_role;
  END IF;
END $$;
