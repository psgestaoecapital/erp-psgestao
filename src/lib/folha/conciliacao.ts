// RH · Folha do Domínio — CASAR a planilha de encargos com o PDF de recibos
// (passo 5 da spec docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md, CEO 02/12).
//
// Parte PURA e testável: a planilha (folha_competencia) e o PDF (recibos lidos)
// casam por MATRÍCULA dentro da mesma competência. A planilha é a fonte dos
// ENCARGOS DA EMPRESA; o PDF, dos DADOS DA PESSOA e das VERBAS. Esta função não
// "acerta" número nenhum (regra da spec): só mostra a diferença dos totais e quem
// está em só uma das fontes, com o motivo, para o RH entender — ex.: a planilha
// tem 20 matrículas a mais (pró-labore, afastados, rescisão) que não vieram no PDF.
//
// Sem rede, sem banco, sem segredo. Trabalha só com matrícula/remuneração/nome.

import type { ReciboFuncionario } from './recibo-pdf'

/** Linha da planilha do Domínio já lida em `folha_competencia`. */
export type LinhaPlanilha = {
  matricula: string
  nome?: string | null
  /** remuneração/total geral da planilha (fonte dos encargos). */
  remuneracao: number
}

export type CasadoFolha = {
  matricula: string
  nome: string
  remuneracao_planilha: number
  vencimentos_pdf: number
  /** planilha − PDF (positivo = planilha maior). Mostrado, nunca "acertado". */
  delta: number
}

export type Conciliacao = {
  /** matrículas presentes nas DUAS fontes, com a diferença dos totais. */
  casados: CasadoFolha[]
  /** na planilha e não no PDF (ex.: pró-labore, afastados, rescisão). */
  so_na_planilha: { matricula: string; nome: string | null; remuneracao: number }[]
  /** no PDF e não na planilha (incomum; sinaliza para o RH conferir). */
  so_no_pdf: { matricula: string; nome: string; vencimentos: number }[]
  qtd_casados: number
  qtd_planilha: number
  qtd_pdf: number
  total_remuneracao_planilha: number
  total_vencimentos_pdf: number
  /** soma planilha − soma PDF sobre os CASADOS (comparável lado a lado). */
  delta_casados: number
}

const cent = (v: number): number => Math.round(v * 100)
const real = (c: number): number => c / 100

/**
 * Casa a planilha com os recibos do PDF por matrícula. Determinístico: a ordem de
 * `casados`/`so_no_pdf` segue a ordem dos recibos; `so_na_planilha` segue a ordem
 * da planilha. Matrícula vazia é ignorada (não casa por engano).
 */
export function conciliarPlanilhaPdf(args: {
  planilha: LinhaPlanilha[]
  recibos: ReciboFuncionario[]
}): Conciliacao {
  const { planilha, recibos } = args

  const planByMat = new Map<string, LinhaPlanilha>()
  for (const l of planilha) {
    const m = l.matricula?.trim()
    if (m) planByMat.set(m, l)
  }

  const casados: CasadoFolha[] = []
  const so_no_pdf: Conciliacao['so_no_pdf'] = []
  const casadasMat = new Set<string>()

  let somaPlanCasados = 0
  let somaPdfCasados = 0

  for (const r of recibos) {
    const mat = r.matricula?.trim()
    if (!mat) continue
    const l = planByMat.get(mat)
    if (l) {
      casadasMat.add(mat)
      const delta = real(cent(l.remuneracao) - cent(r.total_vencimentos))
      casados.push({
        matricula: mat,
        nome: r.nome,
        remuneracao_planilha: l.remuneracao,
        vencimentos_pdf: r.total_vencimentos,
        delta,
      })
      somaPlanCasados += cent(l.remuneracao)
      somaPdfCasados += cent(r.total_vencimentos)
    } else {
      so_no_pdf.push({ matricula: mat, nome: r.nome, vencimentos: r.total_vencimentos })
    }
  }

  const so_na_planilha: Conciliacao['so_na_planilha'] = []
  for (const l of planilha) {
    const mat = l.matricula?.trim()
    if (mat && !casadasMat.has(mat)) {
      so_na_planilha.push({ matricula: mat, nome: l.nome ?? null, remuneracao: l.remuneracao })
    }
  }

  const total_remuneracao_planilha = real(planilha.reduce((s, l) => s + cent(l.remuneracao), 0))
  const total_vencimentos_pdf = real(recibos.reduce((s, r) => s + cent(r.total_vencimentos), 0))

  return {
    casados,
    so_na_planilha,
    so_no_pdf,
    qtd_casados: casados.length,
    qtd_planilha: planByMat.size,
    qtd_pdf: recibos.filter((r) => r.matricula?.trim()).length,
    total_remuneracao_planilha,
    total_vencimentos_pdf,
    delta_casados: real(somaPlanCasados - somaPdfCasados),
  }
}
