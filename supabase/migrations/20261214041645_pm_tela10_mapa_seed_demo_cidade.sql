-- P&M · tela 10 (/dashboard/producao) · aba Mapa · requisito 4c4fbbab (P&M-100 · trilha 3)
-- SÓ-DEMO · RD-38: completa o Mapa da DEMO P&M.
--
-- A função fn_pm_jobs_mapa (PR da tela 10) posiciona cada job pela cidade/UF do
-- cadastro único do cliente (public.erp_clientes). Na DEMO P&M os 1.374 clientes
-- estavam com cidade/UF NULL, então o Mapa caía 100% no estado vazio honesto
-- (74 jobs, 0 posicionados). Este seed preenche cidade/UF SÓ dos clientes da DEMO
-- que têm job, para o Mapa mostrar os jobs distribuídos pelo Brasil.
--
-- SEGURANÇA / idempotência:
--  - guardado pela empresa DEMO (companies.is_demo = true); se não for DEMO, não faz nada;
--  - escopo fixo no company_id da DEMO P&M em TODOS os joins;
--  - só toca linhas com cidade NULL/vazia (re-rodar não sobrescreve nem duplica);
--  - sem DDL, sem RLS/permissão, sem dado de cliente real.

DO $$
DECLARE
  v_company uuid := 'b0700000-0000-4000-a000-000000000002';
  v_afetadas integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_company AND is_demo IS TRUE) THEN
    RAISE NOTICE 'empresa % nao e DEMO; seed de cidade/UF ignorado', v_company;
    RETURN;
  END IF;

  WITH destino AS (
    SELECT DISTINCT ec.id,
           row_number() OVER (ORDER BY ec.id) AS rn
    FROM public.erp_clientes ec
    JOIN public.agency_clientes ac
      ON ac.erp_cliente_id = ec.id
     AND ac.company_id = v_company
    JOIN public.agency_jobs j
      ON j.cliente_id = ac.id
     AND j.company_id = v_company
     AND j.excluido_em IS NULL
    WHERE ec.company_id = v_company
      AND ec.excluido_em IS NULL
      AND (ec.cidade IS NULL OR btrim(ec.cidade) = '')
  ),
  cidades(rn, cidade, uf) AS (
    VALUES
      (1, 'São Paulo',      'SP'),
      (2, 'Rio de Janeiro', 'RJ'),
      (3, 'Belo Horizonte', 'MG'),
      (4, 'Curitiba',       'PR'),
      (5, 'Porto Alegre',   'RS'),
      (6, 'Salvador',       'BA'),
      (7, 'Recife',         'PE'),
      (8, 'Fortaleza',      'CE'),
      (9, 'Brasília',       'DF')
  )
  UPDATE public.erp_clientes ec
     SET cidade        = c.cidade,
         uf            = c.uf,
         cidade_estado = c.cidade || ' - ' || c.uf
    FROM destino d
    JOIN cidades c ON c.rn = ((d.rn - 1) % 9) + 1
   WHERE ec.id = d.id
     AND ec.company_id = v_company;

  GET DIAGNOSTICS v_afetadas = ROW_COUNT;
  RAISE NOTICE 'seed Mapa DEMO P&M: % clientes com cidade/UF', v_afetadas;
END $$;
