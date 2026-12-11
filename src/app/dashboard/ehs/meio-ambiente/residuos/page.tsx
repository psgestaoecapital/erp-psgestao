// src/app/dashboard/ehs/meio-ambiente/residuos/page.tsx
// PS EHS · M23 Meio Ambiente — Fatia 4: Inventário de resíduos (NBR 10004 / SINIR).
// Dados só por RPC guardada (fn_ehs_ma_residuo_*); RLS por empresa. RD-95 "?" em todo campo,
// RD-98 incluir/editar/excluir (excluir pede motivo e é rastreável), RD-96 design próprio PS.
// Code: aud8claudeps

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/ehs/meio-ambiente/residuos'

const C = {
  espresso: '#3D2314',
  offwhite: '#FAF7F2',
  gold: '#C8941A',
  beigeLt: '#f5f0e8',
  borderLt: '#ece3d2',
  ink: '#1a1a1a',
  muted: 'rgba(61, 35, 20, 0.55)',
  green: '#16a34a',
  greenBg: '#e7f6ec',
  red: '#dc2626',
  redBg: '#fce8e8',
  amber: '#b45309',
  amberBg: '#fef3c7',
}

const CLASSE_LABEL: Record<string, string> = {
  I: 'Classe I — perigoso',
  IIA: 'Classe IIA — não inerte',
  IIB: 'Classe IIB — inerte',
}
const ESTADO_LABEL: Record<string, string> = {
  solido: 'Sólido',
  liquido: 'Líquido',
  pastoso: 'Pastoso',
  gasoso: 'Gasoso',
}
const DESTINO_LABEL: Record<string, string> = {
  reciclagem: 'Reciclagem',
  reutilizacao: 'Reutilização',
  compostagem: 'Compostagem',
  coprocessamento: 'Coprocessamento',
  incineracao: 'Incineração',
  aterro: 'Aterro',
  outro: 'Outro',
}
const UM_LABEL: Record<string, string> = { kg: 'kg', t: 't', L: 'L', m3: 'm³', un: 'un' }

type Residuo = {
  id: string
  unidade: string | null
  nome: string
  classe: string
  estado_fisico: string
  acondicionamento: string | null
  armazenamento: string | null
  destino: string | null
  destinador: string | null
  referencia: string | null
  unidade_medida: string
  gerado: number
  destinado: number
  saldo: number
  saldo_pendente: boolean
  mtr_numero: string | null
  cdf_numero: string | null
  falta_mtr: boolean
  falta_cdf: boolean
  observacao: string | null
}

function fmtQtd(n: number): string {
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

export default function ResiduosPage() {
  const { companyIds } = useCompanyIds()
  const companyAlvo = useMemo(() => (companyIds && companyIds.length > 0 ? companyIds[0] : ''), [companyIds])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [itens, setItens] = useState<Residuo[]>([])
  const [busca, setBusca] = useState('')
  const [soPendentes, setSoPendentes] = useState(false)
  const [editando, setEditando] = useState<Residuo | null>(null)
  const [novo, setNovo] = useState(false)
  const [excluindo, setExcluindo] = useState<Residuo | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500)
  }, [])

  const carregar = useCallback(async () => {
    if (!companyAlvo) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_residuo_listar', { p_company_id: companyAlvo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'falha')
      setItens((data.itens || []) as Residuo[])
    } catch (e: any) {
      setErro(e?.message || 'Falha ao carregar o inventário de resíduos')
    } finally {
      setLoading(false)
    }
  }, [companyAlvo])

  useEffect(() => { carregar() }, [carregar])

  const filtrados = useMemo(() => itens.filter((r) => {
    if (soPendentes && !r.saldo_pendente) return false
    if (busca.trim()) {
      const hay = `${r.nome} ${r.unidade || ''} ${CLASSE_LABEL[r.classe] || r.classe} ${r.destinador || ''} ${DESTINO_LABEL[r.destino || ''] || ''} ${r.referencia || ''}`.toLowerCase()
      if (!hay.includes(busca.trim().toLowerCase())) return false
    }
    return true
  }), [itens, busca, soPendentes])

  const resumo = useMemo(() => ({
    total: itens.length,
    saldoPendente: itens.filter((r) => r.saldo_pendente).length,
    faltaDoc: itens.filter((r) => r.falta_mtr || r.falta_cdf).length,
  }), [itens])

  const excluir = useCallback(async (r: Residuo, motivo: string) => {
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_residuo_excluir', { p_id: r.id, p_motivo: motivo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao excluir')
      showToast('Resíduo removido'); setExcluindo(null); await carregar()
    } catch (e: any) {
      showToast(e?.message || 'Falha ao excluir', false)
    }
  }, [carregar, showToast])

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: 24 }}>
        <header style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS · Meio ambiente</p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Inventário de resíduos</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>
              Resíduos por classe (NBR 10004), geração e destinação por período, MTR (SINIR), CDF e saldo gerado × destinado.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/dashboard/ehs/meio-ambiente" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>← Aspectos e impactos</Link>
            <Link href="/dashboard/ehs/meio-ambiente/obrigacoes" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>Obrigações</Link>
            <button onClick={() => setNovo(true)} style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Novo resíduo</button>
            <AjudaCampo chave="ehs.meio_ambiente.residuo.novo" rota={ROTA_AJUDA} />
          </div>
        </header>

        {erro && (<div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{erro}</div>)}

        <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <KpiCard rotulo="Resíduos" valor={String(resumo.total)} />
          <KpiCard rotulo="Com saldo a destinar" valor={String(resumo.saldoPendente)} cor={C.amber} ajuda="ehs.meio_ambiente.residuo.saldo" />
          <KpiCard rotulo="Sem MTR ou CDF" valor={String(resumo.faltaDoc)} cor={C.red} ajuda="ehs.meio_ambiente.residuo.cdf_numero" />
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: '10px 12px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', flex: 1, minWidth: 220 }}>
            <input type="text" placeholder="Resíduo, classe, destinador, destino ou unidade…" value={busca} onChange={(e) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite }} />
            <AjudaCampo chave="ehs.meio_ambiente.residuo.nome" rota={ROTA_AJUDA} />
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
            <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} />
            Só com saldo a destinar
            <AjudaCampo chave="ehs.meio_ambiente.residuo.saldo" rota={ROTA_AJUDA} />
          </label>
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13, width: '100%' }}>
              <thead>
                <tr>
                  <Th><span style={thLabel}>Resíduo<AjudaCampo chave="ehs.meio_ambiente.residuo.nome" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Classe<AjudaCampo chave="ehs.meio_ambiente.residuo.classe" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Destino<AjudaCampo chave="ehs.meio_ambiente.residuo.destino" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Gerado<AjudaCampo chave="ehs.meio_ambiente.residuo.gerado" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Destinado<AjudaCampo chave="ehs.meio_ambiente.residuo.destinado" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Saldo<AjudaCampo chave="ehs.meio_ambiente.residuo.saldo" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>MTR / CDF<AjudaCampo chave="ehs.meio_ambiente.residuo.mtr_numero" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ações</span></Th>
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && filtrados.length === 0 && (
                  <tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>
                    <div style={{ fontSize: 14, marginBottom: 10 }}>Nenhum resíduo no inventário ainda.</div>
                    <button onClick={() => setNovo(true)} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Cadastrar o primeiro resíduo</button>
                  </td></tr>
                )}
                {filtrados.map((r, i) => (
                  <tr key={r.id} style={{ background: i % 2 === 0 ? 'white' : C.offwhite }}>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{r.nome}</div>
                      {r.referencia && <div style={{ fontSize: 11, color: C.muted }}>{r.referencia}{r.unidade ? ` · ${r.unidade}` : ''}</div>}
                    </Td>
                    <Td>
                      <span style={{ padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: r.classe === 'I' ? C.redBg : C.beigeLt, color: r.classe === 'I' ? C.red : C.espresso }}>
                        {r.classe === 'I' ? 'I' : r.classe}
                      </span>
                    </Td>
                    <Td>{r.destino ? (DESTINO_LABEL[r.destino] || r.destino) : '—'}</Td>
                    <Td>{fmtQtd(r.gerado)} {UM_LABEL[r.unidade_medida] || r.unidade_medida}</Td>
                    <Td>{fmtQtd(r.destinado)} {UM_LABEL[r.unidade_medida] || r.unidade_medida}</Td>
                    <Td>
                      <span style={{ fontWeight: 700, color: r.saldo_pendente ? C.amber : C.green }}>
                        {fmtQtd(r.saldo)} {UM_LABEL[r.unidade_medida] || r.unidade_medida}
                      </span>
                    </Td>
                    <Td>
                      <div style={{ fontSize: 12 }}>{r.mtr_numero || '—'}</div>
                      <div style={{ fontSize: 12 }}>{r.cdf_numero || '—'}</div>
                      {(r.falta_mtr || r.falta_cdf) && (
                        <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: C.redBg, color: C.red }}>
                          {r.falta_mtr && r.falta_cdf ? 'Falta MTR e CDF' : r.falta_mtr ? 'Falta MTR' : 'Falta CDF'}
                        </span>
                      )}
                    </Td>
                    <Td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => setEditando(r)} title="Editar" style={acaoBtn}>Editar<AjudaCampo chave="ehs.meio_ambiente.residuo.editar" rota={ROTA_AJUDA} /></button>
                        <button onClick={() => setExcluindo(r)} title="Excluir" style={{ ...acaoBtn, color: C.red }}>Excluir<AjudaCampo chave="ehs.meio_ambiente.residuo.excluir" rota={ROTA_AJUDA} /></button>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {(novo || editando) && (
        <ResiduoFormModal
          companyId={companyAlvo}
          residuo={editando || undefined}
          onClose={() => { setNovo(false); setEditando(null) }}
          onSaved={() => { setNovo(false); setEditando(null); showToast('Resíduo salvo'); carregar() }}
          onErro={(m) => showToast(m, false)}
        />
      )}

      {excluindo && (
        <ExcluirModal residuo={excluindo} onClose={() => setExcluindo(null)} onConfirmar={(motivo) => excluir(excluindo, motivo)} />
      )}

      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200, padding: '12px 18px', borderRadius: 8, background: toast.ok ? C.espresso : C.red, color: 'white', fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxWidth: 'min(90vw, 420px)' }}>{toast.msg}</div>
      )}
    </div>
  )
}

function ResiduoFormModal({ companyId, residuo, onClose, onSaved, onErro }: {
  companyId: string; residuo?: Residuo; onClose: () => void; onSaved: () => void; onErro: (m: string) => void
}) {
  const [unidade, setUnidade] = useState(residuo?.unidade || '')
  const [nome, setNome] = useState(residuo?.nome || '')
  const [classe, setClasse] = useState(residuo?.classe || 'I')
  const [estado, setEstado] = useState(residuo?.estado_fisico || 'solido')
  const [acondicionamento, setAcondicionamento] = useState(residuo?.acondicionamento || '')
  const [armazenamento, setArmazenamento] = useState(residuo?.armazenamento || '')
  const [destino, setDestino] = useState(residuo?.destino || '')
  const [destinador, setDestinador] = useState(residuo?.destinador || '')
  const [referencia, setReferencia] = useState(residuo?.referencia || '')
  const [um, setUm] = useState(residuo?.unidade_medida || 'kg')
  const [gerado, setGerado] = useState(String(residuo?.gerado ?? ''))
  const [destinado, setDestinado] = useState(String(residuo?.destinado ?? ''))
  const [mtr, setMtr] = useState(residuo?.mtr_numero || '')
  const [cdf, setCdf] = useState(residuo?.cdf_numero || '')
  const [observacao, setObservacao] = useState(residuo?.observacao || '')
  const [salvando, setSalvando] = useState(false)

  const salvar = async () => {
    if (!nome.trim()) { onErro('Informe o nome do resíduo'); return }
    const g = Number(gerado) || 0
    const d = Number(destinado) || 0
    if (g < 0 || d < 0) { onErro('As quantidades não podem ser negativas'); return }
    if (d > g) { onErro('O destinado não pode ser maior que o gerado'); return }
    setSalvando(true)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_residuo_salvar', {
        p_dados: {
          id: residuo?.id || null, company_id: companyId, unidade, nome, classe, estado_fisico: estado,
          acondicionamento, armazenamento, destino: destino || null, destinador, referencia,
          unidade_medida: um, gerado: g, destinado: d, mtr_numero: mtr, cdf_numero: cdf, observacao,
        },
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao salvar')
      onSaved()
    } catch (e: any) {
      onErro(e?.message || 'Falha ao salvar o resíduo')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(680px, 96vw)', maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 400, margin: '0 0 16px' }}>{residuo ? 'Editar resíduo' : 'Novo resíduo'}</h2>

        <Campo rotulo="Resíduo" ajuda="ehs.meio_ambiente.residuo.nome">
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Descrição do resíduo" style={inputStyle} />
        </Campo>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Classe (NBR 10004)" ajuda="ehs.meio_ambiente.residuo.classe" flex>
            <select value={classe} onChange={(e) => setClasse(e.target.value)} style={inputStyle}>
              {Object.entries(CLASSE_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Estado físico" ajuda="ehs.meio_ambiente.residuo.estado_fisico" flex>
            <select value={estado} onChange={(e) => setEstado(e.target.value)} style={inputStyle}>
              {Object.entries(ESTADO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Unidade" ajuda="ehs.meio_ambiente.residuo.unidade" flex>
            <input value={unidade} onChange={(e) => setUnidade(e.target.value)} placeholder="Unidade/planta" style={inputStyle} />
          </Campo>
          <Campo rotulo="Período de referência" ajuda="ehs.meio_ambiente.residuo.referencia" flex>
            <input value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Ex: Ano 2026" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Acondicionamento" ajuda="ehs.meio_ambiente.residuo.acondicionamento" flex>
            <input value={acondicionamento} onChange={(e) => setAcondicionamento(e.target.value)} placeholder="Tambor, bombona, big bag…" style={inputStyle} />
          </Campo>
          <Campo rotulo="Armazenamento" ajuda="ehs.meio_ambiente.residuo.armazenamento" flex>
            <input value={armazenamento} onChange={(e) => setArmazenamento(e.target.value)} placeholder="Local de armazenamento" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Destino" ajuda="ehs.meio_ambiente.residuo.destino" flex>
            <select value={destino} onChange={(e) => setDestino(e.target.value)} style={inputStyle}>
              <option value="">— selecione —</option>
              {Object.entries(DESTINO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Destinador" ajuda="ehs.meio_ambiente.residuo.destinador" flex>
            <input value={destinador} onChange={(e) => setDestinador(e.target.value)} placeholder="Empresa destinadora" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Unidade de medida" ajuda="ehs.meio_ambiente.residuo.unidade_medida" flex>
            <select value={um} onChange={(e) => setUm(e.target.value)} style={inputStyle}>
              {Object.entries(UM_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Gerado" ajuda="ehs.meio_ambiente.residuo.gerado" flex>
            <input type="number" min={0} step="0.001" value={gerado} onChange={(e) => setGerado(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Destinado" ajuda="ehs.meio_ambiente.residuo.destinado" flex>
            <input type="number" min={0} step="0.001" value={destinado} onChange={(e) => setDestinado(e.target.value)} style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="MTR (SINIR)" ajuda="ehs.meio_ambiente.residuo.mtr_numero" flex>
            <input value={mtr} onChange={(e) => setMtr(e.target.value)} placeholder="Nº do MTR" style={inputStyle} />
          </Campo>
          <Campo rotulo="CDF" ajuda="ehs.meio_ambiente.residuo.cdf_numero" flex>
            <input value={cdf} onChange={(e) => setCdf(e.target.value)} placeholder="Nº do Certificado de Destinação Final" style={inputStyle} />
          </Campo>
        </div>
        <Campo rotulo="Observação" ajuda="ehs.meio_ambiente.residuo.observacao">
          <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
        </Campo>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={btnSec}>Cancelar</button>
          <button onClick={salvar} disabled={salvando} style={{ ...btnPrim, opacity: salvando ? 0.6 : 1 }}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  )
}

function ExcluirModal({ residuo, onClose, onConfirmar }: { residuo: Residuo; onClose: () => void; onConfirmar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState('')
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(460px, 94vw)' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: '0 0 8px' }}>Remover resíduo</h2>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 12px' }}>{residuo.nome}{residuo.referencia ? ` · ${residuo.referencia}` : ''}. O registro é removido com motivo e fica no histórico.</p>
        <div data-ajuda="ehs.meio_ambiente.residuo.excluir">
          <label style={labelStyle}>Motivo<AjudaCampo chave="ehs.meio_ambiente.residuo.excluir" rota={ROTA_AJUDA} /></label>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Ex: cadastrado em duplicidade" style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={btnSec}>Cancelar</button>
          <button onClick={() => onConfirmar(motivo)} disabled={!motivo.trim()} style={{ ...btnPrim, backgroundColor: C.red, opacity: motivo.trim() ? 1 : 0.5 }}>Remover</button>
        </div>
      </div>
    </div>
  )
}

function KpiCard({ rotulo, valor, cor, ajuda }: { rotulo: string; valor: string; cor?: string; ajuda?: string }) {
  return (
    <div style={{ backgroundColor: 'white', borderRadius: 12, padding: '14px 18px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', minWidth: 160 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.8, textTransform: 'uppercase', color: C.muted }}>
        {rotulo}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}
      </div>
      <div style={{ fontSize: 28, fontWeight: 700, color: cor || C.espresso, marginTop: 2 }}>{valor}</div>
    </div>
  )
}

function Campo({ rotulo, ajuda, flex, children }: { rotulo: string; ajuda: string; flex?: boolean; children: ReactNode }) {
  return (
    <div style={{ marginTop: 10, flex: flex ? 1 : undefined, minWidth: flex ? 150 : undefined }}>
      <label style={labelStyle}>{rotulo}<AjudaCampo chave={ajuda} rota={ROTA_AJUDA} /></label>
      {children}
    </div>
  )
}

function Th({ children }: { children: ReactNode }) {
  return <th style={{ padding: '8px 12px', textAlign: 'left', fontSize: 11, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', color: 'rgba(61, 35, 20, 0.65)', background: C.beigeLt, borderBottom: `1px solid ${C.borderLt}` }}>{children}</th>
}
function Td({ children }: { children: ReactNode }) {
  return <td style={{ padding: '8px 12px', borderBottom: `1px solid ${C.borderLt}`, verticalAlign: 'top' }}>{children}</td>
}

const thLabel: CSSProperties = { display: 'inline-flex', alignItems: 'center' }
const labelStyle: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }
const inputStyle: CSSProperties = { width: '100%', padding: '9px 11px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: 'white', color: C.ink, boxSizing: 'border-box' }
const btnSec: CSSProperties = { padding: '9px 16px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, cursor: 'pointer' }
const btnPrim: CSSProperties = { padding: '9px 16px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }
const acaoBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', padding: '4px 8px', borderRadius: 6, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 12, fontWeight: 600, cursor: 'pointer' }
