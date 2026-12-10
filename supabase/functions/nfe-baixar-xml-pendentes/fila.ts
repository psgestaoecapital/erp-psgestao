// Lógica PURA de seleção da fila do worker nfe-baixar-xml-pendentes.
// Sem dependência de Deno/Supabase: dá pra provar num teste (gate) e é a MESMA
// usada em produção (o worker importa daqui — nada de réplica que desanda).
//
// Regra de justiça (#XML-STARVATION, 09/12): só empresa COM token entra; rodízio
// (round-robin) com teto por empresa por rodada, para nenhuma empresa afogar as outras.

export interface NotaPendente {
  id: string
  company_id: string
  chave_acesso: string
  status_manifestacao: string
  lancar_ao_completar: boolean
  xml_tentativas: number
}

/** Token válido = string com ≥ 8 caracteres (sem espaços nas pontas). Empresa sem
 *  token válido NÃO entra na fila (suas notas não são lidas nem tocadas). */
export function temTokenValido(tok: string | null | undefined): boolean {
  return typeof tok === "string" && tok.trim().length >= 8
}

/**
 * Intercala (round-robin) as notas de cada empresa até o teto global `batchLimit`.
 * `ordem` é a lista de company_ids que PODEM entrar (já filtradas por token).
 * `buckets` traz, por empresa, as notas já limitadas ao teto-por-empresa e ordenadas
 * (mais antigas/menos tentadas primeiro). Empresa fora de `ordem` nunca aparece no
 * resultado — é assim que a empresa sem token fica de fora sem consumir o lote.
 */
export function montarFilaRoundRobin(
  buckets: Map<string, NotaPendente[]>,
  ordem: string[],
  batchLimit: number,
): NotaPendente[] {
  const fila: NotaPendente[] = []
  if (batchLimit <= 0) return fila
  for (let col = 0; fila.length < batchLimit; col++) {
    let adicionou = false
    for (const company_id of ordem) {
      const b = buckets.get(company_id)
      if (b && col < b.length) {
        fila.push(b[col])
        adicionou = true
        if (fila.length >= batchLimit) break
      }
    }
    if (!adicionou) break
  }
  return fila
}
