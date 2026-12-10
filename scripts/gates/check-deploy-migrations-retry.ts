// Gate (Eng. Chefe 14/10): deploy-migrations tenta o `supabase link` de novo e avisa (issue) se falhar de vez.
import { readFileSync } from 'node:fs'
const s = readFileSync('.github/workflows/deploy-migrations.yml', 'utf8')
let falhas = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? 'ok  ' : 'FALHA'} ${m}`); if (!c) falhas++ }
ok(/for i in 1 2 3 4/.test(s) && /sleep/.test(s), 'supabase link tem retry com recuo')
ok(!/^\s*- run: supabase link/m.test(s), 'link não roda sem retry')
ok(/if: failure\(\)/.test(s) && /gh issue/.test(s), 'falha do deploy abre/atualiza issue de aviso')
ok(/issues: write/.test(s), 'permissão issues: write')
// Eng. Chefe 10/12: trava de dump do esquema não derruba mais o deploy (re-tenta só em espera por trava)
ok(/for i in 1 2 3 4 5/.test(s) && /supabase db push --include-all/.test(s) && /57014\|55P03/.test(s), 'db push re-tenta só em espera por trava (57014/55P03)')
ok(!/^\s*- run: supabase db push/m.test(s), 'db push não roda sem a espera por trava')
ok(/timeout-minutes: 40/.test(s), 'job do deploy com teto de 40 min')
const prova = readFileSync('.github/workflows/prova-migration-pr.yml', 'utf8')
ok(/cancel-in-progress: false/.test(prova), 'prova-migration-pr não cancela no meio do dump (sem sessão órfã na produção)')
if (falhas) process.exit(1)
