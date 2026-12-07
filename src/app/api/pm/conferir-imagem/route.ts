import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { conferirImagemPeca, type AnaliseImagem } from '@/lib/pm/conferePecaImagem'

// P&M · Conferência de peça por IMAGEM (PRIORIDADE 11/12 · fatia 2b). A IA de visão olha a peça e devolve uma análise
// estruturada (logo presente? cores dominantes?); comparamos com o KIT DA MARCA do cliente (fn_agency_marca_ler) e
// devolvemos a LISTA do que conferir, SEM bloquear — a pessoa decide. Custo só quando usado, dentro do teto de IA da
// empresa (aiGuardedCall, RD-42/RD-57). A imagem NÃO é guardada: usamos o link que já existe (link_nuvem da peça).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; clienteId?: string; imagemUrl?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const clienteId = body?.clienteId
  const imagemUrl = String(body?.imagemUrl ?? '').trim()
  if (!companyId || !clienteId || !imagemUrl) {
    return NextResponse.json({ ok: false, erro: 'Informe o cliente e a imagem da peça.' }, { status: 400 })
  }
  if (!/^https:\/\//i.test(imagemUrl)) {
    return NextResponse.json({ ok: false, erro: 'A imagem precisa ter um link https.' }, { status: 400 })
  }

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // kit da marca (a RPC valida que o cliente é da empresa do usuário)
  const kitRes = await sb.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
  const kit = kitRes.data as { ok?: boolean; cores?: { hex: string; nome?: string }[]; logos?: unknown[] } | null
  if (kitRes.error || !kit || kit.ok === false) return NextResponse.json({ ok: false, erro: 'Sem acesso a este cliente ou kit indisponível.' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const temLogo = Array.isArray(kit.logos) && kit.logos.length > 0
  const paleta = (kit.cores ?? []).map((c) => `${c.hex}${c.nome ? ` (${c.nome})` : ''}`).join(', ')

  const prompt = `Você confere peças de redes sociais para uma agência. Olhe a imagem e responda SOMENTE com JSON (sem markdown):
{ "logo_detectado": true|false, "cores_dominantes": [ {"hex": "#RRGGBB", "proporcao": 0.0} ], "pessoas_detectadas": true|false }
- logo_detectado: ${temLogo ? 'a marca tem logo; diga se a imagem contém algum logotipo/marca visível.' : 'a marca não cadastrou logo; responda false.'}
- cores_dominantes: até 6 cores que mais aparecem, cada uma em HEX e com a fração aproximada da área (0 a 1).
- pessoas_detectadas: true se a imagem mostra uma pessoa identificável (rosto ou figura humana reconhecível); false caso contrário. Ilustrações/silhuetas genéricas sem rosto reconhecível = false.
Não descreva a imagem; devolva apenas o JSON.`

  let guarded
  try {
    guarded = await aiGuardedCall<{ apontamentos: ReturnType<typeof conferirImagemPeca>; analise: AnaliseImagem }>(sb, {
      origem: 'pm_conferir_imagem', custoEstimado: 0.01, companyId, feature: 'ia_conferir_imagem',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey!, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: MODELO, max_tokens: 500,
            messages: [{ role: 'user', content: [
              { type: 'image', source: { type: 'url', url: imagemUrl } },
              { type: 'text', text: prompt },
            ] }],
          }),
        })
        if (!res.ok) throw new Error(`Claude ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custo = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
        const analise = JSON.parse(String(data?.content?.[0]?.text ?? '{}').replace(/```json|```/g, '').trim()) as AnaliseImagem
        const apontamentos = conferirImagemPeca(analise, { logos: kit.logos, cores: kit.cores })
        return { result: { apontamentos, analise }, custoReal: custo }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui conferir a imagem agora. Tente de novo.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A conferência por imagem está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Conferência por imagem pausada hoje pelo limite de custo. Confira a peça manualmente.' })

  return NextResponse.json({ ok: true, apontamentos: guarded.result.apontamentos })
}
