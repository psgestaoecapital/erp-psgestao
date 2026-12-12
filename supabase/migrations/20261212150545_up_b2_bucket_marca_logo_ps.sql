-- UP-B2 (CEO 07/12) · Logo da PS por upload — FUNDAÇÃO (fatia 1)
-- Cria o bucket público global 'marca' para o logo padrão da PS (produto), com:
--   * leitura PÚBLICA (o logo aparece no SidebarHeader e no favicon de TODAS as abas);
--   * escrita (insert/update/delete) SÓ para a equipe PS ativa (fn_dev_painel_pode_ver()),
--     que é a guarda do painel de desenvolvimento pedida pelo CEO ("só admin PS").
-- Aditiva e idempotente. NÃO toca dado de cliente nem o bucket do logo do cliente
-- (company-assets, por empresa). Marca é global do produto, não tem company_id.

-- 1) Bucket público 'marca' (imagens leves do logo da PS)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'marca',
  'marca',
  true,
  2097152, -- 2 MB
  ARRAY['image/png','image/jpeg','image/svg+xml','image/webp','image/x-icon','image/vnd.microsoft.icon']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2) RLS em storage.objects para o bucket 'marca' (idempotente)
-- Leitura pública: qualquer um lê o logo do produto (sem dado sensível aqui).
DROP POLICY IF EXISTS "marca_leitura_publica" ON storage.objects;
CREATE POLICY "marca_leitura_publica"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'marca');

-- Upload: só equipe PS ativa.
DROP POLICY IF EXISTS "marca_upload_equipe_ps" ON storage.objects;
CREATE POLICY "marca_upload_equipe_ps"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'marca' AND public.fn_dev_painel_pode_ver());

-- Atualização: só equipe PS ativa.
DROP POLICY IF EXISTS "marca_update_equipe_ps" ON storage.objects;
CREATE POLICY "marca_update_equipe_ps"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'marca' AND public.fn_dev_painel_pode_ver())
  WITH CHECK (bucket_id = 'marca' AND public.fn_dev_painel_pode_ver());

-- Remoção: só equipe PS ativa.
DROP POLICY IF EXISTS "marca_delete_equipe_ps" ON storage.objects;
CREATE POLICY "marca_delete_equipe_ps"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'marca' AND public.fn_dev_painel_pode_ver());
