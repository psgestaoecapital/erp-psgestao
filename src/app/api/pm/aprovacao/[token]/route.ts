import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

// P&M · tela 4 — ACEITE FORMAL do job pelo cliente, com registro de QUEM / QUANDO / IP.
//
// Por que um route (e não a RPC direta no navegador): o aceite é um registro formal
// (LGPD / comprovação). O IP de quem aprova só pode ser lido no SERVIDOR, a partir do
// cabeçalho `x-forwarded-for` da requisição — o navegador não conhece o próprio IP, por isso
// a página antes mandava `p_ip: null` e o campo `aprovacao_ip` ficava sempre vazio (e a
// assinatura de integridade sem o IP). Aqui o IP real entra na RPC.
//
// Segurança: a guarda é o TOKEN do job. As RPCs são SECURITY DEFINER e só mexem no job casado
// pelo token (a empresa/vendedor vêm do próprio job, nunca de parâmetro do cliente), então
// chamá-las com o client admin no servidor não abre nada além do que o link já abria. Rota
// pública (o middleware só protege /api/dev/*), igual ao fluxo do orçamento público.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function ipDaRequisicao(req: NextRequest): string | null {
  const fwd = req.headers.get('x-forwarded-for')
  const ip = fwd?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim() || ''
  return ip || null
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params
    if (!token || token.length < 8) {
      return NextResponse.json({ ok: false, erro: 'Link inválido.' }, { status: 400 })
    }

    let body: { acao?: string; nome?: string | null; texto?: string | null; user_agent?: string | null }
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ ok: false, erro: 'Requisição inválida.' }, { status: 400 })
    }

    const acao = String(body?.acao ?? '')
    if (acao !== 'aprovar' && acao !== 'ajustes') {
      return NextResponse.json({ ok: false, erro: 'Ação inválida.' }, { status: 400 })
    }

    const ip = ipDaRequisicao(req)
    const ua = (body?.user_agent ? String(body.user_agent) : (req.headers.get('user-agent') || '')).slice(0, 400) || null
    const nome = body?.nome ? String(body.nome).slice(0, 200) : null

    if (acao === 'aprovar') {
      const { data, error } = await supabaseAdmin.rpc('fn_pm_job_aprovar_publico', {
        p_token: token,
        p_nome: nome,
        p_ip: ip,
        p_user_agent: ua,
      })
      const r = data as { ok?: boolean; erro?: string } | null
      if (error || !r?.ok) {
        return NextResponse.json(
          { ok: false, erro: r?.erro || 'Não foi possível registrar a aprovação. Tente novamente.' },
          { status: 400 },
        )
      }
      return NextResponse.json(r)
    }

    // acao === 'ajustes'
    const texto = String(body?.texto ?? '').trim()
    if (!texto) {
      return NextResponse.json({ ok: false, erro: 'Descreva o que precisa ajustar.' }, { status: 400 })
    }
    const { data, error } = await supabaseAdmin.rpc('fn_pm_job_solicitar_ajustes_publico', {
      p_token: token,
      p_texto: texto.slice(0, 2000),
      p_nome: nome,
      p_ip: ip,
      p_user_agent: ua,
    })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) {
      return NextResponse.json(
        { ok: false, erro: r?.erro || 'Não foi possível registrar o seu pedido. Tente novamente.' },
        { status: 400 },
      )
    }
    return NextResponse.json(r)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro interno'
    return NextResponse.json({ ok: false, erro: msg }, { status: 500 })
  }
}
