import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'

// P&M · Briefing a partir da conversa (PRIORIDADE 03/07). A pessoa cola o texto (WhatsApp/e-mail/transcrição) e a IA
// monta um briefing estruturado (objetivo, público, peças, prazo, referências) e lista "o que falta perguntar".
// A pessoa confere e edita antes de salvar — a IA NÃO cria o briefing sozinha.
//
// LGPD (RD-104): o texto colado vai à API só para gerar e NÃO é guardado em lugar nenhum do servidor (nenhum INSERT
// com o texto). Só o briefing resultante (que a pessoa salva) é persistido. Base legal: execução do contrato de
// prestação de serviço entre a agência e o cliente (legítimo interesse do controlador = a agência).
// Custo só quando usado, dentro do teto de IA da empresa (aiGuardedCall, RD-42/RD-57) — sem custo fixo novo.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; texto?: string; clienteNome?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const texto = String(body?.texto ?? '').trim().slice(0, 6000)
  const clienteNome = String(body?.clienteNome ?? '').trim().slice(0, 120)
  if (!companyId || texto.length < 10) return NextResponse.json({ ok: false, erro: 'Cole a conversa com o cliente (mínimo algumas linhas).' }, { status: 400 })

  // sessão do usuário: a guarda de custo (RPCs SECURITY DEFINER) resolve/checa o tenant por auth.uid()
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // confere que o usuário é da empresa (RLS) antes de gastar IA
  const cli = await sb.from('agency_clientes').select('id', { count: 'exact', head: true }).eq('company_id', companyId).limit(1)
  if (cli.error) return NextResponse.json({ ok: false, erro: 'sem acesso a esta empresa' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const hoje = new Date().toISOString().slice(0, 10)
  const prompt = `Você monta um BRIEFING de agência de publicidade a partir de uma conversa com o cliente (WhatsApp, e-mail ou transcrição). Hoje é ${hoje}.${clienteNome ? ` Cliente: ${clienteNome}.` : ''}
Leia a conversa e extraia SÓ o que estiver nela. NÃO invente nada. O que não aparecer, deixe vazio e acrescente uma pergunta em "faltando".
Conversa:
"""
${texto}
"""
Responda SOMENTE com JSON (sem markdown), em português, com as chaves:
{"titulo_sugerido": string curto,
 "objetivo": string,
 "publico_alvo": string,
 "pecas": [string],            // peças/entregáveis citados (ex.: "3 posts para Instagram", "1 vídeo")
 "prazo_desejado": string,     // "aaaa-mm-dd" se houver data clara, senão ""
 "referencias": string,        // links/exemplos citados
 "planejamento": [string],     // etapas sugeridas, NA ORDEM, do briefing à entrega (ex.: "Aprovar conceito com o cliente", "Produzir as 3 peças", "Revisar e ajustar", "Publicar e medir") — baseadas nas peças/prazos citados, sem inventar datas
 "faltando": [string]}         // perguntas que ainda faltam fazer ao cliente para completar o briefing`

  let guarded
  try {
    guarded = await aiGuardedCall<Record<string, unknown>>(sb, {
      origem: 'pm_briefing_conversa', custoEstimado: 0.01, companyId, feature: 'ia_briefing_conversa',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: MODELO, max_tokens: 1100, messages: [{ role: 'user', content: prompt }] }),
        })
        if (!res.ok) throw new Error(`Claude ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custoReal = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
        const bruto = JSON.parse(String(data?.content?.[0]?.text ?? '{}').replace(/```json|```/g, '').trim()) as Record<string, unknown>
        return { result: bruto, custoReal }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui montar o briefing a partir desse texto. Revise e tente de novo.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A geração por conversa está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Geração por IA pausada hoje pelo limite de custo. Preencha o briefing manualmente.' })

  const b = guarded.result
  const asStr = (v: unknown) => typeof v === 'string' ? v.trim() : ''
  const asList = (v: unknown) => Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 20) : []
  const briefing = {
    titulo_sugerido: asStr(b.titulo_sugerido).slice(0, 160),
    objetivo: asStr(b.objetivo).slice(0, 2000),
    publico_alvo: asStr(b.publico_alvo).slice(0, 1000),
    pecas: asList(b.pecas),
    prazo_desejado: /^\d{4}-\d{2}-\d{2}$/.test(asStr(b.prazo_desejado)) ? asStr(b.prazo_desejado) : '',
    referencias: asStr(b.referencias).slice(0, 1000),
  }
  return NextResponse.json({ ok: true, briefing, planejamento: asList(b.planejamento), faltando: asList(b.faltando) })
}
