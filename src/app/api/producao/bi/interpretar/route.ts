import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { modeloPara } from '@/lib/aiModel'

// Produção · P5 · BI de Produtividade · "Interpretar com IA". Mesmo serviço de IA do ERP (aiGuardedCall: teto de custo
// global e da empresa). Só roda quando a pessoa clica. Recebe só o RESUMO AGREGADO da tela (resumoParaIa: números por
// linha e por passo, nunca nome de pessoa). Devolve de 3 a 5 ações, cada uma com o ganho e a premissa. O pedido fica
// registrado no banco (fn_prod_bi_ia_registrar: quem pediu, quando, o resumo enviado e a resposta).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Acao = { acao: string; ganho: string; premissa: string }

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'Entre de novo no sistema.' }, { status: 401 })

  let body: { companyId?: string; plantId?: string; mesIni?: string; mesFim?: string; resumo?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'Pedido inválido.' }, { status: 400 }) }
  const { companyId, plantId, mesIni, mesFim } = body
  const resumo = JSON.stringify(body?.resumo ?? null)
  if (!companyId || !plantId || resumo === 'null' || resumo.length > 12000) {
    return NextResponse.json({ ok: false, erro: 'Faltam os números do período.' }, { status: 400 })
  }

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // a guarda da planta decide (fn_prod_assert_planta dentro da função base): quem não enxerga a planta não passa
  const { error: semAcesso } = await sb.rpc('fn_bi_produtividade_base', { p_company_id: companyId, p_plant_id: plantId, p_mes_ini: mesFim ?? null, p_mes_fim: mesFim ?? null })
  if (semAcesso) return NextResponse.json({ ok: false, erro: 'Sem acesso a esta planta.' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'A IA não está configurada.' }, { status: 500 })

  const modelo = modeloPara('industrial')
  const prompt = `Você é engenheiro de produção numa indústria de carnes. Abaixo, o resumo do BI de Produtividade e Ociosidade de uma planta (só números agregados por linha e por passo).
Definições: capacidade = pessoas × horas pagas; carga = peças × segundos por peça × pessoas ÷ 3600; ociosidade = capacidade − carga; utilização = carga ÷ capacidade; gargalo = passo de maior ciclo da linha; perda de balanceamento = espera dos passos rápidos pelo gargalo.
Proponha de 3 a 5 ações práticas, em português, em ordem de ganho. Para cada uma: a ação, o ganho estimado (em horas e/ou R$ por mês, calculado com os números do resumo) e a premissa da conta. Não invente números que não estão no resumo. Se horas forem estimadas, volumes faltarem ou houver passos "a medir", diga isso numa das premissas.
Resumo: ${resumo}
Responda SOMENTE com JSON (sem markdown): {"acoes":[{"acao":string,"ganho":string,"premissa":string}]}`

  let guarded
  try {
    guarded = await aiGuardedCall<{ acoes: Acao[] }>(sb, {
      origem: 'producao_bi_interpretar', custoEstimado: 0.02, companyId, feature: 'ia_producao_bi',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: modelo, max_tokens: 900, messages: [{ role: 'user', content: prompt }] }),
        })
        if (!res.ok) throw new Error(`IA ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custoReal = ((u.input_tokens ?? 0) * 3 + (u.output_tokens ?? 0) * 15) / 1_000_000
        const texto = String(data?.content?.find?.((c: { type?: string }) => c?.type === 'text')?.text ?? data?.content?.[0]?.text ?? '{}')
        const bruto = JSON.parse(texto.replace(/```json|```/g, '').trim()) as { acoes?: Partial<Acao>[] }
        const acoes = (Array.isArray(bruto.acoes) ? bruto.acoes : []).slice(0, 5)
          .map((a) => ({ acao: String(a.acao ?? '').slice(0, 300), ganho: String(a.ganho ?? '').slice(0, 200), premissa: String(a.premissa ?? '').slice(0, 300) }))
          .filter((a) => a.acao)
        return { result: { acoes }, custoReal }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui interpretar agora. Tente de novo em instantes.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A interpretação com IA está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Interpretação pausada hoje pelo limite de custo de IA.' })

  // registro: quem pediu (auth.uid() no banco), quando, o resumo enviado e a resposta
  await sb.rpc('fn_prod_bi_ia_registrar', {
    p_company_id: companyId, p_plant_id: plantId, p_mes_ini: mesIni ?? null, p_mes_fim: mesFim ?? null,
    p_resumo: body.resumo, p_resposta: guarded.result, p_modelo: modelo,
  })
  return NextResponse.json({ ok: true, acoes: guarded.result.acoes })
}
