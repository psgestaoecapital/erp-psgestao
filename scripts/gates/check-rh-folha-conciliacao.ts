// Gate (CEO 02/12) — CASAR planilha × PDF da folha do Domínio (passo 5 da spec
// docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md). Prova, sem rede e sem banco,
// que a conciliação casa por matrícula, mostra a diferença dos totais SEM acertar
// número e separa quem está em só uma das fontes. Dados SINTÉTICOS.
import {
  conciliarPlanilhaPdf, type LinhaPlanilha,
} from '../../src/lib/folha/conciliacao'
import type { ReciboFuncionario } from '../../src/lib/folha/recibo-pdf'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

function recibo(mat: string, vencimentos: number, nome = `FUNC ${mat}`): ReciboFuncionario {
  return {
    matricula: mat, nome, cbo: null, cargo: null, departamento_cod: null, filial_cod: null,
    admissao: null, tipo: null, salario_base: null,
    total_vencimentos: vencimentos, total_descontos: 0, liquido: vencimentos,
    base_inss: null, base_fgts: null, base_irrf: null, fgts_mes: null, verbas: [],
  }
}
function lp(matricula: string, remuneracao: number, nome?: string): LinhaPlanilha {
  return { matricula, remuneracao, nome: nome ?? null }
}

// 1) Casa por matrícula e mostra o delta (planilha − PDF), sem acertar.
{
  const c = conciliarPlanilhaPdf({
    planilha: [lp('28', 5000), lp('29', 3000)],
    recibos: [recibo('28', 4767.03), recibo('29', 3000)],
  })
  ok(c.qtd_casados === 2, 'casa as 2 matrículas presentes nas duas fontes')
  const m28 = c.casados.find((x) => x.matricula === '28')!
  ok(Math.abs(m28.delta - 232.97) < 0.001, 'delta da 28 = 5000 − 4767,03 = 232,97 (mostrado, não acertado)')
  ok(c.casados.find((x) => x.matricula === '29')!.delta === 0, 'delta 0 quando planilha = PDF')
}

// 2) Só na planilha (pró-labore/afastado/rescisão): sinaliza, não casa.
{
  const c = conciliarPlanilhaPdf({
    planilha: [lp('28', 5000), lp('99', 2000, 'PRO LABORE')],
    recibos: [recibo('28', 5000)],
  })
  ok(c.so_na_planilha.length === 1 && c.so_na_planilha[0].matricula === '99', 'matrícula só na planilha entra em so_na_planilha')
  ok(c.so_no_pdf.length === 0, 'nada só no PDF neste caso')
}

// 3) Só no PDF (incomum): sinaliza para conferir.
{
  const c = conciliarPlanilhaPdf({
    planilha: [lp('28', 5000)],
    recibos: [recibo('28', 5000), recibo('150', 1000)],
  })
  ok(c.so_no_pdf.length === 1 && c.so_no_pdf[0].matricula === '150', 'matrícula só no PDF entra em so_no_pdf')
}

// 4) Totais das duas fontes e delta sobre os casados (exemplo da spec: planilha
//    577.208 × PDF 502.879 nos casados).
{
  const c = conciliarPlanilhaPdf({
    planilha: [lp('1', 577208)],
    recibos: [recibo('1', 502879)],
  })
  ok(c.total_remuneracao_planilha === 577208 && c.total_vencimentos_pdf === 502879, 'totais das duas fontes conferem')
  ok(c.delta_casados === 74329, 'delta dos casados = 577.208 − 502.879 = 74.329')
}

// 5) Matrícula vazia não casa por engano; contagens por fonte.
{
  const c = conciliarPlanilhaPdf({
    planilha: [lp('28', 5000), lp('', 100)],
    recibos: [recibo('28', 5000), recibo('', 50)],
  })
  ok(c.qtd_planilha === 1 && c.qtd_pdf === 1, 'matrícula vazia é ignorada na contagem das duas fontes')
  ok(c.qtd_casados === 1, 'só a matrícula preenchida casa')
}

if (falhas) { console.error(`\ncheck-rh-folha-conciliacao: ${falhas} falha(s)`); process.exit(1) }
console.log('\nConciliação planilha × PDF da folha (RH folha PDF, passo 5): ok')
