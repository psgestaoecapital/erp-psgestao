// RH · Folha do Domínio — PRÉVIA DE MUDANÇAS antes de gravar (passo 4 da spec
// docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md, CEO 02/12).
//
// Parte PURA e testável: compara os recibos LIDOS do mês (já deduplicados pela
// 2ª via — ver `dedupVias` no núcleo) com a base atual de funcionários
// (`compliance_funcionarios` + folha do mês anterior) e devolve, por GRUPO, o que
// muda. Nada aqui grava no banco nem decide sozinho: o RH confirma por grupo ou
// item a item na tela. Regra inegociável da spec: "sem folha neste mês" NUNCA
// desativa sozinho — só sinaliza para confirmação.
//
// Sem rede, sem banco, sem segredo. LGPD: trabalha só com matrícula/cargo/setor/
// salário base já extraídos; não toca banco/agência/conta.

import type { ReciboFuncionario } from './recibo-pdf'

/** Como a pessoa está HOJE na base (compliance_funcionarios + folha anterior). */
export type BaseFuncionario = {
  matricula: string
  nome?: string | null
  cargo: string | null
  departamento_cod: string | null
  salario_base: number | null
}

/**
 * Média das horas dos últimos 3 meses por matrícula, para medir "fora do normal".
 * Quem monta isto é a camada de dados; aqui só se compara. Ausência de histórico
 * para uma matrícula = sem base de comparação → não sinaliza (não cria alarme falso).
 */
export type HistoricoHoras = {
  matricula: string
  media_extras_horas: number
  media_faltas_horas: number
}

export type MudancaCampo<T> = {
  matricula: string
  nome: string
  de: T
  para: T
}

export type HorasForaDoNormal = {
  matricula: string
  nome: string
  tipo: 'extras' | 'faltas'
  horas: number
  media_3m: number
}

export type PreviaFolha = {
  /** matrícula que não existe na base → admissão nova. */
  admitidos: { matricula: string; nome: string; cargo: string | null }[]
  /** está na base mas não veio recibo neste mês (desligamento/afastamento?). */
  sem_folha: { matricula: string; nome: string | null; cargo: string | null }[]
  mudou_cargo: MudancaCampo<string | null>[]
  mudou_departamento: MudancaCampo<string | null>[]
  mudou_salario_base: MudancaCampo<number | null>[]
  /** horas extras ou faltas acima de 2× a média dos 3 meses. */
  horas_fora: HorasForaDoNormal[]
}

/** Múltiplo da média dos 3 meses acima do qual as horas são "fora do normal". */
const FATOR_FORA = 2

/** Soma a referência em horas das verbas cuja descrição casa com o padrão. */
function somarHoras(recibo: ReciboFuncionario, padrao: RegExp): number {
  let total = 0
  for (const v of recibo.verbas) {
    if (padrao.test(v.descricao) && v.referencia_horas != null) {
      total += v.referencia_horas
    }
  }
  return Math.round(total * 100) / 100
}

const RE_EXTRAS = /\bEXTRA/i
const RE_FALTAS = /\bFALTA/i

/** Normaliza texto para comparar cargo/departamento sem ruído de caixa/espaço. */
function norm(s: string | null | undefined): string {
  return (s ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
}

/** Diferença de salário base acima de 1 centavo conta como mudança. */
function salarioMudou(a: number | null, b: number | null): boolean {
  if (a == null && b == null) return false
  if (a == null || b == null) return true
  return Math.round(Math.abs(a - b) * 100) > 1
}

/**
 * Compara a folha lida do mês com a base atual e devolve a prévia agrupada.
 * - `recibos`: recibos LIDOS e já deduplicados do mês (um por matrícula).
 * - `base`: como cada pessoa está hoje (compliance_funcionarios + folha anterior).
 * - `historico`: média de extras/faltas dos 3 meses (opcional; sem ela, não há
 *   sinal de "horas fora do normal" para a matrícula).
 *
 * Determinístico e sem efeito colateral: a ordem de saída segue a ordem dos
 * recibos (admitidos/mudanças) e a ordem da base (sem_folha).
 */
export function compararFolha(args: {
  recibos: ReciboFuncionario[]
  base: BaseFuncionario[]
  historico?: HistoricoHoras[]
}): PreviaFolha {
  const { recibos, base, historico = [] } = args

  const baseByMat = new Map<string, BaseFuncionario>()
  for (const b of base) {
    const m = b.matricula?.trim()
    if (m) baseByMat.set(m, b)
  }
  const histByMat = new Map<string, HistoricoHoras>()
  for (const h of historico) {
    const m = h.matricula?.trim()
    if (m) histByMat.set(m, h)
  }

  const previa: PreviaFolha = {
    admitidos: [],
    sem_folha: [],
    mudou_cargo: [],
    mudou_departamento: [],
    mudou_salario_base: [],
    horas_fora: [],
  }

  const vistos = new Set<string>()

  for (const r of recibos) {
    const mat = r.matricula?.trim()
    if (!mat) continue
    vistos.add(mat)
    const b = baseByMat.get(mat)

    if (!b) {
      previa.admitidos.push({ matricula: mat, nome: r.nome, cargo: r.cargo })
      // Admitido não gera "mudou de ...": tudo nele é novo.
    } else {
      if (norm(r.cargo) !== norm(b.cargo)) {
        previa.mudou_cargo.push({ matricula: mat, nome: r.nome, de: b.cargo, para: r.cargo })
      }
      if (norm(r.departamento_cod) !== norm(b.departamento_cod)) {
        previa.mudou_departamento.push({ matricula: mat, nome: r.nome, de: b.departamento_cod, para: r.departamento_cod })
      }
      if (salarioMudou(b.salario_base, r.salario_base)) {
        previa.mudou_salario_base.push({ matricula: mat, nome: r.nome, de: b.salario_base, para: r.salario_base })
      }
    }

    const hist = histByMat.get(mat)
    if (hist) {
      const extras = somarHoras(r, RE_EXTRAS)
      if (hist.media_extras_horas > 0 && extras > FATOR_FORA * hist.media_extras_horas) {
        previa.horas_fora.push({ matricula: mat, nome: r.nome, tipo: 'extras', horas: extras, media_3m: hist.media_extras_horas })
      }
      const faltas = somarHoras(r, RE_FALTAS)
      if (hist.media_faltas_horas > 0 && faltas > FATOR_FORA * hist.media_faltas_horas) {
        previa.horas_fora.push({ matricula: mat, nome: r.nome, tipo: 'faltas', horas: faltas, media_3m: hist.media_faltas_horas })
      }
    }
  }

  for (const b of base) {
    const mat = b.matricula?.trim()
    if (mat && !vistos.has(mat)) {
      // Nunca desativa sozinho (spec): só sinaliza para o RH confirmar.
      previa.sem_folha.push({ matricula: mat, nome: b.nome ?? null, cargo: b.cargo })
    }
  }

  return previa
}

/** Total de itens a confirmar na prévia (para o cabeçalho "N mudanças"). */
export function contarMudancas(p: PreviaFolha): number {
  return (
    p.admitidos.length +
    p.sem_folha.length +
    p.mudou_cargo.length +
    p.mudou_departamento.length +
    p.mudou_salario_base.length +
    p.horas_fora.length
  )
}
