-- RD-107 (CEO 05/12/2026) · Cumprimento legal primeiro e rastreável
-- erp_contexto_projeto 2965e4a6. Tela: /dashboard/conformidade-legal
--
-- Pedido do CEO: o alerta vermelho de leis (modo TV e /dashboard/conformidade-legal)
-- deve trazer SEMPRE a orientação para resolver, não só o prazo.
--
-- FATIA 1 (banco): a tabela de normas ganha 3 colunas de ORIENTAÇÃO, aditivas:
--   proxima_acao text  -- o que precisa ser feito para cumprir (em linguagem de ação)
--   responsavel  text  -- quem resolve: nome do Code, 'Eng. Chefe' ou 'CEO'
--   bloqueio     text  -- o que está travando (nulo se não há)
-- São preenchidas pelo último evento da trilha (fatia 2 estende
-- fn_conformidade_evento_registrar com p_proxima_acao/p_responsavel/p_bloqueio).
--
-- Migration ADITIVA e idempotente: só ADD COLUMN IF NOT EXISTS; nenhum UPDATE/DELETE,
-- nenhum backfill de linha existente. A tabela é de PLATAFORMA (não por empresa);
-- 'authenticated' já tem SELECT no nível da tabela (as novas colunas são cobertas),
-- e a escrita continua só por RPC SECURITY DEFINER. REVOKE anon/PUBLIC mantido.

alter table public.erp_conformidade_legal
  add column if not exists proxima_acao text,
  add column if not exists responsavel  text,
  add column if not exists bloqueio      text;

comment on column public.erp_conformidade_legal.proxima_acao is
  'RD-107: o que precisa ser feito para cumprir a norma (orientação de ação). Preenchido pelo último evento da trilha.';
comment on column public.erp_conformidade_legal.responsavel is
  'RD-107: quem resolve a norma — nome do Code, "Eng. Chefe" ou "CEO". Preenchido pelo último evento da trilha.';
comment on column public.erp_conformidade_legal.bloqueio is
  'RD-107: o que está travando o cumprimento (nulo se não há). Preenchido pelo último evento da trilha.';

-- Garante SELECT das colunas novas para authenticated (já coberto no nível da tabela;
-- explícito para não depender de herança). Sem salário/custo nesta tabela.
grant select (proxima_acao, responsavel, bloqueio)
  on public.erp_conformidade_legal to authenticated;
revoke all (proxima_acao, responsavel, bloqueio)
  on public.erp_conformidade_legal from anon;
