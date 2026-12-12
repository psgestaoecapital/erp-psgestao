// Gate (conserto-esteira 12/12, RD-109, incidente #8970) — DEADLOCK do @pos-migration VERMELHO.
//
// Incidente: a #8934 criou public.blueprint_tela_requisito_bkp_rd100_1214 (CREATE TABLE ... AS) sem RLS, legível por
// anon → fn_seguranca_rls_auditar().ok=false → o spec PROTEGIDO seguranca-search-path-prb.spec.ts derrubou o @pos-migration
// da main. O conserto #8970 (conserto-main, ENABLE ROW LEVEL SECURITY + REVOKE) tem migration CRÍTICA e era segurado por
// `critica_na_main` ("espera o @pos da crítica anterior") — mas o @pos só volta ao verde COM ele, que só publicava com o
// @pos verde: deadlock. É o mesmo padrão que o corrige_deploy_vermelho já resolve para o DEPLOY vermelho; faltava o espelho
// para o @pos vermelho.
//
// Conserto: corrige_pos_vermelho() — conserto-main + deploy-migrations VERDE + @pos-migration mais recente CONCLUÍDO da main
// == failure → a PR NÃO é segurada pelo @pos (publica para destravar). A régua de versão continua valendo (não é bypassada)
// e o conserto segue SOLO (1 por @pos). Este gate prova a fiação nos 3 pontos de espera e, com bash/jq, a função pura.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')

// 1) A função pura existe.
const m = sh.match(/corrige_pos_vermelho\(\)\s*\{[\s\S]*?\n\}/)
ok(!!m, 'corrige_pos_vermelho() encontrada no fila-merge.sh')
// exige a etiqueta conserto-main, deploy VERDE e @pos mais recente concluído failure
if (m) {
  const corpo = m[0]
  ok(/index\("conserto-main"\)/.test(corpo), 'corrige_pos_vermelho exige a etiqueta conserto-main')
  ok(/deploy-migrations\.yml\/runs/.test(corpo) && /"\$conc" = success/.test(corpo), 'corrige_pos_vermelho exige deploy-migrations VERDE')
  ok(/aceitacao-pos-migration\.yml\/runs/.test(corpo) && /status=="completed"/.test(corpo) && /"\$conc" = failure/.test(corpo),
    'corrige_pos_vermelho só dispara com o @pos mais recente CONCLUÍDO == failure')
}

// 2) Fiação: computado uma vez (só quando NÃO é conserto do deploy) e logado.
ok(/corrige_pos=\$\(corrige_pos_vermelho "\$n" "\$pj"\)/.test(sh), 'corrige_pos é computado no laço de merge')
ok(/\[ "\$com_migration" = 1 \] && \[ "\$corrige_deploy" = 0 \] && corrige_pos=\$\(corrige_pos_vermelho/.test(sh),
  'corrige_pos só é computado quando não é conserto do deploy (corrige_deploy = 0)')

// 3) Os TRÊS pontos que seguram migration crítica pelo @pos passam a isentar o conserto do @pos vermelho.
ok(/\[ "\$critica_na_main" = 1 \] && \[ "\$n_critica" = 1 \] && \[ "\$corrige_pos" = 0 \]/.test(sh),
  'a espera "@pos da crítica anterior" isenta corrige_pos')
const guardas = (sh.match(/\[ "\$com_migration" = 1 \] && \[ "\$corrige_deploy" = 0 \] && \[ "\$corrige_pos" = 0 \] && \[ "\$lote_mig_n" = 0 \]/g) || []).length
ok(guardas === 2, `os 2 blocos de espera da main (atrás-da-main + bloco b) isentam corrige_pos (achei ${guardas})`)

// 4) A RÉGUA DE VERSÃO NÃO é bypassada por corrige_pos (migration do conserto ainda precisa de versão acima da main).
//    O guard da régua é só com_migration + corrige_deploy = 0, SEM corrige_pos.
ok(/if \[ "\$com_migration" = 1 \] && \[ "\$corrige_deploy" = 0 \]; then\n\s*# Régua de versão NA HORA do merge/.test(sh)
  || /if \[ "\$com_migration" = 1 \] && \[ "\$corrige_deploy" = 0 \]; then[\s\S]{0,400}detectar_renumeracao/.test(sh),
  'a régua de versão roda para o conserto do @pos (não é bypassada por corrige_pos)')

// 5) Execução da função pura com api_rodada stubada (sem rede), se houver bash + jq.
const temBash = spawnSync('sh', ['-c', 'command -v bash']).status === 0 && spawnSync('sh', ['-c', 'command -v jq']).status === 0
if (!temBash || !m) {
  console.log('ℹ️  sem bash/jq (ou função não encontrada): execução pulada — a fiação acima cobre a presença do conserto.')
} else {
  const corpo = m[0]
  const consertoPj = JSON.stringify({ labels: [{ name: 'conserto-main' }, { name: 'revisao-eng-chefe' }] })
  const comumPj = JSON.stringify({ labels: [{ name: 'revisao-eng-chefe' }] })
  // run helper: DEPLOY_RET = "status conclusion" do deploy; POS_RUNS = JSON {workflow_runs:[...]} (passa pelo jq REAL,
  // do mais recente para o mais antigo). O stub de api_rodada roteia por URL e aplica o --jq que a função passar.
  const posRuns = (concls: Array<string | null>): string =>
    JSON.stringify({ workflow_runs: concls.map((c) => ({ status: c === 'pending' ? 'in_progress' : 'completed', conclusion: c === 'pending' ? null : c })) })
  const run = (pj: string, deployRet: string, posJson: string): string => {
    const stub = `
REPO=x
api_rodada() {
  local url="$1"; shift
  local jqexpr=""
  while [ $# -gt 0 ]; do if [ "$1" = --jq ]; then jqexpr="$2"; shift 2; continue; fi; shift; done
  case "$url" in
    *deploy-migrations*) printf '%s' "$DEPLOY_RET" ;;
    *aceitacao-pos-migration*) printf '%s' "$POS_RUNS" | jq -r "$jqexpr" ;;
  esac
}
${corpo}
corrige_pos_vermelho "$1" "$2"
`
    const r = spawnSync('bash', ['-c', stub, '_', '8970', pj], {
      env: { ...process.env, DEPLOY_RET: deployRet, POS_RUNS: posJson },
      encoding: 'utf8',
    })
    return (r.stdout || '').trim()
  }
  // conserto-main + deploy verde + @pos vermelho (mais recente terminal = failure) → 1 (destrava o deadlock — caso #8970)
  ok(run(consertoPj, 'completed success', posRuns(['failure'])) === '1', 'conserto-main + deploy verde + @pos VERMELHO → 1 (destrava)')
  // conserto-main + deploy verde + @pos verde → 0 (não precisa)
  ok(run(consertoPj, 'completed success', posRuns(['success'])) === '0', 'conserto-main + deploy verde + @pos VERDE → 0')
  // *** O BUG DO INCIDENTE 12/12 19:15Z: mais recente(s) CANCELADO(S), veredito terminal anterior = failure → 1 (destrava).
  // A rajada de merges cancela os @pos por concorrência; o failure real fica soterrado sob cancelados. Antes isso dava 0.
  ok(run(consertoPj, 'completed success', posRuns(['cancelled', 'cancelled', 'failure'])) === '1',
    'conserto-main + @pos: cancelado(s) recente(s) + failure anterior → 1 (pula o cancelado, acha o failure — fix do deadlock)')
  // mais recente cancelado, veredito terminal anterior = success → 0 (o @pos de verdade está verde)
  ok(run(consertoPj, 'completed success', posRuns(['cancelled', 'success', 'failure'])) === '0',
    'conserto-main + @pos: cancelado recente + success anterior → 0 (o @pos verdadeiro está VERDE)')
  // conserto-main + @pos só cancelados/pending (sem veredito terminal) → 0 (ainda vai decidir)
  ok(run(consertoPj, 'completed success', posRuns(['pending', 'cancelled', 'cancelled'])) === '0',
    'conserto-main + @pos só pending/cancelado (sem veredito terminal) → 0')
  // conserto-main + @pos sem run nenhum → 0
  ok(run(consertoPj, 'completed success', posRuns([])) === '0', 'conserto-main + @pos sem run → 0')
  // conserto-main + deploy VERMELHO → 0 (caso do corrige_deploy_vermelho, não deste)
  ok(run(consertoPj, 'completed failure', posRuns(['failure'])) === '0', 'conserto-main + deploy VERMELHO → 0 (é do corrige_deploy)')
  // conserto-main + deploy em andamento → 0
  ok(run(consertoPj, 'in_progress ', posRuns(['failure'])) === '0', 'conserto-main + deploy em andamento → 0')
  // NÃO conserto-main + deploy verde + @pos vermelho → 0 (crítica comum continua esperando)
  ok(run(comumPj, 'completed success', posRuns(['failure'])) === '0', 'crítica comum (sem conserto-main) + @pos vermelho → 0 (continua esperando)')
}

if (falhas) { console.error(`\n${falhas} falha(s) no gate check-fila-conserto-pos-vermelho`); process.exit(1) }
console.log('\n✅ check-fila-conserto-pos-vermelho OK')
