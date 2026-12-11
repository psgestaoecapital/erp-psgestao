// Publicação EM CURSO (CEO 10/12): a PR que a fila de merge está processando AGORA — a cabeça da fila de publicação.
// O card "última PR publicada há" ganha um anel que enche de 0 a 100 % mostrando o avanço dessa publicação.
// SÓ LEITURA do que a Central já lê: erp_esteira_pr_estado (a fila escreve a cada rodada) e a ordem real da rodada
// em erp_esteira_fila_ordem. Lógica pura e testável — a UI (AnelPublicacaoEmCurso) só desenha.

export type SemaforoEsteira = 'verde' | 'amarelo' | 'vermelho'

/** Linha da fila lida de erp_esteira_pr_estado. */
export type EsteiraEstado = {
  pr_numero: number
  via: string | null
  estado: string
  motivo: string | null
  tem_migration: boolean
  run_url: string | null
}

export type ProgressoEsteira = { pct: number; etapa: string; sem: SemaforoEsteira }

// Progresso rumo à publicação, derivado do estado + motivo que a fila grava. 0 % = recém-aberta; ~100 % = publicando.
// Mesma régua da lista "Próximas publicações", para o anel e a lista contarem a mesma história.
export function progressoEsteira(e: EsteiraEstado): ProgressoEsteira {
  const m = (e.motivo ?? '').toLowerCase()
  if (/spec da própria pr|regress/.test(m)) return { pct: 24, etapa: 'teste da própria PR falhando — corrigir', sem: 'vermelho' }
  if (/check vermelho/.test(m)) return { pct: 28, etapa: 'check obrigatório vermelho — corrigir', sem: 'vermelho' }
  if (/vercel/.test(m)) return { pct: 32, etapa: 'preview da Vercel falhou', sem: 'vermelho' }
  if (/conflito|atualizar com a main/.test(m)) return { pct: 40, etapa: 'conflito com a main — rebase', sem: 'vermelho' }
  if (/autoriza|revisor/.test(m)) return { pct: 62, etapa: 'aguardando o revisor (MERGE AUTORIZADO)', sem: 'amarelo' }
  if (/@pos|aceita[çc][ãa]o[^a]*andamento|aguardando a main/.test(m)) return { pct: 93, etapa: 'quase — esperando o @pos da main', sem: 'amarelo' }
  if (/ritmo|rodada adiada/.test(m)) return { pct: 90, etapa: 'pronta — segurando o ritmo/hora', sem: 'amarelo' }
  if (/espera a main|atrás da anterior/.test(m)) return { pct: 84, etapa: 'na vez (migration, espera a main)', sem: 'amarelo' }
  if (/checks rodando|aguardando[^a]*check|preview/.test(m)) return { pct: 55, etapa: 'checks rodando', sem: 'amarelo' }
  if (e.estado === 'esperando') return { pct: 80, etapa: 'na fila, aguardando a vez', sem: 'amarelo' }
  return { pct: 46, etapa: e.motivo ?? 'em avaliação', sem: 'amarelo' }
}

const posicao = (ordem: readonly number[] | null | undefined) => {
  const p = new Map<number, number>()
  ;(ordem ?? []).forEach((n, i) => { if (!p.has(n)) p.set(n, i) })
  return (n: number) => p.get(n) ?? Number.MAX_SAFE_INTEGER
}

/** só as PRs que a fila vai pegar nesta rodada (esperando a vez); 'fora-da-rodada' = nao-publicar, nunca é "em curso". */
export function emFila(prs: EsteiraEstado[]): EsteiraEstado[] {
  return prs.filter((e) => e.estado === 'esperando')
}

// Fatia 2 (CEO 10/12): previsão "faltam ~N min" pela mediana REAL das últimas 24 h, não chute.
// A mediana sai do tempo 'pronta' → 'publicada' de cada PR publicada nas últimas 24 h (erp_dev_entrega).
// O tempo decorrido da PR em curso é "agora − quando ela ficou pronta". Tudo em minutos.

/** Mediana robusta (minutos) de uma amostra; null se amostra pequena (< minAmostra) — sem previsão por chute. */
export function medianaPublicacaoMin(duracoesMin: readonly number[], minAmostra = 5): number | null {
  const v = duracoesMin.filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b)
  if (v.length < minAmostra) return null
  const meio = Math.floor(v.length / 2)
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2
}

export type Previsao = { restanteMin: number; demorando: boolean; medianaMin: number }

/**
 * Previsão da publicação em curso.
 * restanteMin = mediana − decorrido (nunca negativo); demorando = o decorrido já passou de 2× a mediana
 * (o anel vira âmbar com "demorando mais que o normal"). Sem mediana confiável → null (a linha some; o anel segue a etapa).
 */
export function previsaoPublicacao(decorridoMin: number, medianaMin: number | null): Previsao | null {
  if (medianaMin == null || medianaMin <= 0 || !Number.isFinite(decorridoMin) || decorridoMin < 0) return null
  return {
    restanteMin: Math.max(0, Math.round(medianaMin - decorridoMin)),
    demorando: decorridoMin > 2 * medianaMin,
    medianaMin: Math.round(medianaMin),
  }
}

export type EmCurso = { pr: EsteiraEstado; progresso: ProgressoEsteira; naFila: number } | null

/**
 * A publicação EM CURSO = a cabeça da fila de publicação.
 * Com a ordem real da rodada (erp_esteira_fila_ordem), é a 1ª PR esperando nessa ordem.
 * Sem a ordem gravada, cai na mais próxima de publicar (maior %), desempate pelo menor nº.
 * Nada esperando → null (o anel some; o card fica como "última publicada há").
 */
export function cabecaEmCurso(prs: EsteiraEstado[], ordem: readonly number[] | null | undefined): EmCurso {
  const fila = emFila(prs)
  if (fila.length === 0) return null
  let cabeca: EsteiraEstado
  if (ordem && ordem.length > 0) {
    const idx = posicao(ordem)
    cabeca = [...fila].sort((a, b) => idx(a.pr_numero) - idx(b.pr_numero) || a.pr_numero - b.pr_numero)[0]
  } else {
    cabeca = [...fila].sort((a, b) => progressoEsteira(b).pct - progressoEsteira(a).pct || a.pr_numero - b.pr_numero)[0]
  }
  return { pr: cabeca, progresso: progressoEsteira(cabeca), naFila: fila.length }
}
