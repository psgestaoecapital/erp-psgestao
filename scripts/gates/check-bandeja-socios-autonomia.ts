// Gate · Bandeja dos sócios — AUTONOMIA (P0 · CEO 30/11/2026): "OK de qualquer sócio publica, sem depender do CEO nem
// de Code". Prova os 7 cenários do CEO:
//   1) PR sensível SEM parecer do revisor aparece na bandeja (não depende do parecer).
//   2) OK de sócio com patch-id ATUAL → a fila publica, sem MERGE AUTORIZADO.
//   3) OK de sócio do PRÓPRIO autor publica (fn_pr_bandeja_aprovar não tem trava de autor — a migration não a toca).
//   4) OK de sócio e depois o código muda → não publica e a PR volta para a bandeja.
//   5) última decisão = recusada → não vale (fn_pr_aprovacao_valida exclui quem tem recusa mais recente).
//   6) PR com nao-publicar + OK válido → publica (o OK libera).
//   7) sensível sem OK e sem MERGE AUTORIZADO → não publica (regressão).
// Parte 1: estrutura + itemDaBandeja (sem rede). Parte 2 (com jq+git): roda a fila de verdade contra o gh/curl simulados.
import { readFileSync, readdirSync } from 'node:fs'
import { itemDaBandeja } from '../dev/bandeja-socios.mjs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const sh = readFileSync(SCRIPT_FILA, 'utf8')
const js = readFileSync('scripts/dev/bandeja-socios.mjs', 'utf8')
const wfFila = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
const wfBandeja = readFileSync('.github/workflows/bandeja-socios.yml', 'utf8')
const migArq = readdirSync('supabase/migrations').filter((f) => /_pr_aprovacao_socio_valida\.sql$/.test(f))
ok(migArq.length === 1, 'migration fn_pr_aprovacao_valida presente (1 arquivo)')
const mig = migArq.length ? readFileSync(`supabase/migrations/${migArq[0]}`, 'utf8') : ''

// ── Estrutura: migration ──
ok(/CREATE OR REPLACE FUNCTION public\.fn_pr_aprovacao_valida\(p_pr integer\)/.test(mig), 'migration cria fn_pr_aprovacao_valida')
ok(/REVOKE ALL ON FUNCTION public\.fn_pr_aprovacao_valida\(integer\) FROM PUBLIC, anon, authenticated/.test(mig)
  && /GRANT EXECUTE ON FUNCTION public\.fn_pr_aprovacao_valida\(integer\) TO service_role/.test(mig), 'função só pelo canal de serviço')
ok(/decisao = 'aprovada'/.test(mig) && /a\.patch_id IS NOT NULL/.test(mig)
  && /NOT EXISTS[\s\S]*?decisao = 'recusada'[\s\S]*?r\.aprovado_em > a\.aprovado_em/.test(mig),
  '5) última decisão recusada invalida a aprovação (patch_id não nulo, recusa mais recente exclui)')
ok(!/(CREATE|ALTER|DROP)[^\n]*\bfn_pr_bandeja_aprovar\b/i.test(mig), '3) não REDEFINE fn_pr_bandeja_aprovar (aprovar a própria PR segue permitido)')

// ── Estrutura: fila ──
ok(/^autorizacao_socio\(\) \{/m.test(sh) && /rpc\/fn_pr_aprovacao_valida/.test(sh), 'fila consulta fn_pr_aprovacao_valida')
ok(/a fonte da verdade é o BANCO/i.test(sh), 'fila: a fonte da verdade é o banco (não só o comentário)')
ok(/if socio=\$\(autorizacao_socio "\$n" "\$pid" "\$pid_cru"\)/.test(sh), 'autorizacao() cai no OK de sócio quando falta MERGE AUTORIZADO válido')
ok(/if socio_npub=\$\(tem_ok_socio "\$n"\)/.test(sh) && /o OK libera/.test(sh), '6) nao-publicar: OK de sócio para o conteúdo atual libera')

// ── Estrutura: gatilho + workflow da bandeja ──
ok(/OK DE SÓCIO/.test(wfFila), 'fila-merge.yml acorda também com "OK DE SÓCIO"')
ok(/fetch-depth: 0/.test(wfBandeja) && !/sparse-checkout/.test(wfBandeja), 'bandeja-socios.yml faz checkout completo da main (para o patch-id)')

// ── Estrutura: espelho/entrega ──
ok(/OK DE SÓCIO #\$\{d\.pr\} — \$\{d\.por\}\$\{d\.patch_id \?/.test(js), 'entrega: primeira linha "OK DE SÓCIO #N — <nome> · patch-id"')
ok(/A fila publica quando os testes estiverem verdes/.test(js), 'entrega: texto de autonomia (não "o revisor publica")')
ok(/labels\/nao-publicar.*method: 'DELETE'/.test(js), 'entrega: aprovada tira a label nao-publicar (o OK libera)')
ok(!/labels\.includes\('ceo-aprovado'\)/.test(js), 'espelho: ceo-aprovado não tira mais a PR da bandeja por si só')

// ── itemDaBandeja (cenários 1 e 4-bandeja) ──
const base = { number: 9, title: 't', labels: [{ name: 'revisao-eng-chefe' }], body: 'Code: rodrigo-code', draft: false }
const PID = 'a'.repeat(40), VELHO = 'f'.repeat(40)
ok(itemDaBandeja(base, [], { patchIdAtual: PID }) !== null, '1) sensível sem parecer do revisor entra na bandeja')
ok(itemDaBandeja(base, [], { patchIdAtual: PID, aprovacoesSocio: [{ patch_id: PID }] }) === null, 'OK de sócio para o conteúdo atual → fora da bandeja')
ok(itemDaBandeja({ ...base, labels: [...base.labels, { name: 'ceo-aprovado' }] }, [], { patchIdAtual: PID, aprovacoesSocio: [{ patch_id: VELHO }] }) !== null,
  '4) OK de patch-id antigo volta para a bandeja (mesmo com ceo-aprovado)')
ok(!!itemDaBandeja({ ...base, labels: [...base.labels, { name: 'nao-publicar' }] }, [], { patchIdAtual: PID })?.motivo?.includes('aprovar libera'),
  'nao-publicar na bandeja indica que aprovar libera')

// ── Parte 2: fila de verdade (cenários 2, 4-fila, 6, 7) ──
if (!temFerramentas()) {
  console.log('… cenários da fila pulados: jq ou git ausente neste ambiente (a Parte 1 continua valendo)')
} else {
  const SB = { SUPABASE_URL: 'http://sim.local', SUPABASE_SERVICE_ROLE_KEY: 'k' }
  comFilaSimulada((rodar) => {
    // 2) revisada + OK de sócio p/ patch-id atual → PUBLICA (sem MERGE AUTORIZADO)
    let x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], okSocio: 'atual' }], false, 5000, SB)
    ok(merges(x.escritas).join() === '1', '2) OK de sócio (patch-id atual) → a fila publica, sem MERGE AUTORIZADO do revisor')
    ok(/autorizada por OK de sócio/.test(x.log), '2) a fila registra que publicou por OK de sócio')
    // 4) revisada + OK de sócio de patch-id ANTIGO → NÃO publica
    x = rodar([{ n: 1, labels: ['revisao-eng-chefe'], okSocio: 'antigo' }], false, 5000, SB)
    ok(merges(x.escritas).length === 0, '4) OK de sócio de patch-id antigo não publica')
    // 6) nao-publicar + OK de sócio atual → PUBLICA (o OK libera)
    x = rodar([{ n: 1, labels: ['revisao-eng-chefe', 'nao-publicar'], okSocio: 'atual' }], false, 5000, SB)
    ok(merges(x.escritas).join() === '1', '6) nao-publicar + OK de sócio atual → publica (o OK libera)')
    // 7) sensível sem OK e sem MERGE AUTORIZADO → NÃO publica
    x = rodar([{ n: 1, labels: ['revisao-eng-chefe'] }], false, 5000, SB)
    ok(merges(x.escritas).length === 0, '7) sensível sem OK e sem MERGE AUTORIZADO não publica (regressão)')
  })
}

if (falhas) { console.error(`\n${falhas} falha(s) — bandeja dos sócios (autonomia)`); process.exit(1) }
console.log('\nBandeja dos sócios (autonomia) ok')
