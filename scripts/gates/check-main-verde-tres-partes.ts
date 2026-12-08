// Gate (Eng. Chefe 08/12) · painel "Main verde" que mentia: a main só é VERDE com deploy-migrations + gates (push na
// main) + @pos verdes no MESMO commit. Prova a regra pura (src/lib/dev/mainVerde.ts), confere que a função do banco
// (fn_dev_main_teste_set) tem as mesmas cláusulas e que os três workflows informam a sua parte. Sem rede.
import { readdirSync, readFileSync } from 'node:fs'
import { combinarMain, informarParte, parteDoMotivo, rotuloParte, type EstadoMain, type Partes } from '../../src/lib/dev/mainVerde'
import { alertasTv, type Topo } from '../../src/lib/dev/centralTv'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const VERDE: EstadoMain = { verde: true, motivo: null }
const A = 'a'.repeat(40), B = 'b'.repeat(40)

// ── regra ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const tresVerdes: Partes = { deploy: { estado: 'success', sha: A }, gates: { estado: 'success', sha: A }, pos: { estado: 'success', sha: A } }
ok(combinarMain(tresVerdes, { verde: false, motivo: 'deploy: x' }).verde === true, 'os três verdes no mesmo commit → verde')

let r = informarParte(tresVerdes, VERDE, 'deploy', { estado: 'failure', motivo: '20261210160145_pm_mrr_espelho_tipo_periodicidade.sql', sha: B })
ok(r.main.verde === false && r.main.motivo === 'deploy: 20261210160145_pm_mrr_espelho_tipo_periodicidade.sql', 'deploy failure → vermelho com a migration que falhou')

r = informarParte(r.partes, r.main, 'pos', { estado: 'skipped', sha: B })
ok(r.main.verde === false, '@pos skipped depois de deploy failure → vermelho (não conta como verde)')
const soPosPulado = informarParte(tresVerdes, VERDE, 'pos', { estado: 'skipped', sha: B })
ok(soPosPulado.main.verde === false && soPosPulado.main.motivo === '@pos: pulado (o deploy das migrations falhou)', '@pos skipped sozinho também é vermelho')

r = informarParte(tresVerdes, VERDE, 'gates', { estado: 'failure', motivo: 'check-ajuda-campo.ts, check-hub-telas-com-titulo.ts', sha: B })
ok(r.main.verde === false && r.main.motivo === 'gates: check-ajuda-campo.ts, check-hub-telas-com-titulo.ts', 'gates failure → vermelho com os gates que falharam')

r = informarParte(tresVerdes, VERDE, 'pos', { estado: 'failure', motivo: 'e2e/fiscal/nfe.spec.ts:12', sha: A })
ok(r.main.verde === false && r.main.motivo === '@pos: e2e/fiscal/nfe.spec.ts:12', '@pos failure → vermelho com o spec')

// commit novo ainda rodando: não pinta verde só porque o deploy do commit novo passou
const verm: EstadoMain = { verde: false, motivo: 'deploy: x.sql' }
const novo = informarParte({ deploy: { estado: 'failure', sha: A }, gates: { estado: 'success', sha: A }, pos: { estado: 'skipped', sha: A } }, verm, 'deploy', { estado: 'success', sha: B })
ok(novo.main.verde === false, 'deploy volta a verde mas o @pos do commit ainda não rodou → continua vermelho')
const pend = informarParte(tresVerdes, VERDE, 'deploy', { estado: 'success', sha: B })
ok(pend.main.verde === true, 'verde + commit novo em andamento → continua verde (não pisca)')
const fim = informarParte(informarParte(pend.partes, pend.main, 'gates', { estado: 'success', sha: B }).partes, VERDE, 'pos', { estado: 'success', sha: B })
ok(fim.main.verde === true, 'o commit novo fecha os três verdes → verde')
const misto = combinarMain({ deploy: { estado: 'success', sha: A }, gates: { estado: 'success', sha: B }, pos: { estado: 'success', sha: A } }, verm)
ok(misto.verde === false, 'três verdes em commits DIFERENTES não viram verde')
ok(informarParte(tresVerdes, verm, 'deploy', { estado: 'cancelled', sha: B }).main === verm, 'cancelado não muda a cor')
ok(combinarMain({ pos: { estado: 'success', sha: A } }, verm).verde === false, 'só o @pos verde (sem deploy e gates) não basta')

// tela: banner e cartão dizem a parte
ok(rotuloParte(parteDoMotivo('deploy: x.sql')) === 'deploy das migrations' && rotuloParte(parteDoMotivo('gates: a.ts')) === 'gates'
  && rotuloParte(parteDoMotivo('@pos: e2e/a.spec.ts')) === '@pos' && rotuloParte(parteDoMotivo('e2e/antigo.spec.ts')) === '@pos', 'a parte vermelha sai do prefixo do motivo')
const agora = Date.parse('2026-12-08T20:00:00Z')
const topo = { main: { atual: { verde: false, desde: '2026-12-08T19:47:00Z', spec_falha: 'deploy: 20261210160145_x.sql' } }, feed: [] } as unknown as Topo
const banner = alertasTv(topo, [], agora).find((a) => a.tipo === 'main')
ok(!!banner && banner.titulo.startsWith('Main vermelha há') && banner.titulo.endsWith('— deploy das migrations'), `banner do topo: "${banner?.titulo}"`)
const faixa = readFileSync('src/components/dev/tv/FaixaMain.tsx', 'utf8')
ok(/rotuloParte\(parteDoMotivo\(atual\.spec_falha\)\)/.test(faixa) && /data-testid="tv-main-parte"/.test(faixa), 'cartão "Main no tempo" mostra a parte vermelha')

// ── banco: mesma regra em fn_dev_main_teste_set (sem tabela nova) ───────────────────────────────────────────────────
// acha a migration pelo nome (sem a versão): a fila pode renumerar o arquivo sem precisar mexer neste gate
const migArq = readdirSync('supabase/migrations').find((f) => /^\d{14}_conserto_main_gates_painel\.sql$/.test(f))
const mig = migArq ? readFileSync(`supabase/migrations/${migArq}`, 'utf8') : ''
ok(!/CREATE TABLE/i.test(mig) && /ALTER TABLE public\.erp_dev_main_teste ADD COLUMN IF NOT EXISTS partes jsonb/.test(mig), 'banco: sem tabela nova (só a coluna partes na mesma linha)')
ok(/p_parte text DEFAULT 'pos', p_estado text DEFAULT NULL/.test(mig) && /v_parte NOT IN \('deploy', 'gates', 'pos'\)/.test(mig), 'banco: p_parte deploy|gates|pos, padrão pos (chamada antiga segue valendo)')
ok(/v_x->>'estado' IN \('failure', 'skipped'\)/.test(mig) && /IF v_estado = 'cancelled' THEN RETURN/.test(mig), 'banco: failure/skipped = vermelho; cancelado não muda')
ok(/v_ok = 3 AND v_shas <= 1/.test(mig), 'banco: verde só com as três verdes no mesmo commit')
ok(/'deploy: '/.test(mig) && /'gates: '/.test(mig) && /'@pos: '/.test(mig), 'banco: motivo com o prefixo da parte')
ok(/REVOKE ALL ON FUNCTION public\.fn_dev_main_teste_set\(boolean, text, bigint, text, text, text, text\) FROM PUBLIC, anon, authenticated/.test(mig)
  && /GRANT EXECUTE ON FUNCTION public\.fn_dev_main_teste_set\(boolean, text, bigint, text, text, text, text\) TO service_role/.test(mig), 'banco: escrita só service_role')

// ── workflows: cada um informa a sua parte ──────────────────────────────────────────────────────────────────────────
const dep = readFileSync('.github/workflows/deploy-migrations.yml', 'utf8')
const gat = readFileSync('.github/workflows/registrar-main-gates.yml', 'utf8')
const gatYml = readFileSync('.github/workflows/gates.yml', 'utf8')
const pos = readFileSync('.github/workflows/aceitacao-pos-migration.yml', 'utf8')
ok(/p_parte:"deploy"/.test(dep) && /if: always\(\) && github\.ref == 'refs\/heads\/main'/.test(dep) && /Applying migration/.test(dep) && /tee \/tmp\/db-push\.log/.test(dep), 'deploy-migrations informa a parte deploy (com a migration que falhou)')
ok(/p_parte:"gates"/.test(gat) && /workflows: \['Gates do build'\]/.test(gat) && /workflow_run\.event == 'push' && github\.event\.workflow_run\.head_branch == 'main'/.test(gat)
  && /pattern: gates-falhas-\*/.test(gat), 'gates da main informam a parte gates (só push na main, com os gates que falharam)')
ok(/name: gates-falhas-\$\{\{ matrix\.shard \}\}/.test(gatYml) && /shell: bash/.test(gatYml) && !/secrets\./.test(gatYml), 'gates.yml guarda a lista de vermelhos de cada fatia e segue sem segredo')
ok(/p_parte:"pos"/.test(pos) && /p_estado:"skipped"/.test(pos) && /workflow_run\.conclusion == 'failure'/.test(pos), '@pos informa a parte pos, inclusive pulado quando o deploy falha')

if (falhas) { console.error(`\ncheck-main-verde-tres-partes: ${falhas} falha(s)`); process.exit(1) }
