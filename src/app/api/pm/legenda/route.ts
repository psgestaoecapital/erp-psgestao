import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { termosPresentes, removerTermos } from '@/lib/pm/conferePeca'

// P&M · Gerar legenda por rede (PRIORIDADE 04/07). Para cada rede escolhida do post, a IA gera chamada + hashtags no
// TOM DE VOZ e com os TERMOS do kit da marca (fn_agency_marca_ler, #6613). Termo proibido NUNCA aparece: confere
// depois de gerar e, se aparecer, gera de novo uma vez; o que escapar é removido (segurança final). A pessoa edita
// antes de ir para aprovação. Custo só quando usado, dentro do teto de IA da empresa (aiGuardedCall, RD-42/RD-57).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'
const REDES_OK = new Set(['instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'google', 'x', 'twitter'])

type Legenda = { texto: string; hashtags: string }

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; clienteId?: string; assunto?: string; textoArte?: string; redes?: string[] }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const clienteId = body?.clienteId
  const assunto = String(body?.assunto ?? '').trim().slice(0, 400)
  const textoArte = String(body?.textoArte ?? '').trim().slice(0, 1000)
  const redes = (Array.isArray(body?.redes) ? body!.redes : []).map((r) => String(r).trim().toLowerCase()).filter(Boolean).slice(0, 6)
  if (!companyId || !clienteId || !assunto || redes.length === 0) {
    return NextResponse.json({ ok: false, erro: 'Informe cliente, assunto e ao menos uma rede.' }, { status: 400 })
  }

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // kit da marca (também confere que o cliente é da empresa do usuário — a RPC valida o tenant)
  const kitRes = await sb.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
  const kit = kitRes.data as { ok?: boolean; tom_de_voz?: string; termos_proibidos?: string[]; termos_obrigatorios?: string[] } | null
  if (kitRes.error || !kit || kit.ok === false) return NextResponse.json({ ok: false, erro: 'Sem acesso a este cliente ou kit indisponível.' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const proibidos = (kit.termos_proibidos ?? []).filter(Boolean)
  const obrigatorios = (kit.termos_obrigatorios ?? []).filter(Boolean)
  const tom = (kit.tom_de_voz ?? '').trim()

  const promptBase = (reforco: string) => `Você escreve LEGENDAS de redes sociais para uma agência, em português do Brasil.
Assunto do post: ${JSON.stringify(assunto)}${textoArte ? `\nTexto da arte: ${JSON.stringify(textoArte)}` : ''}
${tom ? `Tom de voz da marca: ${tom}` : 'Tom de voz: profissional e próximo.'}
${obrigatorios.length ? `Inclua naturalmente estes termos obrigatórios: ${obrigatorios.join(', ')}.` : ''}
${proibidos.length ? `NUNCA use estas palavras/expressões: ${proibidos.join(', ')}.` : ''}${reforco}
Para cada rede, escreva uma legenda com CHAMADA + corpo curto e, à parte, as hashtags.
Adapte ao estilo de cada rede (Instagram e TikTok mais informais e com emoji; LinkedIn mais sóbrio, poucas hashtags; Facebook intermediário).
Redes: ${JSON.stringify(redes)}
Responda SOMENTE com JSON (sem markdown): { "<rede>": {"texto": "...", "hashtags": "#a #b"} } com uma chave por rede acima.`

  async function gerar(prompt: string): Promise<{ bruto: Record<string, Legenda>; custo: number }> {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODELO, max_tokens: 1400, messages: [{ role: 'user', content: prompt }] }),
    })
    if (!res.ok) throw new Error(`Claude ${res.status}`)
    const data = await res.json()
    const u = data?.usage ?? {}
    const custo = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
    const bruto = JSON.parse(String(data?.content?.[0]?.text ?? '{}').replace(/```json|```/g, '').trim()) as Record<string, Legenda>
    return { bruto, custo }
  }

  const temProibido = (l: Legenda) => termosPresentes(`${l.texto ?? ''} ${l.hashtags ?? ''}`, proibidos).length > 0

  let guarded
  try {
    guarded = await aiGuardedCall<{ legendas: Record<string, Legenda>; removidos: boolean }>(sb, {
      origem: 'pm_legenda', custoEstimado: 0.012, companyId, feature: 'ia_legenda',
      run: async () => {
        let { bruto, custo } = await gerar(promptBase(''))
        // confere termos proibidos; se algum aparecer, gera de novo UMA vez com reforço
        const violou = Object.values(bruto).some((l) => l && temProibido(l))
        if (violou && proibidos.length) {
          const seg = await gerar(promptBase(`\nATENÇÃO: a versão anterior usou um termo proibido. Reescreva SEM NENHUM destes: ${proibidos.join(', ')}.`))
          bruto = seg.bruto; custo += seg.custo
        }
        // segurança final: remove qualquer termo proibido que ainda tenha escapado
        let removidos = false
        const legendas: Record<string, Legenda> = {}
        for (const rede of redes) {
          const l = bruto[rede] || bruto[rede.toLowerCase()] || { texto: '', hashtags: '' }
          const texto0 = String(l.texto ?? ''), hash0 = String(l.hashtags ?? '')
          const texto = removerTermos(texto0, proibidos), hashtags = removerTermos(hash0, proibidos)
          if (texto !== texto0 || hashtags !== hash0) removidos = true
          legendas[rede] = { texto, hashtags }
        }
        return { result: { legendas, removidos }, custoReal: custo }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui gerar as legendas agora. Tente de novo.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A geração de legenda está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Geração de legenda pausada hoje pelo limite de custo. Escreva a legenda manualmente.' })

  return NextResponse.json({ ok: true, legendas: guarded.result.legendas, termos_removidos: guarded.result.removidos, redes_desconhecidas: redes.filter((r) => !REDES_OK.has(r)) })
}
