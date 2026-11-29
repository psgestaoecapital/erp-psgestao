// Gate (CEO 29/11, consertos #6577/#6595) — VERSÃO DE MIGRATION NUNCA NO FUTURO ALÉM DE now+2d.
//
// Duas PRs do dia (#6577, #6595) entraram com versão de migration no FUTURO (> now+2d): o deploy-migrations da main
// ficou vermelho (o db push deixa toda migration normal depois dela MENOR que a última aplicada) e congelou a fila.
// O padrão se repete porque os Codes escolhem a versão pela "faixa do agente" em datas futuras. Três travas, provadas
// aqui de ponta a ponta:
//
//   (1) check:migrations (Régua) REPROVA versão > now+2d OU <= última do ledger, com a mensagem "renomeie para
//       <sugestão válida>" — sugestão calculada por sugestaoVersao (> piso e <= teto, na faixa do agente).
//   (2) proxima_versao (renumeração da fila) tem TETO now+2d: se o piso já está perto/acima do teto, devolve vazio
//       (status 1) e renumerar_migrations RECUSA com aviso, em vez de gerar versão inválida.
//   (3) corrige_deploy_vermelho aceita migration RENOMEADA PURA (status renamed, 0 linhas) cujo nome ORIGINAL
//       (previous_filename) faz parte do streak vermelho — é o conserto-main que renomeia a versão quebrada.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { foraDeOrdem, sugestaoVersao } from '../check-migration-versions.ts'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')

// ── (1) sugestão válida nas mensagens do check:migrations ────────────────────────────────────────────────────────
const agora = new Date('2026-11-29T21:00:00Z')
const tetoV = new Date(agora.getTime() + 2 * 86400_000).toISOString().replace(/\D/g, '').slice(0, 14)

// Regra 3 (abaixo do ledger): a mensagem traz "renomeie para <versão válida>" e a versão é > ledger e <= teto.
const msgs = foraDeOrdem(
  [{ arquivo: '20261104002141_x.sql', version: '20261104002141', name: 'x' }],
  [{ version: '20261201140045', name: 'y' }],
  agora,
)
ok(msgs.length === 1, 'foraDeOrdem acusa a migration abaixo da última da main')
const sug3 = (msgs[0].match(/renomeie para (\d{14})/) || [])[1]
ok(!!sug3, 'mensagem da Regra 3 diz "renomeie para <versão>"')
ok(!!sug3 && sug3 > '20261201140045' && sug3 <= tetoV, 'a sugestão da Regra 3 é > última do ledger e <= now+2d (válida)')

// sugestaoVersao direto: válida na faixa do agente; null quando o piso já passa do teto (perto demais do limite).
const s = sugestaoVersao('20261201140045', '30', agora)
ok(!!s && /^\d{14}$/.test(s) && s > '20261201140045' && s <= tetoV && s.slice(12) === '30', 'sugestaoVersao: > piso, <= teto, na faixa de segundos do agente')
ok(sugestaoVersao('20261205120000', '30', agora) === null, 'sugestaoVersao: piso ALÉM do teto now+2d → null (não há versão válida; recuse e avise)')

// ── (2) proxima_versao: TETO now+2d (roda a função REAL do script) ──────────────────────────────────────────────
const temBash = spawnSync('sh', ['-c', 'command -v bash']).status === 0
if (!temBash) {
  console.log('ℹ️  sem bash: parte do comportamento de proxima_versao pulada — a fiação abaixo cobre a recusa.')
} else {
  const m = sh.match(/proxima_versao\(\)\s*\{[\s\S]*?\n\}/)
  ok(!!m, 'proxima_versao() encontrada no script')
  const corpo = m ? m[0] : ''
  const prox = (piso: string, ss: string) =>
    spawnSync('bash', ['-c', `${corpo}\nproxima_versao "$1" "$2"`, '_', piso, ss], { encoding: 'utf8' })

  // piso no passado: devolve versão válida (status 0), ~agora, na faixa.
  const antigo = prox('20261008150005', '20')
  ok(antigo.status === 0 && /^\d{14}$/.test(antigo.stdout.trim()) && antigo.stdout.trim().slice(12) === '20',
    'proxima_versao com piso no passado: versão válida de 14 díg. (status 0)')

  // piso MUITO no futuro (> now+2d): NÃO gera versão — status 1 e saída vazia (o fix que evita o #6577/#6595).
  const futuro = prox('20271231235955', '55')
  ok(futuro.status === 1 && futuro.stdout.trim() === '',
    'proxima_versao com piso além de now+2d: status 1 e vazio (recusa em vez de gerar versão no futuro)')

  // o teto usa a mesma régua do check:migrations (now+2d).
  ok(/limite=\$\(date -u -d '\+2 days' \+%Y%m%d%H%M%S\)/.test(corpo) && /\[ "\$cand" -gt "\$limite" \] && return 1/.test(corpo),
    'proxima_versao calcula o teto now+2d e devolve 1 quando a versão passa do teto')
}

// renumerar_migrations RECUSA (return 1 com log) quando proxima_versao falha — não segue com versão vazia.
const iRenum = sh.indexOf('renumerar_migrations()')
const renum = sh.slice(iRenum, sh.indexOf('\n}\n', iRenum))
ok(/novo=\$\(proxima_versao "\$piso" "\$\{v:12:2\}"\) \|\| \{[^}]*return 1/.test(renum.replace(/\n/g, ' ')),
  'renumerar_migrations recusa (return 1) quando proxima_versao não cabe no teto')

// ── (3) corrige_deploy_vermelho aceita RENAME PURO ──────────────────────────────────────────────────────────────
const iCor = sh.indexOf('corrige_deploy_vermelho()')
const cor = sh.slice(iCor, sh.indexOf('\n}\n', iCor))
ok(/previous_filename/.test(cor), 'corrige_deploy_vermelho lê previous_filename (o nome original do rename)')
ok(/renamed\)\s*\[ "\$\{changes:-0\}" = 0 \]/.test(cor), 'corrige_deploy_vermelho aceita status renamed só com 0 linhas alteradas (rename puro)')
ok(/if \[ "\$status" = renamed \]; then alvo=\$prev; else alvo=\$filename; fi/.test(cor),
  'rename puro é cruzado com o streak vermelho pelo nome ORIGINAL (previous_filename); modificada pelo nome atual')
ok(/\*\)\s*echo 0; return/.test(cor), 'add/delete (ou rename com mudança) não entram pela via rápida do conserto do deploy')

if (falhas) { console.error(`\n🔴 check-fila-versao-teto — ${falhas} falha(s).`); process.exit(1) }
console.log('✅ check-fila-versao-teto — teto now+2d na renumeração, sugestão válida no check:migrations e rename puro no conserto do deploy.')
