// RH · Folha do Domínio — NÚCLEO do leitor de recibos do PDF (CEO 02/12, spec
// docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md). Este módulo é a parte PURA e
// testável do passo 2 (leitor fixo) e também é por onde o passo 3 (IA) revalida:
// a conferência aritmética é a MESMA para o leitor fixo e para a IA.
//
// Aqui NÃO se extrai texto de PDF (isso fica na camada que usa pdfjs-dist, server-
// side) nem se grava nada no banco — só se modela o recibo, tira a 2ª via e se
// confere a aritmética por funcionário. Sem rede, sem banco, sem segredo.
//
// LGPD: o recibo pode trazer banco/agência/conta — este núcleo NÃO carrega esses
// campos (ver `descartarDadosBancarios`), para nunca entrarem no `raw`.

export type ReciboVerba = {
  codigo: string
  descricao: string
  /** referência como veio no PDF (ex.: "227:18" horas, "30" dias, "" vazio). */
  referencia: string
  /** referência convertida para horas decimais quando for HH:MM (227:18 → 227.30). */
  referencia_horas: number | null
  /** valor na coluna de VENCIMENTOS (0 quando a verba é desconto). */
  vencimento: number
  /** valor na coluna de DESCONTOS (0 quando a verba é provento). */
  desconto: number
}

export type ReciboFuncionario = {
  matricula: string
  nome: string
  cbo: string | null
  cargo: string | null
  departamento_cod: string | null
  filial_cod: string | null
  /** admissão em ISO (YYYY-MM-DD) quando reconhecida, senão null. */
  admissao: string | null
  tipo: string | null
  salario_base: number | null
  total_vencimentos: number
  total_descontos: number
  liquido: number
  base_inss: number | null
  base_fgts: number | null
  base_irrf: number | null
  fgts_mes: number | null
  verbas: ReciboVerba[]
}

/** Tolerância da conferência: 1 centavo por verba somada, mais 1 centavo de folga. */
const CENTAVO = 0.01

const centavos = (v: number): number => Math.round(v * 100)

/**
 * Converte a referência de horas do Domínio ("227:18" = 227h18min) para horas
 * decimais (227 + 18/60 = 227.30). Retorna null quando não é um HH:MM válido.
 * Formatos só de dias/quantidade (ex.: "30", "1,5") NÃO são horas → null.
 */
export function parseReferenciaHoras(ref: string | null | undefined): number | null {
  if (!ref) return null
  const m = /^(\d{1,4}):([0-5]?\d)$/.exec(ref.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isFinite(h) || !Number.isFinite(min) || min > 59) return null
  return Math.round((h + min / 60) * 100) / 100
}

export type ConferenciaRecibo = {
  ok: boolean
  /** mensagens em linguagem do RH do que não fechou (vazio quando ok). */
  falhas: string[]
  soma_vencimentos: number
  soma_descontos: number
}

/**
 * Conferência aritmética OBRIGATÓRIA por funcionário (spec, passo 2):
 *   1. Σ vencimentos das verbas = Total de Vencimentos;
 *   2. Σ descontos das verbas   = Total de Descontos;
 *   3. Vencimentos − Descontos  = Líquido.
 * Passou nas três → recibo "lido". Falhou em qualquer uma → vai para a IA (passo 3)
 * e, se ainda não fechar, "Revisar à mão". As somas são feitas em CENTAVOS para não
 * acumular erro de ponto flutuante; a tolerância cresce com o nº de verbas (1 centavo
 * de arredondamento por verba).
 */
export function conferirRecibo(r: ReciboFuncionario): ConferenciaRecibo {
  const somaVenc = r.verbas.reduce((s, v) => s + centavos(v.vencimento), 0)
  const somaDesc = r.verbas.reduce((s, v) => s + centavos(v.desconto), 0)
  const totVenc = centavos(r.total_vencimentos)
  const totDesc = centavos(r.total_descontos)
  const liq = centavos(r.liquido)
  const tolVenc = r.verbas.length + 1 // centavos
  const tolDesc = r.verbas.length + 1
  const falhas: string[] = []

  if (Math.abs(somaVenc - totVenc) > tolVenc) {
    falhas.push(`A soma dos vencimentos (R$ ${(somaVenc / 100).toFixed(2)}) não bate com o Total de Vencimentos do recibo (R$ ${(totVenc / 100).toFixed(2)}).`)
  }
  if (Math.abs(somaDesc - totDesc) > tolDesc) {
    falhas.push(`A soma dos descontos (R$ ${(somaDesc / 100).toFixed(2)}) não bate com o Total de Descontos do recibo (R$ ${(totDesc / 100).toFixed(2)}).`)
  }
  if (Math.abs((totVenc - totDesc) - liq) > 1) {
    falhas.push(`Vencimentos − Descontos (R$ ${((totVenc - totDesc) / 100).toFixed(2)}) não bate com o Líquido do recibo (R$ ${(liq / 100).toFixed(2)}).`)
  }

  return { ok: falhas.length === 0, falhas, soma_vencimentos: somaVenc / 100, soma_descontos: somaDesc / 100 }
}

/**
 * Cada página do PDF traz 2 vias idênticas do mesmo recibo. Esta função tira a
 * duplicata: mantém UMA via por matrícula (a com mais verbas, por garantia; em
 * empate, a primeira). Preserva a ordem de primeira aparição. Matrícula vazia é
 * tratada como distinta (não some recibos sem matrícula por engano).
 */
export function dedupVias(recibos: ReciboFuncionario[]): ReciboFuncionario[] {
  const porMatricula = new Map<string, number>() // matricula → índice no `out`
  const out: ReciboFuncionario[] = []
  for (const r of recibos) {
    const chave = r.matricula?.trim() || ''
    if (!chave) { out.push(r); continue }
    const idx = porMatricula.get(chave)
    if (idx === undefined) {
      porMatricula.set(chave, out.length)
      out.push(r)
    } else if (r.verbas.length > out[idx].verbas.length) {
      out[idx] = r // via mais completa vence
    }
  }
  return out
}

const CAMPO_BANCARIO = /\b(banco|ag[êe]ncia|conta\s+corrente|conta\s+sal[áa]rio|c\/c)\b/i

/**
 * LGPD (spec, passo 7): banco/agência/conta não servem ao sistema e não podem ir
 * para o `raw`. Remove linhas de texto que citem dados bancários antes de salvar.
 */
export function descartarDadosBancarios(linhas: string[]): string[] {
  return linhas.filter((l) => !CAMPO_BANCARIO.test(l))
}

export type ResumoLeitura = {
  total: number
  lidos: number
  para_revisar: number
}

/** Resumo da prévia: "143 lidos · 2 para revisar" a partir das conferências. */
export function resumirLeitura(conferencias: ConferenciaRecibo[]): ResumoLeitura {
  const lidos = conferencias.filter((c) => c.ok).length
  return { total: conferencias.length, lidos, para_revisar: conferencias.length - lidos }
}
