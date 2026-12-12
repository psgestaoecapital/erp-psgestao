-- RD-100 (CEO 01/11, INEGOCIÁVEL) · blueprint vivo: tira nome de sistema de terceiro do campo
-- blueprint_tela_requisito.tela_nome (ex.: "Ref. Conta Azul 30/11", "Ref. Simpro", "Ref. OrçaFascio",
-- "Ref. Auvo", "Ref. GenRoom", "Migração do SIGA"), trocando só o NOME por termo genérico e preservando
-- o resto do rótulo. É dado de produto (catálogo global, sem dono) — nunca dado de cliente.
-- Aditiva/idempotente: cópia de segurança ANTES (append-only por id) e UPDATE que, após aplicado,
-- não casa mais o padrão (rerun = 0 linhas).

-- 1) Cópia de segurança dos ORIGINAIS (id + tela_nome), só dos que vão mudar, sem duplicar em rerun.
CREATE TABLE IF NOT EXISTS public.blueprint_tela_requisito_bkp_rd100_1214 AS
  SELECT id, tela_nome FROM public.blueprint_tela_requisito WHERE false;

INSERT INTO public.blueprint_tela_requisito_bkp_rd100_1214 (id, tela_nome)
SELECT b.id, b.tela_nome
FROM public.blueprint_tela_requisito b
WHERE (b.tela_nome ~* '\m(Conta Azul|ContaAzul|Simpro|Or[çc]aFascio|Auvo|GenRoom|Omie|Olist|Bling|Sienge|Obra Prima|Procore|Buildertrend|JobTread|CoConstruct|Knowify|Assembly|TOTVS|Protheus|Dotise|QuickBooks|Mobuss|Prevision|Nibo|Aplix)\M'
       OR b.tela_nome ~ '\ySIGA\y')
  AND NOT EXISTS (SELECT 1 FROM public.blueprint_tela_requisito_bkp_rd100_1214 x WHERE x.id = b.id);

-- 2) Troca o nome do terceiro por termo genérico. SIGA (marca em migração) → "sistema anterior";
--    os demais nomes de sistema → "mercado" (mantém "Ref. …", preserva o restante do rótulo).
UPDATE public.blueprint_tela_requisito
SET tela_nome = regexp_replace(
      regexp_replace(tela_nome, '\ySIGA\y', 'sistema anterior', 'g'),
      '\m(Conta ?Azul|ContaAzul|Simpro|Or[çc]aFascio|Auvo|GenRoom|Omie|Olist|Bling|Sienge|Obra ?Prima|Procore|Buildertrend|JobTread|CoConstruct|Knowify|Assembly|TOTVS|Protheus|Dotise|QuickBooks|Mobuss|Prevision|Nibo|Aplix)\M',
      'mercado', 'gi')
WHERE tela_nome ~* '\m(Conta Azul|ContaAzul|Simpro|Or[çc]aFascio|Auvo|GenRoom|Omie|Olist|Bling|Sienge|Obra Prima|Procore|Buildertrend|JobTread|CoConstruct|Knowify|Assembly|TOTVS|Protheus|Dotise|QuickBooks|Mobuss|Prevision|Nibo|Aplix)\M'
   OR tela_nome ~ '\ySIGA\y';
