import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { promptOrtografia, parseOrtografia, type ApontamentoOrtografia } from '@/lib/pm/conferirOrtografia'

// P&M · Conferência de ORTOGRAFIA do texto da peça/legenda (PRIORIDADE 05/07 · fatia própria). A IA revisa só a
// ESCRITA e devolvemos a LISTA do que corrigir, SEM bloquear — a pessoa decide. Custo só quando usado, dentro do
// teto de IA da empresa (aiGuardedCall, RD-42/RD-57). O texto não é guardado: só passa pela checagem e volta.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; texto?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const texto = String(body?.texto ?? '').trim()
  if (!companyId || !texto) {
    return NextResponse.json({ ok: false, erro: 'Informe a empresa e o texto da peça.' }, { status: 400 })
  }
  if (texto.length > 8000) {
    return NextResponse.json({ ok: false, erro: 'Texto muito longo para conferir de uma vez.' }, { status: 400 })
  }
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })

  let guarded
  try {
    guarded = await aiGuardedCall<{ apontamentos: ApontamentoOrtografia[] }>(sb, {
      origem: 'pm_conferir_texto_ortografia', custoEstimado: 0.004, companyId, feature: 'ia_conferir_texto',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey!, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: MODELO, max_tokens: 800,
            messages: [{ role: 'user', content: [{ type: 'text', text: promptOrtografia(texto) }] }],
          }),
        })
        if (!res.ok) throw new Error(`Claude ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custo = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
        const apontamentos = parseOrtografia(String(data?.content?.[0]?.text ?? '{}'))
        return { result: { apontamentos }, custoReal: custo }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui conferir o texto agora. Tente de novo.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A conferência de texto está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Conferência de texto pausada hoje pelo limite de custo. Revise o texto manualmente.' })

  return NextResponse.json({ ok: true, apontamentos: guarded.result.apontamentos })
}
