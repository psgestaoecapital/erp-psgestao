-- CONSERTO-MAIN (Eng. Chefe 08/12) · gates vermelhos na main + painel "Main verde" que mentia.
--
-- (B1) check-ajuda-campo reprovava 5 campos dos modais novos do Hub (nome da obra criada pelo cliente e os motivos de
--      exclusão/revogação). RD-95: todo campo tem "?" com texto do banco. Só linhas NOVAS de ajuda (catálogo, status
--      publicado); idempotente (ON CONFLICT (chave) DO NOTHING). Nenhum dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('projetos.clientes.nova_obra_nome','/dashboard/projetos/clientes','Clientes · Nova obra','Nome da obra',
  'O nome pelo qual a equipe vai reconhecer a obra. Já vem sugerido com o nome do cliente ou o título da venda; ajuste se quiser.',
  'Vira o nome da obra no Hub (lista de obras, diário, medições e custos). A obra nasce com o endereço da venda ou do cliente e com a numeração padrão OBR-AAAA-NNNN.',
  'Residência Jardim Europa · Reforma da loja do centro',
  'Deixar só o nome do cliente quando ele tem mais de uma obra: fica difícil saber qual é qual depois.',
  'projetos',95,'publicado'),
 ('projetos.engenharia.motivo_excluir_takeoff','/dashboard/projetos/engenharia','Engenharia · Excluir take-off','Motivo da exclusão',
  'Escreva por que o take-off está sendo excluído (mínimo de 3 caracteres).',
  'Fica gravado junto da exclusão (quem, quando e por quê). O take-off e os ambientes saem do orçamento, mas o registro continua rastreável.',
  'Planta substituída pela revisão 2 do arquiteto.',
  'Escrever só "erro" ou "teste": depois ninguém sabe dizer o que aconteceu.',
  'projetos',96,'publicado'),
 ('projetos.obra_materiais.motivo_excluir','/dashboard/projetos/obras/[id]/materiais','Materiais da obra · Excluir vínculo','Motivo da exclusão',
  'Explique por que a requisição deixa de pertencer a esta obra.',
  'Fica gravado na remoção do vínculo. A solicitação de compra na Gestão Empresarial não é apagada, só deixa de contar nos materiais desta obra.',
  'Requisição duplicada; a correta é a #128.',
  'Excluir o vínculo quando a requisição só está atrasada: ela some do acompanhamento de materiais da obra.',
  'projetos',97,'publicado'),
 ('projetos.obra_portal.motivo_revogar','/dashboard/projetos/obras/[id]/portal-cliente','Portal do cliente · Revogar acesso','Motivo da revogação',
  'Opcional. Diga por que o cliente deixa de ver a obra no portal.',
  'Fica no histórico de acessos do portal, para a equipe saber por que o convite foi retirado. Dá para convidar de novo depois.',
  'Obra entregue e encerrada.',
  'Revogar por engano o acesso do contato atual do cliente: ele deixa de acompanhar a obra na hora.',
  'projetos',98,'publicado'),
 ('projetos.takeoff_acervo.motivo_excluir','/dashboard/projetos/takeoff/acervo','Acervo de plantas · Excluir','Motivo da exclusão',
  'Escreva por que a planta vai para a lixeira (mínimo de 3 letras).',
  'Fica gravado junto da exclusão (quem, quando e por quê). Planta já confirmada, que virou orçamento, não pode ser excluída.',
  'Planta duplicada, enviada duas vezes.',
  'Excluir a planta antiga antes de conferir que a nova foi enviada inteira.',
  'projetos',99,'publicado')
ON CONFLICT (chave) DO NOTHING;

-- (B2) Painel "Main verde": a main é VERDE só com os TRÊS verdes no último commit — deploy-migrations, gates (push na
--      main) e @pos. Antes só o @pos gravava aqui; com o deploy vermelho o @pos sai 'skipped', não grava, e o painel
--      ficava verde ("Main verde há 44 h" em 08/12 com deploy e gates vermelhos).
--      Sem tabela nova: a mesma linha de erp_dev_main_teste ganha `partes` (o último estado informado por cada parte) e
--      o mesmo writer fn_dev_main_teste_set ganha p_parte ('deploy' | 'gates' | 'pos', padrão 'pos' = chamada antiga)
--      e p_estado ('success' | 'failure' | 'skipped' | 'cancelled'; sem ele, sai de p_verde).
--      Combinação (espelho de src/lib/dev/mainVerde.ts, provada pelo gate check-main-verde-tres-partes.ts):
--        · qualquer parte em failure → VERMELHA, motivo "deploy: <migration>" | "gates: <gates>" | "@pos: <spec>";
--        · @pos 'skipped' (deploy falhou) → VERMELHA (não conta como verde);
--        · as três em success no MESMO commit → VERDE;
--        · senão (commit novo ainda rodando) → mantém a cor e o motivo de antes;
--        · 'cancelled' não muda nada (regra (a) da esteira: cancelado não é vermelho).
ALTER TABLE public.erp_dev_main_teste ADD COLUMN IF NOT EXISTS partes jsonb NOT NULL DEFAULT '{}'::jsonb;

DROP FUNCTION IF EXISTS public.fn_dev_main_teste_set(boolean, text, bigint, text, text);
CREATE FUNCTION public.fn_dev_main_teste_set(p_verde boolean, p_spec text DEFAULT NULL::text, p_run_id bigint DEFAULT NULL::bigint,
                                             p_run_url text DEFAULT NULL::text, p_head_sha text DEFAULT NULL::text,
                                             p_parte text DEFAULT 'pos', p_estado text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- ci-sem-guarda: fn_dev_main_teste_set — status global de CI (tabela de 1 linha, sem company_id); escrita só service_role
DECLARE
  v_parte  text := lower(coalesce(nullif(btrim(p_parte), ''), 'pos'));
  v_estado text := lower(coalesce(nullif(btrim(p_estado), ''), CASE WHEN p_verde THEN 'success' ELSE 'failure' END));
  v_ant    erp_dev_main_teste%ROWTYPE;
  v_partes jsonb;
  v_verde  boolean;
  v_motivo text;
  v_run_id bigint := p_run_id;
  v_run_url text := p_run_url;
  v_p      text;
  v_x      jsonb;
  v_shas   int;
  v_ok     int := 0;
BEGIN
  IF v_parte NOT IN ('deploy', 'gates', 'pos') THEN RAISE EXCEPTION 'parte_invalida: %', v_parte; END IF;
  IF v_estado NOT IN ('success', 'failure', 'skipped', 'cancelled') THEN RAISE EXCEPTION 'estado_invalido: %', v_estado; END IF;
  IF v_estado = 'cancelled' THEN RETURN; END IF;  -- cancelado não é vermelho nem verde: não muda o painel

  SELECT * INTO v_ant FROM erp_dev_main_teste WHERE id = 1 FOR UPDATE;
  v_partes := coalesce(v_ant.partes, '{}'::jsonb) || jsonb_build_object(v_parte, jsonb_build_object(
    'estado', v_estado, 'motivo', nullif(btrim(p_spec), ''), 'sha', p_head_sha, 'run_id', p_run_id, 'run_url', p_run_url, 'em', now()));

  -- 1) alguma parte vermelha (na ordem deploy → gates → @pos)? vermelho, com a parte e o motivo
  FOREACH v_p IN ARRAY ARRAY['deploy', 'gates', 'pos'] LOOP
    v_x := v_partes -> v_p;
    IF v_x IS NOT NULL AND v_x->>'estado' IN ('failure', 'skipped') THEN
      v_verde := false;
      v_motivo := CASE v_p WHEN 'deploy' THEN 'deploy: ' WHEN 'gates' THEN 'gates: ' ELSE '@pos: ' END
                  || coalesce(v_x->>'motivo', CASE WHEN v_x->>'estado' = 'skipped' THEN 'pulado (o deploy das migrations falhou)' ELSE 'falhou' END);
      v_run_id := (v_x->>'run_id')::bigint; v_run_url := v_x->>'run_url';
      EXIT;
    END IF;
    IF v_x IS NOT NULL AND v_x->>'estado' = 'success' THEN v_ok := v_ok + 1; END IF;
  END LOOP;

  -- 2) as três verdes no mesmo commit? verde
  IF v_verde IS NULL THEN
    SELECT count(DISTINCT v->>'sha') INTO v_shas FROM jsonb_each(v_partes) e(k, v) WHERE k IN ('deploy', 'gates', 'pos') AND v->>'sha' IS NOT NULL;
    IF v_ok = 3 AND v_shas <= 1 THEN v_verde := true; v_motivo := NULL; END IF;
  END IF;

  -- 3) commit novo ainda rodando: mantém a cor e o motivo de antes
  IF v_verde IS NULL THEN v_verde := v_ant.verde; v_motivo := v_ant.spec_falha; END IF;

  INSERT INTO erp_dev_main_teste AS m (id, verde, desde, spec_falha, run_id, run_url, head_sha, alertado_em, atualizado_em, partes)
  VALUES (1, v_verde, now(), v_motivo, v_run_id, v_run_url, p_head_sha, NULL, now(), v_partes)
  ON CONFLICT (id) DO UPDATE SET
    verde         = EXCLUDED.verde,
    desde         = CASE WHEN m.verde IS DISTINCT FROM EXCLUDED.verde THEN now() ELSE m.desde END,
    spec_falha    = EXCLUDED.spec_falha,
    run_id        = EXCLUDED.run_id,
    run_url       = EXCLUDED.run_url,
    head_sha      = EXCLUDED.head_sha,
    alertado_em   = CASE WHEN EXCLUDED.verde THEN NULL ELSE m.alertado_em END,  -- ficou verde → pronto p/ novo episódio
    atualizado_em = now(),
    partes        = EXCLUDED.partes;
  -- ficou verde → resolve o alerta do briefing, se houver
  IF v_verde THEN
    UPDATE erp_truth_alerts
       SET status = 'resolvido', resolvido_em = now(), updated_at = now(),
           notas_resolucao = COALESCE(notas_resolucao, 'main verde: deploy, gates e @pos verdes no mesmo commit')
     WHERE rule_id = 'dev_main_pos_migration_vermelha' AND status = 'novo';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.fn_dev_main_teste_set(boolean, text, bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dev_main_teste_set(boolean, text, bigint, text, text, text, text) TO service_role;
