-- Hub de Projetos · localização GPS da obra no orçamento (pedido do CEO em 11/12/2026, na Tryo Gessos).
-- A equipe vai à obra com o celular e grava a posição GPS no orçamento. Isso é a base do próximo passo: o mapa de
-- todas as obras da empresa por situação (orçamento, em execução, concluída…), dentro do Hub.
--
-- ADITIVO:
--  • colunas novas, todas opcionais, em erp_orcamentos (obra_*) e projetos_obras (latitude/longitude…), com faixa
--    válida de latitude e longitude (CHECK). Nenhum dado existente é alterado;
--  • função nova fn_orcamento_localizacao_salvar: grava (ou limpa, com nulos) a posição do orçamento, com guarda de
--    usuário e de empresa (fn__guarda_empresa) e registro de quem gravou e quando. Não mexe em valor, itens, status
--    nem na trava de edição do orçamento — a posição da obra pode ser registrada em qualquer fase.
-- Sem nova policy: as tabelas já têm RLS por empresa. A coordenada da obra é dado do endereço da obra que o próprio
-- usuário registra (o navegador pede a permissão de localização); não há rastreamento de pessoas.

ALTER TABLE public.erp_orcamentos
  ADD COLUMN IF NOT EXISTS obra_latitude              numeric(9,6),
  ADD COLUMN IF NOT EXISTS obra_longitude             numeric(9,6),
  ADD COLUMN IF NOT EXISTS obra_localizacao_precisao_m numeric(10,1),
  ADD COLUMN IF NOT EXISTS obra_localizacao_em        timestamptz,
  ADD COLUMN IF NOT EXISTS obra_localizacao_por       uuid;

ALTER TABLE public.projetos_obras
  ADD COLUMN IF NOT EXISTS latitude              numeric(9,6),
  ADD COLUMN IF NOT EXISTS longitude             numeric(9,6),
  ADD COLUMN IF NOT EXISTS localizacao_precisao_m numeric(10,1),
  ADD COLUMN IF NOT EXISTS localizacao_em        timestamptz,
  ADD COLUMN IF NOT EXISTS localizacao_por       uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_orcamentos_obra_coord_ck') THEN
    ALTER TABLE public.erp_orcamentos ADD CONSTRAINT erp_orcamentos_obra_coord_ck CHECK (
      (obra_latitude IS NULL OR obra_latitude BETWEEN -90 AND 90)
      AND (obra_longitude IS NULL OR obra_longitude BETWEEN -180 AND 180)
      AND ((obra_latitude IS NULL) = (obra_longitude IS NULL)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projetos_obras_coord_ck') THEN
    ALTER TABLE public.projetos_obras ADD CONSTRAINT projetos_obras_coord_ck CHECK (
      (latitude IS NULL OR latitude BETWEEN -90 AND 90)
      AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)
      AND ((latitude IS NULL) = (longitude IS NULL)));
  END IF;
END $$;

COMMENT ON COLUMN public.erp_orcamentos.obra_latitude IS 'Latitude (graus decimais) da obra, gravada pelo GPS do celular no orçamento (fn_orcamento_localizacao_salvar).';
COMMENT ON COLUMN public.erp_orcamentos.obra_longitude IS 'Longitude (graus decimais) da obra, gravada pelo GPS do celular no orçamento.';
COMMENT ON COLUMN public.erp_orcamentos.obra_localizacao_precisao_m IS 'Precisão informada pelo GPS no momento da captura, em metros.';
COMMENT ON COLUMN public.projetos_obras.latitude IS 'Latitude (graus decimais) da obra — base do mapa de obras do Hub.';
COMMENT ON COLUMN public.projetos_obras.longitude IS 'Longitude (graus decimais) da obra — base do mapa de obras do Hub.';

CREATE OR REPLACE FUNCTION public.fn_orcamento_localizacao_salvar(
  p_orcamento_id uuid,
  p_latitude     numeric,
  p_longitude    numeric,
  p_precisao_m   numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_usuario');
  END IF;

  SELECT o.company_id INTO v_company
    FROM erp_orcamentos o
   WHERE o.id = p_orcamento_id AND o.deleted_at IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_nao_encontrado');
  END IF;

  -- guarda de empresa: o usuário precisa ter acesso à empresa do orçamento
  PERFORM public.fn__guarda_empresa(v_company);

  IF (p_latitude IS NULL) <> (p_longitude IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'coordenada_incompleta');
  END IF;
  IF p_latitude IS NOT NULL AND (p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'coordenada_invalida');
  END IF;

  UPDATE erp_orcamentos
     SET obra_latitude               = round(p_latitude, 6),
         obra_longitude              = round(p_longitude, 6),
         obra_localizacao_precisao_m = CASE WHEN p_latitude IS NULL THEN NULL
                                            ELSE round(greatest(p_precisao_m, 0), 1) END,
         obra_localizacao_em         = CASE WHEN p_latitude IS NULL THEN NULL ELSE now() END,
         obra_localizacao_por        = CASE WHEN p_latitude IS NULL THEN NULL ELSE auth.uid() END
   WHERE id = p_orcamento_id AND company_id = v_company;

  RETURN jsonb_build_object('ok', true, 'latitude', round(p_latitude, 6), 'longitude', round(p_longitude, 6),
                            'precisao_m', round(greatest(p_precisao_m, 0), 1));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_orcamento_localizacao_salvar(uuid, numeric, numeric, numeric) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_orcamento_localizacao_salvar(uuid, numeric, numeric, numeric) TO authenticated, service_role;

-- Texto do "?" (RD-95) do bloco de localização no orçamento.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/orcamentos', 'Localização da obra', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('orcamentos.obra.localizacao_gps', 91, 'Localização da obra (GPS)',
    'Na obra, com o celular, toque em "Gravar localização da obra". O celular pede permissão para usar a localização: permita. O sistema grava a posição e a precisão do GPS. Dá para gravar de novo ou limpar.',
    'Marca a obra no mapa do Hub, junto com a situação dela (orçamento, em execução, concluída), para ver onde a empresa está atuando e para onde está crescendo. Também abre a rota até a obra.',
    'Na visita ao cliente, parado na frente da obra: "Gravar localização da obra" → precisão de 8 m.',
    'Gravar no escritório: a posição fica a do escritório, não a da obra. Precisão acima de 100 m indica sinal fraco — vá para um lugar aberto e grave de novo.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
