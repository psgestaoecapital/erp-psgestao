// DEMO-PRIMEIRO PÓS-MERGE (CEO 08/12): fim do SOLO por CATEGORIA — fiscal, financeiro de cliente, RLS/permissão, NR-36 e
// LGPD BATELAM no lote de críticas. SOLO só (a) conserto-main e (b) escrita de nível superior em dado de cliente real.
// @pos vermelho segura só a PR da área do spec (spec fiscal/financeiro segura as fiscais/financeiras). As afirmações
// antigas "fiscal/RLS = SOLO" abaixo foram AJUSTADAS (não apagadas) para a regra nova.
// Gate — LOTE DE MIGRATIONS CRÍTICAS (CEO 01/11; teto 5→10 em CEO 25/11, item B). A fila crítica chegou a 44 com vazão de
// 2-3/h: cada crítica saía sozinha e esperava ~20 min de @pos. O CEO aprovou batelar até LOTE_MIG_CRIT_MAX migrations
// CRÍTICAS BATELÁVEIS (padrão subiu de 5 para 10) num MESMO @pos, com CARVE-OUT das categorias perigosas (NR-36, fiscal,
// financeiro de cliente, RLS/permissão/LGPD) e de qualquer conserto-main, que continuam publicando SOZINHAS (1 por @pos).
// Se o @pos do lote falhar, o guardião bisseta (com 10, pior caso ~4 rodadas de @pos).
//
// Este teste prova, nesta ordem:
//  Parte 1 — a mecânica está no script (teto 10, n_critica_solo, encerra a rodada no SOLO).
//  Parte 2 — o classificador critica-solo.ts (puro): fiscal/financeiro/RLS/NR-36 → SOLO; função/estrutura → batelável;
//            migration ilegível → SOLO (viés de segurança).
//  Parte 3 — o comportamento real contra o `gh` simulado: críticas bateláveis batelam num @pos (padrão 10); teto respeitado; SOLO publica
//            sozinha e encerra a rodada; e o CAMINHO DE FALHA — @pos do lote vermelho segura toda crítica seguinte.
import { readFileSync } from 'node:fs'
import { criticaSolo } from '../merge/critica-solo'
import { posSegura } from '../merge/pos-segura'
import { soDemoBatelavel } from '../merge/so-demo-batelavel'
import { independentes, analisar } from '../merge/migrations-independentes'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => {
  if (!cond) {
    falhas++
    console.error('✗', msg)
  } else console.log('✓', msg)
}

// ── Parte 1: a mecânica está no script ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/LOTE_MIG_CRIT_MAX=\$\{LOTE_MIG_CRIT_MAX:-10\}/.test(sh), 'teto do lote de críticas = 10 por padrão (item B, CEO 25/11; era 5)')
ok(/n_critica_solo=0/.test(sh), 'n_critica_solo declarado (carve-out das categorias perigosas)')
ok(/critica-solo\.ts/.test(sh), 'a fila chama o classificador critica-solo.ts')
ok(/index\("conserto-main"\)/.test(sh) && /n_critica_solo=1/.test(sh), 'conserto-main é SOLO (pela etiqueta)')
ok(/n_critica_solo" = 1 \] && \[ "\$lote_mig_n" -gt 0/.test(sh), 'SOLO não entra num lote já aberto (publica sozinha)')
ok(/n_critica_solo" = 1 \][\s\S]*encerra a rodada/.test(sh) || /SOLO: encerra|encerra a rodada \(publica sozinha/.test(sh),
  'SOLO encerra a rodada ao publicar (nada batela no @pos dela)')
ok(/n_critica" = 1 \] && \[ "\$n_critica_solo" = 0 \] && \[ "\$lote_mig_crit_n" -ge "\$LOTE_MIG_CRIT_MAX"/.test(sh),
  'o teto de críticas vale só para as BATELÁVEIS (n_critica_solo=0)')
// SO-DEMO (CEO 21/11): a label `so-demo` numa PR revisada rebaixa a crítica de SOLO p/ BATELÁVEL (backstop de segurança).
ok(/so-demo-batelavel\.ts/.test(sh), 'a fila chama o classificador so-demo-batelavel.ts (label so-demo)')
ok(/index\("so-demo"\)/.test(sh) && /n_critica_solo=0/.test(sh), 'label so-demo rebaixa a crítica p/ BATELÁVEL (n_critica_solo=0)')
ok(/batelavel == true/.test(sh), 'so-demo: só rebaixa com .batelavel==true EXPLÍCITO (viés p/ SOLO)')
ok(/index\("conserto-main"\)/.test(sh) && /so-demo/.test(sh), 'conserto-main nunca é so-demo (fica SOLO)')

// ── Parte 2: o classificador puro ──
const diz = (r: { solo: boolean }) => (r.solo ? 'SOLO' : 'batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create table nfe_lote(id int);' }]).solo,
  'CEO 08/12: fiscal (nfe) no conteúdo → BATELÁVEL (era SOLO)')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'update titulos set pago = true;' }]).solo,
  'backfill em dado financeiro de cliente (UPDATE titulos, sem is_demo) → SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create policy p on erp_clientes for select using (true);' }]).solo,
  'CEO 08/12: RLS/policy em tabela existente → BATELÁVEL (era SOLO)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_nr36.sql', conteudo: 'select 1;' }]).solo,
  'CEO 08/12: NR-36 pelo caminho do arquivo → BATELÁVEL (era SOLO)')
ok(!criticaSolo([{ nome: 'src/app/dashboard/fiscal/page.tsx' }]).solo, 'CEO 08/12: tela fiscal pelo caminho → BATELÁVEL (tela não deixa SOLO)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'drop function if exists fn_auditor_matriz_disparar(text); create function fn_auditor_matriz_disparar(text) returns void language sql as $$ select 1 $$;' }]).solo,
  'DROP+CREATE de função (padrão #3599) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create table erp_catalogo_novo(id int); alter table erp_catalogo_novo enable row level security;' }]).solo,
  'tabela NOVA com RLS própria (aditivo) → batelável')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql' }]).solo, 'migration sem conteúdo p/ avaliar → SOLO (viés de segurança)')
ok(!criticaSolo([{ nome: 'e2e/x.spec.ts' }, { nome: 'docs/y.md' }]).solo, 'só teste/doc → batelável (ignora)')

// ── P0 CEO 08/12: o classificador SOLO prendia 92 PRs por FALSO POSITIVO (substring no conteúdo INTEIRO). Prova que a
// correção (a) limpa comentários/strings/helpers e (b) casa por segmento, SEM afrouxar o crítico de verdade. ──
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create table hub_rdo_novo(id int); -- nota: respeita RLS e LGPD do hub' }]).solo,
  'comentário com "RLS"/"LGPD" NÃO prende (limpeza de comentário) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create function fn_x() returns void security definer language plpgsql as $$ begin perform fn__guarda_empresa(p_company); end $$;' }]).solo,
  'helper padrão fn__guarda_empresa NÃO prende (toda função SECURITY DEFINER) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create table conferencia_lote(id int, obs text);' }]).solo,
  '"conferência/conferencia" NÃO casa o acrônimo nfe (casamento por segmento) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'alter policy p on erp_clientes using (company_id = fn__guarda_empresa());' }]).solo,
  'CEO 08/12: ALTER POLICY em tabela existente → BATELÁVEL (continua crítica pela migracaoCritica, mas não SOLO)')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'update erp_receber set pago = true where id = 1;' }]).solo,
  'UPDATE erp_receber (dado financeiro de cliente) continua SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'drop table nfe_lote;' }]).solo,
  'CEO 08/12: DROP em tabela fiscal existente → BATELÁVEL (DDL; o revert recria — o crítico segue no revisor)')
// e o complemento: o que a correção LIBERA de verdade — ADD COLUMN aditivo numa tabela NÃO-crítica → batelável.
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'alter table projetos_obras add column area_total numeric;' }]).solo,
  'ADD COLUMN aditivo em tabela NÃO-crítica (projetos_obras) → batelável (o ganho de cadência)')

// ── P0 RD-107 a12dbc42 (08/12): a #8153 abriu um FURO — função fiscal `fn_*` deixou de ser SOLO porque o nome é UM
// segmento (fn_nfe_emitir) e o acrônimo só casava no INÍCIO do segmento. Correção: SOLO_SEG quebra o segmento por "_"/"-"
// e casa a sub-parte exata → funções fiscais voltam a SOLO; "conferência" segue livre (já provado acima). ──
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create or replace function public.fn_nfe_emitir(p_id uuid) returns void security definer language plpgsql as $$ begin perform fn__guarda_empresa(p_id); end $$;' }]).solo,
  'CEO 08/12: CREATE OR REPLACE função fiscal fn_nfe_emitir → BATELÁVEL (era SOLO pela a12dbc42; reauditoria do Eng. Chefe)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create or replace function public.fn_rtc_calcular_ibs(p_base numeric) returns numeric language sql as $$ select p_base * 0.1 $$;' }]).solo,
  'CEO 08/12: CREATE OR REPLACE função fiscal fn_rtc_calcular_ibs → BATELÁVEL (era SOLO)')

// ── CEO 08/12 (DEMO-primeiro): a regra (b) — escrita de nível superior em dado de cliente real continua SOLO ──
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "update psgc_job_queue set status = 'pendente' where status = 'travado';" }]).solo,
  '(b) backfill em dado real sem is_demo (UPDATE psgc_job_queue, caso #6355) → SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "create or replace function public.fn_destravar() returns void language plpgsql as $$ begin update psgc_job_queue set status = 'pendente' where status = 'travado'; end $$;" }]).solo,
  '(b) o MESMO UPDATE dentro de função → NÃO é SOLO (só roda quando alguém chama)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "do $$ begin update psgc_job_queue set status = 'x'; end $$;" }]).solo,
  '(b) corpo de DO entre dólares sai antes da busca (regra do Eng. Chefe, passo 2)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'update titulos set pago = true where company_id in (select id from companies where is_demo);' }]).solo,
  '(b) comando com guarda is_demo → não é SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "delete from erp_contratos where company_id = 'b0700000-0000-0000-0000-000000000001';" }]).solo,
  '(b) comando com ids b0700000- (DEMO) → não é SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "insert into erp_ajuda_campo (chave) values ('a') on conflict (chave) do update set rotulo = 'x'; insert into system_screens (rota) values ('/x'); insert into blueprint_tela_requisito (requisito) values ('r'); update feature_catalog set ativo = true where id = 1;" }]).solo,
  '(b) tabelas de catálogo (ajuda, system_screens, blueprint_*, feature_catalog) → não é SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "create table hub_novo(id int); insert into hub_novo values (1);" }]).solo,
  '(b) INSERT em tabela criada na própria migration → não é SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "-- update titulos set pago = true;\nselect 'update titulos set x = 1';" }]).solo,
  '(b) UPDATE em comentário ou string não conta')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "select public.fn_pm_fee_gerar_do_contrato(gc.id) from public.erp_contratos gc where gc.status = 'ativo';" }]).solo,
  '(b) backfill por função no nível superior sobre tabela de domínio → SOLO (na dúvida, SOLO)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create trigger tg before insert or update of x on titulos for each row execute function f(); grant select, update on titulos to authenticated;' }]).solo,
  '(b) gatilho "insert or update of" e GRANT UPDATE não são escrita em dado')
void diz

// ── Parte 2b: o classificador so-demo-batelavel.ts (puro) — backstop de segurança da label so-demo (CEO 21/11) ──
const bat = (r: { batelavel: boolean }) => (r.batelavel ? 'batelável' : 'SOLO')
ok(soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'delete from titulos where company_id in (select id from companies where is_demo);' }]).batelavel,
  'so-demo: DML de dado financeiro SÓ na DEMO (titulos), sem DDL → BATELÁVEL (is_demo cobre a linha)')
ok(soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: "insert into erp_bot_config(id, nome) values (1, 'demo') on conflict do nothing;" }]).batelavel,
  'so-demo: INSERT de dado demo em tabela não-fiscal (bot P&M) → BATELÁVEL')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'insert into nfe_lote(id) values (1);' }]).batelavel,
  'so-demo + fiscal (nfe) no conteúdo → SOLO (is_demo não cobre a nota fiscal)')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'alter table veic_veiculo add column demo_flag boolean;' }]).batelavel,
  'so-demo + DDL em tabela de domínio (ALTER existente) → SOLO (muda o schema de todas as empresas)')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'create policy p on erp_clientes for select using (true);' }]).batelavel,
  'so-demo + RLS/policy em tabela existente → SOLO')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_nr36_demo.sql', conteudo: 'select 1;' }]).batelavel,
  'so-demo + NR-36 pelo caminho → SOLO')
ok(!soDemoBatelavel([{ nome: 'src/app/dashboard/fiscal/page.tsx' }]).batelavel, 'so-demo + tela fiscal pelo caminho → SOLO')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql' }]).batelavel,
  'so-demo sem conteúdo p/ avaliar → SOLO (viés de segurança)')
void bat



// tabelas globais de configuração (sem dono) e storage: bucket = config (batela); objeto = arquivo de cliente (SOLO)
ok(!criticaSolo([{ nome: 'supabase/migrations/1_m.sql', conteudo: "insert into storage.buckets (id, name, public) values ('marca','marca',true) on conflict do nothing;" }]).solo, 'critica-solo: INSERT em storage.buckets (config) → batelável')
ok(criticaSolo([{ nome: 'supabase/migrations/1_m.sql', conteudo: "delete from storage.objects where bucket_id = 'x';" }]).solo, 'critica-solo: DELETE em storage.objects (arquivo de cliente) → SOLO')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_m.sql', conteudo: "insert into public.ui_padrao_tela (versao) values (3); update ind_bi_tema set ativo = true;" }]).solo, 'critica-solo: ui_padrao_tela/ind_bi_tema (globais, sem company_id) → batelável')
// ── pos-segura.ts (puro): @pos vermelho segura só a PR da área do spec (DEMO-primeiro, CEO 08/12, regra 2) ──
ok(posSegura(['supabase/migrations/1_obras.sql'], ['e2e/obras-diario.spec.ts']).segura, 'pos-segura: PR da área do spec (arquivo) → segura')
ok(posSegura(['supabase/migrations/1_m.sql'], ['e2e/clientes.spec.ts'], 'alter table erp_clientes add column z int;').segura, 'pos-segura: migration que mexe na área do spec (SQL) → segura')
ok(!posSegura(['supabase/migrations/1_m.sql'], ['e2e/clientes.spec.ts'], '-- erp_clientes\nalter table erp_obras add column z int;').segura, 'pos-segura: área citada só em comentário não segura')
ok(!posSegura(['supabase/migrations/1_estoque.sql'], ['e2e/obras-diario.spec.ts'], 'alter table erp_estoque add column z int;').segura, 'pos-segura: PR de outra área segue no lote')
ok(posSegura(['supabase/migrations/1_m.sql'], ['e2e/jornadas/aceitacao/nfe-emissao-ge.spec.ts'], 'alter table erp_receber add column z int;').segura, 'pos-segura: spec fiscal segura PR financeira')
ok(!posSegura(['supabase/migrations/1_m.sql'], ['e2e/jornadas/aceitacao/nfe-emissao-ge.spec.ts'], 'alter table erp_obras add column z int;').segura, 'pos-segura: spec fiscal não segura PR de obras')
ok(posSegura(['supabase/migrations/1_m.sql'], [], 'select 1;').segura, 'pos-segura: sem spec identificado → segura (fail-closed)')

// ── Parte 3: o comportamento real ──
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente neste ambiente (as partes 1 e 2 continuam valendo)')
} else {
  comFilaSimulada((rodar) => {
    // crítica BATELÁVEL: revisao-eng-chefe + autorizada + migration. Conteúdo CRÍTICO por si (CREATE OR REPLACE VIEW muda
    // leitura existente) e BATELÁVEL (não-fiscal) — continua crítica mesmo após o item A (CEO 25/11), que só rebaixa a
    // migration ADITIVA de PR autorizada. (Antes era `create function`, que o item A passaria a tratar como aditiva.)
    const crit = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_lote_${n} as select ${n} as x;` })
    // crítica SOLO (CEO 08/12): escrita de nível superior em dado de cliente real (tabela existente, sem is_demo).
    const solo = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `insert into nfe_lote(id) values (${n});` })

    // 1) teto PADRÃO (5): 4 críticas bateláveis publicam TODAS numa rodada só (um @pos para o lote).
    let x = rodar([crit(1), crit(2), crit(3), crit(4)], false, 5000, {}, {})
    ok([1, 2, 3, 4].every((n) => merges(x.escritas).includes(n)),
      '1) teto 5: 4 críticas bateláveis publicam no MESMO lote (um @pos)')

    // 2) teto = 1 (env): volta ao comportamento antigo — só 1 crítica por rodada.
    x = rodar([crit(1), crit(2), crit(3)], false, 5000, { LOTE_MIG_CRIT_MAX: '1' }, {})
    ok(merges(x.escritas).length === 1, '2) LOTE_MIG_CRIT_MAX=1: só 1 crítica publica (comportamento antigo)')

    // 3) SOLO publica SOZINHA e ENCERRA a rodada: [solo, batelável] → só a solo sai.
    x = rodar([solo(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '3) crítica SOLO (escrita em dado real) publica sozinha e encerra a rodada (batelável espera)')

    // 4) SOLO não entra num lote já aberto: [batelável, solo] → só a batelável sai nesta rodada.
    x = rodar([crit(1), solo(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '4) crítica SOLO não batela num lote já aberto (espera a próxima rodada)')

    // 5) CAMINHO DE FALHA (CEO 08/12, regra 3): @pos VERMELHO não para a esteira inteira — segura só a PR da área do spec.
    //    Spec de OBRAS vermelho: a crítica que toca obras espera; a que não toca publica no lote.
    const critObras = (n: number) => ({ ...crit(n), arquivos: ['src/app/dashboard/projetos/obras/page.tsx'] })
    x = rodar([critObras(1), crit(2)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/obras-diario.spec.ts'], headPr: 1 })
    ok(!merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '5) @pos vermelho (obras-diario): a PR de obras espera; a crítica sem relação publica (o guardião bisseta a culpada)')
    x = rodar([crit(1), crit(2)], false, 5000, {}, { conclusion: 'failure', specs: [], headPr: 1 })
    ok(merges(x.escritas).length === 0, '5b) @pos vermelho SEM spec identificado (infra) → segura (fail-closed)')

    // ── SO-DEMO (CEO 21/11): a label `so-demo` numa PR revisada+autorizada rebaixa a crítica de SOLO p/ BATELÁVEL ──
    // so-demo VÁLIDO: DML de dado financeiro guardado por is_demo, sem DDL de estrutura.
    const soDemo = (n: number) => ({ n, labels: ['revisao-eng-chefe', 'so-demo'], autorizada: true, migration: true,
      sqlMigration: `delete from titulos where company_id in (select id from companies where is_demo);` })
    // MESMA migration SEM a label so-demo (CEO 08/12): a guarda is_demo no comando já basta — BATELÁVEL.
    const soDemoSemLabel = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `delete from titulos where company_id in (select id from companies where is_demo);` })
    // so-demo mas com DDL de ESTRUTURA em tabela de domínio: critica-solo marca SOLO (token `titulo`), e o backstop
    // MANTÉM SOLO — o ALTER muda o schema de TODAS as empresas, não só da DEMO (is_demo não cobre). Diferente do cenário
    // 6 (DELETE de dado demo em titulos), onde SÓ o DML financeiro é rebaixado p/ batelável.
    const soDemoDdl = (n: number) => ({ n, labels: ['revisao-eng-chefe', 'so-demo'], autorizada: true, migration: true,
      sqlMigration: `alter table titulos add column obs_demo text;` })

    // 6) so-demo VÁLIDO é BATELÁVEL: batela com outra crítica no MESMO lote (um @pos para as duas).
    x = rodar([soDemo(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '6) so-demo comprovado (DML financeiro só-demo) é BATELÁVEL: batela com outra crítica no mesmo @pos')

    // 7) CEO 08/12: DDL de estrutura (ALTER ADD COLUMN) não é escrita em dado real → BATELÁVEL (batela com outra crítica).
    x = rodar([soDemoDdl(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '7) CEO 08/12: DDL de estrutura sem escrita em dado real → batelável (era SOLO)')

    // 8) CEO 08/12: SEM a label so-demo, a escrita guardada por is_demo já é batelável (batela com outra crítica).
    x = rodar([soDemoSemLabel(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '8) CEO 08/12: escrita guardada por is_demo, mesmo sem a label so-demo → batelável (era SOLO)')

    // ── CEO 08/12 (DEMO-primeiro): as categorias que eram SOLO batelam juntas; conserto-main segue SOLO ──
    const fiscal = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_nfe_resumo_${n} as select ${n} as x;`, arquivos: ['src/app/dashboard/fiscal/nfe/page.tsx'] })
    const rls = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `alter policy p_${n} on public.erp_clientes using (company_id in (select get_user_company_ids()));` })
    const nr36 = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_nr36_pausas_${n} as select ${n} as x;` })
    x = rodar([fiscal(1), rls(2), nr36(3)], false, 5000, {}, {})
    ok([1, 2, 3].every((n) => merges(x.escritas).includes(n)),
      '10) CEO 08/12: uma fiscal, uma RLS e uma NR-36 batelam JUNTAS no mesmo lote (um @pos)')
    const consertoMain = (n: number) => ({ ...crit(n), labels: ['revisao-eng-chefe', 'conserto-main'] })
    x = rodar([consertoMain(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '11) conserto-main segue SOLO: publica sozinha e encerra a rodada')
    x = rodar([crit(1), consertoMain(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '11b) conserto-main não entra num lote já aberto')
    // spec FISCAL vermelho segura só as fiscais/financeiras; a não-fiscal segue.
    const financeiro = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_lote_${n} as select ${n} as x;`, arquivos: ['src/app/dashboard/financeiro/receber/page.tsx'] })
    x = rodar([fiscal(1), financeiro(2), crit(3)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/nfe-emissao-ge.spec.ts'], headPr: 1 })
    ok(!merges(x.escritas).includes(1) && !merges(x.escritas).includes(2) && merges(x.escritas).includes(3),
      '12) spec FISCAL vermelho segura só as PRs fiscais e financeiras; a crítica sem relação publica')
    // @pos da crítica anterior RODANDO não segura a batelável (só a SOLO espera)
    x = rodar([crit(1), crit(2)], false, 5000, {}, { conclusion: 'success' })
    ok(merges(x.escritas).includes(1) && merges(x.escritas).includes(2), '13) @pos verde: as críticas bateláveis publicam juntas')

    // 9) TETO configurável (item B, CEO 25/11): com LOTE_MIG_CRIT_MAX=3, a 4ª crítica BATELÁVEL espera a próxima rodada —
    //    prova que o teto é LIDO e aplicado no valor configurado (o padrão subiu p/ 10; aqui provamos a mecânica no valor).
    x = rodar([crit(1), crit(2), crit(3), crit(4)], false, 5000, { LOTE_MIG_CRIT_MAX: '3' }, {})
    ok(merges(x.escritas).join() === '1,2,3', '9) LOTE_MIG_CRIT_MAX=3: só 3 críticas batelam (a 4ª espera — teto respeitado)')
  })
}

// ── Parte 4: catálogo aditivo por chave (erp_ajuda_campo) — CEO 24/11 ──
const insAjuda = (ks: string[]) =>
  `INSERT INTO erp_ajuda_campo (chave, rotulo) VALUES ${ks.map((k) => `('${k}','R')`).join(', ')};`
ok(independentes(insAjuda(['pm.a']), [insAjuda(['pm.b'])]) === 'ok',
  'ajuda: chaves diferentes → batelável (o ganho)')
ok(independentes(insAjuda(['pm.a', 'pm.b']), [insAjuda(['pm.x'])]) === 'ok',
  'ajuda: várias chaves disjuntas → batelável')
ok(independentes(insAjuda(['pm.a']), [insAjuda(['pm.a'])]).startsWith('duvida'),
  'ajuda: MESMA chave → dúvida (evita colisão de PK)')
ok(independentes(insAjuda(['pm.a']), [`UPDATE erp_ajuda_campo SET rotulo='x' WHERE chave='pm.a';`]).startsWith('duvida'),
  'ajuda: INSERT × UPDATE no catálogo → dúvida (dependência de linha)')
ok(independentes(insAjuda(['pm.a']), [`ALTER TABLE erp_ajuda_campo ADD COLUMN novo text;`]).startsWith('duvida'),
  'ajuda: INSERT × ALTER → dúvida')
ok(independentes(`INSERT INTO erp_ajuda_campo (chave, rotulo) SELECT chave, rotulo FROM outra;`, [insAjuda(['pm.a'])]).startsWith('duvida'),
  'ajuda: INSERT..SELECT → conservador (dúvida)')
ok(independentes(`INSERT INTO erp_ajuda_campo (rotulo, chave) VALUES ('R','pm.a');`, [insAjuda(['pm.b'])]).startsWith('duvida'),
  'ajuda: chave fora da 1ª coluna → conservador')
ok([...analisar(insAjuda(['pm.x.y'])).tocados].includes('ajuda:erp_ajuda_campo:pm.x.y'),
  'analisar extrai a chave como ajuda:<tab>:<chave>')
ok(independentes(`CREATE OR REPLACE FUNCTION fn_y() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;`,
  [`CREATE OR REPLACE FUNCTION fn_y() RETURNS void LANGUAGE sql AS $$ SELECT 2 $$;`]).startsWith('duvida'),
  'regressão: mesma função nas duas → dúvida (comportamento antigo intacto)')

// ── Parte 4b: as DUAS formas idempotentes REAIS da RD-95 (a forma crua nunca aparece em migration de verdade) ──
// Toda migration de ajuda real é idempotente: ou `VALUES ... ON CONFLICT (chave) DO NOTHING`, ou
// `INSERT (chave,...) SELECT ... FROM (VALUES ...) AS v(chave,...) WHERE NOT EXISTS`. Sem isto o recurso é NO-OP.
const insConflict = (ks: string[]) =>
  `INSERT INTO public.erp_ajuda_campo (chave, rotulo) VALUES ${ks.map((k) => `('${k}','R')`).join(', ')} ON CONFLICT (chave) DO NOTHING;`
const insSelectValues = (ks: string[]) =>
  `INSERT INTO public.erp_ajuda_campo (chave, rota, rotulo)\n` +
  `SELECT v.chave, v.rota, v.rotulo FROM (VALUES ${ks.map((k) => `('${k}','/r','R')`).join(', ')})\n` +
  `AS v(chave, rota, rotulo) WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);`
ok(independentes(insConflict(['pm.a']), [insConflict(['pm.b'])]) === 'ok',
  'ajuda REAL: VALUES … ON CONFLICT (chave) DO NOTHING, chaves diferentes → batelável')
ok(independentes(insConflict(['pm.a']), [insConflict(['pm.a'])]).startsWith('duvida'),
  'ajuda REAL: ON CONFLICT DO NOTHING, MESMA chave → dúvida')
ok(independentes(insConflict(['pm.a']),
  [`INSERT INTO public.erp_ajuda_campo (chave, rotulo) VALUES ('pm.b','R') ON CONFLICT (chave) DO UPDATE SET rotulo='R';`]).startsWith('duvida'),
  'ajuda REAL: ON CONFLICT DO UPDATE (muda linha existente) → conservador (dúvida)')
ok(independentes(insSelectValues(['pm.a']), [insSelectValues(['pm.b'])]) === 'ok',
  'ajuda REAL: INSERT … SELECT FROM (VALUES …) WHERE NOT EXISTS, chaves diferentes → batelável')
ok(independentes(insSelectValues(['pm.a']), [insSelectValues(['pm.a'])]).startsWith('duvida'),
  'ajuda REAL: INSERT..SELECT (VALUES), MESMA chave → dúvida')
ok(independentes(`INSERT INTO public.erp_ajuda_campo (chave, rota, rotulo) SELECT * FROM (VALUES ('pm.a','/r','R')) AS v(chave, rota, rotulo);`,
  [insSelectValues(['pm.b'])]) === 'ok',
  'ajuda REAL: SELECT * FROM (VALUES …) (projeção identidade, alias chave em 1º) → batelável')
ok([...analisar(insConflict(['pm.q'])).tocados].includes('ajuda:erp_ajuda_campo:pm.q'),
  'analisar extrai a chave da forma ON CONFLICT como ajuda:<tab>:<chave>')
ok([...analisar(insSelectValues(['pm.z'])).tocados].includes('ajuda:erp_ajuda_campo:pm.z'),
  'analisar extrai a chave da forma INSERT..SELECT(VALUES) como ajuda:<tab>:<chave>')
ok(independentes(`INSERT INTO public.erp_ajuda_campo (chave, rotulo) SELECT chave, rotulo FROM outra_tabela;`,
  [insConflict(['pm.a'])]).startsWith('duvida'),
  'ajuda: INSERT..SELECT de uma TABELA (não de VALUES) → conservador')

// ── Parte 4c: catálogo APPEND-ONLY do blueprint vivo (CEO 05/12, f8eaa389) ──
// blueprint_tela_cobertura/_requisito só recebem INSERT idempotente (WHERE NOT EXISTS). A chave real é requisito_id
// (projetada por alias, não coluna `chave`), então o recurso NÃO é por chave e sim append-only: dois INSERTs
// idempotentes nelas NUNCA conflitam → batelável. Op estrutural/DML + INSERT no mesmo append-only → dependência.
const cob = (rid: string) =>
  `INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)\n` +
  `SELECT v.rid::uuid, v.st, v.ev FROM (VALUES ('${rid}','parcial','rota /x; prova select count(*)=3 no banco vivo'))\n` +
  `AS v(rid, st, ev) WHERE NOT EXISTS (SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid);`
const reqIns =
  `INSERT INTO public.blueprint_tela_requisito (vertical, tela_num, requisito, tipo, prioridade, status_baseline)\n` +
  `SELECT v.vertical, v.tela_num, v.requisito, v.tipo, v.prioridade, v.status_baseline FROM (VALUES\n` +
  ` ('hub_projetos', 336, 'Botao gerar; faz a conta aberta', 'tela', 'essencial', 'ausente'))\n` +
  `AS v(vertical, tela_num, requisito, tipo, prioridade, status_baseline)\n` +
  `WHERE NOT EXISTS (SELECT 1 FROM public.blueprint_tela_requisito b WHERE b.vertical=v.vertical AND b.requisito=v.requisito);`
ok(independentes(cob('aaa'), [cob('bbb')]) === 'ok',
  'blueprint: 2 INSERT append-only em cobertura (WHERE NOT EXISTS) → batelável (o ganho)')
ok(independentes(cob('aaa'), [reqIns]) === 'ok',
  'blueprint: cobertura + requisito, ambos append-only → batelável')
ok(independentes(reqIns, [reqIns]) === 'ok',
  'blueprint: 2 INSERT append-only em requisito (idempotentes) → batelável (append-only, sem colisão)')
ok(independentes(cob('aaa'), [`ALTER TABLE blueprint_tela_cobertura ADD COLUMN novo text;`]).startsWith('duvida'),
  'blueprint: append-only INSERT × ALTER na mesma tabela → dependência (conservador)')
ok(independentes(`ALTER TABLE blueprint_tela_cobertura ADD COLUMN novo text;`, [cob('aaa')]).startsWith('duvida'),
  'blueprint: ALTER × append-only INSERT (ordem inversa) → dependência')
ok(independentes(`INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia) VALUES ('x','parcial','rota /y consulta select 1');`,
  [cob('aaa')]).startsWith('duvida'),
  'blueprint: INSERT SEM guarda idempotente → conservador (dúvida)')
ok([...analisar(cob('aaa')).appendOnly].includes('blueprint_tela_cobertura'),
  'analisar marca a tabela append-only do blueprint em appendOnly')

if (falhas) {
  console.error(`\ncheck-fila-lote-critico: ${falhas} falha(s)`)
  process.exit(1)
}
console.log('\ncheck-fila-lote-critico: OK')
