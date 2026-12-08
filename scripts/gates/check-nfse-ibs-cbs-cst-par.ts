// Gate — NFS-e IBS/CBS: a classificação tributária (cClassTrib) NUNCA vai sem o CST (Troian 30/11, erro de schema
// "gIBSCBS/cClassTrib ... Expected is CST"). Prova a regra única em tempo de execução (helper puro) + confere o uso
// na rota e no provider. Estático + runtime, sem rede.
import { readFileSync, existsSync } from 'node:fs'
import { resolverCstClassifIbsCbs, CST_IBS_CBS_TRIB_INTEGRAL, CLASSIF_IBS_CBS_TRIB_INTEGRAL } from '../../src/lib/fiscal/retencoesFederaisNfse'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// —— regra única (RD-38): nunca classificação sem CST ——
// (a) CST cadastrado → par como está
{ const r = resolverCstClassifIbsCbs('000', '000001'); ok(r.cst === '000' && r.classif === '000001', 'CST cadastrado: par preservado (PS Gestão/Pdois)') }
// (b) Troian: classificação 000001 SEM CST → deriva CST 000 (classificação sempre acompanhada do CST)
{ const r = resolverCstClassifIbsCbs(null, '000001'); ok(r.cst === '000' && r.classif === '000001', 'classificação 000001 sem CST → deriva CST 000 (par integral)') }
{ const r = resolverCstClassifIbsCbs('', '000001'); ok(r.cst === '000' && r.classif === '000001', 'CST vazio tratado como ausente') }
// (c) classificação DIFERENTE sem CST → não adivinha: classificação não vai (nem CST)
{ const r = resolverCstClassifIbsCbs(null, '200052'); ok(r.cst === null && r.classif === null, 'classificação 200052 sem CST → não envia (não adivinha)') }
// (d) sem classificação → nada a emparelhar (CST, se houver, segue)
{ const r = resolverCstClassifIbsCbs(null, null); ok(r.cst === null && r.classif === null, 'sem classificação e sem CST → vazio') }
{ const r = resolverCstClassifIbsCbs('000', null); ok(r.classif === null && r.cst === '000', 'CST sem classificação: classificação continua ausente') }
// INVARIANTE central: nunca classif sem CST, em qualquer combinação
for (const c of [null, '', '000', '201'] as (string | null)[]) for (const k of [null, '', '000001', '200052', '201'] as (string | null)[]) {
  const r = resolverCstClassifIbsCbs(c, k)
  if (r.classif != null && r.classif !== '') ok(r.cst != null && r.cst !== '', `invariante: classif "${r.classif}" sempre com CST (entrada cst=${c}, classif=${k})`)
}
ok(CST_IBS_CBS_TRIB_INTEGRAL === '000' && CLASSIF_IBS_CBS_TRIB_INTEGRAL === '000001', 'constantes do par integral (000/000001)')

// —— uso no código ——
const prov = existsSync('src/lib/fiscal/providers/focusnfe.ts') ? readFileSync('src/lib/fiscal/providers/focusnfe.ts', 'utf8') : ''
ok(/resolverCstClassifIbsCbs\(rt\.ibsCbsCst, rt\.ibsCbsClassifTrib\)/.test(prov), 'provider usa a regra única (rede universal de todos os caminhos)')
ok(!/p\.ibs_cbs_classificacao_tributaria = String\(rt\.ibsCbsClassifTrib\)/.test(prov), 'provider não envia mais a classificação crua (independente do CST)')

const route = existsSync('src/app/api/fiscal/nfse/emitir/route.ts') ? readFileSync('src/app/api/fiscal/nfse/emitir/route.ts', 'utf8') : ''
ok(/resolverCstClassifIbsCbs\(cstSv, cClassSv\)/.test(route), 'rota (bloco cIndOp #6379) usa a regra única')
ok(/par\.cst && par\.classif/.test(route), 'rota só monta o grupo IBS/CBS completo (CST + classificação)')
ok(/IBS\/CBS não foi enviado nesta NFS-e/.test(route), 'rota avisa o usuário quando não dá para derivar o CST')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-nfse-ibs-cbs-cst-par OK')
