// Gate · PAF-NFC-e SC · F1 (1ª fatia) — modelo 65/55 automático (Req IV) + trava de UF fail-closed (nit #7126).
// Estático/unitário (sem rede). obsFisco PAF/verProc, intermediadores, N pagamentos, contingência e integridade
// são as próximas fatias de F1 (dependem de homologação na Focus para a prova do XML autorizado).
import { readFileSync, readdirSync } from 'node:fs'
import { escolherModeloDfe } from '../../src/lib/fiscal/modeloDfe'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// Req IV — o sistema escolhe o modelo, o usuário não troca.
ok(escolherModeloDfe({}) === '65', 'sem identificação → NFC-e 65')
ok(escolherModeloDfe({ cpf: '123.456.789-01' }) === '65', 'CPF comum → NFC-e 65')
ok(escolherModeloDfe({ cnpj: '12.345.678/0001-90' }) === '55', 'CNPJ → NF-e 55')
ok(escolherModeloDfe({ cpf: '12345678000190' }) === '55', 'CNPJ digitado no campo CPF (14 díg) → NF-e 55')
ok(escolherModeloDfe({ cpf: '12345678901', inscricaoEstadual: '123456789' }) === '55', 'CPF com IE (produtor primário) → NF-e 55')
ok(escolherModeloDfe({ cpf: '12345678901', inscricaoEstadual: 'ISENTO' }) === '65', 'CPF com IE ISENTO → NFC-e 65 (não é produtor)')
ok(escolherModeloDfe({ cpf: '12345678901', inscricaoEstadual: '' }) === '65', 'CPF sem IE → NFC-e 65')

// rota NFC-e usa o helper e recusa quando o destinatário exige 55
const rota = readFileSync('src/app/api/fiscal/nfce/emitir/route.ts', 'utf8')
ok(/escolherModeloDfe\(\{/.test(rota), 'rota NFC-e chama escolherModeloDfe')
ok(/NFCE_DESTINATARIO_EXIGE_55/.test(rota) && /status: 422/.test(rota), 'rota recusa destinatário que exige NF-e 55')

// migration: trava de UF fail-closed
const migArq = readdirSync('supabase/migrations').filter((f) => /_paf_nfce_f1_uf_fail_closed\.sql$/.test(f))
ok(migArq.length === 1, `1 migration *_paf_nfce_f1_uf_fail_closed.sql (achei ${migArq.length})`)
const mig = migArq.length ? readFileSync(`supabase/migrations/${migArq[0]}`, 'utf8') : ''
ok(/\(SELECT uf FROM e\) = '' THEN true/.test(mig), 'UF desconhecida/nula → BLOQUEIA (fail-closed)')
ok(/\(SELECT uf FROM e\) <> 'SC' THEN false/.test(mig), 'fora de SC (UF conhecida) → não bloqueia')
ok(/numero_credenciamento FROM public\.paf_desenvolvedora WHERE id = 1\) IS NOT NULL/.test(mig) && /sc_vinculada_sat/.test(mig), 'SC exige credenciamento + vínculo')
ok(/REVOKE ALL ON FUNCTION public\.fn_paf_nfce_producao_bloqueada\(uuid\) FROM PUBLIC, anon/.test(mig), 'ACL preservada (REVOKE anon)')

if (falhas) { console.error(`\n${falhas} falha(s) — PAF-NFC-e F1 (1ª fatia)`); process.exit(1) }
console.log('\nPAF-NFC-e F1 (1ª fatia) ok')
