import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { conferirTextoPeca, type ApontamentoTexto } from '@/lib/pm/conferePeca'

// P&M · Conferência DETERMINÍSTICA do texto da peça (PRIORIDADE 05/07 · texto). Confere, sem IA e sem custo, o que
// não precisa de modelo: termos proibidos/obrigatórios do kit da marca, dado pessoal (CPF/CNPJ/tel/e-mail/CEP) e,
// quando o briefing informa, se o preço e a condição aparecem iguais no texto. Devolve a LISTA do que corrigir, SEM
// bloquear — a pessoa decide. A ortografia (precisa de IA) fica na rota irmã /api/pm/conferir-texto/ortografia.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })

  let body: { companyId?: string; clienteId?: string; texto?: string; preco?: string | null; condicao?: string | null }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const companyId = body?.companyId
  const clienteId = body?.clienteId
  const texto = String(body?.texto ?? '').trim()
  if (!companyId || !clienteId || !texto) {
    return NextResponse.json({ ok: false, erro: 'Informe a empresa, o cliente e o texto da peça.' }, { status: 400 })
  }
  if (texto.length > 8000) {
    return NextResponse.json({ ok: false, erro: 'Texto muito longo para conferir de uma vez.' }, { status: 400 })
  }

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  // kit da marca (a RPC fn_agency_marca_ler valida que o cliente é da empresa do usuário — tenant)
  const kitRes = await sb.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
  const kit = kitRes.data as { ok?: boolean; termos_proibidos?: string[]; termos_obrigatorios?: string[] } | null
  if (kitRes.error || !kit || kit.ok === false) {
    return NextResponse.json({ ok: false, erro: 'Sem acesso a este cliente ou kit indisponível.' }, { status: 403 })
  }

  const apontamentos: ApontamentoTexto[] = conferirTextoPeca(
    texto,
    { termos_proibidos: kit.termos_proibidos ?? [], termos_obrigatorios: kit.termos_obrigatorios ?? [] },
    { preco: body?.preco ?? null, condicao: body?.condicao ?? null },
  )

  return NextResponse.json({ ok: true, apontamentos })
}
