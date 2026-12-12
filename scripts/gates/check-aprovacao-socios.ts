// Gate · Aprovação pelos sócios (CEO 06/11/2026 — "nada deve ficar parado; deve fluir com OK de qualquer um de nós").
// Sem rede. Confere: (1) só aprovador LOGADO decide (fn__aprovador_pr_assert com auth.uid) e a autoria é auth.uid();
// (2) as funções do workflow só pelo canal de serviço; (3) RLS ligada nas 3 tabelas, sem policy recursiva;
// (4) a decisão é presa à versão (patch-id) — a justificativa é OPCIONAL desde o CEO 12/12 10:43; (5) o workflow só põe `ceo-aprovado` em decisão
// APROVADA, comenta quem decidiu e não faz checkout de PR; (6) a tela lê só as RPCs e tem "?" com chave cadastrada.
import { readFileSync, readdirSync } from 'node:fs'
import { itemDaBandeja, patchIdDe } from '../dev/bandeja-socios.mjs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const arq = readdirSync('supabase/migrations').filter((f) => f.endsWith('_aprovacao_socios_bandeja.sql'))
if (arq.length !== 1) { console.error(`✗ esperava 1 migration *_aprovacao_socios_bandeja.sql, achei ${arq.length}`); process.exit(1) }
const mig = readFileSync(`supabase/migrations/${arq[0]}`, 'utf8')
// Chaves de ajuda podem ser cadastradas nesta OU em migrations posteriores
// (ex.: dev.aprovar.em_andamento veio em *_bandeja_socios_so_aprovavel.sql).
// Para "chave cadastrada" conferimos em TODAS as migrations, não só a da bandeja.
const todasMigs = readdirSync('supabase/migrations')
  .filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8'))
  .join('\n')
const sql = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
const wf = readFileSync('.github/workflows/bandeja-socios.yml', 'utf8')
const js = readFileSync('scripts/dev/bandeja-socios.mjs', 'utf8')
const tela = readFileSync('src/components/dev/AprovacoesSocios.tsx', 'utf8')

ok(/IF auth\.uid\(\) IS NULL THEN RAISE EXCEPTION 'login_obrigatorio'/.test(sql) && /'so_socios_aprovam'/.test(sql), 'só aprovador logado decide')
for (const f of ['fn_pr_bandeja_listar()', 'fn_pr_bandeja_aprovar(', 'fn_aprovador_ok_mensagem(']) {
  const corpo = sql.slice(sql.indexOf(`FUNCTION public.${f}`), sql.indexOf('$fn$;', sql.indexOf(`FUNCTION public.${f}`)))
  ok(/public\.fn__aprovador_pr_assert\(\)/.test(corpo), `guarda de aprovador: ${f}`)
}
ok(/VALUES \(p_pr_numero, b\.patch_id, p_decisao, btrim\(p_justificativa\), auth\.uid\(\), v_nome\)/.test(sql), 'autoria = auth.uid()')
for (const f of ['fn_pr_bandeja_sincronizar(jsonb)', 'fn_pr_aprovacao_pendentes()', 'fn_pr_aprovacao_marcar(uuid, text)']) {
  ok(sql.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated`), `serviço só pelo canal protegido: ${f}`)
}
ok((sql.match(/PERFORM public\.fn__agente_assert_servico\(\)/g) || []).length === 3, 'funções do workflow conferem o canal de serviço')
for (const t of ['erp_aprovador_pr', 'erp_pr_bandeja', 'erp_pr_aprovacao']) ok(sql.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`), `RLS ligada: ${t}`)
ok((sql.match(/USING \(public\.fn__eh_aprovador_pr\(\)\)/g) || []).length === 3 && !/USING \(EXISTS \(SELECT 1 FROM public\.erp_aprovador_pr/.test(sql), 'policies sem recursão')
ok(/'versao_mudou'/.test(sql), 'decisão presa à versão (patch-id)')
// CEO 12/12 10:43: justificativa opcional — a definição VIGENTE não pode voltar a exigir texto mínimo
const vig = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8'))
  .filter((t) => /FUNCTION public\.fn_pr_bandeja_aprovar\(/.test(t)).pop() ?? ''
ok(!/justificativa_curta/.test(vig.replace(/--.*$/gm, '')), 'justificativa opcional na definição vigente (CEO 12/12)')
ok(!/justificativa_curta/.test(tela), 'tela não exige justificativa')
ok(/'jordana-code', u\.id, 'code-jordana', true/.test(sql), 'Jordana com escopo de chamados')
ok(!/\bDELETE\s+FROM\b|\bTRUNCATE\b|\bDROP\s+(TABLE|FUNCTION|COLUMN)\b/i.test(sql), 'nada apagado')
ok(!/ref: \$\{\{ github\.event\.pull_request/.test(wf) && /default_branch/.test(wf), 'workflow roda o código da main, sem checkout de PR')
ok(/d\.decisao === 'aprovada'\) \{[\s\S]*?\/issues\/\$\{d\.pr\}\/labels[\s\S]*?nao-publicar/.test(js), 'aprovada: põe ceo-aprovado e tira nao-publicar (o OK libera)')
ok(/OK DE SÓCIO #\$\{d\.pr\} — \$\{d\.por\}/.test(js), 'comentário diz quem aprovou')
// AUTONOMIA (CEO 30/11): a bandeja decide pelo patch-id ATUAL (ctx), não só pelo parecer; OK de sócio e MERGE
// AUTORIZADO casando com o conteúdo atual tiram da bandeja; ceo-aprovado de versão vencida volta para a bandeja.
const pr = { number: 7, title: 't', labels: [{ name: 'revisao-eng-chefe' }], body: 'Code: rodrigo-code', draft: false }
const PID = 'a'.repeat(40); const VELHO = 'f'.repeat(40)
ok(itemDaBandeja(pr, [{ body: 'BANDEJA DO CEO' }], { patchIdAtual: PID })?.patch_id === PID, 'item carrega o patch-id ATUAL (calculado agora)')
ok(itemDaBandeja(pr, [{ body: `MERGE AUTORIZADO #7 — gilberto-revisor · patch-id ${PID}` }], { patchIdAtual: PID }) === null, 'MERGE AUTORIZADO do revisor (patch-id atual) sai da bandeja')
ok(itemDaBandeja(pr, [], { patchIdAtual: PID, aprovacoesSocio: [{ patch_id: PID }] }) === null, 'OK de sócio para o conteúdo atual sai da bandeja')
ok(itemDaBandeja({ ...pr, labels: [...pr.labels, { name: 'ceo-aprovado' }] }, [], { patchIdAtual: PID, aprovacoesSocio: [{ patch_id: VELHO }] }) !== null, 'ceo-aprovado com OK de patch-id ANTIGO volta para a bandeja')
ok(itemDaBandeja(pr, [], { patchIdAtual: PID })?.motivo === 'Sensível sem autorização para a versão atual.', 'sensível sem parecer entra com o aviso padrão')
ok(patchIdDe('sem hash') === null, 'sem patch-id → null')
ok((tela.match(/supabase\.rpc\('/g) || []).length === 3 && !/\.from\(/.test(tela), 'tela lê só as RPCs')
for (const k of [...tela.matchAll(/AjudaCampo chave="([^"]+)"/g)].map((m) => m[1])) ok(todasMigs.includes(`('${k}',`), `chave de ajuda cadastrada: ${k}`)

if (falhas) { console.error(`\n${falhas} falha(s) — aprovação dos sócios`); process.exit(1) }
console.log('\nAprovação dos sócios ok')
