import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// P&M · Tempo exato das sessões de IA vira hora do job (a9d6ca83 · fatia 1 — fundação).
// Toda geração de IA na tela (briefing, legenda, rascunho, conferência) já sabe o job e a pessoa. Quando a pessoa
// abre o recurso e depois aceita ou descarta, a tela manda a janela de trabalho (início → fim) para cá e nós a
// registramos como BLOCO DE TEMPO do job, com origem 'sistema' e confiança 'media', via
// fn_agency_sessao_ia_tempo_registrar (SECURITY DEFINER: valida a empresa pelo JWT e só deixa a pessoa registrar o
// PRÓPRIO tempo). A pessoa confirma depois no "Seu dia". A chamada é idempotente por sessão (company/job/user/início/
// tipo): repetir a mesma janela não duplica o bloco.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TIPOS = new Set(['briefing', 'legenda', 'rascunho', 'conferencia'])

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) {
    return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })
  }

  let body: {
    companyId?: string
    jobId?: string
    tipo?: string
    inicioEm?: string
    fimEm?: string
    duracaoMin?: number
    titulo?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 })
  }

  const companyId = String(body?.companyId ?? '').trim()
  const jobId = String(body?.jobId ?? '').trim()
  const tipo = String(body?.tipo ?? '').trim().toLowerCase()
  const inicioEm = String(body?.inicioEm ?? '').trim()
  const fimEm = body?.fimEm ? String(body.fimEm).trim() : null
  const duracaoMin = typeof body?.duracaoMin === 'number' ? body.duracaoMin : null
  const titulo = body?.titulo ? String(body.titulo).trim().slice(0, 200) : null

  if (!companyId || !jobId || !inicioEm) {
    return NextResponse.json({ ok: false, erro: 'Informe a empresa, o job e o início da sessão.' }, { status: 400 })
  }
  if (!TIPOS.has(tipo)) {
    return NextResponse.json({ ok: false, erro: 'Tipo de sessão de IA inválido.' }, { status: 400 })
  }
  if (!fimEm && duracaoMin == null) {
    return NextResponse.json({ ok: false, erro: 'Informe o fim da sessão ou a duração.' }, { status: 400 })
  }

  const sb = createClient(url, anon, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })

  // Deriva a pessoa do próprio token (nunca confia no corpo): a RPC exige user_id = auth.uid().
  const { data: userData, error: userErr } = await sb.auth.getUser()
  const userId = userData?.user?.id
  if (userErr || !userId) {
    return NextResponse.json({ ok: false, erro: 'sessão expirada' }, { status: 401 })
  }

  const payload: Record<string, unknown> = {
    job_id: jobId,
    user_id: userId,
    tipo,
    inicio_em: inicioEm,
  }
  if (fimEm) payload.fim_em = fimEm
  else payload.duracao_min = duracaoMin
  if (titulo) payload.titulo = titulo

  const { data, error } = await sb.rpc('fn_agency_sessao_ia_tempo_registrar', {
    p_company_id: companyId,
    p_payload: payload,
  })

  if (error) {
    return NextResponse.json({ ok: false, erro: 'Não consegui registrar o tempo da sessão agora.' }, { status: 400 })
  }

  return NextResponse.json({ ok: true, registro: data })
}
