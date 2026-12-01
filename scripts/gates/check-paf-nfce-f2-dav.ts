// Gate · PAF-NFC-e SC · F2 (DAV) — Req V/VI.III: "Controle dos DAV" (em aberto / associado a DF-e / baixado). Estático.
// A prova de classificação roda no banco em BEGIN…ROLLBACK (corpo da PR).
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const arq = readdirSync('supabase/migrations').filter((f) => /_paf_nfce_f2_dav_controle\.sql$/.test(f))
ok(arq.length === 1, `1 migration *_paf_nfce_f2_dav_controle.sql (achei ${arq.length})`)
const mig = arq.length ? readFileSync(`supabase/migrations/${arq[0]}`, 'utf8') : ''

ok(/FUNCTION public\.fn_dav_controle\(\s*\n?\s*p_company_id uuid/.test(mig), 'fn_dav_controle(p_company_id, …)')
ok(/p_situacao text DEFAULT 'todos'/.test(mig), 'parâmetro p_situacao (filtro Req VI.III b)')
// as três situações exigidas pelo Req VI.III
for (const s of ['aberto', 'associado', 'baixado']) ok(new RegExp(`'${s}'`).test(mig), `situação "${s}" classificada`)
ok(/status\s*=\s*'faturado'[^\n]*'baixado'|'baixado'/.test(mig) && /d\.pedido_id IS NOT NULL\s*THEN 'associado'/.test(mig), 'baixado = faturado · associado = DF-e autorizado')
ok(/status\s*=\s*'autorizada'/.test(mig), 'só DF-e AUTORIZADO conta como associado')
ok(/NOT IN \('todos','aberto','associado','baixado'\)/.test(mig), 'situação inválida recusada')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\)/.test(mig), 'guarda de empresa (isolamento por estabelecimento)')
ok(/REVOKE ALL ON FUNCTION public\.fn_dav_controle\(uuid,date,date,text\) FROM PUBLIC, anon/.test(mig), 'REVOKE anon (check_fn_guards)')
// aditiva — sem DDL de estrutura nem DML de cliente
ok(!/\b(ALTER|DROP|TRUNCATE)\s+TABLE\b|UPDATE\s+public\.erp_pedidos|DELETE\s+FROM\s+public\.erp_pedidos/i.test(mig), 'aditiva: nenhuma DDL de estrutura nem escrita em pedidos')

if (falhas) { console.error(`\n${falhas} falha(s) — PAF-NFC-e F2 (DAV)`); process.exit(1) }
console.log('\nPAF-NFC-e F2 (DAV) ok')
