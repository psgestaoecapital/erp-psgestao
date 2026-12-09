/**
 * Gate (RD-107) — notas de antecipação de pagamento referenciadas na nota de entrega (grupo VD da NT 2025.002 v1.60,
 * pacote PL_010i v1.02). Prova src/lib/fiscal/rtcAntecipacao.ts contra VD01-10 (1146), VD03-05 (1339), VD03-10 (1340),
 * VD03-20 (1341), VD03-30 (1342), o padrão TChNFe do XSD e o campo do provedor (raiz da nota).
 *
 *   tsx scripts/gates/check-rtc-antecipacao.ts   (ou `npm run gates -- rtc-antecipacao`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  camposAntecipacaoFocus,
  chavesAntecipacaoUnicas,
  conferirAntecipacaoNota,
  conferirChaveAntecipacao,
  dvChaveNumerica,
  normalizarChaveAcesso,
} from '../../src/lib/fiscal/rtcAntecipacao'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else console.log(`✓ ${msg}`)
}
const raiz = join(__dirname, '../..')

// ── Padrão do XSD (TChNFe) e posição do grupo (item) ──
const tipos = readFileSync(join(raiz, 'docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/tiposBasico_v4.00.xsd'), 'utf8')
const m = tipos.match(/name="TChNFe"[\s\S]*?<xs:pattern value="([^"]+)"/)
ok(m?.[1] === '[0-9]{6}[0-9A-Z]{12}[0-9]{26}', `XSD: TChNFe = ${m?.[1]}`)
const leiaute = readFileSync(join(raiz, 'docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd'), 'utf8')
ok((leiaute.match(/name="gPagAntecipado"/g) ?? []).length === 2, 'XSD: gPagAntecipado existe no cabeçalho e no item (os dois aceitos até BC01-10)')
ok(/name="gRefNFe" maxOccurs="99"/.test(leiaute), 'XSD: gRefNFe até 99 ocorrências')

// DV independente (módulo 11, pesos 2..9 da direita) para montar chaves de teste
function dvRef(c43: string): number {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9]
  let s = 0
  c43.split('').reverse().forEach((d, i) => { s += Number(d) * pesos[i % 8] })
  const r = s % 11
  return r < 2 ? 0 : 11 - r
}
const montar = (corpo43: string) => corpo43 + String(dvRef(corpo43))
// UF 42 · 2612 · CNPJ fictício · modelo 55 · série 001 · nº 123 · tpEmis 1 · cNF
const base55 = '42' + '2612' + '11222333000181' + '55' + '001' + '000000123' + '1' + '12345678'
const chave55 = montar(base55)
const chave55b = montar(base55.slice(0, 34) + '1' + '87654321')
const chave65 = montar(base55.slice(0, 20) + '65' + base55.slice(22))

ok(base55.length === 43 && chave55.length === 44, 'chave de teste com 44 posições')
ok(dvChaveNumerica(base55) === dvRef(base55), 'DV do módulo = cálculo independente')
ok(conferirChaveAntecipacao(chave55).length === 0, 'chave 55 válida passa')
ok(normalizarChaveAcesso(` ${chave55.match(/.{1,4}/g)!.join(' ')} `) === chave55, 'chave colada do DANFE (com espaços) é normalizada')
ok(conferirChaveAntecipacao(chave55.match(/.{1,4}/g)!.join('.')).length === 0, 'chave com pontos passa depois de normalizada')

const regra = (f: ReturnType<typeof conferirChaveAntecipacao>) => f.map((x) => `${x.regra}:${x.codigo ?? '-'}`).join(',')
ok(regra(conferirChaveAntecipacao(chave55.slice(0, 43))) === 'VD03-10:1340', 'VD03-10: 43 posições → 1340')
ok(regra(conferirChaveAntecipacao(chave55.slice(0, 43) + String((Number(chave55[43]) + 1) % 10))) === 'VD03-10:1340', 'VD03-10: DV errado → 1340')
ok(regra(conferirChaveAntecipacao(montar('99' + base55.slice(2)))) === 'VD03-10:1340', 'VD03-10: UF inexistente → 1340')
ok(regra(conferirChaveAntecipacao(montar(base55.slice(0, 4) + '13' + base55.slice(6)))) === 'VD03-10:1340', 'VD03-10: mês 13 → 1340')
ok(regra(conferirChaveAntecipacao(chave65)) === 'VD03-20:1341', 'VD03-20: chave de NFC-e (65) → 1341')
ok(regra(conferirChaveAntecipacao(chave55, chave55)) === 'VD03-30:1342', 'VD03-30: a própria chave → 1342')
{
  const alfa = '42' + '2612' + '12ABC34500DE' + '35' + '55' + '001' + '000000123' + '1' + '12345678' + '0'
  ok(alfa.length === 44 && conferirChaveAntecipacao(alfa).length === 0,
    'CNPJ alfanumérico: passa no formato; DV "a confirmar" (não rejeita)')
}

// ── Conjunto da nota ──
const regras = (f: ReturnType<typeof conferirAntecipacaoNota>) => f.map((x) => `${x.regra}:${x.codigo ?? '-'}`).join(',')
ok(conferirAntecipacaoNota({ modelo: 55, chaves: [] }).length === 0, 'sem chaves: nada a conferir')
ok(conferirAntecipacaoNota({ modelo: 55, chaves: [chave55, chave55b] }).length === 0, 'duas chaves válidas passam')
ok(regras(conferirAntecipacaoNota({ modelo: 65, chaves: [chave55] })) === 'VD01-10:1146', 'VD01-10: NFC-e com antecipação → 1146')
ok(regras(conferirAntecipacaoNota({ modelo: 55, chaves: [chave55, ` ${chave55} `] })) === 'VD03-05:1339', 'VD03-05: chave repetida → 1339')
ok(regras(conferirAntecipacaoNota({ modelo: 55, chaves: Array.from({ length: 100 }, () => chave55) })).startsWith('XSD-maximo'),
  'mais de 99 chaves → limite do schema')
ok(JSON.stringify(chavesAntecipacaoUnicas([chave55, chave55, '', null, chave55b])) === JSON.stringify([chave55, chave55b]),
  'chaves únicas, sem vazias, na ordem')

// ── Provedor (raiz da nota; nome do CEO 08/12) ──
ok(Object.keys(camposAntecipacaoFocus({ modelo: 55, chaves: [] })).length === 0, 'provedor: sem chave não manda nada')
ok(Object.keys(camposAntecipacaoFocus({ modelo: 65, chaves: [chave55] })).length === 0, 'provedor: NFC-e nunca manda')
ok(JSON.stringify(camposAntecipacaoFocus({ modelo: 55, chaves: [chave55, chave55] })) ===
  JSON.stringify({ chaves_nfe_antecipacao_pagamento: [{ chave_nfe: chave55 }] }),
  'provedor: chaves_nfe_antecipacao_pagamento[].chave_nfe, sem repetir')

// ── Fiação: card do pedido (com "?"), rota (confere antes de montar), montador (só nota normal de saída) e provedor ──
{
  const ler = (f: string) => readFileSync(join(raiz, f), 'utf8')
  const card = ler('src/components/comum/NFeCard.tsx')
  ok(/chave="otc\.nfe\.notas_antecipacao"/.test(card), 'card da NF-e do pedido: campo com "?" (RD-95)')
  ok(/falhasAntecipacao\.length > 0/.test(card), 'card: chave inválida trava o botão de emitir')
  const rota = ler('src/app/api/fiscal/nfe/emitir/route.ts')
  ok(/conferirAntecipacaoNota\(\{ modelo: 55, chaves: (body\.)?chavesAntecipacao \}\)/.test(rota) && rota.indexOf('conferirAntecipacaoNota({') < rota.indexOf('buildNFeRequest('), 'rota: confere as chaves (digitadas e as do pedido) antes de montar')
  const builder = ler('src/lib/fiscal/nfe-builder.ts')
  ok(/finalidade === 'normal' && !tpNFEntrada0 && input\.chavesAntecipacao/.test(builder), 'montador: só nota normal de saída leva antecipação')
  const focus = ler('src/lib/fiscal/providers/focusnfe.ts')
  ok((focus.match(/camposAntecipacaoFocus\(\{ modelo: 55, chaves: req\.chavesAntecipacao \}\)/g) ?? []).length === 1,
    'provedor: só a NF-e (55) manda, uma vez, na raiz')
  const mig = readdirSync(join(raiz, 'supabase/migrations')).filter((f) => f.endsWith('_ajuda_nfe_notas_antecipacao_vd.sql'))
  ok(mig.length === 1, 'migration da ajuda existe (uma só)')
  const sql = mig.length ? ler(`supabase/migrations/${mig[0]}`) : ''
  ok(sql.includes("'otc.nfe.notas_antecipacao'"), 'migration grava a ajuda do campo')
}

if (falhas) {
  console.error(`\n${falhas} falha(s) nas notas de antecipação (grupo VD).`)
  process.exit(1)
}
console.log('\nAntecipação de pagamento (NT 2025.002 v1.60 · grupo VD): OK')
