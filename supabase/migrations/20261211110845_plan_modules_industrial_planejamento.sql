-- Catálogo de planos — garante o módulo "industrial_planejamento" (Planejamento estratégico, módulo
-- compartilhado da fundação PE) nos MESMOS planos que já têm o "plano_acao_5w2h", espelhando os atributos.
-- Correção de divergência de ledger (RD-52): as linhas já existem em produção, mas nenhuma migration as cria,
-- então um banco novo não as reproduziria. Aditiva e idempotente: no-op onde a linha já existe.
-- Sem cliente/CNPJ cravado; só mapeia plano → módulo já decidido. Não existe plano metal-mecânica próprio hoje.
insert into public.plan_modules (plan_id, module_id, is_default_active, minimum_sla, legacy)
select pm.plan_id, 'industrial_planejamento', pm.is_default_active, pm.minimum_sla, pm.legacy
from public.plan_modules pm
where pm.module_id = 'plano_acao_5w2h'
  and not exists (
    select 1 from public.plan_modules x
    where x.plan_id = pm.plan_id and x.module_id = 'industrial_planejamento'
  );
