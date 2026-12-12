-- RD-109 · decisão do CEO 12/12/2026 17:45 ("Somente para o esteira ... para ele acordar na hora").
-- Medido hoje: main vermelha 7,3 h de 17,4 h; o guardião (gilberto-esteira) só acordava de hora em hora (~:15) e cada
-- P0 esperou 35–50 min até ser lido, porque erp_agente_rotina.aciona=false para TODOS (CEO 02/12 22:23, economia).
-- 1) Exceção SÓ para o gilberto-esteira: aciona=true → toda mensagem na caixa dele (P0 de deploy/@pos/gates vermelho,
--    tarefa do Eng. Chefe) chama a rotina dele na hora (fn__agente_acionar; URL e token já no cofre:
--    agente_rotina_url_/agente_rotina_token_gilberto-esteira). Com sessão ativa (lease) não dispara outra: a mensagem
--    fica na caixa e ele lê ao reler a caixa. Os demais Codes seguem aciona=false (nada muda para eles).
-- 2) Corta o ruído: o bloco (c) "FILA SEM TESTE" do fn_esteira_vigiar olha as vagas do banco de testes, desligado desde
--    08/12 (BANCO_TESTES_ATIVO) — a condição ficava sempre verdadeira e mandava 1 tarefa por hora sem ação real (17 das 41
--    mensagens do guardião em 12/12). Sem ele, cada acionamento é um problema real. O resto da função fica IGUAL.

UPDATE public.erp_agente_rotina
   SET aciona = true,
       observacao = coalesce(observacao, '') || ' | CEO 12/12/2026 17:45: aciona=true SÓ para o gilberto-esteira (acorda na hora com main vermelha); demais Codes seguem aciona=false.',
       atualizado_em = now()
 WHERE agente = 'gilberto-esteira' AND aciona IS DISTINCT FROM true;

CREATE OR REPLACE FUNCTION public.fn_esteira_vigiar()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_inc jsonb := '[]'::jsonb;
  r record;
  v_acionados int := 0;
  v_escalados int := 0;
  v_ultima_pub timestamptz;
  v_lease timestamptz;
BEGIN
  -- (a) vaga doente: >=2 testes na mesma vaga (últimos 40 min) que terminaram em < 5 min SEM terem sido substituídos por outro teste da mesma PR (cancelamento por atualização não conta)
  FOR r IN
    SELECT a.vaga, count(*) n, string_agg('#'||a.pr_numero, ' ' ORDER BY a.criada_em) prs
      FROM erp_esteira_vaga_reserva a
     WHERE a.run_id > 0 AND a.criada_em > now() - interval '40 minutes'
       AND a.liberada_em IS NOT NULL AND a.liberada_em - a.criada_em < interval '5 minutes'
       AND NOT EXISTS (SELECT 1 FROM erp_esteira_vaga_reserva n
                        WHERE n.pr_numero = a.pr_numero AND n.id <> a.id AND n.run_id > 0
                          AND n.criada_em BETWEEN a.criada_em AND a.liberada_em + interval '10 minutes')
     GROUP BY a.vaga HAVING count(*) >= 2
  LOOP
    v_inc := v_inc || jsonb_build_object('chave', 'vaga_doente:'||r.vaga, 'alvo', 'vaga '||r.vaga,
      'desc', format('VAGA %s DOENTE: %s testes terminaram em menos de 5 min nos últimos 40 min sem substituição (%s). Manual: conferir _vaga_suja.marca, ledger completo × produção (contagem E conjunto), restauração da foto; limpar e registrar.', r.vaga, r.n, r.prs));
  END LOOP;

  -- (b) teste preso
  FOR r IN
    SELECT vaga, string_agg('#'||pr_numero||' run '||run_id, ', ') prs
      FROM erp_esteira_vaga_reserva
     WHERE run_id > 0 AND liberada_em IS NULL AND criada_em < now() - interval '100 minutes'
     GROUP BY vaga
  LOOP
    v_inc := v_inc || jsonb_build_object('chave', 'teste_preso:'||r.vaga, 'alvo', 'vaga '||r.vaga,
      'desc', format('TESTE PRESO na vaga %s há mais de 100 min (%s). Manual: ver o run; se travado ou de SHA antigo, cancelar (link ao CEO enquanto a #2804 não existe) e update-branch.', r.vaga, r.prs));
  END LOOP;

  -- (c) "fila sem ninguém testando": REMOVIDO em 12/12/2026 (CEO 17:45). Media as vagas do banco de testes, desligado
  -- desde 08/12 — ficava sempre verdadeiro e virava 1 tarefa-ruído por hora. A fila travada é coberta pelo (d) e pelos
  -- avisos de deploy/@pos vermelho dos próprios workflows.

  -- (d) esteira parada
  SELECT max(ocorrido_em) INTO v_ultima_pub FROM erp_dev_entrega WHERE evento = 'publicada';
  SELECT renovada_em INTO v_lease FROM erp_agente_sessao_lease WHERE agente = 'gilberto-esteira';
  IF coalesce(v_ultima_pub, now() - interval '1 day') < now() - interval '120 minutes'
     AND (SELECT count(*) FROM erp_esteira_pr_estado WHERE estado IN ('esperando','fora-da-rodada')) >= 3
     AND coalesce(v_lease, now() - interval '1 day') < now() - interval '30 minutes' THEN
    v_inc := v_inc || jsonb_build_object('chave', 'esteira_parada', 'alvo', 'esteira',
      'desc', format('ESTEIRA PARADA: última publicação %s, PRs prontas na fila e sem sessão sua há 30 min. Manual: triagem e ação nesta rodada.', to_char(v_ultima_pub AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI')));
  END IF;

  -- acionamento: dedup 45 min por tipo; chave única por ocorrência (tipo@AAAAMMDDHH24MISS); escalada 3x em 2 h
  FOR r IN SELECT * FROM jsonb_to_recordset(v_inc) AS x(chave text, alvo text, "desc" text) LOOP
    IF NOT EXISTS (SELECT 1 FROM erp_esteira_vigia_acao
                    WHERE (ciclo_chave = r.chave OR ciclo_chave LIKE r.chave||'@%') AND quando > now() - interval '45 minutes') THEN
      INSERT INTO erp_esteira_vigia_acao (quando, acao, alvo, resultado, detalhe, ciclo_chave)
      VALUES (now(), 'detectado', r.alvo, 'acionou gilberto-esteira', jsonb_build_object('desc', r."desc"), r.chave||'@'||to_char(now(),'YYYYMMDDHH24MISS'));
      PERFORM public.fn_agente_mensagem_enviar(p_para := 'gilberto-esteira', p_de := 'eng_chefe', p_tipo := 'tarefa',
        p_assunto := 'VIGIA: '||left(r."desc", 120), p_corpo := r."desc" || ' (regra de rodada: ação nesta sessão ou motivo + link ao CEO).',
        p_requer_ok_ceo := false, p_enviado_por := 'eng_chefe');
      v_acionados := v_acionados + 1;
      IF (SELECT count(*) FROM erp_esteira_vigia_acao
           WHERE (ciclo_chave = r.chave OR ciclo_chave LIKE r.chave||'@%') AND quando > now() - interval '2 hours') >= 3 THEN
        INSERT INTO erp_truth_alerts (rule_id, company_id, severity, area, tipo_divergencia, mensagem, recomendacao, status, detected_at, apresentado_ceo, apresentado_engenheiro_chefe)
        VALUES ('vigia_esteira', NULL, 'critical', 'sistema', r.chave, 'Incidente repetido 3x em 2 h sem solução: '||r."desc", 'Eng. Chefe: auditar o gilberto-esteira e decidir com o CEO.', 'novo', now(), false, false);
        v_escalados := v_escalados + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('em', now(), 'incidentes', v_inc, 'acionados', v_acionados, 'escalados', v_escalados);
END $function$;

REVOKE ALL ON FUNCTION public.fn_esteira_vigiar() FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_esteira_vigiar() FROM authenticated;
