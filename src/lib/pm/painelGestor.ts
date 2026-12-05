// P&M · Painel do gestor (PM-T 5, blueprint 00.5-B): cobertura de apontamento, jobs sem horas e alerta de 80% do estimado.
// Regras puras, sem rede. Não usa custo: só horas (custo é restrito a quem tem direito, #2031).
import { concluido, hojeISO, legado, type JobPainel } from './painel'
import { statusCanonicoPm } from '../pmStatus'

export const LIMITE_ALERTA = 0.8
export interface HoraDia { user_id: string | null; data: string; horas: number | null }
// id = identidade estável da pessoa na equipe (linha de agency_equipe); userId = login vinculado,
// usado para casar com o apontamento (agency_timesheet.user_id). Membro sem login ainda aparece na
// cobertura (como "sem apontamento") — sinaliza a falta de vínculo, sem listar gente de fora da agência.
// jornadaHorasDia = horas/dia da pessoa (agency_equipe.jornada_horas_dia); base do % da jornada.
export interface Pessoa { id: string; nome: string; userId?: string | null; jornadaHorasDia?: number | null }

const num = (n: number | null | undefined) => (typeof n === 'number' && isFinite(n) ? n : 0)
const aberto = (j: JobPainel, hoje: string) => !concluido(j) && !legado(j, hoje)

/** Dias úteis (seg–sex) na janela [de, ate] inclusive; agência trabalha em dia de semana. */
export function diasUteis(de: string, ate: string): number {
  if (!de || !ate || de > ate) return 0
  let n = 0
  const d = new Date(`${de}T12:00:00`)
  const fim = new Date(`${ate}T12:00:00`)
  // teto de segurança: no máximo ~1 ano de janela, nunca laço infinito.
  for (let i = 0; d <= fim && i < 400; i++) {
    const dow = d.getDay()
    if (dow >= 1 && dow <= 5) n++
    d.setDate(d.getDate() + 1)
  }
  return n
}

// esperadoHoras/pctJornada = null quando não dá para calcular (sem jornada cadastrada ou janela sem
// dia útil): a tela mostra só horas·dias, sem inventar um denominador. pctJornada pode passar de 100%.
export interface Cobertura { id: string; nome: string; horas: number; dias: number; semApontar: boolean; esperadoHoras: number | null; pctJornada: number | null }
/** Horas, dias e % da jornada (horas ÷ jornada×dias úteis) por pessoa na janela [de, ate]. */
export function cobertura(pessoas: Pessoa[], horas: HoraDia[], de: string, ate: string): Cobertura[] {
  const du = diasUteis(de, ate)
  return pessoas.map((p) => {
    const alvo = p.userId ?? p.id
    const mine = horas.filter((h) => !!h.user_id && h.user_id === alvo && h.data >= de && h.data <= ate && num(h.horas) > 0)
    const h = Math.round(mine.reduce((s, x) => s + num(x.horas), 0) * 100) / 100
    const jornada = num(p.jornadaHorasDia)
    const esperadoHoras = jornada > 0 && du > 0 ? Math.round(jornada * du * 100) / 100 : null
    const pctJornada = esperadoHoras && esperadoHoras > 0 ? Math.round((h / esperadoHoras) * 100) : null
    return { id: p.id, nome: p.nome, horas: h, dias: new Set(mine.map((x) => x.data)).size, semApontar: mine.length === 0, esperadoHoras, pctJornada }
  }).sort((a, b) =>
    Number(b.semApontar) - Number(a.semApontar) ||
    (a.pctJornada ?? Number.POSITIVE_INFINITY) - (b.pctJornada ?? Number.POSITIVE_INFINITY) ||
    a.horas - b.horas,
  )
}

// "Em andamento" = o trabalho já começou. Job 'novo'/'rascunho' (Não iniciada) sem horas é o esperado,
// não um alerta — contá-lo inflava a lista (uso real Pdois 04/12: 520 "sem horas" eram quase todos Novo).
// 'cancelado'/'desconhecido' também ficam de fora. Sobram em_andamento, aguardando_aprovacao, aprovado, recusado.
const NAO_INICIADO = new Set(['rascunho', 'novo', 'cancelado', 'desconhecido'])
/** Jobs em andamento (iniciados, não concluídos, fora do legado) sem nenhuma hora realizada. */
export function jobsSemHoras(jobs: JobPainel[], hoje = hojeISO()): JobPainel[] {
  return jobs.filter((j) => aberto(j, hoje) && !NAO_INICIADO.has(statusCanonicoPm(j.status)) && num(j.horas_realizadas) <= 0)
}

export interface AlertaEstimado { job: JobPainel; pct: number; estourou: boolean }
/** Jobs abertos com estimado > 0 e realizado >= 80% dele (estourou = 100% ou mais). */
export function alertasEstimado(jobs: JobPainel[], hoje = hojeISO()): AlertaEstimado[] {
  return jobs
    .filter((j) => aberto(j, hoje) && num(j.horas_estimadas) > 0 && num(j.horas_realizadas) / num(j.horas_estimadas) >= LIMITE_ALERTA)
    .map((j) => { const pct = Math.round((num(j.horas_realizadas) / num(j.horas_estimadas)) * 100); return { job: j, pct, estourou: pct >= 100 } })
    .sort((a, b) => b.pct - a.pct)
}

export const janelaDias = (dias: number, hoje = hojeISO()) => {
  const d = new Date(`${hoje}T12:00:00`); d.setDate(d.getDate() - (dias - 1))
  return { de: d.toISOString().slice(0, 10), ate: hoje }
}
