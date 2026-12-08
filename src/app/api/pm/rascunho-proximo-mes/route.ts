import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { rascunhoProximoMes, type EscopoItem, type DataComemorativa } from '@/lib/pm/rascunhoPlanejamento'

// P&M · Rascunho do planejamento do mês seguinte, sob demanda (PRIORIDADE 10/12 · fatia 2a — PREVIEW).
// Gera a PROPOSTA dos posts do mês seguinte a partir do escopo do fee (quantidade contratada por serviço), das
// datas comemorativas do segmento do cliente e dos assuntos já usados no mês atual (para não repetir). Devolve o
// rascunho para a tela; NADA é gravado nem enviado ao cliente aqui — a gravação em agency_planejamentos/posts e o
// botão "Rascunhar próximo mês" na tela de Planejamento vêm na fatia seguinte (2b). Sem cron: só quando a tela chamar.
//
// Leitura só com o JWT do usuário (anon key + Authorization): todo acesso passa pela RLS por empresa. Não usa
// service_role e não persiste nada. Sem IA/custo nesta fatia (o cálculo é determinístico — lib pura #6679).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Primeiro dia do mês seguinte, em 'YYYY-MM'. Base em America/Sao_Paulo para não virar o mês cedo/tarde pelo UTC.
function proximoMesISO(base = new Date()): string {
  const br = new Date(base.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }))
  const ano = br.getFullYear()
  const mes = br.getMonth() + 1 // 1..12 (mês atual)
  const alvoMes = mes === 12 ? 1 : mes + 1
  const alvoAno = mes === 12 ? ano + 1 : ano
  return `${alvoAno}-${String(alvoMes).padStart(2, '0')}`
}

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) {
    return NextResponse.json({ ok: false, erro: 'não autenticado' }, { status: 401 })
  }

  let body: { feeId?: string; mesAlvo?: string }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, erro: 'bad json' }, { status: 400 }) }
  const feeId = String(body?.feeId ?? '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(feeId)) {
    return NextResponse.json({ ok: false, erro: 'Informe o fee (contrato) para rascunhar o próximo mês.' }, { status: 400 })
  }
  // mês alvo: o informado (se válido 'YYYY-MM') ou o próximo mês
  const mesAlvo = /^\d{4}-\d{2}$/.test(String(body?.mesAlvo ?? '')) ? String(body!.mesAlvo) : proximoMesISO()
  const mesNum = Number(mesAlvo.slice(5, 7))

  // sessão do usuário — todo SELECT abaixo respeita a RLS por empresa
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })

  // fee (contrato): precisa estar ativo e com cliente ligado para propor o mês
  const feeRes = await sb
    .from('agency_contratos')
    .select('id, company_id, erp_cliente_id, status')
    .eq('id', feeId)
    .maybeSingle()
  if (feeRes.error) return NextResponse.json({ ok: false, erro: 'sem acesso a este fee' }, { status: 403 })
  const fee = feeRes.data
  if (!fee) return NextResponse.json({ ok: false, erro: 'Fee não encontrado.' }, { status: 404 })
  if (fee.status !== 'ativo') return NextResponse.json({ ok: false, erro: 'O fee precisa estar ativo para rascunhar o próximo mês.' }, { status: 409 })
  if (!fee.erp_cliente_id) return NextResponse.json({ ok: false, erro: 'O fee ainda não está ligado a um cliente.' }, { status: 409 })

  // cliente (nome + segmento para as datas comemorativas)
  const cliRes = await sb
    .from('erp_clientes')
    .select('nome_fantasia, razao_social, segmento')
    .eq('id', fee.erp_cliente_id)
    .maybeSingle()
  const clienteNome = String(cliRes.data?.nome_fantasia || cliRes.data?.razao_social || 'Cliente').trim()
  const segmento = String(cliRes.data?.segmento ?? '').trim()

  // escopo contratado (quantidade por serviço) — fonte do número de posts do mês
  const itensRes = await sb
    .from('agency_contrato_itens')
    .select('tipo_servico, quantidade_contratada, periodicidade')
    .eq('contrato_id', feeId)
    .is('deleted_at', null)
    .order('criado_em', { ascending: true })
  if (itensRes.error) return NextResponse.json({ ok: false, erro: 'não consegui ler o escopo do fee' }, { status: 502 })
  const escopo: EscopoItem[] = (itensRes.data ?? []).map((i) => ({
    tipo_servico: String(i.tipo_servico ?? '').trim() || 'Post',
    quantidade_contratada: Number(i.quantidade_contratada) || 0,
    periodicidade: i.periodicidade ?? null,
  }))

  // datas comemorativas do segmento do cliente (ou gerais, sem segmento) que caem no mês alvo
  let datasQ = sb
    .from('agency_datas_comemorativas')
    .select('nome, dia, mes, segmento')
    .eq('ativo', true)
    .eq('mes', mesNum)
  // segmento entra no filtro OR só se for simples (sem vírgula/parêntese que confundiriam o parser do PostgREST)
  const segSeguro = segmento && !/[(),]/.test(segmento) ? segmento : ''
  if (segSeguro) datasQ = datasQ.or(`segmento.eq.${segSeguro},segmento.is.null`)
  else datasQ = datasQ.is('segmento', null)
  const datasRes = await datasQ
  const datasComemorativas: DataComemorativa[] = (datasRes.data ?? [])
    .filter((d) => Number(d.dia) >= 1 && Number(d.dia) <= 31)
    .map((d) => ({ data: `${String(mesNum).padStart(2, '0')}-${String(Number(d.dia)).padStart(2, '0')}`, nome: String(d.nome ?? '').trim() || 'Data comemorativa' }))

  // assuntos já usados no mês ATUAL pelo cliente — para a IA/engine não repetir no rascunho do próximo mês
  const hojeBr = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }))
  const iniMes = `${hojeBr.getFullYear()}-${String(hojeBr.getMonth() + 1).padStart(2, '0')}-01`
  const fimMes = new Date(hojeBr.getFullYear(), hojeBr.getMonth() + 1, 1).toISOString().slice(0, 10)
  const postsRes = await sb
    .from('agency_posts')
    .select('assunto')
    .eq('cliente_id', fee.erp_cliente_id)
    .gte('publicar_em', iniMes)
    .lt('publicar_em', fimMes)
    .limit(500)
  const evitarAssuntos = Array.from(new Set((postsRes.data ?? []).map((p) => String(p.assunto ?? '').trim()).filter(Boolean)))

  const posts = rascunhoProximoMes({ mesAlvo, escopo, datasComemorativas, evitarAssuntos })

  return NextResponse.json({
    ok: true,
    mesAlvo,
    cliente: clienteNome,
    segmento: segmento || null,
    resumo: {
      servicos: escopo.length,
      datas_comemorativas: datasComemorativas.length,
      gerados: posts.length,
    },
    posts,
  })
}
