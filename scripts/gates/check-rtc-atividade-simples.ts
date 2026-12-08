/**
 * Gate (RD-107 · PR D fatia 2) — cAtivSN, código de atividade do Simples Nacional por item
 * (NT 2026.005 v1.01, item 2.2 e leiaute I17d · domínio do XSD oficial PL_010i v1.02).
 *
 *   tsx scripts/gates/check-rtc-atividade-simples.ts   (ou `npm run gates -- rtc-atividade-simples`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  CODIGOS_ATIVIDADE_SIMPLES,
  atividadeSimplesDoItem,
  campoAtividadeSimplesFocus,
  deveInformarAtividadeSimples,
  normalizarCodigoAtividadeSimples,
  pendenciasAtividadeSimples,
} from '../../src/lib/fiscal/rtcAtividadeSimples'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else console.log(`✓ ${msg}`)
}
const raiz = join(__dirname, '../..')
const ler = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ── Domínio = enumeração do XSD oficial ──
const xsd = ler('docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd')
const bloco = xsd.slice(xsd.indexOf('name="cAtivSN"'), xsd.indexOf('</xs:element>', xsd.indexOf('name="cAtivSN"')))
const enumXsd = [...bloco.matchAll(/<xs:enumeration value="([^"]+)"/g)].map((m) => m[1]).sort()
ok(enumXsd.length > 0, `XSD tem enumeração de cAtivSN (${enumXsd.join(',')})`)
ok(JSON.stringify(Object.keys(CODIGOS_ATIVIDADE_SIMPLES).sort()) === JSON.stringify(enumXsd),
  'códigos do módulo = enumeração do XSD PL_010i v1.02')

// ── Normalização ──
ok(normalizarCodigoAtividadeSimples('1') === '01', '"1" → "01"')
ok(normalizarCodigoAtividadeSimples(' 90 ') === '90', '" 90 " → "90"')
ok(normalizarCodigoAtividadeSimples('05') === null, '"05" fora do domínio → null')
ok(normalizarCodigoAtividadeSimples('') === null, 'vazio → null')
ok(normalizarCodigoAtividadeSimples(null) === null, 'null → null')
ok(normalizarCodigoAtividadeSimples('01a') === null, 'texto → null')

// ── Quem informa (NT 2026.005, 2.2) ──
ok(deveInformarAtividadeSimples({ crt: 1 }), 'CRT 1 (Simples) informa')
ok(deveInformarAtividadeSimples({ crt: 2 }), 'CRT 2 (excesso de sublimite) informa')
ok(!deveInformarAtividadeSimples({ crt: 3 }), 'CRT 3 sem opção pendente não informa')
for (const tp of [2, 3, 4]) ok(deveInformarAtividadeSimples({ crt: 3, tpRegimeIBSCBS: tp }), `CRT 3 com tpRegimeIBSCBS=${tp} (opção pendente) informa`)
ok(!deveInformarAtividadeSimples({ crt: 3, tpRegimeIBSCBS: 1 }), 'CRT 3 com tpRegimeIBSCBS=1 não informa')
ok(!deveInformarAtividadeSimples({ crt: 4 }), 'CRT 4 (MEI) não informa (NT fala em CRT 1 ou 2)')

// ── Item: nunca inventa código ──
ok(atividadeSimplesDoItem({ deveInformar: true, codigoCadastro: '02' }) === '02', 'Simples com código no cadastro → leva o código')
ok(atividadeSimplesDoItem({ deveInformar: true, codigoCadastro: null }) === undefined, 'Simples sem código → item sem o campo (não deduz)')
ok(atividadeSimplesDoItem({ deveInformar: false, codigoCadastro: '01' }) === undefined, 'regime normal com código no cadastro → não leva')
ok(JSON.stringify(pendenciasAtividadeSimples({
  deveInformar: true,
  itens: [{ produto: 'A', codigoCadastro: '01' }, { produto: 'B', codigoCadastro: null }, { produto: 'B', codigoCadastro: '' }],
})) === '["B"]', 'pendências listam o produto sem código, sem repetir')
ok(pendenciasAtividadeSimples({ deveInformar: false, itens: [{ produto: 'B', codigoCadastro: null }] }).length === 0,
  'regime normal não tem pendência')

// ── Provedor (nome enviado pelo CEO em 08/12) ──
ok(campoAtividadeSimplesFocus({ codigoAtividadeSimples: '01' }).codigo_atividade_simples_nacional === '01',
  'provedor: codigo_atividade_simples_nacional')
ok(Object.keys(campoAtividadeSimplesFocus({})).length === 0, 'provedor: sem código não manda nada')
ok(Object.keys(campoAtividadeSimplesFocus({ codigoAtividadeSimples: '00' })).length === 0, 'provedor: código inválido não vai')

// ── Fiação: provedor (NF-e e NFC-e), montador, cadastro com "?" e migration ──
const focus = ler('src/lib/fiscal/providers/focusnfe.ts')
ok((focus.match(/\.\.\.campoAtividadeSimplesFocus\(item\)/g) ?? []).length === 2, 'provedor: NF-e e NFC-e mandam o cAtivSN pelo módulo')
const builder = ler('src/lib/fiscal/nfe-builder.ts')
ok(/deveInformarAtividadeSimples\(/.test(builder) && /atividadeSimplesDoItem\(/.test(builder),
  'montador da NF-e decide pelo módulo (não deduz código)')
ok(/codigo_atividade_simples/.test(builder) && /if \(!ativErr\)/.test(builder),
  'montador lê o código do cadastro em consulta tolerante (não quebra sem a coluna)')
const form = ler('src/components/cadastros/ProdutoForm.tsx')
ok(/ajuda="cadastros\.produtos\.atividade_simples"/.test(form), 'cadastro do produto tem o campo com "?" (RD-95)')
const mig = readdirSync(join(raiz, 'supabase/migrations')).filter((f) => f.endsWith('_fiscal_produto_atividade_simples_cativsn.sql'))
ok(mig.length === 1, 'migration da coluna existe (uma só)')
if (mig.length === 1) {
  const sql = ler(`supabase/migrations/${mig[0]}`)
  ok(/'cadastros\.produtos\.atividade_simples'/.test(sql), 'migration grava a ajuda do campo')
  ok(/IN \('01','02','03','04','90'\)/.test(sql), 'CHECK da coluna = domínio do XSD')
  ok(!/\bDEFAULT\b/i.test(sql.replace(/--.*$/gm, '')), 'coluna sem default (o ERP não escolhe o código)')
}

if (falhas) {
  console.error(`\n${falhas} falha(s) no cAtivSN (NT 2026.005).`)
  process.exit(1)
}
console.log('\ncAtivSN (NT 2026.005 · PL_010i v1.02): OK')
