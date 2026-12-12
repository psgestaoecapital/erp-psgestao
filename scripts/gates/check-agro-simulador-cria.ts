// Gate (CEO 07/12 15:57 e 16:01, P0 · Simulador de compra · modelo CRIA) — cálculo puro, sem rede nem banco.
// 1) Cenário fixo de aceitação do CEO (novilha prenha 380 kg a R$ 15,00/kg, 1º parto em 5 m, 6 partos, prenhez 75%,
//    IEP 14 m, mortalidades 2%/5%, desmama 7 m 197 kg a R$ 18,80, descarte 483 kg a R$ 13,62, R$ 1,49/UA/dia, 10% a.a.;
//    reprodução/sanidade 0, frete e comissão 0): VPL, TIR, payback e preço máximo calculados e TRAVADOS aqui.
// 2) "Quantos bezerros pagam esta matriz" sem taxa (receita/bezerro 3.699, bezerro ao pé 0,4 UA × 210 d, matriz 1 UA,
//    vida 82 meses): margem/bezerro 3.574, bezerros/ano para a manutenção 0,15, bezerros na vida para pagar a comprada
//    1,0 (±0,1); e a versão com a taxa mínima, travada.
// 3) O modelo Engorda continua dando R$ 23,66/kg no cenário dele.
import { calcularCria, validarCria, sensibilidadeCria, bezerrosPagam, vplMensal, mesesAte1oPartoPadrao, CENARIO_CRIA, FATORES_PRENHEZ, FATORES_PRECO_BEZERRO } from '../../src/lib/agro/simuladorCria'
import { calcular, CENARIO_ACEITACAO } from '../../src/lib/agro/simuladorCompra'

let falhas = 0
const ok = (cond: boolean, msg: string) => {
  if (cond) console.log(`✓ ${msg}`)
  else { falhas++; console.error(`✗ ${msg}`) }
}
const perto = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol + 1e-9

// ── 1) cenário fixo do CEO, valores travados (gravados na PR) ──
const r = calcularCria(CENARIO_CRIA)
ok(validarCria(CENARIO_CRIA).length === 0, 'cenário Cria do CEO é válido')
ok(r.horizonte_meses === 82, `vida de 82 meses (1º parto no mês 5 + 5 × 14 + desmama 7) (deu ${r.horizonte_meses})`)
ok(perto(r.vpl, 5625.55, 0.01), `VPL a 10% a.a. pagando R$ 5.700,00 = R$ 5.625,55 (deu ${r.vpl.toFixed(2)})`)
ok(r.tir_ano != null && perto(r.tir_ano * 100, 31.73, 0.01), `TIR = 31,73% a.a. (deu ${r.tir_ano == null ? 'null' : (r.tir_ano * 100).toFixed(2)})`)
ok(r.payback_mes === 40, `payback no mês 40 (deu ${r.payback_mes})`)
ok(perto(r.preco_max_cabeca, 11325.55, 0.01), `preço máximo R$ 11.325,55 por cabeça (deu ${r.preco_max_cabeca.toFixed(2)})`)
ok(perto(r.preco_max_kg, 29.80, 0.01), `preço máximo R$ 29,80/kg (deu ${r.preco_max_kg.toFixed(4)})`)
ok(perto(r.preco_max_arroba, 894.12, 0.01), `preço máximo R$ 894,12/@ de reposição (deu ${r.preco_max_arroba.toFixed(2)})`)
ok(perto(r.bezerros_esperados, 4.24, 0.01), `bezerros desmamados esperados 4,24 (deu ${r.bezerros_esperados.toFixed(4)})`)
ok(perto(r.custo_por_bezerro, 930.87, 0.01), `custo por bezerro desmamado R$ 930,87 (deu ${r.custo_por_bezerro.toFixed(2)})`)

// propriedades do modelo
const fluxo = r.meses.map((m) => m.saldo)
ok(perto(vplMensal(fluxo, r.tma_mensal), r.vpl, 1e-6), 'VPL = soma do fluxo mensal descontado')
ok(r.tir_ano != null && perto(vplMensal(fluxo, Math.pow(1 + r.tir_ano, 1 / 12) - 1), 0, 1e-3), 'à TIR o VPL zera')
const noMax = calcularCria({ ...CENARIO_CRIA, preco: r.preco_max_kg })
ok(perto(noMax.vpl, 0, 1e-6), 'pagando o preço máximo o VPL zera (definição do preço máximo)')
const comCom = calcularCria({ ...CENARIO_CRIA, comissao_pct: 3, frete: 80 })
ok(perto(calcularCria({ ...CENARIO_CRIA, comissao_pct: 3, frete: 80, preco: comCom.preco_max_kg }).vpl, 0, 1e-6), 'com comissão e frete o preço máximo também zera o VPL')
ok(perto(r.anos[r.anos.length - 1].acumulado, r.meses[r.meses.length - 1].acumulado, 1e-6), 'tabela ano a ano fecha com o acumulado mensal')
ok(perto(calcularCria({ ...CENARIO_CRIA, preco_unidade: 'cabeca', preco: 5700 }).vpl, r.vpl, 1e-6) && perto(calcularCria({ ...CENARIO_CRIA, preco_unidade: 'arroba', preco: 450 }).vpl, r.vpl, 1e-6), 'preço em R$/cabeça ou R$/@ (reposição) dá o mesmo VPL')
ok(mesesAte1oPartoPadrao('novilha_vazia', 18) === 15 && mesesAte1oPartoPadrao('novilha_prenha', 26) === 5 && mesesAte1oPartoPadrao('vaca_com_cria', 40) === 0, 'meses até o 1º parto padrão: vazia 24 m + 9; prenha 5; com cria 0')

// sensibilidade 4 × 3
const s = sensibilidadeCria(CENARIO_CRIA)
ok(s.length === FATORES_PRENHEZ.length && s.every((l) => l.length === FATORES_PRECO_BEZERRO.length), 'sensibilidade 4 linhas (prenhez 60–90%) × 3 colunas (preço do bezerro −10/0/+10%)')
ok(s[0][1].preco_max_cabeca < s[3][1].preco_max_cabeca && s[1][0].preco_max_cabeca < s[1][2].preco_max_cabeca, 'mais prenhez e bezerro mais caro → preço máximo maior')
ok(validarCria({ ...CENARIO_CRIA, preco_descarte_kg: NaN }).some((x) => x.campo === 'preco_descarte_kg'), 'sem preço do descarte não calcula')

// ── 2) Quantos bezerros pagam esta matriz ──
const b = bezerrosPagam(CENARIO_CRIA, r, { receita_bezerro: 3699, idade_1o_parto_propria: 33 })
ok(b.dias_ate_desmama === 210 && perto(b.custo_pe, 125.16, 0.001), `bezerro ao pé 0,4 UA × R$ 1,49 × 210 d = R$ 125,16 (deu ${b.custo_pe.toFixed(2)})`)
ok(perto(Math.round(b.margem), 3574, 0), `margem por bezerro R$ 3.574 (deu ${b.margem.toFixed(2)})`)
ok(perto(b.custo_anual, 543.85, 0.001), `custo anual da matriz 1 UA × R$ 1,49 × 365 = R$ 543,85 (deu ${b.custo_anual.toFixed(2)})`)
ok(perto(Math.round(b.bezerros_ano_manutencao * 100) / 100, 0.15, 0), `bezerros por ano para a manutenção 0,15 (deu ${b.bezerros_ano_manutencao.toFixed(4)})`)
ok(b.comprada.vida_meses === 82 && perto(b.comprada.necessarios, 1.0, 0.1), `bezerros na vida para pagar a comprada 1,0 ±0,1 (deu ${b.comprada.necessarios.toFixed(4)})`)
ok(b.comprada.necessarios_com_taxa != null && perto(b.comprada.necessarios_com_taxa, 1.75, 0.01), `com a taxa mínima de 10% a.a.: 1,75 bezerro (deu ${b.comprada.necessarios_com_taxa?.toFixed(4)})`)
ok(b.comprada.parto_paga === 2 && b.comprada.mes_paga === 26, `a comprada se paga no 2º parto, mês 26 (deu ${b.comprada.parto_paga}º, mês ${b.comprada.mes_paga})`)
ok(perto(b.custo_novilha_propria, 4582.76, 0.01), `novilha própria no 1º parto: R$ 3.699 + 26 meses de recria = R$ 4.582,76 (deu ${b.custo_novilha_propria.toFixed(2)})`)
ok(b.propria.vida_meses === 77 && perto(b.propria.necessarios, 0.64, 0.01), `criada em casa: 0,64 bezerro na vida (deu ${b.propria.necessarios.toFixed(4)})`)
ok(b.mais_barata === 'propria' && perto(b.diferenca_por_bezerro, 333.27, 0.01), `criar em casa sai R$ 333,27 mais barato por bezerro (deu ${b.mais_barata}, ${b.diferenca_por_bezerro.toFixed(2)})`)

// ── 3) Engorda intacta ──
ok(perto(Math.round(calcular(CENARIO_ACEITACAO).preco_max_kg * 100) / 100, 23.66, 0), 'modelo Engorda continua dando R$ 23,66/kg no cenário dele')

if (falhas) { console.error(`\n${falhas} falha(s) no simulador de compra · modelo Cria`); process.exit(1) }
console.log('✓ simulador de compra · modelo Cria: cenário do CEO travado e conta dos bezerros conferida')
