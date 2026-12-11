-- Indústria · Produtividade › Tarefas da etapa (/dashboard/produtividade/tarefas), req 6cc3ca08 (ONDA Indústria):
-- a tela já tem "Arquivar" (RD-98) e a edição do estado da MEDIÇÃO de tempo (em_validação/válida), mas faltava
-- "marcar como feita" — concluir a preparação da tarefa (cargo, capacidade, vídeo, tempo) sem arquivá-la.
-- Aditivo: coluna feita_em/feita_por em prod_tarefa (não toca medição nem o estado), RPC própria de alternância e a
-- listagem passa a devolver feita_em. Catálogo de ajuda recebe a chave do "?" (RD-95). Idempotente.

-- 1) Coluna aditiva — feita_em NULL = tarefa não concluída (como hoje); não altera nenhuma linha existente.
ALTER TABLE public.prod_tarefa ADD COLUMN IF NOT EXISTS feita_em timestamptz;
ALTER TABLE public.prod_tarefa ADD COLUMN IF NOT EXISTS feita_por uuid;

-- 2) Alternância "marcar feita / reabrir" — mesma guarda de empresa/planta das demais (fn_prod_assert_planta),
--    SECURITY DEFINER com search_path fixo; não mexe em dado pago nem na medição de tempo.
CREATE OR REPLACE FUNCTION public.fn_prod_tarefa_marcar_feita(
  p_company_id uuid, p_plant_id uuid, p_id uuid, p_feita boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  UPDATE public.prod_tarefa
     SET feita_em  = CASE WHEN coalesce(p_feita, true) THEN now()       ELSE NULL END,
         feita_por = CASE WHEN coalesce(p_feita, true) THEN auth.uid()  ELSE NULL END,
         atualizado_por = auth.uid(), updated_at = now()
   WHERE id = p_id AND company_id = p_company_id AND plant_id = p_plant_id
   RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'tarefa_nao_encontrada'; END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'feita', coalesce(p_feita, true));
END $function$;

REVOKE ALL ON FUNCTION public.fn_prod_tarefa_marcar_feita(uuid, uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tarefa_marcar_feita(uuid, uuid, uuid, boolean) TO authenticated;

-- 3) A listagem passa a devolver feita_em (campo NOVO no objeto; consumidores leem por nome — nada quebra).
CREATE OR REPLACE FUNCTION public.fn_prod_tarefa_listar(p_company_id uuid, p_plant_id uuid, p_etapa_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'etapa_id', t.etapa_id, 'ordem', t.ordem, 'nome', t.nome,
    'cargo_id', t.cargo_id, 'cap_hora', t.cap_hora, 'unidade_cap', t.unidade_cap,
    'estado', t.estado, 'ativo', t.ativo, 'feita_em', t.feita_em) ORDER BY t.ordem, t.nome), '[]'::jsonb)
  INTO v FROM public.prod_tarefa t
  WHERE t.company_id = p_company_id AND t.plant_id = p_plant_id AND t.etapa_id = p_etapa_id AND t.ativo;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $function$;

-- Guarda (check-fn-guards): CREATE OR REPLACE de função SECURITY DEFINER repete o REVOKE anon + GRANT por função.
-- Igual ao estado vivo (authenticated/service_role) — idempotente, não abre a função a quem não está logado.
REVOKE ALL ON FUNCTION public.fn_prod_tarefa_listar(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tarefa_listar(uuid, uuid, uuid) TO authenticated, service_role;

-- 4) Ajuda do "?" (RD-95) do novo botão.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('prod.tarefa.feita',
   '/dashboard/produtividade/tarefas',
   'Produtividade',
   'Marcar tarefa como feita',
   'Clique para concluir a preparação desta tarefa (cargo, capacidade, vídeo e tempo já definidos). Clique de novo em "Reabrir" para voltar a trabalhar nela.',
   'Separa o que já está pronto do que ainda falta preparar na etapa, sem arquivar — a tarefa continua na lista, só marcada como concluída.',
   'Ex.: terminou de medir o tempo e anexar o vídeo da tarefa "Desossa do dianteiro" → Marcar feita.',
   'Confundir com Arquivar: "feita" mantém a tarefa ativa; "Arquivar" tira a tarefa da etapa (exclusão rastreável).',
   'industria', 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
