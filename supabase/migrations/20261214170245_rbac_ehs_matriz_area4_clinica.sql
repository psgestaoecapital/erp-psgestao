-- RBAC EHS · Parte C (fatia 1/N) — matriz de acesso: ÁREA 4 (saúde clínica)
-- Caixa f0d3f8dd (aprovado CEO 12/12 12:01); proposta erp_contexto_projeto 183525d8.
-- NÚCLEO (RBAC) · aditiva, idempotente.
--
-- Matriz (parte C): área 4 = "Saúde clínica" (M6 · ehs_plano_m06), via rbac_papel_modulo
-- (áreas 3,4,5,9 são por módulo, não por subgrupo). Só médico/enfermagem têm área 4.
-- rbac_papel_modulo.nivel só aceita 'ver'/'editar'; os códigos A (aprovar/assinar) e T
-- (transmitir) da matriz são enforcados nas RPCs do motor EHS, não neste cadastro.
--
-- Esta fatia concede SÓ o médico do trabalho (matriz: médico × área4 = A → 'editar', o
-- maior nível deste cadastro). A ENFERMAGEM (matriz E) NÃO entra direto: a regra é "vê só
-- por delegação do médico" (registro de delegação médico→enfermeiro com trilha), que vem
-- numa fatia própria. Fail-safe: começar com um único papel clínico (o médico) é o acesso
-- mais restrito possível ao dado de saúde (LGPD art. 11) e não vaza enquanto a delegação
-- não existe.

INSERT INTO public.rbac_papel_modulo (papel_slug, module_id, nivel, criado_por) VALUES
  ('ehs_medico_trabalho','ehs_plano_m06','editar','migration:rbac_ehs_parteC_area4')
ON CONFLICT (papel_slug, module_id) DO NOTHING;
