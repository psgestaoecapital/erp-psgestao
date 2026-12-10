'use client'

// "Áreas da Propriedade" (multi-atividade). Nada hardcoded: uso/linha/posse cadastráveis.
// Painel de rateio mostra o % CALCULADO (nunca digitado) com a memória visível.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { parseNumBR } from '@/lib/num'
import { comPrazo, MSG_CARREGAMENTO_FALHOU } from '@/lib/comPrazo'
import { useEmpresaSelecionada, usePropriedade } from '@/lib/agro/usePecuaria'
import { erroAmigavel } from '@/lib/erroAmigavel'
import Modal from '@/components/ui/Modal'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'
const ESP60 = 'rgba(61,35,20,0.6)'; const GREEN = '#5C8D3F'; const RED = '#C44536'

const USOS = ['pastagem','lavoura','silvicultura','aquicultura','benfeitoria','reserva_legal','app','infraestrutura','outro'] as const
const IMPRODUTIVOS = ['reserva_legal','app','infraestrutura']
const POSSES = ['propria','arrendada_de','arrendada_para','parceria'] as const
const DRIVERS = ['area','ua','receita','headcount','manual'] as const

type Area = {
  id: string; nome: string; uso: string; area_ha: number; business_line_id: string | null
  entra_rateio: boolean; capacidade_ua: number | null; posse: string; contraparte: string | null
  contrato_ref: string | null; observacao: string | null; ativo: boolean
}
type BL = { id: string; name: string }
type BaseRow = { business_line_id: string; nome: string; base: number; percentual: number }

function fmtNum(n: number | null | undefined, d = 2): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
}
function hoje(): string { return new Date().toISOString().slice(0, 10) }

export default function AreasPropriedadePage() {
  const { companyId } = useEmpresaSelecionada()
  const { propriedade } = usePropriedade(companyId)
  const empresaUnica = companyId && !companyId.startsWith('group_') && companyId !== 'consolidado' ? companyId : null

  const [areas, setAreas] = useState<Area[]>([])
  const [bls, setBls] = useState<BL[]>([])
  const [driver, setDriver] = useState<string>('receita')
  const [incluirImprod, setIncluirImprod] = useState(false)
  const [cfgId, setCfgId] = useState<string | null>(null)
  const [base, setBase] = useState<BaseRow[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // confirmação de exclusão no modal do kit (RD-106: nada de window.confirm)
  const [excluir, setExcluir] = useState<{ area: Area; emUso: number } | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  // form (capacidade saiu daqui — fonte única é a aba Piquetes/Pecuária · RD-52)
  const vazio = { nome: '', uso: 'pastagem', area_ha: '', business_line_id: '', entra_rateio: true, posse: 'propria', contraparte: '', contrato_ref: '', observacao: '' }
  const [f, setF] = useState<typeof vazio>({ ...vazio })
  const [editId, setEditId] = useState<string | null>(null)

  // seleção múltipla + atribuição em lote (destrava cadastro de dezenas de piquetes)
  const [selec, setSelec] = useState<Set<string>>(new Set())
  const [blLote, setBlLote] = useState<string>('')

  const blNome = useCallback((id: string | null) => id ? (bls.find((b) => b.id === id)?.name ?? '—') : '— não alocada', [bls])

  function toggleSel(id: string) {
    setSelec((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }
  function selecTodas(ids: string[], marcar: boolean) {
    setSelec((prev) => {
      const n = new Set(prev)
      for (const id of ids) marcar ? n.add(id) : n.delete(id)
      return n
    })
  }

  async function atribuirLoteBL() {
    if (!empresaUnica || selec.size === 0) return
    setBusy(true); setMsg(null)
    // business_line_id vazio = desalocar (comum). Update em lote; RLS garante só a própria empresa.
    const { error } = await supabase
      .from('erp_propriedade_area')
      .update({ business_line_id: blLote || null })
      .in('id', Array.from(selec))
      .eq('company_id', empresaUnica)
    if (error) setMsg(erroAmigavel(error, 'Não foi possível concluir a atribuição em lote. Tente de novo.'))
    else {
      setMsg(`${selec.size} área(s) → ${blLote ? (bls.find((b) => b.id === blLote)?.name ?? 'linha') : 'não alocada'}.`)
      setSelec(new Set())
      await carregar()
    }
    setBusy(false)
  }

  const carregar = useCallback(async () => {
    if (!empresaUnica) return
    try {
      const [ar, bl, cf] = await comPrazo(() => Promise.all([
        supabase.from('erp_propriedade_area').select('id,nome,uso,area_ha,business_line_id,entra_rateio,capacidade_ua,posse,contraparte,contrato_ref,observacao,ativo').eq('company_id', empresaUnica).order('ativo', { ascending: false }).order('uso').order('nome'),
        supabase.from('business_lines').select('id,name').eq('company_id', empresaUnica).order('ln_number'),
        supabase.from('rateio_config_empresa').select('id,driver,incluir_area_improdutiva').eq('company_id', empresaUnica).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
      ]), { ms: 8000, tentativas: 1, label: 'agro_areas' })
      setAreas((ar.data ?? []) as Area[])
      setBls((bl.data ?? []) as BL[])
      if (cf.data) { setCfgId(cf.data.id); setDriver(cf.data.driver ?? 'receita'); setIncluirImprod(!!cf.data.incluir_area_improdutiva) }
    } catch {
      setMsg('❌ ' + MSG_CARREGAMENTO_FALHOU)
    }
  }, [empresaUnica])

  useEffect(() => { void carregar() }, [carregar])

  const calcularBase = useCallback(async () => {
    if (!empresaUnica) return
    const { data, error } = await supabase.rpc('fn_rateio_base', { p_company_id: empresaUnica, p_data_ref: hoje() })
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível calcular. Tente de novo.')); setBase([]) }
    else setBase((data ?? []) as BaseRow[])
  }, [empresaUnica])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void calcularBase() }, [calcularBase, areas, driver, incluirImprod])

  async function salvarConfig(novoDriver: string, novoIncluir: boolean) {
    if (!empresaUnica) return
    setDriver(novoDriver); setIncluirImprod(novoIncluir)
    if (cfgId) {
      await supabase.from('rateio_config_empresa').update({ driver: novoDriver, incluir_area_improdutiva: novoIncluir, updated_at: new Date().toISOString() }).eq('id', cfgId)
    } else {
      const { data } = await supabase.from('rateio_config_empresa').insert({ company_id: empresaUnica, driver: novoDriver, incluir_area_improdutiva: novoIncluir }).select('id').maybeSingle()
      if (data) setCfgId(data.id)
    }
    await calcularBase()
  }

  async function salvarArea() {
    if (!empresaUnica || !propriedade?.id) { setMsg('Cadastre a propriedade antes.'); return }
    const ha = parseNumBR(String(f.area_ha)) ?? NaN
    if (!f.nome || !ha || ha <= 0) { setMsg('Nome e hectares (>0) são obrigatórios.'); return }
    setBusy(true); setMsg(null)
    // Salva pelo RPC (SECURITY DEFINER · RD-52). NÃO envia capacidade_ua — fonte é a pecuária.
    const dados = {
      id: editId, propriedade_id: propriedade.id, nome: f.nome, uso: f.uso, area_ha: ha,
      business_line_id: f.business_line_id || '', entra_rateio: f.entra_rateio,
      posse: f.posse, contraparte: f.contraparte || '', contrato_ref: f.contrato_ref || '', observacao: f.observacao || '',
    }
    const { data, error } = await supabase.rpc('fn_propriedade_area_salvar', { p_company_id: empresaUnica, p_dados: dados })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || r?.ok === false) setMsg(error ? erroAmigavel(error, 'Não foi possível salvar. Tente de novo.') : 'Erro: ' + (r?.erro || 'falha ao salvar'))
    else { setMsg(editId ? 'Área ALTERADA.' : 'Área criada.'); setF({ ...vazio }); setEditId(null); await carregar() }
    setBusy(false)
  }

  function editar(a: Area) {
    setEditId(a.id)
    setF({ nome: a.nome, uso: a.uso, area_ha: String(a.area_ha), business_line_id: a.business_line_id ?? '', entra_rateio: a.entra_rateio, posse: a.posse, contraparte: a.contraparte ?? '', contrato_ref: a.contrato_ref ?? '', observacao: a.observacao ?? '' })
  }

  async function toggleRateio(a: Area) {
    await supabase.from('erp_propriedade_area').update({ entra_rateio: !a.entra_rateio }).eq('id', a.id)
    await carregar()
  }

  // 1º passo: confere se a área está em uso e abre o modal de confirmação (RD-98 exclusão visível).
  async function pedirExcluir(a: Area) {
    if (!empresaUnica) return
    // "em uso" = animais/lotes apontando pra esta área (area_atual_id = id). Se em uso, inativar.
    const [an, lo] = await Promise.all([
      supabase.from('erp_pec_animal').select('id', { count: 'exact', head: true }).eq('company_id', empresaUnica).eq('area_atual_id', a.id),
      supabase.from('erp_pec_lote').select('id', { count: 'exact', head: true }).eq('company_id', empresaUnica).eq('area_atual_id', a.id),
    ])
    setExcluir({ area: a, emUso: (an.count ?? 0) + (lo.count ?? 0) })
  }

  // 2º passo: usuário confirmou no modal. Em uso → inativa (preserva histórico/rateio); senão exclui.
  async function confirmarExcluir() {
    if (!empresaUnica || !excluir) return
    const { area: a, emUso } = excluir
    setExcluindo(true); setMsg(null)
    const { error } = emUso > 0
      ? await supabase.from('erp_propriedade_area').update({ ativo: false }).eq('id', a.id).eq('company_id', empresaUnica)
      : await supabase.from('erp_propriedade_area').delete().eq('id', a.id).eq('company_id', empresaUnica)
    setExcluindo(false); setExcluir(null)
    if (error) setMsg(erroAmigavel(error))
    else { setMsg(emUso > 0 ? `"${a.nome}" inativada (estava em uso).` : `"${a.nome}" excluída.`); await carregar() }
  }

  async function reativarArea(a: Area) {
    if (!empresaUnica) return
    const { error } = await supabase.from('erp_propriedade_area').update({ ativo: true }).eq('id', a.id).eq('company_id', empresaUnica)
    if (error) setMsg(erroAmigavel(error)); else await carregar()
  }

  const resumo = useMemo(() => {
    let prod = 0, improd = 0
    for (const a of areas) { if (!a.ativo) continue; if (IMPRODUTIVOS.includes(a.uso)) improd += Number(a.area_ha); else prod += Number(a.area_ha) }
    return { prod, improd, total: prod + improd }
  }, [areas])
  const nAtivas = useMemo(() => areas.filter((a) => a.ativo).length, [areas])
  const totalBase = useMemo(() => base.reduce((s, b) => s + Number(b.base), 0), [base])

  if (!empresaUnica) return <div style={{ padding: 24, color: ESP60 }}>Selecione UMA empresa específica.</div>

  return (
    <div style={{ padding: 24, background: BG, minHeight: '100vh', color: ESP }}>
      <div style={{ fontSize: 22, fontWeight: 800 }}>🗺️ Áreas da Propriedade</div>
      <div style={{ fontSize: 13, color: ESP60, marginBottom: 16 }}>{propriedade?.nome ?? 'Propriedade'} — multi-atividade. O rateio calcula o % sozinho; você não digita percentual.</div>
      {msg && <div style={{ marginBottom: 12, fontSize: 13, color: msg.startsWith('Erro') ? RED : GREEN }}>{msg}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }}>
        {/* coluna esquerda: cadastro + lista */}
        <div>
          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>{editId ? 'Editar área' : 'Nova área'}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px,1fr))', gap: 10 }}>
              <label style={lbl}>Nome <AjudaCampo chave="agro.areas.nome" /><input style={inp} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></label>
              <label style={lbl}>Uso <AjudaCampo chave="agro.areas.uso" /><select style={inp} value={f.uso} onChange={(e) => setF({ ...f, uso: e.target.value })}>{USOS.map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
              <label style={lbl}>Hectares <AjudaCampo chave="agro.areas.area_ha" /><input style={inp} value={f.area_ha} onChange={(e) => setF({ ...f, area_ha: e.target.value })} placeholder="0,00" /></label>
              <label style={lbl}>Linha de negócio <AjudaCampo chave="agro.areas.business_line_id" /><select style={inp} value={f.business_line_id} onChange={(e) => setF({ ...f, business_line_id: e.target.value })}><option value="">— não alocada (comum) —</option>{bls.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
              <label style={lbl}>Posse <AjudaCampo chave="agro.areas.posse" /><select style={inp} value={f.posse} onChange={(e) => setF({ ...f, posse: e.target.value })}>{POSSES.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
              {f.posse !== 'propria' && <label style={lbl}>Contraparte <AjudaCampo chave="agro.areas.contraparte" /><input style={inp} value={f.contraparte} onChange={(e) => setF({ ...f, contraparte: e.target.value })} /></label>}
              {f.posse !== 'propria' && <label style={lbl}>Contrato ref <AjudaCampo chave="agro.areas.contrato_ref" /><input style={inp} value={f.contrato_ref} onChange={(e) => setF({ ...f, contrato_ref: e.target.value })} /></label>}
              <label style={{ ...lbl, gridColumn: '1 / -1' }}>Observação <AjudaCampo chave="agro.areas.observacao" /><input style={inp} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="opcional" /></label>
              <label style={{ ...lbl, display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }}><input type="checkbox" checked={f.entra_rateio} onChange={(e) => setF({ ...f, entra_rateio: e.target.checked })} /> Entra no rateio <AjudaCampo chave="agro.areas.entra_rateio" /></label>
            </div>
            {f.uso === 'pastagem' && (
              <div style={{ fontSize: 11.5, color: ESP60, marginTop: 8, background: '#FBF7EF', border: `1px solid ${LINE}`, borderRadius: 6, padding: '6px 10px' }}>
                🐂 A <b>capacidade (UA/ha)</b> do pasto é definida na <b>Pecuária</b> — aba <b>Piquetes</b> ou tela <b>Pasto &amp; Lotação</b> (fonte única da lotação). Aqui é só o rateio.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button onClick={() => void salvarArea()} disabled={busy} style={btnPri}>{editId ? 'Salvar' : 'Adicionar área'}</button>
              {editId && <button onClick={() => { setEditId(null); setF({ ...vazio }) }} style={btnSec}>Cancelar</button>}
            </div>
          </div>

          <div style={{ ...card, marginTop: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>Áreas ({nAtivas}) · total {fmtNum(resumo.total)} ha</div>

            {/* atribuição em lote — destrava alocar dezenas de áreas de uma vez */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10, padding: 10, background: '#FBF7EF', border: `1px solid ${LINE}`, borderRadius: 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: ESP60 }}>Selecionar por uso: <AjudaCampo chave="agro.areas.selecionar_por_uso" /></span>
              {USOS.filter((u) => areas.some((a) => a.uso === u && a.ativo)).map((u) => (
                <button key={u} onClick={() => selecTodas(areas.filter((a) => a.uso === u && a.ativo).map((a) => a.id), true)} style={{ ...chip, background: '#EDE5D6', color: ESP }}>
                  todas {u}
                </button>
              ))}
              <span style={{ flex: 1 }} />
              <b style={{ fontSize: 12, color: selec.size ? ESP : ESP60 }}>{selec.size} selecionada(s)</b>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <AjudaCampo chave="agro.areas.atribuir_lote" />
                <select style={{ ...inp, width: 200, marginTop: 0 }} value={blLote} onChange={(e) => setBlLote(e.target.value)}>
                  <option value="">— não alocada (comum) —</option>
                  {bls.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button onClick={() => void atribuirLoteBL()} disabled={busy || selec.size === 0} style={{ ...btnPri, opacity: selec.size === 0 ? 0.5 : 1 }}>
                  Atribuir linha aos {selec.size} selecionados
                </button>
                <AjudaCampo chave="agro.areas.atribuir_linha_acao" />
              </span>
              {selec.size > 0 && <button onClick={() => setSelec(new Set())} style={btnSec}>Limpar</button>}
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ color: ESP60, textAlign: 'left' }}>
                  <th style={{ ...th, textAlign: 'center' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <input type="checkbox"
                        checked={nAtivas > 0 && areas.filter((a) => a.ativo).every((a) => selec.has(a.id))}
                        onChange={(e) => selecTodas(areas.filter((a) => a.ativo).map((a) => a.id), e.target.checked)}
                        aria-label="Selecionar todas" />
                      <AjudaCampo chave="agro.areas.selecionar" />
                    </span>
                  </th>
                  <th style={th}>Nome</th><th style={th}>Uso</th><th style={{ ...th, textAlign: 'right' }}>ha</th><th style={th}>Linha</th><th style={th}>Posse</th><th style={{ ...th, textAlign: 'center' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Rateio <AjudaCampo chave="agro.areas.entra_rateio" /></span></th><th style={th}></th>
                </tr></thead>
                <tbody>
                  {areas.map((a) => (
                    <tr key={a.id} style={{ borderTop: `1px solid ${LINE}`, background: selec.has(a.id) ? '#FBF3E0' : (!a.ativo ? '#F1EEE8' : 'transparent'), opacity: a.ativo ? 1 : 0.6 }}>
                      <td style={{ ...td, textAlign: 'center' }}>
                        {a.ativo && <input type="checkbox" checked={selec.has(a.id)} onChange={() => toggleSel(a.id)} aria-label={`Selecionar ${a.nome}`} />}
                      </td>
                      <td style={td}>{a.nome}{!a.ativo && <span style={{ color: ESP60, fontWeight: 700 }}> · ⏸ inativa</span>}</td>
                      <td style={td}>{a.uso}{IMPRODUTIVOS.includes(a.uso) && <span style={{ color: ESP60 }}> (improd.)</span>}</td>
                      <td style={{ ...td, textAlign: 'right' }}>{fmtNum(a.area_ha)}</td>
                      <td style={td}>{blNome(a.business_line_id)}</td>
                      <td style={td}>{a.posse}{a.contraparte ? ` · ${a.contraparte}` : ''}</td>
                      <td style={{ ...td, textAlign: 'center' }}><button onClick={() => void toggleRateio(a)} disabled={!a.ativo} style={{ ...chip, background: a.entra_rateio ? '#E8F4DC' : '#eee', color: a.entra_rateio ? GREEN : ESP60 }}>{a.entra_rateio ? 'sim' : 'não'}</button></td>
                      <td style={td}>
                        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                          {a.ativo ? (
                            <>
                              <button onClick={() => editar(a)} style={linkBtn}>editar</button>
                              <button onClick={() => void pedirExcluir(a)} style={{ ...linkBtn, color: RED }}>excluir</button>
                            </>
                          ) : (
                            <button onClick={() => void reativarArea(a)} style={linkBtn}>reativar</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {areas.length === 0 && <tr><td style={td} colSpan={8}>Nenhuma área cadastrada.</td></tr>}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, color: ESP60 }}>
              Produtivo: <b>{fmtNum(resumo.prod)} ha</b> · Improdutivo: <b>{fmtNum(resumo.improd)} ha</b>
            </div>
          </div>
        </div>

        {/* coluna direita: config + painel de rateio calculado */}
        <div style={{ position: 'sticky', top: 16 }}>
          <div style={card}>
            <label style={{ display: 'block' }}>
              <div style={{ fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 4 }}>Driver do rateio <AjudaCampo chave="agro.areas.driver" /></div>
              <select style={inp} value={driver} onChange={(e) => void salvarConfig(e.target.value, incluirImprod)}>
                {DRIVERS.map((d) => <option key={d} value={d}>{d === 'area' ? 'Área (ha)' : d === 'ua' ? 'UA (unidade animal)' : d === 'receita' ? 'Receita' : d === 'headcount' ? 'Headcount' : 'Manual'}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 12, color: ESP60 }}>
              <input type="checkbox" checked={incluirImprod} onChange={(e) => void salvarConfig(driver, e.target.checked)} disabled={driver !== 'area'} />
              Incluir área improdutiva (reserva/APP/infra) <AjudaCampo chave="agro.areas.incluir_improdutiva" />
            </label>
          </div>

          <div style={{ ...card, marginTop: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>Rateio calculado <AjudaCampo chave="agro.areas.rateio_calculado" /></div>
            <div style={{ fontSize: 11, color: ESP60, marginBottom: 10 }}>% é sempre calculado do driver. Read-only.</div>
            {base.length === 0 && (
              <div style={{ fontSize: 12, color: '#9A6A00', background: '#FBF3E0', padding: 8, borderRadius: 6 }}>
                Nenhuma base elegível para o driver &quot;{driver}&quot;. Aloque áreas a linhas de negócio (ou cadastre receita/headcount) — nada é assumido (RD-51).
              </div>
            )}
            {base.map((b) => (
              <div key={b.business_line_id} style={{ padding: '6px 0', borderBottom: `1px dashed ${LINE}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <b>{b.nome}</b><b style={{ color: GOLD }}>{fmtNum(b.percentual, 2)}%</b>
                </div>
                <div style={{ fontSize: 11, color: ESP60 }}>{fmtNum(b.base)} {driver === 'area' ? 'ha' : driver === 'ua' ? 'UA' : driver === 'receita' ? 'R$' : ''} ÷ {fmtNum(totalBase)} = {fmtNum(b.percentual, 2)}%</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Modal
        open={!!excluir}
        onClose={() => { if (!excluindo) setExcluir(null) }}
        title={excluir && excluir.emUso > 0 ? 'Inativar área em uso' : 'Excluir área'}
        footer={excluir && (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setExcluir(null)} disabled={excluindo} style={btnSec}>Cancelar</button>
            <button type="button" onClick={() => void confirmarExcluir()} disabled={excluindo}
              style={{ ...btnPri, background: RED, color: 'var(--ps-superficie)', opacity: excluindo ? 0.6 : 1 }}>
              {excluindo ? 'Processando…' : excluir.emUso > 0 ? 'Inativar área' : 'Excluir área'}
            </button>
          </div>
        )}
      >
        {excluir && (
          <div style={{ fontSize: 13, color: ESP }}>
            {excluir.emUso > 0
              ? <>A área <b>&quot;{excluir.area.nome}&quot;</b> está em uso por <b>{excluir.emUso}</b> animal(is)/lote(s). Para não quebrar histórico e rateio, ela <b>não será excluída</b> — será <b>inativada</b> (sai das listagens ativas e do rateio).</>
              : <>Excluir a área <b>&quot;{excluir.area.nome}&quot;</b>? Esta ação não pode ser desfeita.</>}
          </div>
        )}
      </Modal>
    </div>
  )
}

const inp: React.CSSProperties = { display: 'block', width: '100%', padding: '6px 8px', border: `1px solid ${LINE}`, borderRadius: 6, fontSize: 13, marginTop: 3, background: '#fff', color: ESP }
const lbl: React.CSSProperties = { fontSize: 12, color: ESP60 }
const card: React.CSSProperties = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 16 }
const th: React.CSSProperties = { padding: '6px 8px', fontWeight: 600, whiteSpace: 'nowrap' }
const td: React.CSSProperties = { padding: '6px 8px', verticalAlign: 'top' }
const chip: React.CSSProperties = { border: 'none', borderRadius: 10, padding: '2px 10px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }
const linkBtn: React.CSSProperties = { background: 'none', border: 'none', color: GOLD, cursor: 'pointer', fontSize: 12, fontWeight: 600 }
const btnPri: React.CSSProperties = { padding: '8px 14px', background: GOLD, color: '#3D2314', border: 'none', borderRadius: 6, fontWeight: 600, cursor: 'pointer', fontSize: 13 }
const btnSec: React.CSSProperties = { padding: '8px 14px', background: 'transparent', color: ESP, border: `1px solid ${LINE}`, borderRadius: 6, fontWeight: 600, cursor: 'pointer', fontSize: 13 }
