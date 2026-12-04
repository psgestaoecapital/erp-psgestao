// Gate · PAF-NFC-e SC · F2 (produtos) — Req VII/VIII: IAT, IPPT, "SEM GTIN" e validação antes de vender. Estático.
// A prova de comportamento (fn_produto_paf_incompleto / fn_gtin_ou_sem) roda no banco em BEGIN…ROLLBACK (corpo da PR).
// DAV (OS/orçamento/pedido), venda (busca/qtd/total/desconto) e roteamento 55 na tela são as próximas fatias de F2.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const migArq = readdirSync('supabase/migrations').filter((f) => /_paf_nfce_f2_produtos_iat_ippt\.sql$/.test(f))
ok(migArq.length === 1, `1 migration *_paf_nfce_f2_produtos_iat_ippt.sql (achei ${migArq.length})`)
const mig = migArq.length ? readFileSync(`supabase/migrations/${migArq[0]}`, 'utf8') : ''
const form = readFileSync('src/components/cadastros/ProdutoForm.tsx', 'utf8')

// colunas + CHECK (Req VII/IX)
ok(/ADD COLUMN IF NOT EXISTS iat\s+char\(1\)/.test(mig) && /CHECK \(iat\s+IS NULL OR iat\s+IN \('A','T'\)\)/.test(mig), 'IAT: coluna + CHECK (A/T)')
ok(/ADD COLUMN IF NOT EXISTS ippt char\(1\)/.test(mig) && /CHECK \(ippt IS NULL OR ippt IN \('P','T'\)\)/.test(mig), 'IPPT: coluna + CHECK (P/T)')
ok(!/UPDATE public\.erp_produtos SET|DELETE FROM public\.erp_produtos/.test(mig), 'aditiva: sem DML em erp_produtos (coluna nullable, sem backfill)')

// GTIN vazio → SEM GTIN
ok(/FUNCTION public\.fn_gtin_ou_sem/.test(mig) && /'SEM GTIN'/.test(mig), 'fn_gtin_ou_sem: GTIN vazio → "SEM GTIN"')

// validação Req VII antes de vender
const fv = mig.slice(mig.indexOf('FUNCTION public.fn_produto_paf_incompleto'), mig.indexOf('$fn$;', mig.indexOf('fn_produto_paf_incompleto')) + 5)
for (const [campo, rot] of [['ncm', 'NCM'], ['iat', 'IAT'], ['ippt', 'IPPT'], ['cst_icms', 'CST'], ['preco_venda', 'valor unitário'], ['aliquota_icms', 'alíquota']] as const) {
  ok(new RegExp(`p\\.${campo}`).test(fv) && fv.includes(rot), `validação cobra ${rot}`)
}
ok(/REVOKE ALL ON FUNCTION public\.fn_produto_paf_incompleto\(uuid\) FROM PUBLIC, anon/.test(mig), 'fn_produto_paf_incompleto: REVOKE anon (check_fn_guards)')
// SECURITY DEFINER: guarda de empresa (não vaza produto de outra empresa pelo id) — prova negativa roda no banco (corpo da PR)
ok(/fn__guarda_empresa\(p\.company_id\)/.test(fv), 'fn_produto_paf_incompleto: guarda de empresa (fn__guarda_empresa)')

// ajuda "?" dos campos novos (RD-95)
ok(/\('cadastros\.produtos\.iat',/.test(mig) && /\('cadastros\.produtos\.ippt',/.test(mig), 'ajuda cadastrada para IAT e IPPT')

// tela: campos IAT/IPPT no formulário de produto
ok(/ajuda="cadastros\.produtos\.iat"/.test(form) && /ajuda="cadastros\.produtos\.ippt"/.test(form), 'ProdutoForm: selects IAT e IPPT com "?"')
ok(/iat: iat \|\| null/.test(form) && /ippt: ippt \|\| null/.test(form), 'ProdutoForm: IAT/IPPT no payload de salvar')
// IAT nunca grava 'A' em silêncio: só sugere no produto NOVO; em edição/clone de ficha antiga (iat NULL) fica em branco
ok(/base\?\.iat \?\? \(!produto && !clonarDe \? 'A' : ''\)/.test(form), "ProdutoForm: IAT sugere 'A' só no produto novo (edição com NULL fica em branco)")

if (falhas) { console.error(`\n${falhas} falha(s) — PAF-NFC-e F2 (produtos)`); process.exit(1) }
console.log('\nPAF-NFC-e F2 (produtos) ok')
