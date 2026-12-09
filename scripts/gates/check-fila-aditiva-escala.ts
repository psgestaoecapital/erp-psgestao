// Gate — ADITIVO/CRÍTICO COM ESCALA, DEMO-PRIMEIRO NO @pos (CEO 23/10 + CEO 08/12). A fila segura migration assim:
//  - deploy-migrations da main não-verde → segura TODAS as migrations (deploy_travado): não dá para aplicar nada.
//  - @pos-migration VERMELHO → DEMO-PRIMEIRO (CEO 08/12): NÃO segura o lote (a esteira bisseta/reverte a culpada pós-merge).
//    A crítica BATELÁVEL e a ADITIVA seguem; só a migration SOLO (conserto-main / backfill em dado real) espera o @pos, e a
//    ÚNICA trava que fica é: spec VERMELHO de FISCAL/FINANCEIRO segura as próximas fiscais/financeiras até a culpada sair.
// Este teste prova os três níveis contra o `gh` simulado.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── Parte 1: a mecânica está no script ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/deploy_travado=0; critica_na_main=0/.test(sh), 'dois níveis declarados: deploy_travado + critica_na_main')
ok(/\*deploy-migrations\*\)\s*deploy_travado=1/.test(sh), 'deploy-migrations não-verde → deploy_travado (segura todas)')
ok(/\[ "\$critica_na_main" = 1 \] && \[ "\$n_critica_solo" = 1 \]/.test(sh),
  'DEMO-primeiro: o @pos segura só a migration SOLO (n_critica_solo); a batelável e a aditiva seguem')
ok(/mig_via=\$\(\[ "\$n_critica_solo" = 1 \] && echo revisada \|\| echo rapida\)/.test(sh),
  'estado_main: só a SOLO vai pela via revisada (espera o @pos); batelável/aditiva pela rápida (só o deploy)')
ok(/pos_ff_vermelho\(\)/.test(sh) && /area-fiscal-financeiro\.ts/.test(sh),
  'exceção fiscal/financeiro do @pos vermelho (pos_ff_vermelho + area-fiscal-financeiro.ts)')

// ── Parte 2: o comportamento real ──
if (!temFerramentas()) {
  console.log('… cenários pulados: jq ou git ausente neste ambiente (a parte 1 continua valendo)')
} else {
  comFilaSimulada((rodar) => {
    // crítica BATELÁVEL por CONTEÚDO (CREATE OR REPLACE VIEW muda leitura existente), não-fiscal, sem DML em dado real.
    const critica = { n: 1, labels: ['revisao-eng-chefe'], autorizada: true, migration: true, sqlMigration: 'create or replace view public.v_crit as select 1 as x;\n' }
    const aditiva = { n: 2, labels: [] as string[], migration: true, sqlMigration: 'create table public.t_adit (id int);\n' }
    // crítica BATELÁVEL FISCAL: view sobre tabela fiscal (fiscal, mas sem DML topo → batelável).
    const criticaFiscal = { n: 1, labels: ['revisao-eng-chefe'], autorizada: true, migration: true, sqlMigration: 'create or replace view public.v_nfe as select * from nfe_lote;\n' }

    // 1) deploy NÃO-verde (em andamento): NENHUMA migration publica — nem a aditiva (não dá para aplicar nada).
    let x = rodar([critica, aditiva], true, 5000, {}, {})
    ok(merges(x.escritas).length === 0, '1) deploy-migrations não-verde: nenhuma migration publica (nem aditiva) — deploy_travado')

    // 2) deploy VERDE + @pos VERMELHO não-fiscal: a crítica BATELÁVEL E a aditiva publicam (DEMO-primeiro: o @pos não segura).
    x = rodar([critica, aditiva], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/hub-obra.spec.ts'], headPr: 1 })
    ok(merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '2) @pos vermelho não-fiscal (deploy verde): crítica BATELÁVEL E aditiva publicam (veredito pós-merge)')

    // 3) deploy VERDE + @pos VERMELHO FISCAL: a migration fiscal espera; a não-fiscal (aditiva) publica (exceção fiscal/financeiro).
    x = rodar([criticaFiscal, aditiva], false, 5000, {}, { conclusion: 'failure', specs: ['e2e/jornadas/aceitacao/fiscal-nfe.spec.ts'], headPr: 1 })
    ok(!merges(x.escritas).includes(1) && merges(x.escritas).includes(2),
      '3) @pos fiscal vermelho: a migration FISCAL espera, a não-fiscal publica (segura só fiscal/financeiro)')
  })
}

if (falhas) { console.error(`\ncheck-fila-aditiva-escala: ${falhas} falha(s)`); process.exit(1) }
console.log('\nFila — aditivo/crítico com escala, DEMO-primeiro no @pos: ok')
