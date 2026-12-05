// IND 02 (CEO 30/11) — Kit BI PS: motor de diagnóstico. Extraído do motor-v5 do BI Comercial, generalizado:
// o BI declara REGRAS (limiar + texto + ação), o motor avalia contra o contexto do período e devolve as 3
// colunas (Alerta, Oportunidade, Ação). Determinístico, sem rede, sem React. Cada BI tem suas regras.

export type ColunaDiagnostico = 'alerta' | 'oportunidade' | 'acao'

/** Uma regra de diagnóstico de um BI. `ativa` decide pelo limiar; `texto` descreve; `acao` (opcional)
 *  empilha também na coluna Ação (o padrão "risco → o que fazer" do Comercial). */
export type RegraDiagnostico<Ctx> = {
  coluna: ColunaDiagnostico
  ativa: (ctx: Ctx) => boolean
  texto: (ctx: Ctx) => string
  acao?: (ctx: Ctx) => string | null
}

export type ResultadoDiagnostico = {
  alertas: string[]
  oportunidades: string[]
  acoes: string[]
}

/** Avalia as regras do BI contra o contexto e monta as 3 colunas. Regra que estoura é ignorada (fail-safe). */
export function avaliarDiagnostico<Ctx>(ctx: Ctx, regras: RegraDiagnostico<Ctx>[]): ResultadoDiagnostico {
  const r: ResultadoDiagnostico = { alertas: [], oportunidades: [], acoes: [] }
  for (const regra of regras) {
    let ok = false
    try { ok = regra.ativa(ctx) } catch { ok = false }
    if (!ok) continue
    let txt = ''
    try { txt = regra.texto(ctx) } catch { continue }
    if (!txt) continue
    if (regra.coluna === 'alerta') r.alertas.push(txt)
    else if (regra.coluna === 'oportunidade') r.oportunidades.push(txt)
    else r.acoes.push(txt)
    if (regra.acao) {
      let a: string | null = null
      try { a = regra.acao(ctx) } catch { a = null }
      if (a) r.acoes.push(a)
    }
  }
  return r
}

export const diagnosticoVazio: ResultadoDiagnostico = { alertas: [], oportunidades: [], acoes: [] }
