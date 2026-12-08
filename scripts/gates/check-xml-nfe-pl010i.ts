// Gate — RD-107 · XML da NF-e/NFC-e validado no pacote PL_010i v1.02 (NT 2025.002 v1.60 RTC).
// Estático: sem rede nem banco. Prova (1) que os .xsd do pacote continuam byte a byte como recebidos (sha256 do
// README), (2) a escolha do pacote (nota nova → PL_010i; autorizada → v1.30 e depois PL_010i), (3) que o validador
// de fato reprova um XML inválido e (4) que todo XML da DEMO GE em tests/fixtures/nfe-xml/demo-ge valida no PL_010i.
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pacotesXsdNfe, schemaRaizNfe, PACOTE_XSD_NFE_ATUAL, PACOTE_XSD_NFE_HISTORICO } from '../../src/lib/fiscal/xsdPacoteNfe'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// (1) integridade do pacote: cada linha "| `arquivo` | data | `sha256` |" do README bate com o arquivo
const base = 'docs/fiscal/xsd/nfe/PL_010i_v1.02'
const readme = readFileSync(`${base}/README.md`, 'utf8')
const linhas = [...readme.matchAll(/^\| `([^`]+\.xsd)` \| [^|]+ \| `([0-9a-f]{64})` \|/gm)]
ok(linhas.length === 26, `README lista o sha256 dos 26 .xsd (achou ${linhas.length})`)
for (const [, arq, sha] of linhas) {
  const p = existsSync(`${base}/NFe/${arq}`) ? `${base}/NFe/${arq}` : `${base}/Evento/${arq}`
  const real = existsSync(p) ? createHash('sha256').update(readFileSync(p)).digest('hex') : ''
  ok(real === sha, `${p} sem alteração (sha256 do README)`)
}

// (2) escolha do pacote
ok(JSON.stringify(pacotesXsdNfe({ autorizada: false })) === JSON.stringify([PACOTE_XSD_NFE_ATUAL]), 'nota nova valida no PL_010i')
ok(JSON.stringify(pacotesXsdNfe({ autorizada: true })) === JSON.stringify([PACOTE_XSD_NFE_HISTORICO, PACOTE_XSD_NFE_ATUAL]), 'nota autorizada: v1.30 e depois PL_010i')
ok(existsSync(schemaRaizNfe(PACOTE_XSD_NFE_ATUAL)) && existsSync(schemaRaizNfe(PACOTE_XSD_NFE_HISTORICO)), 'schema raiz dos dois pacotes existe')

// (3) e (4) xmllint
const temXmllint = spawnSync('xmllint', ['--version']).status === 0
const fixDir = 'tests/fixtures/nfe-xml/demo-ge'
const fixtures = existsSync(fixDir) ? readdirSync(fixDir).filter((n) => n.endsWith('.xml')) : []
if (!temXmllint) {
  ok(fixtures.length === 0, 'xmllint ausente: só passa se não houver XML da DEMO para validar')
  console.log('· xmllint não está neste ambiente; validação real pulada')
} else {
  const tmp = mkdtempSync(join(tmpdir(), 'xmlnfe-'))
  const invalido = join(tmp, 'invalido.xml')
  writeFileSync(invalido, '<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="http://www.portalfiscal.inf.br/nfe"/>')
  for (const pac of ['atual', 'historico']) {
    const r = spawnSync('bash', ['scripts/fiscal/validar-xml-nfe.sh', '--pacote', pac, invalido], { encoding: 'utf8' })
    ok(r.status === 1 && /infNFe/.test(r.stderr), `validador (${pac}) reprova NFe vazia apontando o campo (infNFe)`)
  }
  if (fixtures.length === 0) console.log('· nenhum XML da DEMO GE em ' + fixDir + ' ainda (gate da PR C aguarda os XMLs)')
  for (const f of fixtures) {
    const r = spawnSync('bash', ['scripts/fiscal/validar-xml-nfe.sh', '--pacote', 'atual', join(fixDir, f)], { encoding: 'utf8' })
    ok(r.status === 0, `${f} valida no PL_010i v1.02${r.status === 0 ? '' : ': ' + (r.stderr || '').trim().split('\n').slice(0, 5).join(' | ')}`)
  }
}

if (falhas) { console.error(`✗ check-xml-nfe-pl010i: ${falhas} falha(s)`); process.exit(1) }
console.log('✓ check-xml-nfe-pl010i')
