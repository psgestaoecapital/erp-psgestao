import { NextRequest, NextResponse } from 'next/server'
import { exigirLogin, exigirEmpresas, negar } from '@/lib/auth/guardaApi'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export const POST = exigirLogin(async (req: NextRequest, u) => {
  const { userId } = u
  const body = await req.json()
  const {
    unidade_id, data, turno,
    cabecas_abatidas, peso_total_kg, rendimento_pct,
    horas_efetivas, meta_cab_turno, paradas_min, operadores,
    condenados_total, ph_medio, ph_min, ph_max, temp_camara_c, causas_json,
    custo_animal, custo_mo, custo_energia, custo_insumos, custo_outros,
    receita_turno,
  } = body

  if (!unidade_id || !data || !turno)
    return NextResponse.json({ error: 'unidade_id, data e turno sao obrigatorios' }, { status: 400 })
  // Empresa REAL da unidade.
  const { data: unidade } = await supabaseAdmin.from('ind_unidades').select('company_id').eq('id', unidade_id).maybeSingle()
  if (!unidade) return negar(404, 'Unidade não encontrada.')
  const negado = await exigirEmpresas(u, [unidade.company_id])
  if (negado) return negado

  const { data: turnoRec, error: errTurno } = await supabaseAdmin
    .from('ind_turnos')
    // RD-98: re-registrar o mesmo turno (unidade+data+turno) REATIVA um que havia sido
    // excluído — zera o soft-delete junto com o upsert.
    .upsert({ unidade_id, data, turno, supervisor: userId, excluido_em: null, excluido_por: null }, { onConflict: 'unidade_id,data,turno' })
    .select().single()
  if (errTurno) return NextResponse.json({ error: errTurno.message }, { status: 400 })

  const turno_id = turnoRec.id
  const kg = peso_total_kg || ((cabecas_abatidas || 0) * 280)

  await supabaseAdmin.from('ind_apontamentos_bovinos').upsert({
    turno_id, unidade_id,
    cabecas_abatidas: cabecas_abatidas || 0,
    peso_total_kg: kg,
    rendimento_pct: rendimento_pct || 0,
    horas_efetivas: horas_efetivas || 8,
    meta_cab_turno: meta_cab_turno || 0,
    paradas_min: paradas_min || 0,
    operadores: operadores || 0,
  }, { onConflict: 'turno_id' })

  const cond_pct = (cabecas_abatidas || 0) > 0
    ? ((condenados_total || 0) / (cabecas_abatidas || 1)) * 100 : 0
  const custo_cond = (condenados_total || 0) *
    ((custo_animal || 0) / Math.max(cabecas_abatidas || 1, 1))

  await supabaseAdmin.from('ind_qualidade_sif').upsert({
    turno_id, unidade_id,
    condenados_total: condenados_total || 0,
    condenados_pct: cond_pct,
    ph_medio: ph_medio || null,
    ph_min: ph_min || null,
    ph_max: ph_max || null,
    carcacas_fora_ph: 0,
    temp_camara_c: temp_camara_c || null,
    custo_condenacao: custo_cond,
    causas_json: causas_json || [],
  }, { onConflict: 'turno_id' })

  const custo_total_calc =
    (custo_animal || 0) + (custo_mo || 0) +
    (custo_energia || 0) + (custo_insumos || 0) + (custo_outros || 0)
  const custo_kg = kg > 0 ? custo_total_calc / kg : 0
  const margem = (receita_turno || 0) - custo_total_calc

  await supabaseAdmin.from('ind_custos_turno').upsert({
    turno_id, unidade_id,
    custo_animal: custo_animal || 0,
    custo_mo: custo_mo || 0,
    custo_energia: custo_energia || 0,
    custo_insumos: custo_insumos || 0,
    custo_outros: custo_outros || 0,
    custo_por_kg: custo_kg,
    receita_turno: receita_turno || 0,
    margem_bruta: margem,
    kg_produzido: kg,
  }, { onConflict: 'turno_id' })

  await recalcularKpiDiario(unidade_id, data)

  return NextResponse.json({ success: true, turno_id, custo_kg, margem })
})

// Lista os últimos turnos JÁ registrados da empresa — para o usuário VER o que salvou e
// poder CORRIGIR (o POST faz upsert por unidade+data+turno). RD-98 p2 (incluir/ver/corrigir visíveis).
export const GET = exigirLogin(async (req: NextRequest, u) => {
  const companyId = req.nextUrl.searchParams.get('company_id') || ''
  if (!companyId) return NextResponse.json({ error: 'company_id é obrigatório' }, { status: 400 })
  const negado = await exigirEmpresas(u, [companyId])
  if (negado) return negado

  const { data: turnos, error } = await supabaseAdmin
    .from('ind_turnos')
    .select('id, data, turno, unidade_id, ind_unidades(nome), ind_custos_turno(custo_por_kg, kg_produzido, margem_bruta)')
    .eq('company_id', companyId)
    .is('excluido_em', null)
    .order('data', { ascending: false })
    .order('turno', { ascending: true })
    .limit(15)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  const um = (x: any) => (Array.isArray(x) ? x[0] : x) || {}
  const lista = (turnos || []).map((t: any) => {
    const c = um(t.ind_custos_turno)
    return {
      turno_id: t.id, data: t.data, turno: t.turno, unidade_id: t.unidade_id,
      unidade_nome: um(t.ind_unidades).nome || '—',
      custo_por_kg: c.custo_por_kg ?? null,
      kg_produzido: c.kg_produzido ?? null,
      margem_bruta: c.margem_bruta ?? null,
    }
  })
  return NextResponse.json({ turnos: lista })
})

// RD-98 p2: EXCLUIR um turno registrado, de forma rastreável (soft-delete + audit_log).
// Preserva o registro (ind_apontamentos_bovinos / ind_qualidade_sif / ind_custos_turno ficam,
// mas o turno some das listas e dos KPIs do dia). Reabrir é só re-registrar o mesmo turno.
export const DELETE = exigirLogin(async (req: NextRequest, u) => {
  const { userId } = u
  // Motivo e ids vão no CORPO JSON do DELETE (nunca na URL — a query string
  // fica gravada nos logs de acesso).
  const corpo = await req.json().catch(() => ({}))
  const turnoId = String(corpo?.turno_id || '').trim()
  const companyId = String(corpo?.company_id || '').trim()
  // RD-98: exclusão SEMPRE com motivo (quem excluiu, o quê e por quê fica no rastro).
  const motivo = String(corpo?.motivo || '').trim()
  if (!turnoId || !companyId)
    return NextResponse.json({ error: 'turno_id e company_id são obrigatórios' }, { status: 400 })
  if (!motivo)
    return NextResponse.json({ error: 'Informe o motivo da exclusão do turno.' }, { status: 400 })
  const negado = await exigirEmpresas(u, [companyId])
  if (negado) return negado

  // Confere que o turno é da empresa informada (não exclui turno de outra empresa) e está ativo.
  const { data: turno } = await supabaseAdmin
    .from('ind_turnos')
    .select('id, company_id, unidade_id, data, turno, excluido_em')
    .eq('id', turnoId)
    .maybeSingle()
  if (!turno || turno.company_id !== companyId)
    return NextResponse.json({ error: 'Turno não encontrado nesta empresa' }, { status: 404 })
  if (turno.excluido_em)
    return NextResponse.json({ success: true, ja_excluido: true })

  const { error: errDel } = await supabaseAdmin
    .from('ind_turnos')
    .update({ excluido_em: new Date().toISOString(), excluido_por: userId })
    .eq('id', turnoId)
    .eq('company_id', companyId)
  if (errDel) return NextResponse.json({ error: errDel.message }, { status: 400 })

  // Rastro (RD-98): quem excluiu, o quê e por quê (motivo obrigatório).
  await supabaseAdmin.from('audit_log_global').insert({
    company_id: companyId, user_id: userId,
    tabela: 'ind_turnos', registro_id: turnoId, acao: 'soft_delete',
    valor_anterior: { data: turno.data, turno: turno.turno, unidade_id: turno.unidade_id },
    valor_novo: { motivo },
  })

  // Tira o turno excluído dos agregados do dia.
  await recalcularKpiDiario(turno.unidade_id, turno.data)

  return NextResponse.json({ success: true })
})

async function recalcularKpiDiario(unidade_id: string, data: string) {
  const { data: turnos } = await supabaseAdmin
    .from('ind_turnos').select('id')
    .eq('unidade_id', unidade_id).eq('data', data)
    .is('excluido_em', null)
  const ids = (turnos || []).map((t: any) => t.id)
  if (!ids.length) return

  const [{ data: apts }, { data: quals }, { data: custos }] = await Promise.all([
    supabaseAdmin.from('ind_apontamentos_bovinos').select('*').in('turno_id', ids),
    supabaseAdmin.from('ind_qualidade_sif').select('*').in('turno_id', ids),
    supabaseAdmin.from('ind_custos_turno').select('*').in('turno_id', ids),
  ])

  const a = apts || [], q = quals || [], c = custos || []
  const cabecas = a.reduce((s: number, x: any) => s + (x.cabecas_abatidas || 0), 0)
  const kg_total = a.reduce((s: number, x: any) => s + (x.peso_total_kg || 0), 0)
  const receita = c.reduce((s: number, x: any) => s + (x.receita_turno || 0), 0)
  const custo_tot = c.reduce((s: number, x: any) =>
    s + (x.custo_animal||0)+(x.custo_mo||0)+(x.custo_energia||0)+(x.custo_insumos||0)+(x.custo_outros||0), 0)
  const custo_mo_tot = c.reduce((s: number, x: any) => s + (x.custo_mo || 0), 0)
  const cond_tot = q.reduce((s: number, x: any) => s + (x.condenados_total || 0), 0)
  const custo_cond = q.reduce((s: number, x: any) => s + (x.custo_condenacao || 0), 0)
  const phs = q.filter((x: any) => x.ph_medio).map((x: any) => Number(x.ph_medio))
  const horas = a.reduce((s: number, x: any) => s + (x.horas_efetivas || 0), 0)
  const paradas = a.reduce((s: number, x: any) => s + (x.paradas_min || 0), 0)
  const oee = horas > 0 ? Math.max(0, Math.min(100, ((horas * 60 - paradas) / (horas * 60)) * 100)) : 0
  const ebitda = receita - custo_tot
  const rend_media = a.length > 0
    ? a.reduce((s: number, x: any) => s + (x.rendimento_pct || 0), 0) / a.length : 0

  await supabaseAdmin.from('ind_kpis_diarios').upsert({
    unidade_id, data,
    cabecas_dia: cabecas,
    toneladas_dia: kg_total / 1000,
    peso_medio_kg: cabecas > 0 ? kg_total / cabecas : 0,
    rendimento_pct: rend_media,
    oee_pct: oee,
    custo_kg_total: kg_total > 0 ? custo_tot / kg_total : 0,
    custo_mo_kg: kg_total > 0 ? custo_mo_tot / kg_total : 0,
    cmv_pct: receita > 0 ? (custo_tot / receita) * 100 : 0,
    condenacao_pct: cabecas > 0 ? (cond_tot / cabecas) * 100 : 0,
    ph_medio: phs.length > 0 ? phs.reduce((a: number, b: number) => a + b, 0) / phs.length : null,
    custo_condenacao: custo_cond,
    receita_dia: receita,
    ebitda_dia: ebitda,
    margem_pct: receita > 0 ? (ebitda / receita) * 100 : 0,
    calculado_em: new Date().toISOString(),
  }, { onConflict: 'unidade_id,data' })
}