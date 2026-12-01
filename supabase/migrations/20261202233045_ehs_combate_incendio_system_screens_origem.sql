-- PS EHS · PDCA (auditor_pdca_1 28/11) · rota /dashboard/ehs/combate-incendio (NR-23, Extintores e hidrantes)
-- RD-98 pilar 3: registra a ORIGEM DO DADO da rota em system_screens, provada no código vivo (RD-38):
--   • relações lidas (views_consumidas): a tabela ehs_combate_incendio (leitura/escrita direta com RLS por empresa)
--     + as relações do hook useCompanyIds (users, company_groups, companies, user_companies);
--   • RPCs chamadas (rpcs_chamadas): fn_ajuda_campo_listar / fn_ajuda_campo_uso (componente AjudaCampo, RD-95 "?").
-- Idempotente e aditiva: UPDATE de UMA linha de registro de tela (metadados). Não toca dado de cliente; RLS inalterada.
--
-- CONSERTO-MAIN (gilberto-esteira 01/12): a versão original também fazia estado_real='real', mas 'real' NÃO está no
-- CHECK system_screens_estado_real_check (valores válidos: pronto, parcial, placeholder, quebrada, desconhecida,
-- removido, completo) → deploy-migrations da main VERMELHO (SQLSTATE 23514), travando todas as migrations pendentes.
-- Removida SÓ a cláusula inválida (pilar 1); qual valor válido o autor pretendia (pronto x parcial) é julgamento de
-- auditoria (RD-38: não supor) e volta ao autor (desenvolvedor_5_g). A origem do dado (pilar 3) é preservada.
-- Code: gilberto-esteira

UPDATE public.system_screens
SET views_consumidas = ARRAY['ehs_combate_incendio','user_companies','companies','company_groups','users']::text[],
    rpcs_chamadas    = ARRAY['fn_ajuda_campo_listar','fn_ajuda_campo_uso']::text[]
WHERE rota = '/dashboard/ehs/combate-incendio';
