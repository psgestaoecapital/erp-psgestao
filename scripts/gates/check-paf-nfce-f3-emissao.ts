/**
 * Gate de build (CEO 01/12) — PAF-NFC-e SC · F3.1 emissão. Começa pelos Intermediadores (Req. X); cresce com as
 * demais partes (N pagamentos, contingência, integridade, roteamento 55). Estático:
 *   1) tabela erp_paf_intermediador com RLS + REVOKE anon, código 3 díg. sequencial (CHECK + UNIQUE por empresa);
 *   2) fn_paf_intermediador_salvar/inativar/listar: SECURITY DEFINER + fn__guarda_empresa + REVOKE anon;
 *   3) NÃO exclui (Req. X): nenhum DELETE em erp_paf_intermediador — só inativa;
 *   4) ajuda "?" das 4 chaves; tela IntermediadoresCard ligada na Configuração Fiscal.
 *   npm run gates -- paf-nfce-f3-emissao
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE TABLE IF NOT EXISTS public.erp_paf_intermediador'))
ok(!!arq, `migration do intermediador encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
ok(/ENABLE ROW LEVEL SECURITY/.test(s) && /REVOKE ALL ON public\.erp_paf_intermediador FROM PUBLIC, anon/.test(s), 'erp_paf_intermediador: RLS + REVOKE anon')
ok(/CHECK \(codigo ~ '\^\[0-9\]\{3\}\$'\)/.test(s) && /UNIQUE \(company_id, codigo\)/.test(s), 'código 3 dígitos + único por empresa')
ok(/tipo IN \('pagamento','transacao'\)/.test(s), 'tipo pagamento|transacao')
ok(/lpad\(\(COALESCE\(\(SELECT max\(codigo::int\)/.test(s), 'código gerado pelo sistema (sequencial 001, 002…)')
for (const fn of ['fn_paf_intermediador_salvar', 'fn_paf_intermediador_inativar', 'fn_paf_intermediador_listar']) {
  const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([\\s\\S]*?SECURITY DEFINER`)
  ok(re.test(s), `${fn}: SECURITY DEFINER`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(s), `${fn}: REVOKE anon`)
}
ok(/PERFORM public\.fn__guarda_empresa\(/.test(s), 'funções com fn__guarda_empresa')
ok(!/DELETE\s+FROM\s+public\.erp_paf_intermediador/i.test(s) && /SET ativo=false|SET ativo = false/.test(s), 'Req. X: não exclui — só inativa')
for (const c of ['fiscal.intermediador.tipo', 'fiscal.intermediador.nome', 'fiscal.intermediador.cnpj', 'fiscal.intermediador.identificador'])
  ok(s.includes(`'${c}'`), `ajuda semeada: ${c}`)

// tela
const card = ler('src/components/fiscal/IntermediadoresCard.tsx')
ok(/fn_paf_intermediador_listar/.test(card) && /fn_paf_intermediador_salvar/.test(card) && /fn_paf_intermediador_inativar/.test(card), 'IntermediadoresCard usa as 3 RPCs')
ok(/paf-intermediador-inativar/.test(card) && /fn_paf_intermediador_inativar/.test(card) && !/\.delete\(/.test(card), 'tela: inativa (nunca exclui)')
const cfg = ler('src/app/dashboard/configuracoes/fiscal/FiscalConfigClient.tsx')
ok(/<IntermediadoresCard companyId=/.test(cfg), 'IntermediadoresCard ligado na Configuração Fiscal')

if (falhas > 0) { console.error(`\n[check-paf-nfce-f3-emissao] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-paf-nfce-f3-emissao] OK')
