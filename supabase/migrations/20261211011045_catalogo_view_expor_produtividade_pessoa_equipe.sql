-- Hub · Catálogo (F2b) — expor produtividade_pessoa, equipe_pessoas e produtividade_base na view do catálogo.
--
-- Contexto (Eng. Chefe 03/12, Tryo Gesso; CEO na Tryo): a honestidade do CPU depende de a produtividade/dia bater
-- com a conta real (produtividade/dia = produtividade_pessoa × equipe_pessoas). Hoje a view
-- v_projetos_servicos_catalogo entrega só produtividade_unidade_dia e equipe_padrao (texto), mas NÃO expõe as colunas
-- numéricas produtividade_pessoa e equipe_pessoas (nem produtividade_base), que já existem em projetos_servicos. Sem
-- elas na view, a tela não tem como mostrar a conta nem sinalizar incoerência (ex.: FORRO 16/dia com 10 × 2 pessoas).
--
-- ADITIVA: CREATE OR REPLACE VIEW mantendo TODAS as colunas atuais na mesma ordem e só ACRESCENTANDO três colunas no
-- fim (exigência do Postgres para REPLACE). Não altera dado de cliente, não cria/altera tabela, não muda RLS.
-- security_invoker=true preservado (a RLS de projetos_servicos continua valendo por empresa). Grants preservados pelo
-- REPLACE; reafirmados abaixo por garantia (REVOKE anon/PUBLIC, SELECT para authenticated).

CREATE OR REPLACE VIEW public.v_projetos_servicos_catalogo
WITH (security_invoker = true) AS
 SELECT id,
    company_id,
    codigo,
    nome,
    descricao,
    unidade,
    categoria,
    custo_material,
    custo_mao_obra,
    custo_equipamento,
    custo_unitario_total,
    produtividade_unidade_dia,
    equipe_padrao,
    is_publico,
    forked_from,
    source_type,
    source_ref,
    versao,
    versao_anterior_id,
    ativo,
    observacoes,
    created_at,
    updated_at,
    ( SELECT count(*) AS count
           FROM projetos_servicos_bom
          WHERE projetos_servicos_bom.servico_id = s.id) AS qtd_itens_bom,
    ( SELECT count(*) AS count
           FROM projetos_servicos_bom
          WHERE projetos_servicos_bom.servico_id = s.id AND projetos_servicos_bom.tipo = 'insumo'::text) AS qtd_insumos,
    ( SELECT count(*) AS count
           FROM projetos_servicos_bom
          WHERE projetos_servicos_bom.servico_id = s.id AND projetos_servicos_bom.tipo = 'mao_obra'::text) AS qtd_mo,
        CASE
            WHEN is_publico THEN (EXISTS ( SELECT 1
               FROM projetos_servicos s2
              WHERE s2.forked_from = s.id AND s2.company_id = current_setting('app.current_company_id'::text, true)::uuid))
            ELSE false
        END AS foi_forkado,
    -- F2b: colunas numéricas da premissa de produtividade, para a tela mostrar a conta e sinalizar incoerência.
    produtividade_pessoa,
    equipe_pessoas,
    produtividade_base
   FROM projetos_servicos s
  WHERE ativo = true AND deleted_at IS NULL;

-- Segurança (reafirma o padrão; REPLACE já preserva): sem acesso a anon/PUBLIC; leitura só para o usuário logado,
-- que ainda passa pela RLS por empresa de projetos_servicos (security_invoker=true).
REVOKE ALL ON public.v_projetos_servicos_catalogo FROM anon, PUBLIC;
GRANT SELECT ON public.v_projetos_servicos_catalogo TO authenticated;
