-- Hub de Projetos · GPS da obra já na NOVA OPORTUNIDADE (CEO 11/12/2026, na Tryo Gessos: "era para estar na hora de
-- gerar a oportunidade"). Complementa a #8735 (GPS no orçamento) e alimenta o mapa de obras do Hub.
--
-- ADITIVO: colunas opcionais novas em erp_crm_oportunidade, com faixa válida (CHECK). A tela grava junto com o salvar
-- da oportunidade (RLS por empresa já existente na tabela) e só quando o usuário captura ou limpa a posição.
-- Sem policy nova, sem função nova, sem tocar dado existente. A coordenada é do local da obra, registrada pelo
-- próprio usuário (o navegador pede a permissão); não há rastreamento de pessoas.

ALTER TABLE public.erp_crm_oportunidade
  ADD COLUMN IF NOT EXISTS obra_latitude               numeric(9,6),
  ADD COLUMN IF NOT EXISTS obra_longitude              numeric(9,6),
  ADD COLUMN IF NOT EXISTS obra_localizacao_precisao_m numeric(10,1),
  ADD COLUMN IF NOT EXISTS obra_localizacao_em         timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_crm_oportunidade_obra_coord_ck') THEN
    ALTER TABLE public.erp_crm_oportunidade ADD CONSTRAINT erp_crm_oportunidade_obra_coord_ck CHECK (
      (obra_latitude IS NULL OR obra_latitude BETWEEN -90 AND 90)
      AND (obra_longitude IS NULL OR obra_longitude BETWEEN -180 AND 180)
      AND ((obra_latitude IS NULL) = (obra_longitude IS NULL)));
  END IF;
END $$;

COMMENT ON COLUMN public.erp_crm_oportunidade.obra_latitude IS 'Latitude (graus decimais) da obra, capturada pelo GPS do celular na oportunidade.';
COMMENT ON COLUMN public.erp_crm_oportunidade.obra_longitude IS 'Longitude (graus decimais) da obra, capturada pelo GPS do celular na oportunidade.';

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/oportunidades', 'Oportunidade', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.oportunidade.form.gps', 92, 'Localização da obra (GPS)',
    'Na obra, com o celular, toque em "Capturar localização da obra" e permita a localização quando o navegador pedir. A posição é gravada ao salvar a oportunidade. Dá para capturar de novo ou limpar.',
    'Marca a obra no mapa do Hub com a situação dela (oportunidade, orçamento, em execução, concluída), para ver onde a empresa atua e para onde cresce. Também abre a rota até a obra.',
    'Na visita: abra a nova oportunidade, toque em "Capturar localização da obra" (precisão 8 m), tire as fotos em "Tirar foto" e salve.',
    'Capturar no escritório: fica a posição do escritório, não a da obra. Precisão acima de 100 m indica sinal fraco — vá para um lugar aberto e capture de novo.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
