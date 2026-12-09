// Admin › Acessos · "Corrigir e-mail" de uma PESSOA QUE JÁ TEM CONTA mas NUNCA entrou (CEO 09/12).
// (O convite pendente é corrigido direto no banco por fn_acessos_convite_corrigir_email — não passa por aqui.)
// POST { company_id, user_id, email_novo } → troca o e-mail de login da conta (auth.admin.updateUserById, service key).
// Guarda: fn_acessos_pode_gerir com o JWT de quem clicou; a pessoa tem de ser DESTA empresa; a conta NÃO pode ter
// entrado ainda (quem já entrou troca o próprio e-mail no perfil). Se o e-mail novo já é de OUTRA conta, não troca:
// explica e devolve que dá para vincular a conta existente. Tudo em audit_log_global.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { exigirUsuario, negar } from '@/lib/auth/guardaApi'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)

async function podeGerir(token: string, companyId: string): Promise<boolean> {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data, error } = await sb.rpc('fn_acessos_pode_gerir', { p_company_id: companyId })
  return !error && data === true
}

export async function POST(req: NextRequest) {
  const u = await exigirUsuario(req)
  if (u instanceof NextResponse) return u
  const body = (await req.json().catch(() => ({}))) as { company_id?: string; user_id?: string; email_novo?: string }
  const companyId = body.company_id
  const userId = body.user_id
  const emailNovo = (body.email_novo ?? '').trim().toLowerCase()
  if (!uuid(companyId)) return negar(400, 'Empresa obrigatória.')
  if (!uuid(userId)) return negar(400, 'Pessoa obrigatória.')
  if (!emailNovo || !emailNovo.includes('@')) return negar(400, 'Informe um e-mail válido.')
  if (!(await podeGerir(u.token, companyId))) return negar(403, 'Sem permissão para gerir acessos desta empresa.')

  // a pessoa tem de ser DESTA empresa
  const { data: vinc } = await supabaseAdmin.from('user_companies').select('user_id')
    .eq('user_id', userId).eq('company_id', companyId).maybeSingle()
  if (!vinc) return negar(404, 'Pessoa não encontrada nesta empresa.')

  const { data: au, error: auErr } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (auErr || !au?.user) return negar(404, 'Conta da pessoa não encontrada.')
  if (au.user.last_sign_in_at) {
    return negar(409, 'Esta pessoa já entrou pelo menos uma vez — a própria pessoa troca o e-mail no perfil dela.')
  }
  const emailAtual = (au.user.email ?? '').toLowerCase()
  if (emailNovo === emailAtual) return negar(400, 'O e-mail é o mesmo — nada a corrigir.')

  // e-mail novo já é de outra conta? Então não troca; a tela oferece VINCULAR a conta existente.
  // ilike = sem diferenciar maiúsc./minúsc. (o e-mail pode estar gravado com outra caixa que o digitado).
  const jaExisteMsg = 'Esse e-mail já é de outra conta. Em vez de trocar, você pode vincular essa conta existente a esta empresa pelo botão "Adicionar pessoa" com esse mesmo e-mail.'
  const { data: jaExiste } = await supabaseAdmin.from('users').select('id').ilike('email', emailNovo).maybeSingle()
  if (jaExiste && jaExiste.id !== userId) {
    return NextResponse.json({ ok: false, ja_existe: true, erro: jaExisteMsg }, { status: 409 })
  }

  const { error: upErr } = await supabaseAdmin.auth.admin.updateUserById(userId, { email: emailNovo, email_confirm: true })
  if (upErr) {
    // a autenticação pode recusar porque o e-mail já pertence a outra conta (conta sem linha em public.users).
    // Nesse caso é o mesmo "já existe" — oferece vincular, não o 502 genérico.
    const m = `${upErr.message ?? ''}`.toLowerCase()
    if ((upErr as { status?: number }).status === 422 || /already|exist|registr|duplicate|em uso/.test(m)) {
      return NextResponse.json({ ok: false, ja_existe: true, erro: jaExisteMsg }, { status: 409 })
    }
    return negar(502, 'Não foi possível trocar o e-mail da conta.')
  }
  // espelha no cadastro público (users.email) para a lista/RPCs ficarem coerentes
  await supabaseAdmin.from('users').update({ email: emailNovo }).eq('id', userId)

  const { data: quem } = await supabaseAdmin.from('users').select('email').eq('id', u.userId).maybeSingle()
  await supabaseAdmin.from('audit_log_global').insert({
    tabela: 'auth.users', acao: 'ACESSO_CONTA_EMAIL_CORRIGIDO', registro_id: userId, company_id: companyId,
    user_id: u.userId, user_email: (quem?.email as string | null) ?? null, created_at: new Date().toISOString(),
    valor_anterior: { email: emailAtual }, valor_novo: { email: emailNovo },
  })
  return NextResponse.json({ ok: true, email_novo: emailNovo })
}
