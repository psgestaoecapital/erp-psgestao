// Resolve UF / município / IBGE a partir do CEP, via ViaCEP — o MESMO provedor da rota /api/cep-lookup.
// Server-side e reutilizável no build fiscal: deriva a UF do vendedor PF da nota de ENTRADA quando o cadastro
// tem CEP mas a UF ficou nula (veículos antigos), sem obrigar a reeditar o dado. CEP inválido/ausente → null
// (quem chama mantém a trava "falta UF" com a mensagem clara). ViaCEP é identificador técnico de API (RD-100),
// não texto de interface.
export type EnderecoPorCep = { uf: string | null; cidade: string | null; ibge: string | null }

export async function enderecoPorCep(cep: string | null | undefined): Promise<EnderecoPorCep | null> {
  const d = (cep ?? '').replace(/\D/g, '')
  if (d.length !== 8) return null
  // TIMEOUT OBRIGATÓRIO (regressão 502): esta função roda DENTRO da rota de emissão (carregarEntradaVeiculo).
  // Um fetch sem timeout que pendura o ViaCEP trava a função até o limite da plataforma → HTTP 502, sem registro.
  // AbortController com 3s + catch garante que a derivação NUNCA derruba a emissão: em falha/lentidão devolve null
  // e quem chama segue (sem UF derivada → cai no erro limpo "falta UF", nunca 502).
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 3000)
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: ctrl.signal, next: { revalidate: 86400 } })
    if (!r.ok) return null
    const j = (await r.json()) as { erro?: boolean; uf?: string; localidade?: string; ibge?: string }
    if (j.erro) return null
    return {
      uf: (j.uf ?? '').trim().toUpperCase() || null,
      cidade: (j.localidade ?? '').trim() || null,
      ibge: (j.ibge ?? '').trim() || null,
    }
  } catch {
    return null // timeout/abort/rede/CEP inválido → não deriva; nunca derruba a emissão
  } finally {
    clearTimeout(timer)
  }
}
