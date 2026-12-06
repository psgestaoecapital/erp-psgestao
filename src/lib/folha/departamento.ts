// RH · Folha do Domínio — PASSO 5 da spec (docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md):
// o PDF traz só o CÓDIGO do departamento (ex.: "2"); quem dá NOME ao setor é o mapa
// `rh_departamento_map` (empresa, código → setor). A PRIMEIRA vez esse mapa é
// preenchido com uma SUGESTÃO tirada do próprio cargo do Domínio
// ("OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)" → "Desossa"); depois é automático.
//
// Parte PURA e testável: sem rede, sem banco. A sugestão NUNCA sobrescreve o que o RH
// já confirmou — só serve de ponto de partida na primeira carga.

/**
 * Title Case em português, respeitando conectivos minúsculos (de, da, do, e…).
 * "DESOSSA" → "Desossa"; "CORTE E EMBALAGEM" → "Corte e Embalagem".
 */
function tituloPt(s: string): string {
  const minus = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'a', 'o'])
  const palavras = s.toLowerCase().split(/\s+/).filter(Boolean)
  return palavras
    .map((p, i) => (i > 0 && minus.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ')
}

/**
 * Sugere o nome do SETOR a partir do cargo/função do recibo do Domínio.
 *
 * Regra determinística e conservadora (spec, passo 5): o Domínio costuma pôr o setor
 * entre PARÊNTESES no fim do cargo — "…(DESOSSA)", "…(CORTE E EMBALAGEM)". Essa é a
 * pista confiável, então a sugestão é o conteúdo do ÚLTIMO parêntese, em Title Case.
 * Sem parêntese reconhecível → null (o RH nomeia o setor na primeira carga; nunca
 * chutamos a partir do cargo inteiro para não sugerir setor errado).
 */
export function sugerirSetorPorCargo(cargo: string | null | undefined): string | null {
  const c = String(cargo ?? '').trim()
  if (!c) return null
  // último "(...)" não vazio
  const m = c.match(/\(([^()]+)\)\s*$/)
  if (!m) return null
  const dentro = m[1].trim()
  if (!dentro) return null
  return tituloPt(dentro)
}
