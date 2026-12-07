// Serve o .md de um manual (CEO 03/12 — Manual de Permutas). Só slugs do catálogo (lista fechada, nada de caminho livre),
// só para usuário logado e com o MESMO acesso da tela dona (fn_pode_acessar_rota, bloqueia só no FALSE explícito, como o
// RouteAccessGuard). O manual não tem dado de empresa nenhum: é o texto do produto.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { MANUAIS, ehSlugManual } from '@/lib/manual/catalogo'

const erro = (codigo: string, mensagem: string, oQueFazer: string, status: number) =>
  NextResponse.json({ ok: false, codigo, mensagem, oQueFazer }, { status })

export async function GET(req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params
  if (!ehSlugManual(slug)) return erro('manual_nao_existe', 'Este manual não existe.', 'Abra o manual pelo botão "Manual" da tela.', 404)
  const info = MANUAIS[slug]

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return erro('nao_autenticado', 'Sua sessão não foi reconhecida.', 'Entre de novo no sistema e abra o manual outra vez.', 401)

  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: u, error: eU } = await sb.auth.getUser(auth.slice(7))
  if (eU || !u?.user) return erro('nao_autenticado', 'Sua sessão expirou.', 'Entre de novo no sistema e abra o manual outra vez.', 401)

  const area = req.nextUrl.searchParams.get('area') || null
  const empresa = req.nextUrl.searchParams.get('empresa')
  const companyId = empresa && /^[0-9a-f-]{36}$/i.test(empresa) ? empresa : null
  const { data: pode } = await sb.rpc('fn_pode_acessar_rota', { p_rota: info.rotaTela, p_area_id: area, p_company_id: companyId, p_user_id: u.user.id })
  if (pode === false) return erro('sem_acesso', 'Seu acesso não inclui a tela de Permutas, por isso o manual dela não abre.', 'Peça ao administrador da empresa para liberar a tela de Permutas no seu papel.', 403)

  try {
    const md = await readFile(path.join(process.cwd(), 'src', 'content', 'manuais', info.arquivo), 'utf8')
    return new NextResponse(md, { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'private, max-age=300' } })
  } catch {
    return erro('manual_indisponivel', 'O arquivo do manual não foi encontrado no servidor.', 'Tente de novo em alguns minutos; se continuar, abra um chamado.', 500)
  }
}
