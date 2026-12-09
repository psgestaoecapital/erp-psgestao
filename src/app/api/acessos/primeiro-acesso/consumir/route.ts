// Consome o LINK DE PRIMEIRO ACESSO (/primeiro-acesso?c=<token>). NÃO exige login — quem abre é a pessoa convidada,
// que ainda não tem senha. A segurança é o token opaco + as travas: não usado, não expirado, e a conta AINDA não
// entrou (last_sign_in_at nulo). Passa por tudo → gera o link de recuperação (service key) e devolve para a pessoa
// criar a senha; o token é marcado como usado (uso único). Tudo em audit_log_global.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { token?: string }
  const token = (body.token ?? '').trim()
  if (!token || token.length < 32) return NextResponse.json({ ok: false, erro: 'Link inválido.' }, { status: 400 })

  const { data: tk } = await supabaseAdmin.from('acesso_primeiro_acesso_token')
    .select('id, user_id, company_id, expira_em, usado_em').eq('token', token).maybeSingle()
  if (!tk) return NextResponse.json({ ok: false, erro: 'Este link não é válido.' }, { status: 404 })
  if (tk.usado_em) return NextResponse.json({ ok: false, erro: 'Este link já foi usado. Peça um novo a quem te cadastrou.' }, { status: 409 })
  if (new Date(tk.expira_em).getTime() < Date.now()) return NextResponse.json({ ok: false, erro: 'Este link expirou. Peça um novo a quem te cadastrou.' }, { status: 410 })

  const { data: au, error: auErr } = await supabaseAdmin.auth.admin.getUserById(tk.user_id as string)
  if (auErr || !au?.user?.email) return NextResponse.json({ ok: false, erro: 'Conta não encontrada.' }, { status: 404 })
  if (au.user.last_sign_in_at) {
    return NextResponse.json({ ok: false, erro: 'Esta conta já tem acesso. Entre em /login e, se não lembrar a senha, use "Esqueci minha senha".' }, { status: 409 })
  }

  const { data: gl, error: glErr } = await supabaseAdmin.auth.admin.generateLink({
    type: 'recovery', email: au.user.email, options: { redirectTo: `${req.nextUrl.origin}/auth/nova-senha` },
  })
  const acao = gl?.properties?.action_link
  if (glErr || !acao) return NextResponse.json({ ok: false, erro: 'Não foi possível abrir o acesso agora. Tente de novo em instantes.' }, { status: 502 })

  await supabaseAdmin.from('acesso_primeiro_acesso_token').update({ usado_em: new Date().toISOString() }).eq('id', tk.id)
  await supabaseAdmin.from('audit_log_global').insert({
    tabela: 'acesso_primeiro_acesso_token', acao: 'ACESSO_PRIMEIRO_LINK_USADO', registro_id: tk.user_id as string,
    company_id: tk.company_id as string, user_id: tk.user_id as string, created_at: new Date().toISOString(),
  })
  return NextResponse.json({ ok: true, redirect: acao })
}
