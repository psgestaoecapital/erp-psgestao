// Gate (FRENTE D — lote de críticas, CEO 08/12 21:59 · caixa 34644ae5 · Eng. Chefe 744cc3b6). Atrás de
// vars.LOTE_CRITICAS_ATIVO — LIGADA pelo workflow desde CEO 09/12 18:09 (opção A: padrão '1'; vars=0 desliga). Prova:
//  1. o classificador novo (critica-solo-lote.ts) põe em SOLO SÓ escrita em dado real (fora de is_demo/catálogo) e
//     remoção/mudança de estrutura (DROP/ALTER TYPE/RENAME); o resto da crítica é batelável; dúvida → SOLO;
//  2. a bisseção (bissecao-lote.ts) isola a culpada pela área quando dá, e senão devolve o plano em metades;
//  3. fila-merge.sh: DESLIGADA = comportamento de hoje (critica-solo.ts, teto LOTE_MIG_CRIT_MAX); LIGADA = classificador
//     novo + teto LOTE_CRITICAS_MAX (5 — CEO 09/12 18:11; era 3) + bisseção no @pos vermelho (pior caso 3 rodadas).
//     Cenários contra o gh simulado.
import { readFileSync } from 'node:fs'
import { criticaSoloLote } from '../merge/critica-solo-lote'
import { bissecaoLote, rodadasPiorCaso } from '../merge/bissecao-lote'
import { SCRIPT_FILA, comFilaSimulada, comentariosEm, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// ── 1. classificador ────────────────────────────────────────────────────────────────────────────────────────────────
const M = (sql: string) => [{ nome: 'supabase/migrations/20261210120000_x.sql', conteudo: sql }]
const casos: [string, string, boolean][] = [
  ['CREATE OR REPLACE FUNCTION (mesmo que o corpo escreva em erp_receber/erp_pagar) + GRANT/REVOKE EXECUTE', `create or replace function public.fn_x(p uuid) returns void language plpgsql security definer set search_path to 'public' as $$ begin update erp_receber set valor = 0 where id = p; delete from erp_pagar where id = p; end $$; revoke all on function public.fn_x(uuid) from public, anon; grant execute on function public.fn_x(uuid) to authenticated, service_role;`, false],
  ['função fiscal nova (antes: SOLO por categoria)', `create or replace function public.fn_nfe_emitir_lote(p uuid) returns int language sql as $$ select 1 $$;`, false],
  ['CREATE TABLE + RLS + policy + índice + seed na tabela nova', `create table if not exists public.t_nova (id uuid primary key, company_id uuid); alter table public.t_nova enable row level security; create policy p_sel on public.t_nova for select using (company_id = any(get_user_company_ids())); create index on t_nova(company_id); insert into t_nova(id) values (gen_random_uuid());`, false],
  ['policy nova em tabela existente ("for update using" não é UPDATE)', `create policy p_upd on public.erp_clientes for update using (company_id = any(get_user_company_ids()));`, false],
  ['trigger "after insert or update on" não é escrita', `create trigger trg_x after insert or update on public.erp_clientes for each row execute function public.fn_trg_x();`, false],
  ['ADD COLUMN', `alter table public.erp_receber add column if not exists obs text;`, false],
  ['seed de catálogo (texto com "update" dentro do literal)', `insert into erp_ajuda_campo (chave, texto) values ('a.b', 'x; update erp_receber set y=1') on conflict (chave) do update set texto = excluded.texto; insert into system_screens(rota) values ('/x');`, false],
  ['seed DEMO guardado por is_demo', `insert into erp_receber (company_id, valor) select id, 10 from companies where is_demo = true;`, false],
  ['seed DEMO pelo id b0700000-', `update erp_pagar set valor = 1 where company_id = 'b0700000-0000-0000-0000-000000000001';`, false],
  ['DROP + CREATE da MESMA função (troca de assinatura)', `drop function if exists public.fn_y(uuid); create function public.fn_y(p uuid, q int) returns int language sql as $$ select 1 $$;`, false],
  ['DROP + CREATE da MESMA policy', `drop policy if exists "p sel" on t; create policy "p sel" on t for select using (true);`, false],
  ['DROP + ADD da MESMA constraint', `alter table public.agency_x drop constraint if exists agency_x_chk; alter table public.agency_x add constraint agency_x_chk check (a > 0);`, false],
  ['EXECUTE de DDL aditiva idempotente', `do $$ begin if not exists (select 1 from pg_policies where policyname = 'p') then execute 'create policy p on t for select using (true)'; end if; end $$;`, false],
  ['cron e seed DEMO por função', `select cron.schedule('x', '*/5 * * * *', $$select fn_y()$$); select fn_demo_seed_producao();`, false],
  ['UPDATE em dado real', `update public.erp_receber set valor = valor * 2 where company_id = 'abc';`, true],
  ['DELETE em dado real', `delete from erp_pagar where vencimento < now();`, true],
  ['INSERT em tabela de domínio', `insert into erp_encargos_empresa (company_id, x) values ('a', 1);`, true],
  ['UPDATE dentro de bloco DO', `do $$ begin update erp_clientes set nome = upper(nome); end $$;`, true],
  ['PERFORM de backfill em bloco DO', `do $$ begin perform fn__corrigir_algo(); end $$;`, true],
  ['SELECT de função de correção no nível superior', `select fn__corrigir_gean_sicredi_baixas();`, true],
  ['DROP TABLE', `drop table if exists public.t_velha;`, true],
  ['DROP COLUMN', `alter table public.erp_receber drop column obs;`, true],
  ['DROP CONSTRAINT sem recriar', `alter table public.erp_receber drop constraint erp_receber_chk;`, true],
  ['ALTER COLUMN TYPE', `alter table public.erp_receber alter column valor type numeric(14,4);`, true],
  ['RENAME de tabela', `alter table public.erp_x rename to erp_y;`, true],
  ['RENAME de função', `alter function public.fn_a(uuid) rename to fn_b;`, true],
  ['DROP FUNCTION sem recriar', `drop function if exists public.fn_morta(uuid);`, true],
  ['DROP POLICY sem recriar', `drop policy if exists p_tenant on public.erp_x;`, true],
  ['TRUNCATE (mesmo citando is_demo)', `truncate erp_receber; -- is_demo`, true],
  ['EXECUTE dinâmico de DML', `do $$ begin execute 'update erp_receber set a=1'; end $$;`, true],
  ['migration vazia (só comentário)', `  -- nada\n`, true],
  ['dollar-quote desbalanceado (ilegível)', `create function f() returns int as $$ select 1;`, true],
]
for (const [nome, sql, solo] of casos) {
  const r = criticaSoloLote(M(sql))
  ok(r.solo === solo, `classificador: ${nome} → ${solo ? 'SOLO' : 'lote'} (${r.motivo})`)
}
ok(criticaSoloLote([{ nome: 'supabase/migrations/1_x.sql' }]).solo, 'classificador: migration sem conteúdo → SOLO (viés de segurança)')
ok(!criticaSoloLote(['src/app/dashboard/fiscal/page.tsx']).solo, 'classificador: sem migration → não é SOLO (tela fiscal não serializa o @pos)')

// ── 2. bisseção ─────────────────────────────────────────────────────────────────────────────────────────────────────
const lote = [
  { n: 11, arquivos: ['supabase/migrations/1_pm_comissao.sql', 'src/app/dashboard/pm/comissao/page.tsx'], sql: 'create or replace function fn_pm_comissao_calcular() returns int as $$ select 1 $$ language sql;' },
  { n: 12, arquivos: ['supabase/migrations/2_hub_rdo.sql'], sql: 'create table hub_rdo_foto(id uuid);' },
  { n: 13, arquivos: ['supabase/migrations/3_oficina_os.sql'], sql: 'alter table oficina_os add column x int;' },
]
let b = bissecaoLote(lote, ['e2e/jornadas/aceitacao/pm-comissao-fluxo.spec.ts'])
ok(b.culpada === 11 && b.plano.length === 0, 'bisseção: spec da área de UMA PR → culpada isolada sem rodada extra de @pos')
b = bissecaoLote(lote, ['e2e/jornadas/aceitacao/hub-rdo-foto.spec.ts', 'e2e/jornadas/aceitacao/rdo-galeria.spec.ts'])
ok(b.culpada === 12, 'bisseção: vários specs da mesma área → a mesma culpada')
b = bissecaoLote(lote, ['e2e/jornadas/aceitacao/pm-comissao.spec.ts', 'e2e/jornadas/aceitacao/oficina-os.spec.ts'])
ok(b.culpada === null && JSON.stringify(b.plano) === '[[11],[13]]', 'bisseção: specs de PRs diferentes → sem culpada única, plano em metades só com as suspeitas')
b = bissecaoLote(lote, ['e2e/jornadas/aceitacao/financeiro-baixa.spec.ts'])
ok(b.culpada === null && JSON.stringify(b.plano) === '[[11,12],[13]]', 'bisseção: spec sem área no lote → plano em metades do lote inteiro (pior caso 2 rodadas com 3)')
b = bissecaoLote(lote, [])
ok(b.culpada === null && b.plano.length === 2, 'bisseção: @pos vermelho sem spec (infra) → plano em metades, nunca culpa inventada')
ok(bissecaoLote([lote[0]], ['x']).culpada === 11, 'bisseção: lote de 1 → a culpada é ela')
// lote de 5 (teto CEO 09/12 18:11): sem culpada pela área, a bisseção recursiva por metades isola em no máximo 3 rodadas
const lote5 = [11, 12, 13, 14, 15].map((n) => ({ n, arquivos: [`supabase/migrations/${n}_area${n}x.sql`], sql: `create table t_area${n}x(id uuid);` }))
b = bissecaoLote(lote5, ['e2e/jornadas/aceitacao/financeiro-baixa.spec.ts'])
ok(b.culpada === null && JSON.stringify(b.plano) === '[[11,12,13],[14,15]]' && b.rodadas_max === 3, `bisseção: lote de 5 → metades [3,2] e pior caso 3 rodadas de @pos (${b.rodadas_max})`)
const rodadasReais = (l: typeof lote5): number => {
  if (l.length <= 1) return 0
  const r = bissecaoLote(l, ['e2e/jornadas/aceitacao/financeiro-baixa.spec.ts'])
  return 1 + Math.max(...r.plano.map((m) => rodadasReais(l.filter((p) => m.includes(p.n)))))
}
ok(rodadasReais(lote5) === 3 && rodadasReais(lote5.slice(0, 3)) === 2, 'bisseção: aplicando o plano até isolar, 5 → 3 rodadas (3 → 2)')
ok(rodadasPiorCaso(5) === 3 && rodadasPiorCaso(3) === 2 && rodadasPiorCaso(1) === 0, 'rodadasPiorCaso = ceil(log2 k)')
ok(bissecaoLote(lote, ['e2e/jornadas/aceitacao/pm-comissao-fluxo.spec.ts']).rodadas_max === 0, 'culpada isolada pela área → 0 rodadas extras')

// ── 3. fila-merge.sh ────────────────────────────────────────────────────────────────────────────────────────────────
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/LOTE_CRITICAS_ATIVO=\$\{LOTE_CRITICAS_ATIVO:-0\}/.test(sh), 'fila: LOTE_CRITICAS_ATIVO desligada por padrão')
ok(/LOTE_CRITICAS_MAX=\$\{LOTE_CRITICAS_MAX:-5\}/.test(sh), 'fila: teto do lote de críticas ligado = 5 (CEO 09/12 18:11)')
ok(/LOTE_MIG_MAX=\$\{LOTE_MIG_MAX:-6\}/.test(sh), 'fila: LOTE_MIG_MAX padrão 6 — não corta o lote de 5 críticas')
const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/LOTE_CRITICAS_MAX: \$\{\{ vars\.LOTE_CRITICAS_MAX \|\| '5' \}\}/.test(wf) && !/LOTE_MIG_MAX:/.test(wf),
  "workflow: teto vars.LOTE_CRITICAS_MAX || '5' e o workflow não reduz o LOTE_MIG_MAX")
const expr = wf.match(/LOTE_CRITICAS_ATIVO: \$\{\{ vars\.LOTE_CRITICAS_ATIVO \|\| '(\d)' \}\}/)
ok(!!expr && expr[1] === '1', "workflow: LIGADA pelo código — vars.LOTE_CRITICAS_ATIVO || '1' (CEO 09/12 18:09, opção A)")
// Semântica do `||` das expressões do GitHub Actions: devolve o 1º operando VERDADEIRO; falsos = false, 0, -0, '', null
// (variável de repositório inexistente vira ''). Variável é sempre STRING: '0' não é vazia → é verdadeira → passa.
const ghOu = (a: string | null, b: string) => (a === null || a === '' ? b : a)
const valorNaFila = (vars: string | null) => ghOu(vars, expr?.[1] ?? '?')
ok(valorNaFila(null) === '1' && valorNaFila('') === '1', 'sem a variável do repositório → a fila recebe 1 (LIGADA)')
ok(valorNaFila('0') === '0', 'vars.LOTE_CRITICAS_ATIVO=0 → a fila recebe 0 (interruptor de DESLIGAR continua valendo)')
ok(/\[ "\$LOTE_CRITICAS_ATIVO" = 1 \]/.test(sh), "fila: só '1' liga (qualquer outro valor, inclusive '0', fica desligado)")
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente')
} else {
  comFilaSimulada((rodar) => {
    const crit = (n: number, sql = `create or replace view public.v_lote_${n} as select ${n} as x;`) =>
      ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true, sqlMigration: sql })
    const fiscal = (n: number) => crit(n, `create or replace function public.fn_nfe_lote_${n}() returns int language sql as $$ select ${n} $$; create or replace view public.v_nfe_${n} as select 1 as x;`)
    const real = (n: number) => crit(n, `update public.erp_clientes set nome = upper(nome) where company_id = 'c${n}';`)
    // DESLIGADA (vars=0, o interruptor): fiscal continua SOLO por categoria e o teto antigo vale
    let x = rodar([fiscal(1), crit(2)], false, 5000, { LOTE_CRITICAS_ATIVO: '0' })
    ok(merges(x.escritas).join() === '1', 'vars=0 (interruptor de desligar): crítica fiscal continua SOLO — comportamento anterior')
    x = rodar([crit(1), crit(2), crit(3), crit(4)], false, 5000, { LOTE_CRITICAS_ATIVO: '0' })
    ok(merges(x.escritas).length === 4 && !/teto LOTE_MIG_CRIT_MAX=5/.test(x.log), 'vars=0: teto de antes (sem o teto 5 da Frente D)')
    // DESLIGADA: fiscal continua SOLO por categoria (comportamento de hoje)
    x = rodar([fiscal(1), crit(2)])
    ok(merges(x.escritas).join() === '1', 'DESLIGADA: crítica fiscal continua SOLO (publica sozinha) — nada muda sem a variável')
    x = rodar([crit(1), crit(2), crit(3), crit(4)])
    ok(merges(x.escritas).length === 4, 'DESLIGADA: teto de hoje (LOTE_MIG_CRIT_MAX/LOTE_MIG_MAX) intacto — 4 críticas bateláveis no lote')
    // LIGADA: fiscal sem escrita real batela; teto 5 (CEO 09/12 18:11); escrita real continua SOLO
    const on = { LOTE_CRITICAS_ATIVO: '1' }
    x = rodar([fiscal(1), crit(2)], false, 5000, on)
    ok(merges(x.escritas).join() === '1,2', 'LIGADA: crítica fiscal sem escrita em dado real BATELA com outra crítica')
    x = rodar([crit(1), crit(2), crit(3), crit(4), crit(5), crit(6)], false, 5000, on)
    ok(merges(x.escritas).join() === '1,2,3,4,5' && /teto LOTE_MIG_CRIT_MAX=5/.test(x.log), `LIGADA: no máximo 5 críticas por @pos; a 6ª espera a próxima rodada (${merges(x.escritas).join()})`)
    x = rodar([crit(1), crit(2), crit(3), crit(4)], false, 5000, { ...on, LOTE_CRITICAS_MAX: '3' })
    ok(merges(x.escritas).join() === '1,2,3', 'LIGADA com vars.LOTE_CRITICAS_MAX=3: o teto continua ajustável pela variável')
    x = rodar([real(1), crit(2)], false, 5000, on)
    ok(merges(x.escritas).join() === '1', 'LIGADA: UPDATE em dado real continua SOLO (publica sozinha e encerra a rodada)')
    x = rodar([crit(1), real(2)], false, 5000, on)
    ok(merges(x.escritas).join() === '1', 'LIGADA: SOLO não entra num lote já aberto')
    x = rodar([crit(1), crit(2)], false, 5000, { ...on, LOTE_MIG_CRIT_MAX: '10' })
    ok(merges(x.escritas).length === 2, 'LIGADA: LOTE_MIG_CRIT_MAX antigo não fura o teto 5 (ele vale só desligada)')
    // @pos do lote vermelho, LIGADA: nenhuma crítica publica e a bisseção comenta uma vez na PR do head
    x = rodar([crit(1), crit(2)], false, 5000, on, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/x.spec.ts'], headPr: 1 })
    ok(merges(x.escritas).length === 0 && comentariosEm(x.escritas, 1).some((l) => /bisseção do lote/.test(l)) && x.escritas.join('\n').includes('<!-- fila:bissecao-2 -->')
      && (x.escritas.join('\n').match(/fila:bissecao-2/g) ?? []).length === 1,
      'LIGADA + @pos vermelho: nenhuma crítica publica e a bisseção é comentada (1× por run) na PR do head do @pos')
    x = rodar([crit(1), crit(2)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/x.spec.ts'], headPr: 1 })
    ok(merges(x.escritas).length === 0 && !x.escritas.join('\n').includes('fila:bissecao-'),
      'DESLIGADA + @pos vermelho: como hoje (segura as críticas, sem bisseção automática)')
  })
}

if (falhas) { console.error(`\ncheck-fila-lote-criticas-d: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFrente D (lote de até 5 críticas + SOLO só para dado real/estrutura + bisseção), atrás de LOTE_CRITICAS_ATIVO: ok')
