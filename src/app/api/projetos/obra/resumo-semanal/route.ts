import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'

// Cockpit da obra (blueprint §329) · "Resumo da semana (IA)". Recebe só o RESUMO agregado da obra (números de avanço,
// prazo, orçado/pago/pendente, margem, etapas atrasadas, ações e pendências — nada de dado pessoal). A IA só comenta,
// não grava nada. Custo só quando a pessoa clica (RD-42), dentro do teto de IA da empresa (aiGuardedCall). RD-26: mesmo
// padrão do Painel de Jobs (/api/pm/painel/insights). A empresa vem da própria obra, pela RLS (quem não enxerga, não passa).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { obraId?: string; resumo?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const obraId = body?.obraId
  const resumo = JSON.stringify(body?.resumo ?? null)
  if (!obraId || !/^[0-9a-f-]{36}$/i.test(obraId) || resumo === 'null' || resumo.length > 8000) {
    return NextResponse.json({ ok: false, erro: 'obraId e resumo obrigatórios' }, { status: 400 })
  }

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // A RLS decide: quem não enxerga a obra nesta empresa não passa. A empresa sai da própria obra.
  const { data: obra, error } = await sb.from('projetos_obras').select('company_id, numero, nome').eq('id', obraId).maybeSingle()
  if (error || !obra?.company_id) return NextResponse.json({ ok: false, erro: 'sem acesso a esta obra' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const identidade = [obra.numero, obra.nome].filter(Boolean).join(' · ') || 'obra'
  const prompt = `Você é engenheiro de planejamento de obras. Abaixo, o resumo desta obra (${identidade}), já agregado — os mesmos números que estão na tela.
Escreva de 3 a 5 observações curtas em português, cada uma com o número que a sustenta e uma ação sugerida. Foque em: avanço físico × tempo decorrido, estouro de custo (previsto × realizado × pago), etapas atrasadas, ações em aberto e pendências. Não invente números que não estão no resumo. Se o resumo tiver poucos dados, diga isso em uma observação.
Resumo: ${resumo}
Responda SOMENTE com JSON (sem markdown): {"observacoes":[{"titulo":string,"detalhe":string}]}`

  let guarded
  try {
    guarded = await aiGuardedCall<{ observacoes: { titulo: string; detalhe: string }[] }>(sb, {
      origem: 'projetos_cockpit_resumo_semana', custoEstimado: 0.01, companyId: obra.company_id, feature: 'ia_cockpit_resumo_semana',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: MODELO, max_tokens: 700, messages: [{ role: 'user', content: prompt }] }),
        })
        if (!res.ok) throw new Error(`Claude ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custoReal = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
        const bruto = JSON.parse(String(data?.content?.[0]?.text ?? '{}').replace(/```json|```/g, '').trim()) as { observacoes?: { titulo?: unknown; detalhe?: unknown }[] }
        const observacoes = (Array.isArray(bruto.observacoes) ? bruto.observacoes : []).slice(0, 5)
          .map((i) => ({ titulo: String(i.titulo ?? '').slice(0, 120), detalhe: String(i.detalhe ?? '').slice(0, 400) })).filter((i) => i.titulo)
        return { result: { observacoes }, custoReal }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui gerar o resumo agora. Tente de novo em instantes.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'O resumo com IA está desativado para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Resumo com IA pausado hoje pelo limite de custo de IA.' })
  return NextResponse.json({ ok: true, observacoes: guarded.result.observacoes })
}
