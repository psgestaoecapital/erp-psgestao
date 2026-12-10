-- RD-95 · Agro › Áreas da Propriedade (/dashboard/agro/areas): "?" do seletor de linha da
-- atribuição em lote ("Atribuir linha aos selecionados"). A auditoria 10/12 apontou campo sem
-- ajuda em /agro/areas; o seletor de linha da ação em lote ainda não tinha chave de ajuda.
-- A tela ganha o <AjudaCampo chave="agro.areas.atribuir_lote"> no mesmo PR de tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.areas.atribuir_lote',
   '/dashboard/agro/areas',
   'Agro · Áreas',
   'Atribuir linha em lote',
   'A linha de negócio que será aplicada de uma vez às áreas selecionadas na lista. Deixe "não alocada (comum)" para desalocar as áreas marcadas.',
   'Agiliza o cadastro: em vez de editar área por área, você marca várias e aloca (ou desaloca) a linha de negócio de todas de uma só vez.',
   'Ex.: marcar todos os piquetes e atribuir a linha "Gado"; marcar os talhões e atribuir "Soja".',
   'Aplicar a lote sem conferir a seleção muda a linha de áreas que você não queria — revise os itens marcados antes de confirmar.',
   'agro', 12, 'publicado')
ON CONFLICT (chave) DO NOTHING;
