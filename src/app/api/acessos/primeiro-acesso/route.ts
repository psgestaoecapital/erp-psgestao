// Admin › Acessos · gera o LINK DE PRIMEIRO ACESSO (SIT 2 — tem conta e nunca entrou) para mandar pelo WhatsApp.
// POST { company_id, user_id } → fn_acessos_primeiro_acesso_criar (guarda fn_acessos_pode_gerir + conta nunca entrou)
// devolve um token opaco; a rota monta a URL /primeiro-acesso?c=<token>. O link só funciona enquanto a conta não
// entrar, é de uso único e some no primeiro login — por isso é seguro de encaminhar (diferente do link de recuperação).
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { exigirUsuario, negar } from '@/lib/auth/guardaApi'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)

export async function POST(req: NextRequest) {
  const u = await exigirUsuario(req)
  if (u instanceof NextResponse) return u
  const body = (await req.json().catch(() => ({}))) as { company_id?: string; user_id?: string }
  if (!uuid(body.company_id)) return negar(400, 'Empresa obrigatória.')
  if (!uuid(body.user_id)) return negar(400, 'Pessoa obrigatória.')

  // chama a função COM O JWT de quem clicou (auth.uid() = master; a guarda roda dentro da função)
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${u.token}` } },
  })
  const { data, error } = await sb.rpc('fn_acessos_primeiro_acesso_criar', { p_user_id: body.user_id, p_company_id: body.company_id })
  const r = (data ?? {}) as { ok?: boolean; token?: string; erro?: string }
  if (error) return negar(500, 'Não foi possível gerar o link de primeiro acesso.')
  if (!r.ok || !r.token) return negar(409, r.erro || 'Não foi possível gerar o link de primeiro acesso.')

  const link = `${req.nextUrl.origin}/primeiro-acesso?c=${r.token}`
  return NextResponse.json({ ok: true, link })
}
