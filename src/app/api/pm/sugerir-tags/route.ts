import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { normalizarTags, MAX_TAGS } from '@/lib/pm/sugereTags'

// P&M · Biblioteca — "Sugerir tags" por peça (PRIORIDADE 09/12 · fatia 1). A IA lê o TÍTULO e a DESCRIÇÃO (não a
// imagem nesta fatia) e propõe até 5 tags curtas; a pessoa aceita ou edita. Reusa a mesma guarda de custo (RD-42/
// RD-57): só gasta quando usado, dentro do teto de IA da empresa — sem custo fixo novo. O custo entra no job.
//
// LGPD: não persiste nada aqui; só devolve as tags para a tela. A gravação da tag na peça é ato da pessoa.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const MODELO = 'claude-haiku-4-5'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; titulo?: string; descricao?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const titulo = String(body?.titulo ?? '').trim().slice(0, 300)
  const descricao = String(body?.descricao ?? '').trim().slice(0, 2000)
  if (!companyId || (titulo.length + descricao.length) < 3) {
    return NextResponse.json({ ok: false, erro: 'Informe ao menos o título da peça para sugerir tags.' }, { status: 400 })
  }

  // sessão do usuário: a guarda de custo (RPCs SECURITY DEFINER) resolve/checa o tenant por auth.uid()
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // confere que o usuário é da empresa (RLS) antes de gastar IA
  const cli = await sb.from('agency_clientes').select('id', { count: 'exact', head: true }).eq('company_id', companyId).limit(1)
  if (cli.error) return NextResponse.json({ ok: false, erro: 'sem acesso a esta empresa' }, { status: 403 })
  if (!apiKey) return NextResponse.json({ ok: false, erro: 'IA não configurada' }, { status: 500 })

  const prompt = `Você marca peças de uma agência de publicidade com TAGS curtas para facilitar a busca na biblioteca.
Leia o título e a descrição e proponha no máximo ${MAX_TAGS} tags em português, curtas (1 a 2 palavras), em minúsculas, sem "#".
Use SÓ o que aparece no texto (tema, formato, campanha, data comemorativa, produto). NÃO invente.
Título: "${titulo}"
Descrição: "${descricao}"
Responda SOMENTE com um array JSON de strings (sem markdown). Ex.: ["natal","promoção","carrossel"]`

  let guarded
  try {
    guarded = await aiGuardedCall<string[]>(sb, {
      origem: 'pm_biblioteca_sugerir_tags', custoEstimado: 0.003, companyId, feature: 'ia_sugerir_tags',
      run: async () => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: MODELO, max_tokens: 200, messages: [{ role: 'user', content: prompt }] }),
        })
        if (!res.ok) throw new Error(`Claude ${res.status}`)
        const data = await res.json()
        const u = data?.usage ?? {}
        const custoReal = ((u.input_tokens ?? 0) * 1 + (u.output_tokens ?? 0) * 5) / 1_000_000
        const txt = String(data?.content?.[0]?.text ?? '[]').replace(/```json|```/g, '').trim()
        let bruto: unknown = []
        try { bruto = JSON.parse(txt) } catch { bruto = txt }
        return { result: normalizarTags(bruto), custoReal }
      },
    })
  } catch {
    return NextResponse.json({ ok: false, erro: 'Não consegui sugerir tags agora. Tente de novo ou adicione as tags manualmente.' }, { status: 502 })
  }
  if (guarded.desativado) return NextResponse.json({ ok: false, aviso: 'A sugestão de tags está desativada para esta empresa.' })
  if (guarded.pausado || !guarded.result) return NextResponse.json({ ok: false, aviso: 'Sugestão por IA pausada hoje pelo limite de custo. Adicione as tags manualmente.' })

  return NextResponse.json({ ok: true, tags: guarded.result })
}
