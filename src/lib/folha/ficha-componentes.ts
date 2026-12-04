// RH · Folha do Domínio — SUGESTÃO dos componentes da ficha de custo a partir do
// recibo (passo 6 da spec docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md,
// CEO 02/12): "a sugestão passa a vir do PDF, com salário base + cada adicional
// (quinquênio, insalubridade, adicional noturno, média de horas extras) como
// componentes. As chaves de incidência continuam 'a confirmar'. Ninguém redigita
// a ficha."
//
// Parte PURA e testável: a partir de UM recibo já lido e conferido, devolve os
// componentes SUGERIDOS para a ficha de custo. NÃO grava nada e NÃO altera a lógica
// de custo existente (src/lib/hub/custoMaoObra.ts) — só sugere; o RH/dev de núcleo
// liga na ficha depois. Sem rede, sem banco, sem segredo.
//
// Só PROVENTOS (vencimento > 0) compõem o custo. Descontos (INSS, IRRF, faltas) são
// do empregado, não entram como componente de custo. A verba de SALÁRIO BASE / HORAS
// NORMAIS não vira componente à parte: ela JÁ está no `salario_base`, para não
// contar o salário duas vezes.

import type { ReciboFuncionario, ReciboVerba } from './recibo-pdf'

export type TipoComponente =
  | 'salario_base'
  | 'quinquenio'
  | 'insalubridade'
  | 'periculosidade'
  | 'adicional_noturno'
  | 'horas_extras'
  | 'outro_provento'

export type ComponenteFicha = {
  tipo: TipoComponente
  /** descrição legível (verba de origem, ou "Salário base"). */
  descricao: string
  valor: number
  /** horas quando faz sentido (extras); senão null. */
  referencia_horas: number | null
  /** spec: as chaves de incidência continuam a confirmar pelo RH. */
  incidencia: 'a confirmar'
}

const round2 = (v: number): number => Math.round(v * 100) / 100

// Padrões por tipo, avaliados NESTA ordem (o primeiro que casa vence).
const PADROES: { tipo: Exclude<TipoComponente, 'salario_base' | 'outro_provento'>; re: RegExp }[] = [
  { tipo: 'quinquenio', re: /QUINQU[ÊE]NIO|ANU[ÊE]NIO/i },
  { tipo: 'insalubridade', re: /INSALUBR/i },
  { tipo: 'periculosidade', re: /PERICUL/i },
  { tipo: 'adicional_noturno', re: /NOTURN/i },
  { tipo: 'horas_extras', re: /\bEXTRA/i },
]

// Verba que REPRESENTA o salário base (não vira componente à parte).
const RE_BASE = /HORAS?\s+NORMAIS|SAL[ÁA]RIO\s*(BASE|CONTRATUAL)?|ORDENADO|MENSALISTA|VENCIMENTO\s+BASE/i

function classificar(v: ReciboVerba): TipoComponente | null {
  if (RE_BASE.test(v.descricao)) return null // já contabilizado no salário base
  for (const p of PADROES) {
    if (p.re.test(v.descricao)) return p.tipo
  }
  return 'outro_provento'
}

/**
 * Componentes sugeridos da ficha de custo a partir de um recibo. Determinístico e
 * sem efeito colateral. As horas extras são AGREGADAS num só componente (soma de
 * valores e de horas). O salário base vem de `recibo.salario_base` (ou, se ausente,
 * da verba de HORAS NORMAIS / salário).
 */
export function componentesDaFicha(recibo: ReciboFuncionario): ComponenteFicha[] {
  const out: ComponenteFicha[] = []

  // 1) Salário base: do campo do recibo; se faltar, da verba de base.
  let base = recibo.salario_base
  if (base == null) {
    const vb = recibo.verbas.find((v) => v.vencimento > 0 && RE_BASE.test(v.descricao))
    if (vb) base = vb.vencimento
  }
  if (base != null && base > 0) {
    out.push({ tipo: 'salario_base', descricao: 'Salário base', valor: round2(base), referencia_horas: null, incidencia: 'a confirmar' })
  }

  // 2) Demais proventos classificados; horas extras agregadas.
  let extrasValor = 0
  let extrasHoras = 0
  let temExtras = false

  for (const v of recibo.verbas) {
    if (v.vencimento <= 0) continue // só proventos compõem o custo
    const tipo = classificar(v)
    if (tipo == null) continue // é a própria base
    if (tipo === 'horas_extras') {
      temExtras = true
      extrasValor += v.vencimento
      if (v.referencia_horas != null) extrasHoras += v.referencia_horas
      continue
    }
    out.push({ tipo, descricao: v.descricao.trim(), valor: round2(v.vencimento), referencia_horas: v.referencia_horas, incidencia: 'a confirmar' })
  }

  if (temExtras) {
    out.push({
      tipo: 'horas_extras',
      descricao: 'Horas extras (soma do mês)',
      valor: round2(extrasValor),
      referencia_horas: extrasHoras > 0 ? round2(extrasHoras) : null,
      incidencia: 'a confirmar',
    })
  }

  return out
}

/** Soma dos componentes sugeridos (conferência rápida na tela). */
export function somaComponentes(componentes: ComponenteFicha[]): number {
  return round2(componentes.reduce((s, c) => s + c.valor, 0))
}
