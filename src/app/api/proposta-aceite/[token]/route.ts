import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Rota de SERVIDOR do aceite formal da proposta (tela 4 · /dashboard/pm/propostas).
// O cliente abre /p/proposta/[token] e esta rota é quem conversa com o banco, porque o IP
// SÓ é confiável quando lido no servidor (x-forwarded-for). Por isso as RPCs por token do
// aceite (#7286) NÃO são abertas ao anon: aqui usamos a service_role e passamos o IP real.
// Nunca varre tabela: a RPC casa a proposta pelo próprio token.

function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Credenciais do servidor não configuradas')
  return createClient(url, key, { auth: { persistSession: false } })
}

function lerIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')
    || ''
}

// GET: dados da proposta do token, o mínimo para o cliente decidir.
export async function GET(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params
    if (!token || token.length < 20) {
      return NextResponse.json({ ok: false, erro: 'não encontrado' }, { status: 404 })
    }
    const sb = getAdmin()
    const { data, error } = await sb.rpc('fn_pm_proposta_aceite_por_token', { p_token: token })
    const r = data as { ok?: boolean } | null
    if (error || !r?.ok) {
      return NextResponse.json({ ok: false, erro: 'não encontrado' }, { status: 404 })
    }
    return NextResponse.json(r)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro interno'
    return NextResponse.json({ ok: false, erro: msg }, { status: 500 })
  }
}

// POST: grava o aceite formal (quem, quando e IP). O IP vem do servidor, não do cliente.
export async function POST(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params
    if (!token || token.length < 20) {
      return NextResponse.json({ ok: false, erro: 'não encontrado' }, { status: 404 })
    }
    const body = await req.json().catch(() => ({}))
    const nome = typeof body?.nome === 'string' ? body.nome : null
    const consent = body?.consent === true
    const userAgent = (req.headers.get('user-agent') || '').slice(0, 400)
    const ip = lerIp(req)

    const sb = getAdmin()
    const { data, error } = await sb.rpc('fn_pm_proposta_aceitar_publico', {
      p_token: token,
      p_nome: nome,
      p_ip: ip || null,
      p_user_agent: userAgent || null,
      p_consent: consent,
    })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error) {
      return NextResponse.json({ ok: false, erro: 'Não foi possível registrar o aceite. Tente novamente.' }, { status: 500 })
    }
    if (!r?.ok) {
      return NextResponse.json({ ok: false, erro: r?.erro || 'Não foi possível registrar o aceite.' }, { status: 400 })
    }
    return NextResponse.json(r)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro interno'
    return NextResponse.json({ ok: false, erro: msg }, { status: 500 })
  }
}
