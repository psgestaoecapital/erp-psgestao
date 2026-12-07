// Gate — PR B · "KM: <valor>" na observação da NFS-e e na info complementar da NF-e, junto de placa/OS; KM vazio =
// observação exatamente como hoje. Runtime (lib pura) + wiring. Estático, sem rede.
import { readFileSync, existsSync } from 'node:fs'
import { montarObservacoesNfseOS, kmTexto } from '../../src/lib/oficina/observacoesNfseOS'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const rd = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

// kmTexto: só preenchido e > 0
ok(kmTexto(85000) === 'KM: 85.000', 'kmTexto(85000) = "KM: 85.000"')
ok(kmTexto(0) === '' && kmTexto(null) === '' && kmTexto('') === '' && kmTexto(-3) === '', 'KM vazio/0/negativo → sem texto')
ok(kmTexto('120500') === 'KM: 120.500', 'kmTexto aceita string numérica')

// NFS-e: observação com KM junto de OS/placa
const comKm = montarObservacoesNfseOS({ numero: '1234', placa: 'ABC1D23', km: 85000 })
ok(/OS 1234/.test(comKm) && /Placa: ABC1D23/.test(comKm) && /KM: 85\.000/.test(comKm), 'NFS-e: observação traz OS · Placa · KM')
// KM vazio → exatamente como hoje (sem "KM:")
const semKm = montarObservacoesNfseOS({ numero: '1234', placa: 'ABC1D23', km: null })
const hoje = montarObservacoesNfseOS({ numero: '1234', placa: 'ABC1D23' })   // sem o campo km = comportamento anterior
ok(!/KM/.test(semKm) && semKm === hoje, 'NFS-e: KM vazio → observação idêntica à de hoje')

// wiring
const btn = rd('src/components/comum/EmitirNFSeOSButton.tsx')
ok(/select\('cliente_id, numero, marca, modelo, placa, km, veic_veiculo_id'\)/.test(btn), 'EmitirNFSeOSButton lê o km da OS')
const lib = rd('src/lib/oficina/observacoesNfseOS.ts')
ok(/km\?: number \| string \| null/.test(lib) && /export function kmTexto/.test(lib), 'lib: tipo com km + kmTexto exportado')
const builder = rd('src/lib/fiscal/nfe-builder.ts')
ok(/kmTexto\(os\?\.km/.test(builder) && /select\('observacoes_cliente, km'\)/.test(builder), 'NF-e builder: KM na info complementar (só quando preenchido)')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-nfse-km-na-nota OK')
