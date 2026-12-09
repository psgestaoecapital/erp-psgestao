// Gate — DEMO-PRIMEIRO PÓS-MERGE + fila que se reacorda (CEO 08/12 · a5d2a4e3 + 8d7caefc item 1). Substitui o carve-out
// SOLO por CATEGORIA: a prova é nas empresas DEMO de PRODUÇÃO, DEPOIS do merge; o @pos já roda pós-deploy, então esperá-lo
// não protege o cliente, só isola a culpada (a bissecção já faz isso). Logo fiscal/financeiro/RLS/NR-36/LGPD DEIXAM de ser
// SOLO por categoria e entram no LOTE DE CRÍTICAS (independentes, até LOTE_MIG_MAX). Continuam SOLO, 1 por @pos, só:
//   (a) conserto-main (pela etiqueta);  (b) migration com ESCRITA DE NÍVEL SUPERIOR (fora de $$/DO) em DADO DE CLIENTE REAL
//   (UPDATE/DELETE/INSERT no topo, sem guarda is_demo/b0700000) — backfill/correção que um revert NÃO desfaz.
// @pos VERMELHO não segura o lote; a ÚNICA trava é spec fiscal/financeiro vermelho → segura só fiscal/financeiro.
// A fila também se REACENDE: ao parar por teto com backlog, chama workflow_dispatch nela mesma (1 por rodada; nada se a
// cota do PAT < 1000). O schedule */5 segue como rede.
//
// Este teste prova, nesta ordem:
//  Parte 1 — a mecânica está no script (teto do lote, só a SOLO espera o @pos, exceção fiscal/financeiro, auto-redisparo).
//  Parte 2 — o classificador critica-solo.ts (puro): fiscal/RLS/NR-36 (DDL/função) → batelável; backfill em dado real → SOLO;
//            sem conteúdo → SOLO (viés). E o area-fiscal-financeiro.ts: spec e migration fiscal/financeiro.
//  Parte 3 — o comportamento real contra o `gh` simulado: bateláveis batelam num @pos; SOLO encerra a rodada; @pos VERMELHO
//            não-fiscal NÃO segura; @pos fiscal vermelho segura só a fiscal; e o auto-redisparo (parou por teto × cota).
import { readFileSync } from 'node:fs'
import { criticaSolo } from '../merge/critica-solo'
import { migracaoFiscalFinanceiro, specFiscalFinanceiro } from '../merge/area-fiscal-financeiro'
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
ok(/LOTE_MIG_CRIT_MAX=\$\{LOTE_MIG_CRIT_MAX:-10\}/.test(sh), 'teto do lote de críticas = 10 por padrão (item B, CEO 25/11)')
ok(/n_critica_solo=0/.test(sh), 'n_critica_solo declarado (SOLO só p/ conserto-main + escrita em dado real)')
ok(/critica-solo\.ts/.test(sh), 'a fila chama o classificador critica-solo.ts')
ok(/index\("conserto-main"\)/.test(sh) && /n_critica_solo=1/.test(sh), 'conserto-main é SOLO (pela etiqueta)')
ok(/n_critica_solo" = 1 \] && \[ "\$lote_mig_n" -gt 0/.test(sh), 'SOLO não entra num lote já aberto (publica sozinha)')
ok(/n_critica_solo" = 1 \][\s\S]*encerra a rodada/.test(sh), 'SOLO encerra a rodada ao publicar (nada batela no @pos dela)')
ok(/n_critica" = 1 \] && \[ "\$n_critica_solo" = 0 \] && \[ "\$lote_mig_crit_n" -ge "\$LOTE_MIG_CRIT_MAX"/.test(sh),
  'o teto de críticas vale só para as BATELÁVEIS (n_critica_solo=0)')
// DEMO-primeiro: só a SOLO espera o @pos da anterior; a batelável e a aditiva seguem.
ok(/critica_na_main" = 1 \] && \[ "\$n_critica_solo" = 1 \]/.test(sh), 'DEMO-primeiro: só a migration SOLO espera o @pos da anterior')
ok(/mig_via=\$\(\[ "\$n_critica_solo" = 1 \] && echo revisada \|\| echo rapida\)/.test(sh),
  'estado_main: só a SOLO vai pela via revisada (espera o @pos); batelável/aditiva pela rápida (só o deploy)')
// exceção fiscal/financeiro do @pos vermelho
ok(/pos_ff_vermelho\(\)/.test(sh) && /area-fiscal-financeiro\.ts/.test(sh), 'exceção fiscal/financeiro: pos_ff_vermelho + area-fiscal-financeiro.ts')
ok(/\.ff == true/.test(sh), 'a fila só segura a candidata quando o classificador diz .ff==true')
// auto-redisparo (fila que se reacorda)
ok(/auto_redisparo\(\)/.test(sh) && /trap 'auto_redisparo;/.test(sh), 'auto_redisparo definido e no trap EXIT')
ok(/workflows\/fila-merge\.yml\/dispatches/.test(sh), 'auto_redisparo chama workflow_dispatch na própria fila')
ok(/parou_por_teto=1/.test(sh), 'parou_por_teto marcado nos exits por teto (lote cheio / SOLO / LOTE_MAX)')
ok(/rem" -ge 1000/.test(sh), 'auto_redisparo: nada de dispatch com a cota do PAT < 1000 (anti-tempestade)')
ok(/FILA_AUTO_REDISPARO:-1/.test(sh), 'auto_redisparo é ligado por padrão e desligável por FILA_AUTO_REDISPARO=0')
// so-demo (backstop CEO 21/11) — intacto
ok(/so-demo-batelavel\.ts/.test(sh), 'a fila chama o classificador so-demo-batelavel.ts (label so-demo)')
ok(/index\("so-demo"\)/.test(sh) && /n_critica_solo=0/.test(sh), 'label so-demo rebaixa a crítica p/ BATELÁVEL (n_critica_solo=0)')
ok(/batelavel == true/.test(sh), 'so-demo: só rebaixa com .batelavel==true EXPLÍCITO (viés p/ SOLO)')

// ── Parte 2: os classificadores puros ──
// critica-solo v2: SOLO SÓ para escrita de nível superior em dado de cliente real (ou sem conteúdo). O resto batela.
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create table nfe_lote(id int);' }]).solo,
  'fiscal: CREATE TABLE (DDL, sem DML) → batelável (acabou o SOLO por categoria)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create policy p on erp_clientes for select using (true);' }]).solo,
  'RLS/policy em tabela existente (DDL) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_nr36.sql', conteudo: 'select 1;' }]).solo,
  'NR-36 pelo caminho, sem DML → batelável (o caminho não força mais SOLO)')
ok(!criticaSolo([{ nome: 'src/app/dashboard/fiscal/page.tsx' }]).solo, 'tela fiscal (não é migration) → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'drop function if exists fn_x(text); create function fn_x(text) returns void language sql as $$ select 1 $$;' }]).solo,
  'DROP+CREATE de função → batelável')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create or replace function public.fn_nfe_emitir(p uuid) returns void language plpgsql as $$ begin update titulos set x=1; end $$;' }]).solo,
  'função fiscal com UPDATE no CORPO ($$) → batelável (um revert desfaz a função inteira)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "insert into erp_ajuda_campo (chave, rotulo) values ('k','rode update titulos depois') on conflict do nothing;" }]).solo,
  'INSERT em catálogo (erp_ajuda_campo) com "update titulos" dentro de STRING → batelável (string neutralizada)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'alter table projetos_obras add column area numeric; -- TODO: update titulos nunca' }]).solo,
  'ADD COLUMN aditivo + "update titulos" em COMENTÁRIO → batelável (comentário removido)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "update titulos set pago=true where company_id in (select id from companies where is_demo);" }]).solo,
  'UPDATE guardado por is_demo (só empresa DEMO) → batelável (revert-safe)')
ok(!criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "delete from titulos where company_id = 'b0700000-0000-4000-a000-000000000006';" }]).solo,
  'DELETE guardado por id b0700000 (DEMO) → batelável')
// SOLO de verdade: escrita de nível superior em dado de cliente real
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'update titulos set pago = true;' }]).solo,
  'backfill: UPDATE titulos no topo, sem guarda → SOLO (dado financeiro real)')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: "update agency_contratos set valor = valor * 1.1 where ano = 2026;" }]).solo,
  'backfill real (#7487 UPDATE agency_contratos) → SOLO')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'insert into nfe_lote(id) values (1);' }]).solo,
  'INSERT no topo em tabela existente (nfe_lote) → SOLO')
ok(criticaSolo([{ nome: 'supabase/migrations/1_x.sql' }]).solo, 'migration sem conteúdo p/ avaliar → SOLO (viés de segurança)')
ok(!criticaSolo([{ nome: 'e2e/x.spec.ts' }, { nome: 'docs/y.md' }]).solo, 'só teste/doc → batelável (ignora)')

// area-fiscal-financeiro: spec e migration
ok(specFiscalFinanceiro('e2e/jornadas/aceitacao/fiscal-nfe.spec.ts'), 'spec: fiscal-nfe → fiscal/financeiro')
ok(specFiscalFinanceiro('e2e/jornadas/aceitacao/financeiro-receber.spec.ts'), 'spec: financeiro → fiscal/financeiro')
ok(!specFiscalFinanceiro('e2e/jornadas/aceitacao/hub-obra.spec.ts'), 'spec: hub-obra → fora de fiscal/financeiro')
ok(migracaoFiscalFinanceiro([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create or replace view v_nfe as select * from nfe_lote;' }]),
  'migration: view sobre nfe_lote → fiscal/financeiro')
ok(migracaoFiscalFinanceiro([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'update titulos set pago=true;' }]),
  'migration: mexe em titulos → fiscal/financeiro')
ok(!migracaoFiscalFinanceiro([{ nome: 'supabase/migrations/1_x.sql', conteudo: 'create or replace view v_lote as select 1 as x;' }]),
  'migration: view neutra → fora de fiscal/financeiro')

// ── Parte 2b: so-demo-batelavel.ts (puro) — backstop de segurança da label so-demo (CEO 21/11) ──
ok(soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'delete from titulos where company_id in (select id from companies where is_demo);' }]).batelavel,
  'so-demo: DML financeiro SÓ na DEMO (titulos), sem DDL → BATELÁVEL')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql', conteudo: 'alter table veic_veiculo add column demo_flag boolean;' }]).batelavel,
  'so-demo + DDL em tabela de domínio (ALTER existente) → SOLO')
ok(!soDemoBatelavel([{ nome: 'supabase/migrations/1_demo.sql' }]).batelavel, 'so-demo sem conteúdo p/ avaliar → SOLO (viés)')

// ── Parte 3: o comportamento real ──
const redisparos = (e: string[]) => e.filter((l) => /workflows\/fila-merge\.yml\/dispatches/.test(l))
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente neste ambiente (as partes 1 e 2 continuam valendo)')
} else {
  comFilaSimulada((rodar) => {
    // crítica BATELÁVEL: CREATE OR REPLACE VIEW (muda leitura existente → crítica por conteúdo), não-fiscal, sem DML topo.
    const crit = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_lote_${n} as select ${n} as x;` })
    // crítica SOLO: escrita de nível superior em dado de cliente real (INSERT topo em tabela existente).
    const solo = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `insert into nfe_lote(id) values (${n});` })
    // crítica BATELÁVEL FISCAL: view sobre tabela fiscal (fiscal, mas sem DML topo → batelável).
    const critFiscal = (n: number) => ({ n, labels: ['revisao-eng-chefe'], autorizada: true, migration: true,
      sqlMigration: `create or replace view public.v_nfe_${n} as select * from nfe_lote;` })

    // 1) bateláveis batelam num @pos só (4 < teto padrão 10).
    let x = rodar([crit(1), crit(2), crit(3), crit(4)], false, 5000, {}, {})
    ok([1, 2, 3, 4].every((n) => merges(x.escritas).includes(n)), '1) 4 bateláveis publicam no MESMO lote (um @pos)')

    // 2) teto = 1 (env): volta ao comportamento antigo — só 1 crítica por rodada.
    x = rodar([crit(1), crit(2), crit(3)], false, 5000, { LOTE_MIG_CRIT_MAX: '1' }, {})
    ok(merges(x.escritas).length === 1, '2) LOTE_MIG_CRIT_MAX=1: só 1 crítica publica (comportamento antigo)')

    // 3) SOLO publica SOZINHA e ENCERRA a rodada: [solo, batelável] → só a solo sai.
    x = rodar([solo(1), crit(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '3) SOLO (backfill em dado real) publica sozinha e encerra a rodada (batelável espera)')

    // 4) SOLO não entra num lote já aberto: [batelável, solo] → só a batelável sai nesta rodada.
    x = rodar([crit(1), solo(2)], false, 5000, {}, {})
    ok(merges(x.escritas).includes(1) && !merges(x.escritas).includes(2),
      '4) SOLO não batela num lote já aberto (espera a próxima rodada)')

    // 5) DEMO-PRIMEIRO: @pos VERMELHO não-fiscal NÃO segura as bateláveis (a esteira bisseta/reverte a culpada pós-merge).
    x = rodar([crit(1), crit(2)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/hub-obra.spec.ts'], headPr: 1 })
    ok([1, 2].every((n) => merges(x.escritas).includes(n)),
      '5) DEMO-primeiro: @pos vermelho (spec hub, não-fiscal) NÃO segura as bateláveis (publicam; veredito pós-merge)')

    // 6) EXCEÇÃO: @pos VERMELHO de spec FISCAL segura só a migration fiscal; a não-fiscal segue.
    x = rodar([critFiscal(1), crit(2)], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/fiscal-nfe.spec.ts'], headPr: 1 })
    ok(!merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '6) @pos fiscal vermelho segura a migration FISCAL e deixa a não-fiscal publicar (segura só fiscal)')

    // 7) AUTO-REDISPARO: parou por teto (LOTE_MAX=2) com backlog → workflow_dispatch na própria fila.
    x = rodar([{ n: 1 }, { n: 2 }, { n: 3 }], false, 5000, { LOTE_MAX: '2', FILA_REDISPARO_ESPERA: '0' }, {})
    ok(merges(x.escritas).length === 2 && redisparos(x.escritas).length === 1,
      '7) auto-redisparo: publicou 2 (teto LOTE_MAX=2) e reacendeu a fila (1 workflow_dispatch)')

    // 8) SEM teto atingido: publica tudo e NÃO redispara (sem backlog elegível).
    x = rodar([{ n: 1 }, { n: 2 }], false, 5000, { FILA_REDISPARO_ESPERA: '0' }, {})
    ok(merges(x.escritas).length === 2 && redisparos(x.escritas).length === 0,
      '8) sem teto (lote drenou): NÃO redispara (nada de dispatch à toa)')

    // 9) ANTI-TEMPESTADE: parou por teto mas cota do PAT < 1000 → NÃO redispara (deixa para o schedule */5).
    x = rodar([{ n: 1 }, { n: 2 }, { n: 3 }], false, 500, { LOTE_MAX: '2', COTA_MINIMA: '100', FILA_REDISPARO_ESPERA: '0' }, {})
    ok(merges(x.escritas).length === 2 && redisparos(x.escritas).length === 0,
      '9) auto-redisparo com cota < 1000: NÃO dispara (anti-tempestade; schedule */5 cobre)')
  })
}

// ── Parte 4: catálogo aditivo por chave (erp_ajuda_campo) — CEO 24/11 ──
const insAjuda = (ks: string[]) =>
  `INSERT INTO erp_ajuda_campo (chave, rotulo) VALUES ${ks.map((k) => `('${k}','R')`).join(', ')};`
ok(independentes(insAjuda(['pm.a']), [insAjuda(['pm.b'])]) === 'ok',
  'ajuda: chaves diferentes → batelável (o ganho)')
ok(independentes(insAjuda(['pm.a']), [insAjuda(['pm.a'])]).startsWith('duvida'),
  'ajuda: MESMA chave → dúvida (evita colisão de PK)')
ok(independentes(insAjuda(['pm.a']), [`UPDATE erp_ajuda_campo SET rotulo='x' WHERE chave='pm.a';`]).startsWith('duvida'),
  'ajuda: INSERT × UPDATE no catálogo → dúvida (dependência de linha)')
ok([...analisar(insAjuda(['pm.x.y'])).tocados].includes('ajuda:erp_ajuda_campo:pm.x.y'),
  'analisar extrai a chave como ajuda:<tab>:<chave>')
ok(independentes(`CREATE OR REPLACE FUNCTION fn_y() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;`,
  [`CREATE OR REPLACE FUNCTION fn_y() RETURNS void LANGUAGE sql AS $$ SELECT 2 $$;`]).startsWith('duvida'),
  'regressão: mesma função nas duas → dúvida (comportamento antigo intacto)')

// ── Parte 4b: as DUAS formas idempotentes REAIS da RD-95 ──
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
ok(independentes(insSelectValues(['pm.a']), [insSelectValues(['pm.b'])]) === 'ok',
  'ajuda REAL: INSERT … SELECT FROM (VALUES …) WHERE NOT EXISTS, chaves diferentes → batelável')
ok([...analisar(insConflict(['pm.q'])).tocados].includes('ajuda:erp_ajuda_campo:pm.q'),
  'analisar extrai a chave da forma ON CONFLICT como ajuda:<tab>:<chave>')

// ── Parte 4c: catálogo APPEND-ONLY do blueprint vivo (CEO 05/12) ──
const cob = (rid: string) =>
  `INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)\n` +
  `SELECT v.rid::uuid, v.st, v.ev FROM (VALUES ('${rid}','parcial','rota /x; prova select count(*)=3 no banco vivo'))\n` +
  `AS v(rid, st, ev) WHERE NOT EXISTS (SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid);`
ok(independentes(cob('aaa'), [cob('bbb')]) === 'ok',
  'blueprint: 2 INSERT append-only em cobertura (WHERE NOT EXISTS) → batelável (o ganho)')
ok(independentes(cob('aaa'), [`ALTER TABLE blueprint_tela_cobertura ADD COLUMN novo text;`]).startsWith('duvida'),
  'blueprint: append-only INSERT × ALTER na mesma tabela → dependência (conservador)')
ok([...analisar(cob('aaa')).appendOnly].includes('blueprint_tela_cobertura'),
  'analisar marca a tabela append-only do blueprint em appendOnly')

if (falhas) {
  console.error(`\ncheck-fila-lote-critico: ${falhas} falha(s)`)
  process.exit(1)
}
console.log('\ncheck-fila-lote-critico: OK')
