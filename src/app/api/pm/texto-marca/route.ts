import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { termosPresentes, termosFaltando, removerTermos } from '@/lib/pm/conferePeca'

// P&M · Tela 125 · Assistente de IA operacional (req 2d88b98a):
//   "Geração e reescrita de texto no tom da marca, com verificação de palavras bloqueadas."
// A IA GERA (a partir de um assunto) ou REESCREVE (um texto existente) no TOM DE VOZ e com os TERMOS do kit da
// marca do cliente (fn_agency_marca_ler, #6613). Termo proibido NUNCA sai: confere depois de gerar e, se aparecer,
// gera de novo uma vez; o que escapar é removido (segurança final, mesma lógica pura testada da legenda, #7461).
// Custo só quando usado, dentro do teto de IA da empresa (aiGuardedCall, RD-42/RD-57). A pessoa revisa antes de usar.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; clienteId?: string; modo?: string; assunto?: string; texto?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const clienteId = body?.clienteId
  const modo = String(body?.modo ?? 'gerar').trim().toLowerCase() === 'reescrever' ? 'reescrever' : 'gerar'
  const assunto = String(body?.assunto ?? '').trim().slice(0, 1200)
  const texto = String(body?.texto ?? '').trim().slice(0, 4000)
  if (!companyId || !clienteId) return NextResponse.json({ ok: false, erro: 'Escolha o cliente.' }, { status: 400 })
  if (modo === 'gerar' && !assunto) return NextResponse.json({ ok: false, erro: 'Diga o assunto do texto a gerar.' }, { status: 400 })
  if (modo === 'reescrever' && !texto) return NextResponse.json({ ok: false, erro: 'Cole o texto que quer reescrever.' }, { status: 400 })

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // kit da marca (a RPC também confere que o cliente é da empresa do usuário — guarda de tenant)
  const kitRes = await sb.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
  const kit = kitRes.data as { ok?: boolean; tom_de_voz?: string; termos_proibidos?: string[]; termos_obrigatorios?: string[] } | null
  if (kitRes.error || !kit || kit.ok === false) return NextResponse.json({ ok: false, erro: 'Sem acesso a este cliente ou kit indisponível.' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const proibidos = (kit.termos_proibidos ?? []).filter(Boolean)
  const obrigatorios = (kit.termos_obrigatorios ?? []).filter(Boolean)
  const tom = (kit.tom_de_voz ?? '').trim()

  const promptBase = (reforco: string) => `Você é redator de uma agência e escreve em português do Brasil.
${modo === 'gerar'
      ? `Escreva um texto novo sobre: ${JSON.stringify(assunto)}.`
      : `Reescreva o texto a seguir MANTENDO o sentido, só ajustando o tom e a clareza:\n${JSON.stringify(texto)}`}
${tom ? `Tom de voz da marca: ${tom}` : 'Tom de voz: profissional e próximo.'}
${obrigatorios.length ? `Inclua naturalmente estes termos obrigatórios: ${obrigatorios.join(', ')}.` : ''}
${proibidos.length ? `NUNCA use estas palavras/expressões: ${proibidos.join(', ')}.` : ''}${reforco}
Responda SOMENTE com JSON (sem markdown): {"texto": "..."} contendo apenas o texto final.`

  async function gerar(prompt: string): Promise<{ texto: string; custo: number }> {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODELO, max_tokens: 1600, messages: [{ role: 'user', content: prompt }] }),
    })
    if (!res.ok) throw new Error(`Claude ${res.status}`)
    const data = await res.json()
    const u = data?.usage ?? {}
    const custo = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
    const bruto = JSON.parse(String(data?.content?.[0]?.text ?? '{}').replace(/```json|```/g, '').trim()) as { texto?: string }
    return { texto: String(bruto?.texto ?? ''), custo }
  }

  let guarded
  try {
    guarded = await aiGuardedCall<{ texto: string; removidos: boolean; obrigatorios_faltando: string[] }>(sb, {
      origem: 'pm_texto_marca', custoEstimado: 0.012, companyId, feature: 'ia_texto_marca',
      run: async () => {
        let { texto: saida, custo } = await gerar(promptBase(''))
        // confere termos proibidos; se algum aparecer, gera de novo UMA vez com reforço
        if (proibidos.length && termosPresentes(saida, proibidos).length > 0) {
          const seg = await gerar(promptBase(`\nATENÇÃO: a versão anterior usou um termo proibido. Reescreva SEM NENHUM destes: ${proibidos.join(', ')}.`))
          saida = seg.texto; custo += seg.custo
        }
        // segurança final: remove qualquer termo proibido que ainda tenha escapado
        const limpo = removerTermos(saida, proibidos)
        const removidos = limpo !== saida
        return { result: { texto: limpo, removidos, obrigatorios_faltando: termosFaltando(limpo, obrigatorios) }, custoReal: custo }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui escrever o texto agora. Tente de novo.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'O assistente de texto está desativado para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Assistente pausado hoje pelo limite de custo de IA. Escreva o texto manualmente.' })

  return NextResponse.json({
    ok: true,
    texto: guarded.result.texto,
    termos_removidos: guarded.result.removidos,
    obrigatorios_faltando: guarded.result.obrigatorios_faltando,
  })
}
