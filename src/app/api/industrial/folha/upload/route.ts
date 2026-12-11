// POST /api/industrial/folha/upload — sobe a folha do Domínio (.xls/.xlsx) e grava
// folha_competencia + folha_verba. Aceita DOIS formatos, detectados pelo cabeçalho:
//   • "Encargos da Empresa" (colunas fixas, 1 linha/pessoa) — origem 'planilha';
//   • "Recibo de Pagamento"  (empilhado, por bloco)        — origem 'pdf_leitor'.
// Idempotente por competência: re-upload do MESMO formato regrava só a sua parte; o outro
// formato é PRESERVADO. O Recibo grava por fn_rh_folha_recibo_gravar (como o usuário/gestor):
// linha nova nasce com custo ESTIMADO (vencimentos + FGTS + INSS patronal estimado); linha que já
// tem Encargos fica com o custo real. O Encargos grava o real e desmarca o estimado.
// Carga do ano (vários arquivos): o cliente manda 1 arquivo por request (limite de corpo da
// Vercel), do mês mais antigo ao mais novo, com aplicar=false; no fim chama acao=aplicar UMA vez
// com o mês mais recente (fn_rh_folha_aplicar só aplica competência ≥ folha_aplicada_em).
// Auth: sessão + escopo de empresa; gravar/aplicar exigem gestor/RH (guarda nas funções).
// LGPD: salário é sensível → RLS company-scoped; dados bancários nunca são gravados.
import { NextRequest, NextResponse } from 'next/server'
import { gunzipSync } from 'node:zlib'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { parseFolhaDominio } from '@/lib/folha/dominio'
import { repararWorkbookDominio } from '@/lib/folha/reparar-xls'
import { linhasParaGravar, parseRecibosXls, pareceRecibo, type RecibosXls } from '@/lib/folha/recibo-xls'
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
    const aplicar = String(form.get('aplicar') || 'true') !== 'false'
    const acao = String(form.get('acao') || '')
    const file = form.get('file')
    if (companyId && acao === 'aplicar') {
      // fim do lote: aplica ao cadastro e às fichas UMA vez, com o mês mais recente.
      const comp = String(form.get('competencia') || '')
      if (!/^\d{4}-\d{2}-01$/.test(comp)) return NextResponse.json({ ok: false, erro: 'competência inválida (AAAA-MM-01)' }, { status: 400 })
      const s2 = await sessaoComAcesso(req, companyId)
      if (!s2) return NextResponse.json({ ok: false, erro: 'nao autenticado ou sem acesso a esta empresa' }, { status: 401 })
      const { data, error } = await s2.sb.rpc('fn_rh_folha_aplicar', { p_company_id: companyId, p_competencia: comp })
      if (error) return NextResponse.json({ ok: false, erro: `aplicar ao cadastro falhou: ${error.message}` }, { status: 502 })
      return NextResponse.json({ ok: true, acao: 'aplicar', competencia: comp, aplicar: data })
    }
    if (!companyId || !(file instanceof File)) {
      return NextResponse.json({ ok: false, erro: 'company_id e file sao obrigatorios' }, { status: 400 })
    }
    const sess = await sessaoComAcesso(req, companyId)
    if (!sess) return NextResponse.json({ ok: false, erro: 'nao autenticado ou sem acesso a esta empresa' }, { status: 401 })

    // FIX FOLHA-DOMINIO: os .xls do Domínio gravam o BOUNDSHEET com o ponteiro lbPlyPos
    // ERRADO — XLSX.read confia, pula pro offset errado e devolve a planilha VAZIA SEM
    // lançar exceção. repararWorkbookDominio conserta o ponteiro (JS puro). Fluxo: lê
    // normal → se vier vazio, REPARA e relê → só então erra. Mensagens DISTINTAS por código.
    // LIMITE DA VERCEL: o corpo da função é limitado (~4,5 MB) e o Recibo real passa disso.
    // O navegador comprime o arquivo com gzip (ver CargaAno) e marca encoding='gzip'; aqui
    // inflamos antes de ler. O .xls do Domínio é OLE não comprimido e encolhe ~90%. Arquivo
    // sem a marca segue direto (compatível com clientes antigos).
    let buf = new Uint8Array(await file.arrayBuffer())
    if (String(form.get('encoding') || '').toLowerCase() === 'gzip') {
      try {
        buf = new Uint8Array(gunzipSync(buf))
      } catch (e) {
        return NextResponse.json({
          ok: false, codigo: 'abertura',
          erro: `Não consegui descompactar o arquivo enviado. Tente de novo; se persistir, salve em .xlsx menor. Detalhe: ${(e as Error).message}`,
        }, { status: 422 })
      }
    }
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
    if (pareceRecibo(rows)) return await lidarRecibo(rows, via, companyId, confirmar, aplicar, sess)
    return await lidarEncargos(rows, via, companyId, confirmar, sess)
  } catch (e) {
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

// O que já existe no banco para a competência (status novo/substitui/mescla da prévia por mês).
type Existente = {
  linhas: number; com_encargos: number; com_recibo: number; estimadas: number
  recibo_secoes: string[]; soma_vencimentos: number; soma_remuneracao_real: number
}
// P0 corte de 1.000 linhas (CEO 07/12): o PostgREST devolve no máximo 1.000 linhas por pedido. As linhas do MÊS vêm
// em páginas ordenadas (uma empresa grande passa de 1.000 pessoas) e os meses no banco vêm agregados pela RPC
// fn_folha_competencias_resumo (1 linha por competência) — antes, .limit(20000) sem ordem cortava em 1.000 e a
// prévia acusava "Mês faltando" de um mês que estava gravado.
type LinhaMes = { total_geral: number; remuneracao: number; custo_estimado: boolean | null; total_vencimentos: number | null; recibo_secoes: Record<string, unknown> | null }
const PAGINA = 1000
async function linhasDoMes(companyId: string, competencia: string): Promise<LinhaMes[]> {
  const out: LinhaMes[] = []
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await supabaseAdmin.from('folha_competencia')
      .select('total_geral, remuneracao, custo_estimado, total_vencimentos, recibo_secoes')
      .eq('company_id', companyId).eq('competencia', competencia).order('matricula', { ascending: true }).range(de, de + PAGINA - 1)
    if (error) throw new Error(`não consegui ler a folha já gravada de ${competencia}: ${error.message}`)
    out.push(...((data ?? []) as LinhaMes[]))
    if (!data || data.length < PAGINA) return out
  }
}
async function mesesNoBanco(companyId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.rpc('fn_folha_competencias_resumo', { p_company_id: companyId })
  if (error) throw new Error(`não consegui ler os meses já gravados: ${error.message}`)
  return ((data ?? []) as { competencia: string }[]).map((x) => x.competencia).sort()
}
async function existenteNoMes(companyId: string, competencia: string): Promise<{ existente: Existente; meses_no_banco: string[] }> {
  const rs = await linhasDoMes(companyId, competencia)
  const secoes = new Set<string>()
  const e: Existente = { linhas: rs.length, com_encargos: 0, com_recibo: 0, estimadas: 0, recibo_secoes: [], soma_vencimentos: 0, soma_remuneracao_real: 0 }
  for (const r of rs) {
    const real = !r.custo_estimado && (Number(r.total_geral) !== 0 || Number(r.remuneracao) !== 0)
    if (real) { e.com_encargos++; e.soma_remuneracao_real += Number(r.remuneracao) || 0 }
    if (r.custo_estimado) e.estimadas++
    if (r.total_vencimentos != null || r.recibo_secoes) { e.com_recibo++; e.soma_vencimentos += Number(r.total_vencimentos) || 0 }
    for (const k of Object.keys(r.recibo_secoes ?? {})) secoes.add(k)
  }
  e.recibo_secoes = [...secoes]
  e.soma_vencimentos = Math.round(e.soma_vencimentos * 100) / 100
  e.soma_remuneracao_real = Math.round(e.soma_remuneracao_real * 100) / 100
  // meses já gravados (para o alerta de mês faltando): distinct competencia, agregado no banco.
  const meses_no_banco = await mesesNoBanco(companyId)
  return { existente: e, meses_no_banco }
}

// ---- RECIBO DE PAGAMENTO -----------------------------------------------------------
async function lidarRecibo(rows: unknown[][], via: string, companyId: string, confirmar: boolean, aplicar: boolean, sess: { userId: string; sb: SupabaseClient }) {
  const r: RecibosXls = parseRecibosXls(rows)
  if (!r.competencia) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Li o recibo, mas não achei a competência (mês/ano) no topo.' }, { status: 422 })
  if (r.recibos.length === 0) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Achei o recibo mas nenhum funcionário reconhecido.' }, { status: 422 })

  const totais = r.recibos.reduce((a, f) => {
    if (!mascarado(f)) { a.vencimentos += num(f.total_vencimentos); a.descontos += num(f.total_descontos); a.liquido += num(f.liquido) }
    a.salario_base += num(f.salario_base); a.fgts += num(f.fgts_mes)
    return a
  }, { vencimentos: 0, descontos: 0, liquido: 0, salario_base: 0, fgts: 0 })
  for (const k of Object.keys(totais) as (keyof typeof totais)[]) totais[k] = Math.round(totais[k] * 100) / 100

  if (!confirmar) {
    const divergencias = r.recibos.filter((f) => !mascarado(f) && Object.keys(f.secoes).length === 1).map((f) => ({ f, c: conferirRecibo(f) }))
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
      .map((f) => ({ matricula: f.matricula, nome: f.nome, prolabore: (f.cbo || '').replace(/\D/g, '') === '252105' }))
    const ativos_sem_folha = cad
      .filter((c) => (c.ativo ?? true) && !matriculas.has(nmat(c.matricula)) && !nomes.has((c.nome_completo || '').trim().toUpperCase()))
      .map((c) => ({ matricula: c.matricula, nome: c.nome_completo })).slice(0, 200)
    const { existente, meses_no_banco } = await existenteNoMes(companyId, r.competencia)

    return NextResponse.json({
      ok: true, preview: true, tipo: 'recibo', via, competencia: r.competencia, cnpj: r.cnpj, empresa: r.empresa,
      secoes: r.secoes, funcionarios: r.recibos.length, brutos: r.brutos, totais, total_geral: totais.vencimentos,
      divergencias, mascarados, prolabore,
      nao_casados: nao_casados.slice(0, 200), nao_casados_total: nao_casados.length,
      ativos_sem_folha, ativos_sem_folha_total: ativos_sem_folha.length,
      existente, meses_no_banco,
    })
  }

  // Gravação pela RPC (como o usuário/gestor): ON CONFLICT de colunas explícitas, custo estimado só
  // onde não há Encargos, seções somadas, verbas do recibo regravadas por seção.
  const linhas = linhasParaGravar(r.recibos)
  const { data: grav, error: e1 } = await sess.sb.rpc('fn_rh_folha_recibo_gravar', {
    p_company_id: companyId, p_competencia: r.competencia, p_linhas: linhas,
  })
  if (e1) return NextResponse.json({ ok: false, erro: `falha ao gravar folha (recibo): ${e1.message}` }, { status: 502 })
  const gravar = (grav ?? {}) as Record<string, unknown>
  const nVerbas = linhas.reduce((s, l) => s + l.verbas.length, 0)

  // aplica ao cadastro e cria as fichas (COMO O USUÁRIO/gestor). No lote, só no fim (acao=aplicar).
  let resumo: Record<string, unknown> | null = null
  if (aplicar) {
    const { data: aplic, error: e3 } = await sess.sb.rpc('fn_rh_folha_aplicar', { p_company_id: companyId, p_competencia: r.competencia })
    if (e3) return NextResponse.json({ ok: false, erro: `folha gravada; aplicar ao cadastro falhou: ${e3.message}`, gravou: true }, { status: 502 })
    resumo = (aplic ?? {}) as Record<string, unknown>
  }

  try {
    await supabaseAdmin.from('erp_banco_sync_log').insert({
      company_id: companyId, banco_codigo: '000', provider: 'dominio_recibo', tipo: 'folha_recibo', status: 'ok',
      qtd: linhas.length,
      mensagem: `recibo ${r.competencia}: ${linhas.length} func · ${nVerbas} verbas · ${gravar.custo_estimado ?? 0} custo estimado`
        + (resumo ? ` · ${resumo.cadastro_atualizados ?? 0} cadastros · ${resumo.fichas_criadas ?? 0} fichas` : ' · cadastro no fim do lote'),
      payload_resumo: { competencia: r.competencia, cnpj: r.cnpj, secoes: r.secoes, totais, gravar, aplicar: resumo },
    })
  } catch { /* log nao derruba */ }

  return NextResponse.json({
    ok: true, tipo: 'recibo', via, competencia: r.competencia, secoes: r.secoes, funcionarios: linhas.length,
    verbas: nVerbas, total_geral: totais.vencimentos, totais, gravar, aplicar: resumo,
  })
}

// ---- ENCARGOS DA EMPRESA -----------------------------------------------------------
async function lidarEncargos(rows: unknown[][], via: string, companyId: string, confirmar: boolean, sess: { userId: string; sb: SupabaseClient }) {
  const userId = sess.userId
  const parsed = parseFolhaDominio(rows)
  if (!parsed.competencia) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Li o conteúdo, mas não achei a competência (MM/YYYY) no topo da planilha.' }, { status: 422 })
  if (parsed.funcionarios.length === 0) return NextResponse.json({ ok: false, codigo: 'conteudo', erro: 'Achei a competência mas nenhum funcionário reconhecido (col 0 deve ser matrícula).' }, { status: 422 })

  if (!confirmar) {
    const remuneracao_total = Math.round(parsed.funcionarios.reduce((s, f) => s + f.remuneracao, 0) * 100) / 100
    const { existente, meses_no_banco } = await existenteNoMes(companyId, parsed.competencia)
    return NextResponse.json({
      ok: true, preview: true, tipo: 'encargos', via, competencia: parsed.competencia, cnpj: parsed.cnpj,
      funcionarios: parsed.funcionarios.length, total_geral: parsed.total_geral, remuneracao_total, secoes: parsed.secoes,
      existente, meses_no_banco,
    })
  }

  // Merge por competência + origem='planilha': upsert dos campos do Encargos; preserva o
  // que veio do Recibo (origem pdf_leitor) na mesma linha (chave company+matrícula+comp).
  const secoesStr = parsed.secoes.join(', ')
  const compRows = parsed.funcionarios.map((f) => ({
    company_id: companyId, matricula: f.matricula, competencia: parsed.competencia,
    nome: f.nome, remuneracao: f.remuneracao, total_geral: f.total_geral, secoes: secoesStr,
    raw: f.raw, origem: 'planilha', criado_por: userId,
    custo_estimado: false, // custo REAL: substitui o estimado do Recibo
  }))
  const { error: e1 } = await supabaseAdmin.from('folha_competencia')
    .upsert(compRows, { onConflict: 'company_id,matricula,competencia' })
  if (e1) return NextResponse.json({ ok: false, erro: `falha ao gravar folha: ${e1.message}` }, { status: 502 })

  // verbas do Encargos: troca só as 'planilha' (e as legadas sem origem) de forma IDEMPOTENTE, SEM
  // DELETE físico. O delete físico antigo era bloqueado pelo gatilho trg_bloqueia_delete_fisico (RD-30)
  // em silêncio (o erro não era checado) e o insert DUPLICAVA no reenvio. A RPC SECURITY DEFINER zera as
  // verbas que saíram e faz upsert por (matrícula, código) — reenviar o mesmo mês não duplica. As verbas
  // do recibo (origem 'pdf_leitor') ficam intactas.
  const verbasIn = parsed.funcionarios.flatMap((f) => f.verbas.map((v) => ({
    matricula: f.matricula, codigo_verba: v.codigo_verba, descricao: v.descricao, valor: v.valor, tipo: v.tipo,
  })))
  const { data: vres, error: e2 } = await sess.sb.rpc('fn_rh_folha_encargos_verbas_gravar', {
    p_company_id: companyId, p_competencia: parsed.competencia, p_verbas: verbasIn,
  })
  if (e2) return NextResponse.json({ ok: false, erro: `folha gravada, mas verbas falharam: ${e2.message}` }, { status: 502 })
  const verbasGravadas = Number((vres as { verbas_gravadas?: number } | null)?.verbas_gravadas ?? verbasIn.length)

  try {
    await supabaseAdmin.from('erp_banco_sync_log').insert({
      company_id: companyId, banco_codigo: '000', provider: 'dominio_folha', tipo: 'folha_upload', status: 'ok',
      qtd: compRows.length, mensagem: `folha ${parsed.competencia}: ${compRows.length} func · total ${parsed.total_geral} · ${verbasGravadas} verbas`,
      payload_resumo: { competencia: parsed.competencia, cnpj: parsed.cnpj },
    })
  } catch { /* log nao derruba */ }

  return NextResponse.json({
    ok: true, tipo: 'encargos', via, secoes: parsed.secoes, competencia: parsed.competencia,
    funcionarios: compRows.length, verbas: verbasGravadas, total_geral: parsed.total_geral,
  })
}
