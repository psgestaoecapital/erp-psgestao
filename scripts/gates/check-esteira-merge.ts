// Gate (CEO 06/10): esteira de merge (regras a–e) e cópia dos catálogos globais para o banco de testes. Sem rede.
//  · aceitação (preview e @pos-migration) com timeout de 40 min; vigia cancela job executando há > 45 min;
//  · fila de merge própria: PAT (merge com GITHUB_TOKEN não dispara o deploy-migrations), squash travado no SHA,
//    update-branch, autorização pelo patch-id, cancelado do @pos-migration re-roda, PR sem migration não espera a main;
//  · catálogos: whitelist sem tabela proibida, passo antes do fn_demo_reset, autorização do CEO citada, travas.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const ler = (p: string) => readFileSync(p, 'utf8')

// (e) timeouts e vigia
for (const f of ['aceitacao-pr.yml', 'aceitacao-pos-migration.yml']) {
  const wf = ler(`.github/workflows/${f}`)
  const job = wf.slice(wf.search(/^  (aceitacao|producao):\s*$/m))
  ok(/^    timeout-minutes: 40\s*$/m.test(job), `${f}: job de aceitação com timeout-minutes: 40`)
}
const vigia = ler('.github/workflows/vigia-runs.yml')
ok(/cron: '\*\/10 \* \* \* \*'/.test(vigia) && /LIMITE_MIN: '45'/.test(vigia), 'vigia: a cada 10 min, limite de 45 min')
ok(/select\(\.status == "in_progress"\)/.test(vigia), 'vigia: só conta job EXECUTANDO (esperar na fila não é preso)')
ok(/aceitacao-pr\.yml/.test(vigia) && /aceitacao-pos-migration\.yml/.test(vigia), 'vigia: cobre as duas aceitações')

// zumbi (Eng. Chefe 08/10): teto de 90 min pela idade do run + timeout explícito no job e no step longo
ok(/LIMITE_RUN_MIN: '90'/.test(vigia) && /Cancelar aceitação em andamento há mais de 90 min/.test(vigia) && /run_started_at/.test(vigia),
  'vigia: run de aceitação em andamento há > 90 min (idade do run) é cancelado com aviso')
ok(/ACEITACOES: aceitacao-pr\.yml aceitacao-pos-migration\.yml aceitacao-main\.yml/.test(vigia), 'vigia: zumbi cobre aceitação do preview, pós-migration e da main')
// CEO 08/12 (bancos de teste desligados): aceitacao-main.yml e montar-banco-testes.yml saíram do VIGIADOS (religáveis).
ok(/VIGIADOS:[^\n]*aceitacao-pr\.yml/.test(vigia) && !/VIGIADOS:[^\n]*(aceitacao-main|montar-banco-testes)\.yml/.test(vigia), 'vigia: job executando há > 45 min vale para a aceitação de PR; aceitação da main e montar fora (banco de testes desligado)')
for (const [f, step] of [['aceitacao-pr.yml', 'Jornadas de aceitação contra o preview'], ['aceitacao-pos-migration.yml', 'Aceitação @pos-migration contra produção'], ['aceitacao-main.yml', 'Suíte de aceitação contra a main']]) {
  const wf = ler(`.github/workflows/${f}`)
  const i = wf.indexOf(`- name: ${step}`)
  ok(i > 0 && /^\s+timeout-minutes: \d+\s*$/m.test(wf.slice(i, i + 200)), `${f}: step longo "${step}" com timeout-minutes próprio`)
}
ok(/^    timeout-minutes: 75\s*$/m.test(ler('.github/workflows/aceitacao-main.yml')), 'aceitacao-main.yml: job com timeout-minutes explícito (75)')
ok(/LIMITE_MAIN_MIN: '70'/.test(vigia) && /\[ "\$wf" = "aceitacao-main\.yml" \] && limite=\$LIMITE_MAIN_MIN/.test(vigia), 'vigia: aceitacao-main tem teto próprio de 70 min (< job 75 < zumbi 90); as demais seguem em 45')

// (a)–(d) fila de merge
const fila = ler('.github/workflows/fila-merge.yml')
const sh = ler('scripts/merge/fila-merge.sh')
ok(/GH_TOKEN: \$\{\{ secrets\.FILA_MERGE_TOKEN \}\}/.test(fila) && !/GH_TOKEN: \$\{\{ github\.token \}\}/.test(fila),
  'fila: merge com PAT (FILA_MERGE_TOKEN), nunca com o GITHUB_TOKEN')
// CEO 10/10: a fila ganhou um tick periódico (rede de segurança) ALÉM dos eventos — event-driven fica quieto entre
// eventos e o backlog parava. Mantém todos os gatilhos de evento e adiciona um cron por minutos que varre o backlog.
// A CADÊNCIA EXATA é decisão do CEO e muda (15 min no CEO 10/10 → 5 min no CEO 05/12 "P0 cadência"): o gate exige que
// EXISTA um tick periódico por minutos (*/N), sem fixar N, para não ficar stale e derrubar a main a cada ajuste de ritmo.
// FRENTE C (09/12): o pull_request_target saiu (o GitHub o bloqueia por padrão em repo público desde 02/12/2026 — 100%
// startup_failure); o evento "PR ficou pronta" passou a vir do build-pr verde (workflow_run). Gate: check-fila-se-reacorda.
ok(/cron: '\*\/\d+ \* \* \* \*'/.test(fila) && /workflow_run:/.test(fila) && /'Build da PR \(compilação\)'/.test(fila) && /workflow_dispatch:/.test(fila)
  && /issue_comment:/.test(fila) && /push:\s*\n\s*branches: \[main\]/.test(fila),
  'fila: tick periódico (cron por minutos) + gatilhos de evento (comentário, push na main, deploy/@pos, build-pr verde, dispatch)')
ok(/group: fila-merge/.test(fila) && /cancel-in-progress: false/.test(fila), 'fila: uma rodada por vez')
ok(/ref: main/.test(fila), 'fila: roda o código da main (o da PR nunca é executado)')
ok(/merge_method=squash -f sha="\$sha"/.test(sh), 'fila: merge squash travado no SHA conferido')
ok(/update-branch" -f expected_head_sha/.test(sh), 'fila: atualiza com a main (merge, sem reescrever histórico)')
ok(/patch_id_estavel/.test(sh) && /git patch-id --stable/.test(readFileSync("scripts/merge/patch-id-lib.sh", "utf8")) && /revisao-eng-chefe/.test(sh), '(c) PR sensível: autorização pelo patch-id do conteúdo')
ok(/aceitacao-pos-migration\.yml\/runs\?branch=main&status=success/.test(sh) && /rerodar "\$id"/.test(sh),
  '(a) @pos-migration cancelado: libera se a última migration já teve verde, senão re-roda')
ok(/if \[ "\$com_migration" = 1 \](?: && \[ "\$corrige_deploy" = 0 \])?(?: && \[ "\$lote_mig_n" = 0 \])?; then[\s\S]*?m=\$\(estado_main( "\$(?:mig_)?via")?\)/.test(sh), '(b) só PR com migration espera a main (salvo o conserto do deploy vermelho)')

// re-run pelo próprio GitHub (Eng. Chefe 07/10): a rede das sessões do Code não consegue POST /rerun
ok(/Re-rodar aceitação cancelada/.test(vigia) && /FILA_MERGE_TOKEN/.test(vigia) && /\$tent" -gt 2/.test(vigia), 'vigia: re-roda aceitação cancelada com PAT, no máximo 2 vezes por SHA')
ok(/head\.sha == /.test(vigia), 'vigia: só re-roda SHA ainda vigente (head de PR aberta ou main)')
const cmd = ler('.github/workflows/comando-pr.yml')
ok(/startsWith\(github\.event\.comment\.body, '\/re-rodar'\)/.test(cmd), 'comando-pr: comentário que começa com /re-rodar (rodapé de atribuição não impede)')
ok(!/responder "\/re-rodar/.test(cmd), 'comando-pr: respostas do workflow não começam com /re-rodar (laço infinito 13/10)')
ok(/admin\|maintain\|write/.test(cmd) && /collaborators\/\$AUTOR\/permission/.test(cmd), 'comando-pr: exige permissão write do autor')
ok(!/actions\/checkout/.test(cmd) && !/\$\{\{ github\.event\.comment\.body \}\}/.test(cmd.replace(/if: >-[\s\S]*?runs-on/, '')), 'comando-pr: sem checkout e sem interpolar o comentário no shell')

// banco de testes: catálogos globais
const mbt = ler('.github/workflows/montar-banco-testes.yml')
ok(/Autorizado pelo CEO em 06\/10\/2026 17:38/.test(mbt.slice(0, 600)), 'montar-banco-testes: autorização do CEO citada no topo')
const iCat = mbt.indexOf('scripts/banco-testes/catalogos.sh'), iReset = mbt.indexOf('fn_demo_reset(')
ok(iCat > 0 && iReset > iCat, 'montar-banco-testes: cópia dos catálogos ANTES do fn_demo_reset')
ok(mbt.indexOf('Trava de segurança') < iCat, 'montar-banco-testes: a trava contra a produção vem antes da cópia')
const cat = ler('scripts/banco-testes/catalogos.sh')
ok(/\*"\$PROD_REF"\*\) erro "TEST_DATABASE_URL aponta para a PRODUÇÃO/.test(cat), 'catalogos.sh: recusa a produção como destino')
ok(/ACEITACAO_VAGA:-0\}" = 0/.test(cat) && /\*pooler\.supabase\.com\*\) ;;/.test(cat) && /\*"\$TEST_REF"\*\) ;;/.test(cat), 'catalogos.sh: vaga 0 exige o banco de testes conhecido; vaga > 0 aceita Session pooler (nunca a produção)')
ok(/\\copy \(SELECT \$cols FROM public\.\$t\) TO/.test(cat) && /AUDITORIA=/.test(cat), 'catalogos.sh: \copy (SELECT colunas sem auditoria) de cada tabela')
const tabelas = ler('scripts/banco-testes/catalogos.txt').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
ok(tabelas.includes('plan_catalog'), 'whitelist: plan_catalog (o fn_demo_reset precisa do v15_revenda)')
const proibida = /(^auth|^storage|^vault|^cron|^_|(^|_)logs?(_|$)|mensagem|contexto|handoff|bkp|backup|history|historico|sessao|usuario|users?(_|$)|^companies$|^organizations$|fiscal_ibpt_aliquota)/
for (const t of tabelas) ok(/^[a-z_][a-z0-9_]*$/.test(t) && !proibida.test(t), `whitelist: ${t} permitida`)

if (falhas) { console.error(`\ncheck-esteira-merge: ${falhas} falha(s)`); process.exit(1) }
console.log('\nEsteira de merge e catálogos do banco de testes: ok')
