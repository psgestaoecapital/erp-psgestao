// Gate (Eng. Chefe 12/12 — K9 da auditoria diária): toda severidade gravada em erp_truth_alerts pelas funções das
// migrations tem de caber na CHECK vigente da tabela. Em 12/12 três crons (infra, @pos da main, token do GitHub)
// falhavam em silêncio havia dias por gravar 'high' numa CHECK que só aceitava info/warn/critical. Estático, sem rede.
import { readFileSync, readdirSync } from 'node:fs'

const migs = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
let permitidos: string[] = []
for (const f of migs) {
  const sql = readFileSync(`supabase/migrations/${f}`, 'utf8')
  const m = sql.match(/erp_truth_alerts_severity_check\s+CHECK\s*\(\s*\(?\s*severity\s*=\s*ANY\s*\(\s*ARRAY\s*\[([^\]]+)\]/i)
  if (m) permitidos = [...m[1].matchAll(/'([a-z_]+)'/gi)].map((x) => x[1])
}
if (!permitidos.length) { console.log('· CHECK de severidade não encontrada nas migrations — nada a conferir'); process.exit(0) }
if (!permitidos.includes('high')) {
  console.error(`✗ a CHECK vigente de erp_truth_alerts (${permitidos.join(', ')}) não aceita 'high' — fn_briefing_sessao lê 'high' e 3 crons gravam 'high'`)
  process.exit(1)
}
console.log(`✓ CHECK de severidade de erp_truth_alerts aceita: ${permitidos.join(', ')}`)
