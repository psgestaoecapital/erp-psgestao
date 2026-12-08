// Gate (Eng. Chefe 30/11, incidente 10:01 · tarefa 00e item 2) — a FILA barra/renumera versão de migration que colide
// com um ARQUIVO da main, mesmo quando o git/trees da main veio stale.
//
// Incidente: #6775 e #6801 entraram na main às 10:00 e 10:01 com a MESMA versão 20261202060045, já usada pelo arquivo
// pm_pauta_ajuda_pecas_finais (aplicada). O deploy-migrations ficou vermelho e a fila de migration parou. Causa: a fila
// só renumerava migration com versão <= ult_main; quando o git/trees da main vem stale, ult_main fica ABAIXO da versão
// colidida e o critério escapa. Conserto: detectar_renumeracao() também dobra a COLISÃO EXATA (versão já presente num
// arquivo da main) no conjunto que vai para renumerar_migrations — fecha o buraco sem afrouxar a régua.
//
// Este gate extrai a função PURA detectar_renumeracao do fila-merge.sh e a roda em bash de verdade, reproduzindo o
// incidente e os casos de borda.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')

// A função existe e é chamada pelo laço de merge com o conjunto de versões da main.
const m = sh.match(/detectar_renumeracao\(\)\s*\{[\s\S]*?\n\}/)
ok(!!m, 'detectar_renumeracao() encontrada no fila-merge.sh')
ok(/main_versoes=\$\(jq -r '\.tree\[\]\.path/.test(sh), 'o laço deriva main_versoes da árvore da main (uma leitura)')
ok(/baixas=\$\(detectar_renumeracao "\$ult_main" "\$main_versoes"/.test(sh), 'o laço usa detectar_renumeracao("ult_main","main_versoes")')

const temBash = spawnSync('sh', ['-c', 'command -v bash']).status === 0 && spawnSync('sh', ['-c', 'command -v jq']).status === 0
if (!temBash) {
  console.log('ℹ️  sem bash/jq: execução pulada — a fiação acima cobre a presença do conserto.')
} else {
  const corpo = m ? m[0] : ''
  const run = (ult: string, mains: string, prFiles: unknown): string => {
    const r = spawnSync('bash', ['-c', `${corpo}\ndetectar_renumeracao "$1" "$2"`, '_', ult, mains], {
      input: JSON.stringify(prFiles), encoding: 'utf8',
    })
    return r.stdout.trim()
  }
  const linhas = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).sort()

  const mainsBase = ['20261201140045', '20261202060045', '20261202000000'].join('\n')

  // (1) INCIDENTE: PR adiciona 20261202060045 (colide com arquivo da main) e o git/trees veio STALE → ult_main abaixo.
  //     Sem o conserto (só <= ult_main) a colisão escaparia; com ele, é pega.
  const inc = run('20261202000000', mainsBase, [
    { status: 'added', filename: 'supabase/migrations/20261202060045_pm_x.sql' },
    { status: 'added', filename: 'supabase/migrations/20261203120000_pm_y.sql' },
    { status: 'modified', filename: 'src/app.tsx' },
  ])
  ok(JSON.stringify(linhas(inc)) === JSON.stringify(['20261202060045_pm_x.sql']),
    'incidente: colisão EXATA com arquivo da main é renumerada mesmo com ult_main stale; versão acima e única NÃO é tocada')

  // (2) régua de sempre: versão <= ult_main continua caindo na renumeração.
  const abaixo = run('20261202060045', mainsBase, [
    { status: 'added', filename: 'supabase/migrations/20261202000000_pm_a.sql' },
  ])
  ok(JSON.stringify(linhas(abaixo)) === JSON.stringify(['20261202000000_pm_a.sql']),
    'régua de sempre: versão <= ult_main é renumerada')

  // (3) versão única acima da main NÃO é tocada (não trava migration legítima).
  const limpo = run('20261202060045', mainsBase, [
    { status: 'added', filename: 'supabase/migrations/20261205120000_pm_novo.sql' },
  ])
  ok(limpo === '', 'versão única acima da última da main NÃO é renumerada (não afrouxa nem trava à toa)')

  // (4) arquivo não-migration e migration só modificada são ignorados.
  const outros = run('20261202060045', mainsBase, [
    { status: 'modified', filename: 'supabase/migrations/20261202060045_pm_pauta.sql' },
    { status: 'added', filename: 'src/components/x.tsx' },
  ])
  ok(outros === '', 'só migration ADICIONADA conta (modified e não-migration são ignorados)')
}

if (falhas) { console.error(`\n✗ check:fila-colisao-main — ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check:fila-colisao-main — a fila renumera colisão exata com arquivo da main (incidente 30/11 10:01 coberto)')
