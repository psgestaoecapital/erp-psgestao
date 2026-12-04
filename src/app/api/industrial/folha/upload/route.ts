// POST /api/industrial/folha/upload — sobe a folha do Domínio (.xls/.xlsx) e grava
// folha_competencia + folha_verba. Aceita DOIS formatos, detectados pelo cabeçalho:
//   • "Encargos da Empresa" (colunas fixas, 1 linha/pessoa) — origem 'planilha';
//   • "Recibo de Pagamento"  (empilhado, por bloco)        — origem 'pdf_leitor'.
// Idempotente por competência + origem: re-upload do MESMO formato regrava só a sua
// parte; o outro formato é PRESERVADO (merge — não sobrescreve total_geral do Encargos).
// Ao confirmar o Recibo, também ATUALIZA o cadastro e cria as fichas de custo
// (fn_rh_folha_aplicar, como o usuário/gestor). Auth: sessão + escopo de empresa.
// LGPD: salário é sensível → RLS company-scoped; dados bancários nunca são gravados.
import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { parseFolhaDominio } from '@/lib/folha/dominio'
import { repararWorkbookDominio } from '@/lib/folha/reparar-xls'
import { parseRecibosXls, pareceRecibo, type RecibosXls } from '@/lib/folha/recibo-xls'
import { conferirRecibo, type ReciboFuncionario } from '@/lib/folha/recibo-pdf'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function sessaoComAcesso(req: NextRequest, companyId: string): Promise<{ userId: string; sb: SupabaseClient } | null> {
  const auth = req.headers.get('authorization') || ''
  if (!auth.toLowerCase().startsWith('bearer ')) return null
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return null
  const { data, error } = await sb.rpc('get_user_company_ids')
  if (error || !Array.isArray(data) || !(data as string[]).includes(companyId)) return null
  return { userId: user.id, sb }
}

const lerLinhas = (wb: XLSX.WorkBook): unknown[][] => {
  for (const nome of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, blankrows: false }) as unknown[][]
    if (rows.length > 0) return rows
  }
  return []
}

const num = (n: number | null | undefined): number => (typeof n === 'number' && isFinite(n) ? n : 0)
const mascarado = (r: ReciboFuncionario): boolean => (r as { totais_mascarados?: boolean }).totais_mascarados === true

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const companyId = String(form.get('company_id') || '')
    const confirmar = String(form.get('confirmar') || '') === 'true'
    const file = form.get('file')
    if (!companyId || !(file instanceof File)) {
      return NextResponse.json({ ok: false, erro: 'company_id e file sao obrigatorios' }, { status: 400 })
    }
    const sess = await sessaoComAcesso(req, companyId)
    if (!sess) return NextResponse.json({ ok: false, erro: 'nao autenticado ou sem acesso a esta empresa' }, { status: 401 })

    // FIX FOLHA-DOMINIO: os .xls do Domínio gravam o BOUNDSHEET com o ponteiro lbPlyPos
    // ERRADO — XLSX.read confia, pula pro offset errado e devolve a planilha VAZIA SEM
    // lançar exceção. repararWorkbookDominio conserta o ponteiro (JS puro). Fluxo: lê
    // normal → se vier vazio, REPARA e relê → só então erra. Mensagens DISTINTAS por código.
    const buf = new Uint8Array(await file.arrayBuffer())
    let rows: unknown[][] = []
    let via: 'normal' | 'reparado' = 'normal'
    try {
      rows = lerLinhas(XLSX.read(buf, { type: 'array', cellDates: false }))
    } catch (e) {
      return NextResponse.json({
        ok: false, codigo: 'abertura',
        erro: `Não consegui ABRIR o arquivo (formato OLE/CFB fora do padrão). Reexporte em .xlsx ou abra/salve no LibreOffice. Detalhe: ${(e as Error).message}`,
      }, { status: 422 })
    }
    if (rows.length === 0) {
      const reparado = repararWorkbookDominio(buf)
      if (reparado) {
        try { rows = lerLinhas(XLSX.read(reparado, { type: 'array', cellDates: false })); via = 'reparado' } catch { /* segue vazio */ }
      }
    }
    if (rows.length === 0) {
      return NextResponse.json({
        ok: false, codigo: 'vazio',
        erro: 'O arquivo ABRIU mas veio VAZIO e o reparo do ponteiro (BOUNDSHEET) não recuperou dados. Confirme que é a planilha "Encargos da Empresa" ou o "Recibo de Pagamento" do Domínio.',
      }, { status: 422 })
    }

    // Detecta o formato pelo cabeçalho. Recibo = documento empilhado (por bloco).
    if (pareceRecibo(rows)) return await lidarRecibo(rows, via, companyId, confirmar, sess)
    return await lidarEncargos(rows, via, companyId, confirmar, sess.userId)
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

// ---- RECIBO DE PAGAMENTO -----------------------------------------------------------
async function lidarRecibo(rows: unknown[][], via: string, companyId: string, confirmar: boolean, sess: { userId: string; sb: SupabaseClient }) {
  const r: RecibosXls = parseRecibosXls(rows)
  if (!r.competencia) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Li o recibo, mas não achei a competência (mês/ano) no topo.' }, { status: 422 })
  if (r.recibos.length === 0) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Achei o recibo mas nenhum funcionário reconhecido.' }, { status: 422 })

  const totais = r.recibos.reduce((a, f) => {
    if (!mascarado(f)) { a.vencimentos += num(f.total_vencimentos); a.descontos += num(f.total_descontos); a.liquido += num(f.liquido) }
    a.salario_base += num(f.salario_base); a.fgts += num(f.fgts_mes)
    return a
  }, { vencimentos: 0, descontos: 0, liquido: 0, salario_base: 0, fgts: 0 })

  const divergencias = r.recibos.filter((f) => !mascarado(f)).map((f) => ({ f, c: conferirRecibo(f) }))
    .filter((x) => !x.c.ok).slice(0, 20).map((x) => ({ matricula: x.f.matricula, nome: x.f.nome, falhas: x.c.falhas }))
  const mascarados = r.recibos.filter(mascarado).map((f) => ({ matricula: f.matricula, nome: f.nome }))
  const prolabore = r.recibos.filter((f) => (f.cbo || '').replace(/\D/g, '') === '252105').length

  // cruza com o cadastro (compliance_funcionarios) para achar não-casados e ativos sem folha.
  // matrícula comparada por número (ignora zeros à esquerda: cadastro "01191" = recibo 1191).
  const nmat = (s: string | null | undefined) => (s || '').replace(/\D/g, '').replace(/^0+/, '')
  const matriculas = new Set(r.recibos.map((f) => nmat(f.matricula)).filter(Boolean))
  const nomes = new Set(r.recibos.map((f) => (f.nome || '').trim().toUpperCase()).filter(Boolean))
  const { data: cadastro } = await supabaseAdmin.from('compliance_funcionarios')
    .select('matricula, nome_completo, ativo').eq('company_id', companyId)
  const cad = (cadastro ?? []) as { matricula: string | null; nome_completo: string | null; ativo: boolean | null }[]
  const matCad = new Set(cad.map((c) => nmat(c.matricula)).filter(Boolean))
  const nomeCad = new Set(cad.map((c) => (c.nome_completo || '').trim().toUpperCase()).filter(Boolean))
  const nao_casados = r.recibos
    .filter((f) => !matCad.has(nmat(f.matricula)) && !nomeCad.has((f.nome || '').trim().toUpperCase()))
    .map((f) => ({ matricula: f.matricula, nome: f.nome }))
  const ativos_sem_folha = cad
    .filter((c) => (c.ativo ?? true) && !matriculas.has(nmat(c.matricula)) && !nomes.has((c.nome_completo || '').trim().toUpperCase()))
    .map((c) => ({ matricula: c.matricula, nome: c.nome_completo })).slice(0, 200)

  if (!confirmar) {
    return NextResponse.json({
      ok: true, preview: true, tipo: 'recibo', via, competencia: r.competencia, cnpj: r.cnpj, empresa: r.empresa,
      funcionarios: r.recibos.length, brutos: r.brutos, totais, total_geral: totais.vencimentos,
      divergencias, mascarados, prolabore,
      nao_casados: nao_casados.slice(0, 200), nao_casados_total: nao_casados.length,
      ativos_sem_folha, ativos_sem_folha_total: ativos_sem_folha.length,
    })
  }

  // Gravação idempotente por competência + origem='pdf_leitor' (merge: não toca o Encargos).
  const compRows = r.recibos.map((f) => {
    const m = mascarado(f)
    return {
      company_id: companyId, matricula: Number(f.matricula), competencia: r.competencia, nome: f.nome,
      cbo: f.cbo, cargo: f.cargo, departamento_cod: f.departamento_cod, filial_cod: f.filial_cod,
      admissao: f.admissao, tipo: f.tipo,
      salario_base: f.salario_base,
      total_vencimentos: m ? null : num(f.total_vencimentos),
      total_descontos: m ? null : num(f.total_descontos),
      liquido: m ? null : num(f.liquido),
      base_inss: f.base_inss, base_fgts: f.base_fgts, fgts_mes: f.fgts_mes, base_irrf: f.base_irrf,
      origem: 'pdf_leitor', criado_por: sess.userId,
    }
  }).filter((x) => Number.isFinite(x.matricula) && x.matricula > 0)

  const { data: inserted, error: e1 } = await supabaseAdmin.from('folha_competencia')
    .upsert(compRows, { onConflict: 'company_id,matricula,competencia' }).select('id, matricula')
  if (e1) return NextResponse.json({ ok: false, erro: `falha ao gravar folha (recibo): ${e1.message}` }, { status: 502 })

  const idPorMatricula = new Map<number, string>()
  for (const x of (inserted ?? []) as { id: string; matricula: number }[]) idPorMatricula.set(x.matricula, x.id)

  // verbas: regrava só as do recibo (origem pdf_leitor); as do Encargos (planilha) ficam.
  await supabaseAdmin.from('folha_verba').delete()
    .eq('company_id', companyId).eq('competencia', r.competencia).eq('origem', 'pdf_leitor')
  const verbaRows = r.recibos.flatMap((f) => f.verbas.map((v) => {
    const prov = num(v.vencimento) > 0
    return {
      folha_competencia_id: idPorMatricula.get(Number(f.matricula)), company_id: companyId, matricula: Number(f.matricula),
      competencia: r.competencia, codigo_verba: v.codigo, descricao: v.descricao,
      valor: prov ? num(v.vencimento) : num(v.desconto), tipo: prov ? 'provento' : 'desconto',
      referencia: v.referencia || null, referencia_horas: v.referencia_horas, origem: 'pdf_leitor',
    }
  })).filter((x) => x.folha_competencia_id)
  if (verbaRows.length > 0) {
    const { error: e2 } = await supabaseAdmin.from('folha_verba').insert(verbaRows)
    if (e2) return NextResponse.json({ ok: false, erro: `folha gravada, mas verbas falharam: ${e2.message}` }, { status: 502 })
  }

  // aplica ao cadastro e cria as fichas (COMO O USUÁRIO/gestor — guarda de RBAC na função).
  const { data: aplic, error: e3 } = await sess.sb.rpc('fn_rh_folha_aplicar', { p_company_id: companyId, p_competencia: r.competencia })
  if (e3) return NextResponse.json({ ok: false, erro: `folha gravada; aplicar ao cadastro falhou: ${e3.message}`, gravou: true }, { status: 502 })
  const resumo = (aplic ?? {}) as Record<string, unknown>

  try {
    await supabaseAdmin.from('erp_banco_sync_log').insert({
      company_id: companyId, banco_codigo: '000', provider: 'dominio_recibo', tipo: 'folha_recibo', status: 'ok',
      qtd: compRows.length,
      mensagem: `recibo ${r.competencia}: ${compRows.length} func · ${verbaRows.length} verbas · ${resumo.cadastro_atualizados ?? 0} cadastros · ${resumo.fichas_criadas ?? 0} fichas`,
      payload_resumo: { competencia: r.competencia, cnpj: r.cnpj, totais, aplicar: resumo },
    })
  } catch { /* log nao derruba */ }

  return NextResponse.json({
    ok: true, tipo: 'recibo', via, competencia: r.competencia, funcionarios: compRows.length,
    verbas: verbaRows.length, total_geral: totais.vencimentos, totais, aplicar: resumo,
  })
}

// ---- ENCARGOS DA EMPRESA -----------------------------------------------------------
async function lidarEncargos(rows: unknown[][], via: string, companyId: string, confirmar: boolean, userId: string) {
  const parsed = parseFolhaDominio(rows)
  if (!parsed.competencia) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Li o conteúdo, mas não achei a competência (MM/YYYY) no topo da planilha.' }, { status: 422 })
  if (parsed.funcionarios.length === 0) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Achei a competência mas nenhum funcionário reconhecido (col 0 deve ser matrícula).' }, { status: 422 })

  if (!confirmar) {
    return NextResponse.json({
      ok: true, preview: true, tipo: 'encargos', via, competencia: parsed.competencia, cnpj: parsed.cnpj,
      funcionarios: parsed.funcionarios.length, total_geral: parsed.total_geral, secoes: parsed.secoes,
    })
  }

  // Merge por competência + origem='planilha': upsert dos campos do Encargos; preserva o
  // que veio do Recibo (origem pdf_leitor) na mesma linha (chave company+matrícula+comp).
  const secoesStr = parsed.secoes.join(', ')
  const compRows = parsed.funcionarios.map((f) => ({
    company_id: companyId, matricula: f.matricula, competencia: parsed.competencia,
    nome: f.nome, remuneracao: f.remuneracao, total_geral: f.total_geral, secoes: secoesStr,
    raw: f.raw, origem: 'planilha', criado_por: userId,
  }))
  const { data: inserted, error: e1 } = await supabaseAdmin.from('folha_competencia')
    .upsert(compRows, { onConflict: 'company_id,matricula,competencia' }).select('id, matricula')
  if (e1) return NextResponse.json({ ok: false, erro: `falha ao gravar folha: ${e1.message}` }, { status: 502 })

  const idPorMatricula = new Map<number, string>()
  for (const x of (inserted ?? []) as { id: string; matricula: number }[]) idPorMatricula.set(x.matricula, x.id)

  // verbas do Encargos: regrava só as 'planilha' (e as legadas sem origem); as do recibo ficam.
  await supabaseAdmin.from('folha_verba').delete()
    .eq('company_id', companyId).eq('competencia', parsed.competencia).or('origem.eq.planilha,origem.is.null')
  const verbaRows = parsed.funcionarios.flatMap((f) => f.verbas.map((v) => ({
    folha_competencia_id: idPorMatricula.get(f.matricula), company_id: companyId, matricula: f.matricula,
    competencia: parsed.competencia, codigo_verba: v.codigo_verba, descricao: v.descricao, valor: v.valor, tipo: v.tipo, origem: 'planilha',
  })).filter((x) => x.folha_competencia_id))
  if (verbaRows.length > 0) {
    const { error: e2 } = await supabaseAdmin.from('folha_verba').insert(verbaRows)
    if (e2) return NextResponse.json({ ok: false, erro: `folha gravada, mas verbas falharam: ${e2.message}` }, { status: 502 })
  }

  try {
    await supabaseAdmin.from('erp_banco_sync_log').insert({
      company_id: companyId, banco_codigo: '000', provider: 'dominio_folha', tipo: 'folha_upload', status: 'ok',
      qtd: compRows.length, mensagem: `folha ${parsed.competencia}: ${compRows.length} func · total ${parsed.total_geral} · ${verbaRows.length} verbas`,
      payload_resumo: { competencia: parsed.competencia, cnpj: parsed.cnpj },
    })
  } catch { /* log nao derruba */ }

  return NextResponse.json({
    ok: true, tipo: 'encargos', via, secoes: parsed.secoes, competencia: parsed.competencia,
    funcionarios: compRows.length, verbas: verbaRows.length, total_geral: parsed.total_geral,
  })
}
