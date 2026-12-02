// Gate · PAF-NFC-e SC · F0 — trava de produção (Ato DIAT 54/2026). Estático (sem rede): prova a estrutura da trava.
// A prova de comportamento (SC sem credenciamento → bloqueia; homologação → passa; fora de SC → passa) roda no banco
// em BEGIN…ROLLBACK e vai no corpo da PR.
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const migArq = readdirSync('supabase/migrations').filter((f) => /_paf_nfce_f0_trava_producao\.sql$/.test(f))
ok(migArq.length === 1, `1 migration *_paf_nfce_f0_trava_producao.sql (achei ${migArq.length})`)
const mig = migArq.length ? readFileSync(`supabase/migrations/${migArq[0]}`, 'utf8') : ''
const rotaNfce = readFileSync('src/app/api/fiscal/nfce/emitir/route.ts', 'utf8')

// 1) singleton paf_desenvolvedora
ok(/CREATE TABLE IF NOT EXISTS public\.paf_desenvolvedora/.test(mig) && /CHECK \(id = 1\)/.test(mig), '1) paf_desenvolvedora singleton (CHECK id=1)')
ok(/nome_paf\s+text NOT NULL DEFAULT 'PS Gestão ERP'/.test(mig), "1) nome do PAF 'PS Gestão ERP'")
ok(/arquitetura_banco\s+text NOT NULL DEFAULT 'Nuvem'/.test(mig) && /arquitetura_execucao\s+text NOT NULL DEFAULT 'PAF Nuvem'/.test(mig), '1) arquitetura Nuvem / PAF Nuvem')
ok(/numero_credenciamento text,/.test(mig) && !/numero_credenciamento text NOT NULL/.test(mig), '1) numero_credenciamento nulo hoje')
ok(/ENABLE ROW LEVEL SECURITY/.test(mig) && /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.paf_desenvolvedora FROM authenticated/.test(mig), '1) editável só pela equipe PS (RLS + revoke escrita de authenticated)')

// 2) vínculo SAT por empresa
ok(/ADD COLUMN IF NOT EXISTS sc_vinculada_sat\s+boolean NOT NULL DEFAULT false/.test(mig), '2) erp_fiscal_provider_config.sc_vinculada_sat')

// 3) trava: SC + credenciamento + vínculo
const fn = mig.slice(mig.indexOf('FUNCTION public.fn_paf_nfce_producao_bloqueada'), mig.indexOf('$fn$;', mig.indexOf('fn_paf_nfce_producao_bloqueada')))
ok(/uf_fiscal[\s\S]*<> 'SC'[\s\S]*THEN false/.test(fn), '3) fora de SC nunca bloqueia')
ok(/numero_credenciamento FROM public\.paf_desenvolvedora WHERE id = 1\) IS NOT NULL/.test(fn) && /sc_vinculada_sat FROM public\.erp_fiscal_provider_config/.test(fn), '3) SC exige credenciamento + vínculo')
ok(/ELSE true\s*END/.test(fn), '3) sem as duas condições → bloqueia (true)')

// 4) edição só PS
for (const f of ['fn_paf_desenvolvedora_salvar', 'fn_paf_sc_vincular_sat']) {
  const corpo = mig.slice(mig.indexOf(`FUNCTION public.${f}`), mig.indexOf('$fn$;', mig.indexOf(`FUNCTION public.${f}`)) + 5)
  ok(/system_role IN \('PS_ADMIN','PS_ADMIN_CVM'\)/.test(corpo), `4) ${f} só equipe PS`)
}

// 5) rota NFC-e aplica a trava só em produção, com a mensagem exata; NF-e(55) intacta
ok(/svc\.ambiente === 'producao'/.test(rotaNfce) && /fn_paf_nfce_producao_bloqueada/.test(rotaNfce), '5) trava só em produção, via fn_paf_nfce_producao_bloqueada')
ok(/Cupom fiscal \(NFC-e\) em produção será liberado após o credenciamento do sistema na Fazenda de SC\./.test(rotaNfce), '5) mensagem ao usuário exata')
ok(/status: 403/.test(rotaNfce.slice(rotaNfce.indexOf('PAF_NFCE_NAO_CREDENCIADO'))), '5) produção bloqueada recusa (403)')
const rotaNfe = 'src/app/api/fiscal/nfe/emitir/route.ts'
if (existsSync(rotaNfe)) ok(!/fn_paf_nfce_producao_bloqueada/.test(readFileSync(rotaNfe, 'utf8')), '5) NF-e(55) não é afetada pela trava')
else console.log('· (rota nfe/emitir não encontrada — ok, nada a afetar)')

if (falhas) { console.error(`\n${falhas} falha(s) — PAF-NFC-e F0`); process.exit(1) }
console.log('\nPAF-NFC-e F0 ok')
