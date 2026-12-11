// src/app/dashboard/ehs/meio-ambiente/obrigacoes/page.tsx
// PS EHS · M23 Meio Ambiente — Fatia 3: Obrigações ambientais em calendário.
// Dados só por RPC guardada (fn_ehs_ma_obrigacao_*); RLS por empresa. RD-95 "?" em todo campo,
// RD-98 incluir/editar/excluir (excluir pede motivo e é rastreável), RD-96 design próprio PS.
// Code: aud8claudeps

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/ehs/meio-ambiente/obrigacoes'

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

const ESFERA_LABEL: Record<string, string> = {
  federal: 'Federal',
  estadual: 'Estadual',
  municipal: 'Municipal',
}
const PERIOD_LABEL: Record<string, string> = {
  anual: 'Anual',
  semestral: 'Semestral',
  trimestral: 'Trimestral',
  mensal: 'Mensal',
  eventual: 'Eventual',
}
const SITUACAO_LABEL: Record<string, string> = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  entregue: 'Entregue',
  dispensada: 'Dispensada',
}

type Obrigacao = {
  id: string
  unidade: string | null
  nome: string
  esfera: string
  orgao: string
  periodicidade: string
  referencia: string | null
  prazo: string
  responsavel: string | null
  situacao: string
  entregue_em: string | null
  protocolo: string | null
  antecedencia_alerta_dias: number
  observacao: string | null
  dias_para_prazo: number
  atrasada: boolean
  alerta: boolean
}

function fmtData(d: string | null): string {
  if (!d) return '—'
  const [a, m, dia] = d.split('-')
  return dia ? `${dia}/${m}/${a}` : d
}

export default function ObrigacoesPage() {
  const { companyIds } = useCompanyIds()
  const companyAlvo = useMemo(() => (companyIds && companyIds.length > 0 ? companyIds[0] : ''), [companyIds])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [itens, setItens] = useState<Obrigacao[]>([])
  const [busca, setBusca] = useState('')
  const [soPendentes, setSoPendentes] = useState(false)
  const [editando, setEditando] = useState<Obrigacao | null>(null)
  const [novo, setNovo] = useState(false)
  const [excluindo, setExcluindo] = useState<Obrigacao | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500)
  }, [])

  const carregar = useCallback(async () => {
    if (!companyAlvo) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_obrigacao_listar', { p_company_id: companyAlvo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'falha')
      setItens((data.itens || []) as Obrigacao[])
    } catch (e: any) {
      setErro(e?.message || 'Falha ao carregar as obrigações ambientais')
    } finally {
      setLoading(false)
    }
  }, [companyAlvo])

  useEffect(() => { carregar() }, [carregar])

  const filtrados = useMemo(() => itens.filter((o) => {
    if (soPendentes && (o.situacao === 'entregue' || o.situacao === 'dispensada')) return false
    if (busca.trim()) {
      const hay = `${o.nome} ${o.orgao} ${o.unidade || ''} ${ESFERA_LABEL[o.esfera] || o.esfera} ${o.responsavel || ''} ${o.referencia || ''}`.toLowerCase()
      if (!hay.includes(busca.trim().toLowerCase())) return false
    }
    return true
  }), [itens, busca, soPendentes])

  const resumo = useMemo(() => ({
    total: itens.length,
    alerta: itens.filter((o) => o.alerta).length,
    atrasadas: itens.filter((o) => o.atrasada).length,
  }), [itens])

  const excluir = useCallback(async (o: Obrigacao, motivo: string) => {
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_obrigacao_excluir', { p_id: o.id, p_motivo: motivo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao excluir')
      showToast('Obrigação removida'); setExcluindo(null); await carregar()
    } catch (e: any) {
      showToast(e?.message || 'Falha ao excluir', false)
    }
  }, [carregar, showToast])

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        <header style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS · Meio ambiente</p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Obrigações ambientais</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>
              Calendário das entregas federais, estaduais e municipais (CTF/APP, RAPP, declarações e relatórios) com prazo e comprovante.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/dashboard/ehs/meio-ambiente" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>← Aspectos e impactos</Link>
            <Link href="/dashboard/ehs/meio-ambiente/licencas" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>Licenças ambientais</Link>
            <button onClick={() => setNovo(true)} style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Nova obrigação</button>
            <AjudaCampo chave="ehs.meio_ambiente.obrigacao.nova" rota={ROTA_AJUDA} />
          </div>
        </header>

        {erro && (<div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{erro}</div>)}

        <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <KpiCard rotulo="Obrigações" valor={resumo.total} />
          <KpiCard rotulo="Prazo próximo" valor={resumo.alerta} cor={C.amber} ajuda="ehs.meio_ambiente.obrigacao.alerta" />
          <KpiCard rotulo="Atrasadas" valor={resumo.atrasadas} cor={C.red} ajuda="ehs.meio_ambiente.obrigacao.prazo" />
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: '10px 12px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', flex: 1, minWidth: 220 }}>
            <input type="text" placeholder="Obrigação, órgão, unidade, esfera ou responsável…" value={busca} onChange={(e) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite }} />
            <AjudaCampo chave="ehs.meio_ambiente.obrigacao.nome" rota={ROTA_AJUDA} />
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
            <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} />
            Só a entregar
            <AjudaCampo chave="ehs.meio_ambiente.obrigacao.situacao" rota={ROTA_AJUDA} />
          </label>
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13, width: '100%' }}>
              <thead>
                <tr>
                  <Th><span style={thLabel}>Obrigação<AjudaCampo chave="ehs.meio_ambiente.obrigacao.nome" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Esfera<AjudaCampo chave="ehs.meio_ambiente.obrigacao.esfera" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Órgão<AjudaCampo chave="ehs.meio_ambiente.obrigacao.orgao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Periodicidade<AjudaCampo chave="ehs.meio_ambiente.obrigacao.periodicidade" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Prazo<AjudaCampo chave="ehs.meio_ambiente.obrigacao.prazo" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Responsável<AjudaCampo chave="ehs.meio_ambiente.obrigacao.responsavel" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Situação<AjudaCampo chave="ehs.meio_ambiente.obrigacao.situacao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ações</span></Th>
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && filtrados.length === 0 && (
                  <tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>
                    <div style={{ fontSize: 14, marginBottom: 10 }}>Nenhuma obrigação ambiental no calendário ainda.</div>
                    <button onClick={() => setNovo(true)} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Cadastrar a primeira obrigação</button>
                  </td></tr>
                )}
                {filtrados.map((o, i) => (
                  <tr key={o.id} style={{ background: i % 2 === 0 ? 'white' : C.offwhite }}>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{o.nome}</div>
                      {o.referencia && <div style={{ fontSize: 11, color: C.muted }}>{o.referencia}</div>}
                    </Td>
                    <Td>{ESFERA_LABEL[o.esfera] || o.esfera}</Td>
                    <Td>{o.orgao}</Td>
                    <Td>{PERIOD_LABEL[o.periodicidade] || o.periodicidade}</Td>
                    <Td>
                      <div>{fmtData(o.prazo)}</div>
                      {(o.atrasada || o.alerta) && o.situacao !== 'entregue' && o.situacao !== 'dispensada' && (
                        <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: o.atrasada ? C.redBg : C.amberBg, color: o.atrasada ? C.red : C.amber }}>
                          {o.atrasada ? `Atrasada ${Math.abs(o.dias_para_prazo)}d` : `Faltam ${o.dias_para_prazo}d`}
                        </span>
                      )}
                      {o.situacao === 'entregue' && o.entregue_em && (
                        <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: C.greenBg, color: C.green }}>
                          Entregue {fmtData(o.entregue_em)}
                        </span>
                      )}
                    </Td>
                    <Td>{o.responsavel || '—'}</Td>
                    <Td><span style={{ fontWeight: 600, color: o.situacao === 'dispensada' ? C.muted : C.ink }}>{SITUACAO_LABEL[o.situacao] || o.situacao}</span></Td>
                    <Td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => setEditando(o)} title="Editar" style={acaoBtn}>Editar<AjudaCampo chave="ehs.meio_ambiente.obrigacao.editar" rota={ROTA_AJUDA} /></button>
                        <button onClick={() => setExcluindo(o)} title="Excluir" style={{ ...acaoBtn, color: C.red }}>Excluir<AjudaCampo chave="ehs.meio_ambiente.obrigacao.excluir" rota={ROTA_AJUDA} /></button>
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
        <ObrigacaoFormModal
          companyId={companyAlvo}
          obrigacao={editando || undefined}
          onClose={() => { setNovo(false); setEditando(null) }}
          onSaved={() => { setNovo(false); setEditando(null); showToast('Obrigação salva'); carregar() }}
          onErro={(m) => showToast(m, false)}
        />
      )}

      {excluindo && (
        <ExcluirModal obrigacao={excluindo} onClose={() => setExcluindo(null)} onConfirmar={(motivo) => excluir(excluindo, motivo)} />
      )}

      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200, padding: '12px 18px', borderRadius: 8, background: toast.ok ? C.espresso : C.red, color: 'white', fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxWidth: 'min(90vw, 420px)' }}>{toast.msg}</div>
      )}
    </div>
  )
}

function ObrigacaoFormModal({ companyId, obrigacao, onClose, onSaved, onErro }: {
  companyId: string; obrigacao?: Obrigacao; onClose: () => void; onSaved: () => void; onErro: (m: string) => void
}) {
  const [unidade, setUnidade] = useState(obrigacao?.unidade || '')
  const [nome, setNome] = useState(obrigacao?.nome || '')
  const [esfera, setEsfera] = useState(obrigacao?.esfera || 'federal')
  const [orgao, setOrgao] = useState(obrigacao?.orgao || '')
  const [periodicidade, setPeriodicidade] = useState(obrigacao?.periodicidade || 'anual')
  const [referencia, setReferencia] = useState(obrigacao?.referencia || '')
  const [prazo, setPrazo] = useState(obrigacao?.prazo || '')
  const [responsavel, setResponsavel] = useState(obrigacao?.responsavel || '')
  const [situacao, setSituacao] = useState(obrigacao?.situacao || 'pendente')
  const [entregueEm, setEntregueEm] = useState(obrigacao?.entregue_em || '')
  const [protocolo, setProtocolo] = useState(obrigacao?.protocolo || '')
  const [antecedencia, setAntecedencia] = useState(String(obrigacao?.antecedencia_alerta_dias ?? 30))
  const [observacao, setObservacao] = useState(obrigacao?.observacao || '')
  const [salvando, setSalvando] = useState(false)

  const salvar = async () => {
    if (!nome.trim()) { onErro('Informe o nome da obrigação'); return }
    if (!orgao.trim()) { onErro('Informe o órgão da obrigação'); return }
    if (!prazo) { onErro('Informe o prazo da obrigação'); return }
    if (situacao === 'entregue' && !entregueEm) { onErro('Informe a data da entrega para marcar como entregue'); return }
    setSalvando(true)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_obrigacao_salvar', {
        p_dados: {
          id: obrigacao?.id || null, company_id: companyId, unidade, nome, esfera, orgao,
          periodicidade, referencia, prazo, responsavel, situacao,
          entregue_em: entregueEm || null, protocolo,
          antecedencia_alerta_dias: Number(antecedencia) || 30, observacao,
        },
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao salvar')
      onSaved()
    } catch (e: any) {
      onErro(e?.message || 'Falha ao salvar a obrigação')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(640px, 96vw)', maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 400, margin: '0 0 16px' }}>{obrigacao ? 'Editar obrigação' : 'Nova obrigação ambiental'}</h2>

        <Campo rotulo="Obrigação" ajuda="ehs.meio_ambiente.obrigacao.nome">
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex: RAPP 2025" style={inputStyle} />
        </Campo>
        <Campo rotulo="Unidade" ajuda="ehs.meio_ambiente.obrigacao.unidade">
          <input value={unidade} onChange={(e) => setUnidade(e.target.value)} placeholder="Unidade/planta" style={inputStyle} />
        </Campo>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Esfera" ajuda="ehs.meio_ambiente.obrigacao.esfera" flex>
            <select value={esfera} onChange={(e) => setEsfera(e.target.value)} style={inputStyle}>
              {Object.entries(ESFERA_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Órgão" ajuda="ehs.meio_ambiente.obrigacao.orgao" flex>
            <input value={orgao} onChange={(e) => setOrgao(e.target.value)} placeholder="Ex: IBAMA" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Periodicidade" ajuda="ehs.meio_ambiente.obrigacao.periodicidade" flex>
            <select value={periodicidade} onChange={(e) => setPeriodicidade(e.target.value)} style={inputStyle}>
              {Object.entries(PERIOD_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Período de referência" ajuda="ehs.meio_ambiente.obrigacao.referencia" flex>
            <input value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Ex: Ano 2025" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Prazo" ajuda="ehs.meio_ambiente.obrigacao.prazo" flex>
            <input type="date" value={prazo || ''} onChange={(e) => setPrazo(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Antecedência do alerta (dias)" ajuda="ehs.meio_ambiente.obrigacao.antecedencia" flex>
            <input type="number" min={1} max={365} value={antecedencia} onChange={(e) => setAntecedencia(e.target.value)} style={inputStyle} />
          </Campo>
        </div>
        <Campo rotulo="Responsável" ajuda="ehs.meio_ambiente.obrigacao.responsavel">
          <input value={responsavel} onChange={(e) => setResponsavel(e.target.value)} placeholder="Quem responde pela entrega" style={inputStyle} />
        </Campo>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Situação" ajuda="ehs.meio_ambiente.obrigacao.situacao" flex>
            <select value={situacao} onChange={(e) => setSituacao(e.target.value)} style={inputStyle}>
              {Object.entries(SITUACAO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Data da entrega" ajuda="ehs.meio_ambiente.obrigacao.entregue_em" flex>
            <input type="date" value={entregueEm || ''} onChange={(e) => setEntregueEm(e.target.value)} style={inputStyle} />
          </Campo>
        </div>
        <Campo rotulo="Protocolo / recibo" ajuda="ehs.meio_ambiente.obrigacao.protocolo">
          <input value={protocolo} onChange={(e) => setProtocolo(e.target.value)} placeholder="Nº do protocolo da entrega" style={inputStyle} />
        </Campo>
        <Campo rotulo="Observação" ajuda="ehs.meio_ambiente.obrigacao.observacao">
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

function ExcluirModal({ obrigacao, onClose, onConfirmar }: { obrigacao: Obrigacao; onClose: () => void; onConfirmar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState('')
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(460px, 94vw)' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: '0 0 8px' }}>Remover obrigação</h2>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 12px' }}>{obrigacao.nome}{obrigacao.referencia ? ` · ${obrigacao.referencia}` : ''}. O registro é removido com motivo e fica no histórico.</p>
        <div data-ajuda="ehs.meio_ambiente.obrigacao.excluir">
          <label style={labelStyle}>Motivo<AjudaCampo chave="ehs.meio_ambiente.obrigacao.excluir" rota={ROTA_AJUDA} /></label>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Ex: cadastrada em duplicidade" style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={btnSec}>Cancelar</button>
          <button onClick={() => onConfirmar(motivo)} disabled={!motivo.trim()} style={{ ...btnPrim, backgroundColor: C.red, opacity: motivo.trim() ? 1 : 0.5 }}>Remover</button>
        </div>
      </div>
    </div>
  )
}

function KpiCard({ rotulo, valor, cor, ajuda }: { rotulo: string; valor: number; cor?: string; ajuda?: string }) {
  return (
    <div style={{ backgroundColor: 'white', borderRadius: 12, padding: '14px 18px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', minWidth: 140 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.8, textTransform: 'uppercase', color: C.muted }}>
        {rotulo}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}
      </div>
      <div style={{ fontSize: 28, fontWeight: 700, color: cor || C.espresso, marginTop: 2 }}>{valor}</div>
    </div>
  )
}

function Campo({ rotulo, ajuda, flex, children }: { rotulo: string; ajuda: string; flex?: boolean; children: ReactNode }) {
  return (
    <div style={{ marginTop: 10, flex: flex ? 1 : undefined, minWidth: flex ? 160 : undefined }}>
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
