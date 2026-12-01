// Resolve UF / município / IBGE a partir do CEP, via ViaCEP — o MESMO provedor da rota /api/cep-lookup.
// Server-side e reutilizável no build fiscal: deriva a UF do vendedor PF da nota de ENTRADA quando o cadastro
// tem CEP mas a UF ficou nula (veículos antigos), sem obrigar a reeditar o dado. CEP inválido/ausente → null
// (quem chama mantém a trava "falta UF" com a mensagem clara). ViaCEP é identificador técnico de API (RD-100),
// não texto de interface.
export type EnderecoPorCep = { uf: string | null; cidade: string | null; ibge: string | null }

export async function enderecoPorCep(cep: string | null | undefined): Promise<EnderecoPorCep | null> {
  const d = (cep ?? '').replace(/\D/g, '')
  if (d.length !== 8) return null
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`, { next: { revalidate: 86400 } })
    if (!r.ok) return null
    const j = (await r.json()) as { erro?: boolean; uf?: string; localidade?: string; ibge?: string }
    if (j.erro) return null
    return {
      uf: (j.uf ?? '').trim().toUpperCase() || null,
      cidade: (j.localidade ?? '').trim() || null,
      ibge: (j.ibge ?? '').trim() || null,
    }
  } catch {
    return null
  }
}
