// Gate PP3 (CEO 29/11) — regras PURAS do padrão de tela medido no navegador (src/lib/dev/padraoTela.ts).
// Testa os 6 critérios do RD-106 e a nota 0–100 que o spec grava em erp_auditor_matriz_resultados. Sem rede, sem DOM.
import {
  avaliarTela, familiaFinal, temFamiliaGenerica, MAX_TAMANHOS_FONTE, type MedidaTela,
} from '../../src/lib/dev/padraoTela'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// Medida LIMPA: passa nos 6 critérios.
const limpa: MedidaTela = {
  rota: '/dashboard/pm/exemplo',
  familias: ['Inter, system-ui, sans-serif', '"IBM Plex Mono", monospace'],
  tamanhos: [12, 13, 14, 16, 20],
  fundos: ['rgb(250, 247, 242)'],
  fundoEsperado: 'rgb(250, 247, 242)',
  maxWidthsInternos: 0,
  emojis: [],
  hexInline: [],
}

// familiaFinal / temFamiliaGenerica
ok(familiaFinal('Inter, system-ui, sans-serif') === 'sans-serif', 'familiaFinal pega o último token da pilha')
ok(familiaFinal('"IBM Plex Mono", monospace') === 'monospace', 'familiaFinal tira aspas')
ok(temFamiliaGenerica('Inter, sans-serif') && !temFamiliaGenerica('Inter'), 'genérica só quando termina em família CSS genérica')
ok(!temFamiliaGenerica(''), 'string vazia não é genérica')

// Tela limpa → nota 100, 0 bugs.
const a0 = avaliarTela(limpa)
ok(a0.score_pct === 100 && a0.ok && a0.bugs.length === 0, `tela limpa → 100 e sem bugs (${a0.score_pct})`)
ok(a0.criterios.length === 6, '6 critérios avaliados')

// (a) família sem genérica → falha só o critério familia; nota = 5/6.
const semGen = avaliarTela({ ...limpa, familias: ['Inter', 'Arial, sans-serif'] })
ok(!semGen.criterios.find((c) => c.id === 'familia')!.ok && semGen.score_pct === 83, `fonte sem genérica reprova 'familia' (${semGen.score_pct})`)

// (b) fundo diferente do --ps-fundo → reprova 'fundo'.
const fundoFora = avaliarTela({ ...limpa, fundos: ['rgb(250, 247, 242)', 'rgb(12, 12, 10)'] })
ok(!fundoFora.criterios.find((c) => c.id === 'fundo')!.ok, "fundo fora de --ps-fundo reprova 'fundo'")
// sem --ps-fundo conhecido: 1 superfície passa, 2+ reprovam.
ok(avaliarTela({ ...limpa, fundoEsperado: null, fundos: ['rgb(1,1,1)'] }).criterios.find((c) => c.id === 'fundo')!.ok, 'sem --ps-fundo: 1 superfície passa')
ok(!avaliarTela({ ...limpa, fundoEsperado: null, fundos: ['rgb(1,1,1)', 'rgb(2,2,2)'] }).criterios.find((c) => c.id === 'fundo')!.ok, 'sem --ps-fundo: 2 superfícies reprovam')

// (c) max-width interno → reprova 'largura'.
ok(!avaliarTela({ ...limpa, maxWidthsInternos: 2 }).criterios.find((c) => c.id === 'largura')!.ok, "max-w interno reprova 'largura'")

// (d) mais de 5 tamanhos → reprova 'tamanhos'.
const seisTam = avaliarTela({ ...limpa, tamanhos: [11, 12, 13, 14, 16, 20] })
ok(!seisTam.criterios.find((c) => c.id === 'tamanhos')!.ok && MAX_TAMANHOS_FONTE === 5, '6 tamanhos de fonte reprova (máx. 5)')
ok(avaliarTela({ ...limpa, tamanhos: [11, 12, 13, 14, 16] }).criterios.find((c) => c.id === 'tamanhos')!.ok, 'exatamente 5 tamanhos passa')

// (e) emoji como ícone → reprova 'emoji'.
ok(!avaliarTela({ ...limpa, emojis: ['📊', '✅'] }).criterios.find((c) => c.id === 'emoji')!.ok, "emoji reprova 'emoji'")

// (f) cor cravada inline → reprova 'hex'.
ok(!avaliarTela({ ...limpa, hexInline: ['#0C0C0A'] }).criterios.find((c) => c.id === 'hex')!.ok, "cor inline reprova 'hex'")

// Tela ruim em tudo → nota 0 e 6 bugs.
const ruim = avaliarTela({
  rota: '/x', familias: ['Inter'], tamanhos: [10, 11, 12, 13, 14, 15, 16], fundos: ['rgb(1,1,1)', 'rgb(2,2,2)'],
  fundoEsperado: 'rgb(250,247,242)', maxWidthsInternos: 3, emojis: ['🚀'], hexInline: ['#fff', 'rgb(0,0,0)'],
})
ok(ruim.score_pct === 0 && ruim.bugs.length === 6, `tela ruim em tudo → 0 e 6 bugs (${ruim.score_pct}/${ruim.bugs.length})`)

if (falhas) { console.error(`\ncheck-pp3-padrao-tela: ${falhas} falha(s)`); process.exit(1) }
console.log('\nPP3 padrão de tela (regras puras): ok')
