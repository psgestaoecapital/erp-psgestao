-- RBAC EHS · Parte E — separar o M6 (clínico) em subgrupo próprio 'ehs_saude_clinica'
-- Caixa f0d3f8dd (aprovado CEO 12/12 12:01); proposta erp_contexto_projeto 183525d8.
-- NÚCLEO (RBAC) · idempotente.
--
-- Hoje o subgrupo 'ehs_saude_e_protecao' mistura o M6 (saúde ocupacional clínica: PCMSO,
-- exames, ASO, prontuário com sigilo NR-7) com M7 (EPI), M8 (treinamentos) e M9 (pausas/
-- jornada). Acesso por subgrupo vazaria o clínico para quem só devia ver EPI/treino/pausas.
-- Esta migration move SÓ o M6 para 'ehs_saude_clinica'; M7/M8/M9 ficam onde estão.
--
-- Seguro: hoje NENHUM papel tem rbac_papel_acesso ao subgrupo 'ehs_saude_e_protecao'
-- (conferido no banco, 12/12 — a matriz de acesso vem na parte C), então mover o M6 não
-- tira acesso de ninguém. O M6 segue so_demo=true. A categoria sensível 'saude' por tela
-- (ASO detalhe/exames/prontuário) entra junto com a matriz, quando o M6 for fatiado entre
-- a área clínica (4) e o "ASO só apto/inapto" (5), que precisa ficar visível a mais papéis.

UPDATE public.module_catalog
   SET subgrupo = 'ehs_saude_clinica'
 WHERE id = 'ehs_plano_m06'
   AND subgrupo IS DISTINCT FROM 'ehs_saude_clinica';
