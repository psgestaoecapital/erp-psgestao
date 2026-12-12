-- Blueprint Metal-mecânica: corrige rota_padrao das telas 200-216.
-- Achado da auditoria diária (09/12): o blueprint apontava para o namespace
-- /dashboard/industrial/montagem/* que NÃO existe no repositório (0 page.tsx).
-- As telas publicadas vivem em /dashboard/industrial/metalmecanica/*.
--
-- Prova (RD-38) das rotas reais construídas, por comentário no próprio código:
--   tela 200 Configuração do ramo   -> src/app/dashboard/industrial/metalmecanica/page.tsx       (ConfiguracaoRamoView)
--   tela 201 Modelos e opcionais     -> src/app/dashboard/industrial/metalmecanica/modelos/page.tsx (ModelosView, "TELA 201")
--   tela 202 Ficha técnica multinível-> src/app/dashboard/industrial/metalmecanica/ficha/page.tsx   (FichaView, "TELA 202")
--   tela 213 Custo e margem/reboque  -> src/app/dashboard/industrial/metalmecanica/custo/page.tsx   (CustoView, "TELA 213")
--
-- Dado interno de blueprint (não é dado de cliente, não é DDL, não mexe em RLS).
-- Idempotente: re-rodar não muda nada (os UPDATE explícitos re-gravam o mesmo valor
-- e, depois deles, não resta prefixo /montagem/ para o replace genérico casar).

-- 1) Telas construídas: rota exata provada pelo código (slugs diferem do nome genérico).
UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/industrial/metalmecanica'
 WHERE vertical = 'industria_metalmecanica' AND tela_num = 200;

UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/industrial/metalmecanica/modelos'
 WHERE vertical = 'industria_metalmecanica' AND tela_num = 201;

UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/industrial/metalmecanica/ficha'
 WHERE vertical = 'industria_metalmecanica' AND tela_num = 202;

UPDATE public.blueprint_tela_requisito
   SET rota_padrao = '/dashboard/industrial/metalmecanica/custo'
 WHERE vertical = 'industria_metalmecanica' AND tela_num = 213;

-- 2) Telas ainda não construídas (203-212, 214-216): só corrige o namespace fictício
--    montagem/ -> metalmecanica/, preservando o slug de destino pretendido.
--    Elas seguem marcadas na cobertura (ausente/parcial) — isto apenas aponta o
--    namespace real da vertical, não afirma que a página já existe.
UPDATE public.blueprint_tela_requisito
   SET rota_padrao = replace(rota_padrao, '/dashboard/industrial/montagem/', '/dashboard/industrial/metalmecanica/')
 WHERE vertical = 'industria_metalmecanica'
   AND rota_padrao LIKE '/dashboard/industrial/montagem/%';
