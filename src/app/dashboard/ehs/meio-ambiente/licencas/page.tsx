// src/app/dashboard/ehs/meio-ambiente/licencas/page.tsx
// PS EHS · M23 Meio Ambiente — Fatia 2: Licenças ambientais (ISO 14001 / CONAMA 237).
// Dados só por RPC guardada (fn_ehs_ma_licenca_*); RLS por empresa. RD-95 "?" em todo campo,
// RD-98 incluir/editar/excluir (excluir pede motivo e é rastreável), RD-96 design próprio PS.
// Code: aud8claudeps

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/ehs/meio-ambiente/licencas'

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

const TIPO_LABEL: Record<string, string> = {
  previa: 'Licença prévia (LP)',
  instalacao: 'Licença de instalação (LI)',
  operacao: 'Licença de operação (LO)',
  autorizacao: 'Autorização',
  outorga_agua: 'Outorga de água',
}
const SITUACAO_LABEL: Record<string, string> = {
  ativa: 'Ativa',
  em_renovacao: 'Em renovação',
  vencida: 'Vencida',
  encerrada: 'Encerrada',
}

type Condicionante = { texto: string; prazo: string | null; responsavel: string | null }
type Licenca = {
  id: string
  unidade: string | null
  tipo: string
  orgao: string
  numero: string
  emissao: string | null
  validade: string | null
  responsavel: string | null
  condicionantes: Condicionante[]
  antecedencia_renovacao_dias: number
  situacao: string
  observacao: string | null
  dias_para_vencer: number | null
  alerta_renovacao: boolean
  vencida: boolean
}

function fmtData(d: string | null): string {
  if (!d) return '—'
  const [a, m, dia] = d.split('-')
  return dia ? `${dia}/${m}/${a}` : d
}

export default function LicencasPage() {
  const { companyIds } = useCompanyIds()
  const companyAlvo = useMemo(() => (companyIds && companyIds.length > 0 ? companyIds[0] : ''), [companyIds])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [itens, setItens] = useState<Licenca[]>([])
  const [busca, setBusca] = useState('')
  const [soAlerta, setSoAlerta] = useState(false)
  const [editando, setEditando] = useState<Licenca | null>(null)
  const [novo, setNovo] = useState(false)
  const [excluindo, setExcluindo] = useState<Licenca | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500)
  }, [])

  const carregar = useCallback(async () => {
    if (!companyAlvo) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_licenca_listar', { p_company_id: companyAlvo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'falha')
      setItens((data.itens || []) as Licenca[])
    } catch (e: any) {
      setErro(e?.message || 'Falha ao carregar as licenças ambientais')
    } finally {
      setLoading(false)
    }
  }, [companyAlvo])

  useEffect(() => { carregar() }, [carregar])

  const filtrados = useMemo(() => itens.filter((l) => {
    if (soAlerta && !l.alerta_renovacao) return false
    if (busca.trim()) {
      const hay = `${l.orgao} ${l.numero} ${l.unidade || ''} ${TIPO_LABEL[l.tipo] || l.tipo} ${l.responsavel || ''}`.toLowerCase()
      if (!hay.includes(busca.trim().toLowerCase())) return false
    }
    return true
  }), [itens, busca, soAlerta])

  const resumo = useMemo(() => ({
    total: itens.length,
    alerta: itens.filter((l) => l.alerta_renovacao).length,
    vencidas: itens.filter((l) => l.vencida).length,
  }), [itens])

  const excluir = useCallback(async (l: Licenca, motivo: string) => {
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_licenca_excluir', { p_id: l.id, p_motivo: motivo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao excluir')
      showToast('Licença encerrada'); setExcluindo(null); await carregar()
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
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Licenças ambientais</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>
              Licenças e autorizações por unidade, com condicionantes e alerta de renovação (CONAMA 237).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/dashboard/ehs/meio-ambiente" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>← Aspectos e impactos</Link>
            <button onClick={() => setNovo(true)} style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Nova licença</button>
            <AjudaCampo chave="ehs.meio_ambiente.licenca.nova" rota={ROTA_AJUDA} />
          </div>
        </header>

        {erro && (<div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{erro}</div>)}

        <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <KpiCard rotulo="Licenças" valor={resumo.total} />
          <KpiCard rotulo="A renovar" valor={resumo.alerta} cor={C.amber} ajuda="ehs.meio_ambiente.licenca.alerta" />
          <KpiCard rotulo="Vencidas" valor={resumo.vencidas} cor={C.red} ajuda="ehs.meio_ambiente.licenca.validade" />
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: '10px 12px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', flex: 1, minWidth: 220 }}>
            <input type="text" placeholder="Órgão, número, unidade, tipo ou responsável…" value={busca} onChange={(e) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite }} />
            <AjudaCampo chave="ehs.meio_ambiente.licenca.numero" rota={ROTA_AJUDA} />
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
            <input type="checkbox" checked={soAlerta} onChange={(e) => setSoAlerta(e.target.checked)} />
            Só a renovar
            <AjudaCampo chave="ehs.meio_ambiente.licenca.alerta" rota={ROTA_AJUDA} />
          </label>
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13, width: '100%' }}>
              <thead>
                <tr>
                  <Th><span style={thLabel}>Unidade<AjudaCampo chave="ehs.meio_ambiente.licenca.unidade" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Tipo<AjudaCampo chave="ehs.meio_ambiente.licenca.tipo" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Órgão<AjudaCampo chave="ehs.meio_ambiente.licenca.orgao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Número<AjudaCampo chave="ehs.meio_ambiente.licenca.numero" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Validade<AjudaCampo chave="ehs.meio_ambiente.licenca.validade" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Responsável<AjudaCampo chave="ehs.meio_ambiente.licenca.responsavel" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Condic.<AjudaCampo chave="ehs.meio_ambiente.licenca.condicionantes" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Situação<AjudaCampo chave="ehs.meio_ambiente.licenca.situacao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ações</span></Th>
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && filtrados.length === 0 && (
                  <tr><td colSpan={9} style={{ padding: 24, textAlign: 'center', color: C.muted }}>
                    <div style={{ fontSize: 14, marginBottom: 10 }}>Nenhuma licença ambiental cadastrada ainda.</div>
                    <button onClick={() => setNovo(true)} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Cadastrar a primeira licença</button>
                  </td></tr>
                )}
                {filtrados.map((l, i) => (
                  <tr key={l.id} style={{ background: i % 2 === 0 ? 'white' : C.offwhite }}>
                    <Td>{l.unidade || '—'}</Td>
                    <Td>{TIPO_LABEL[l.tipo] || l.tipo}</Td>
                    <Td>{l.orgao}</Td>
                    <Td>{l.numero}</Td>
                    <Td>
                      <div>{fmtData(l.validade)}</div>
                      {l.alerta_renovacao && (
                        <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: l.vencida ? C.redBg : C.amberBg, color: l.vencida ? C.red : C.amber }}>
                          {l.vencida ? 'Vencida' : `Renovar em ${l.dias_para_vencer}d`}
                        </span>
                      )}
                    </Td>
                    <Td>{l.responsavel || '—'}</Td>
                    <Td>{l.condicionantes?.length || 0}</Td>
                    <Td><span style={{ fontWeight: 600, color: l.situacao === 'encerrada' ? C.muted : C.ink }}>{SITUACAO_LABEL[l.situacao] || l.situacao}</span></Td>
                    <Td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => setEditando(l)} title="Editar" style={acaoBtn}>Editar<AjudaCampo chave="ehs.meio_ambiente.licenca.editar" rota={ROTA_AJUDA} /></button>
                        <button onClick={() => setExcluindo(l)} title="Excluir" style={{ ...acaoBtn, color: C.red }}>Excluir<AjudaCampo chave="ehs.meio_ambiente.licenca.excluir" rota={ROTA_AJUDA} /></button>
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
        <LicencaFormModal
          companyId={companyAlvo}
          licenca={editando || undefined}
          onClose={() => { setNovo(false); setEditando(null) }}
          onSaved={() => { setNovo(false); setEditando(null); showToast('Licença salva'); carregar() }}
          onErro={(m) => showToast(m, false)}
        />
      )}

      {excluindo && (
        <ExcluirModal licenca={excluindo} onClose={() => setExcluindo(null)} onConfirmar={(motivo) => excluir(excluindo, motivo)} />
      )}

      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200, padding: '12px 18px', borderRadius: 8, background: toast.ok ? C.espresso : C.red, color: 'white', fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxWidth: 'min(90vw, 420px)' }}>{toast.msg}</div>
      )}
    </div>
  )
}

function LicencaFormModal({ companyId, licenca, onClose, onSaved, onErro }: {
  companyId: string; licenca?: Licenca; onClose: () => void; onSaved: () => void; onErro: (m: string) => void
}) {
  const [unidade, setUnidade] = useState(licenca?.unidade || '')
  const [tipo, setTipo] = useState(licenca?.tipo || 'operacao')
  const [orgao, setOrgao] = useState(licenca?.orgao || '')
  const [numero, setNumero] = useState(licenca?.numero || '')
  const [emissao, setEmissao] = useState(licenca?.emissao || '')
  const [validade, setValidade] = useState(licenca?.validade || '')
  const [responsavel, setResponsavel] = useState(licenca?.responsavel || '')
  const [antecedencia, setAntecedencia] = useState(String(licenca?.antecedencia_renovacao_dias ?? 120))
  const [situacao, setSituacao] = useState(licenca?.situacao || 'ativa')
  const [observacao, setObservacao] = useState(licenca?.observacao || '')
  const [condicionantes, setCondicionantes] = useState<Condicionante[]>(licenca?.condicionantes || [])
  const [salvando, setSalvando] = useState(false)

  const addCond = () => setCondicionantes((cs) => [...cs, { texto: '', prazo: null, responsavel: null }])
  const setCond = (i: number, patch: Partial<Condicionante>) => setCondicionantes((cs) => cs.map((c, j) => j === i ? { ...c, ...patch } : c))
  const rmCond = (i: number) => setCondicionantes((cs) => cs.filter((_, j) => j !== i))

  const salvar = async () => {
    if (!orgao.trim() || !numero.trim()) { onErro('Informe o órgão e o número da licença'); return }
    if (condicionantes.some((c) => !c.texto.trim())) { onErro('Toda condicionante precisa de um texto'); return }
    setSalvando(true)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_licenca_salvar', {
        p_dados: {
          id: licenca?.id || null, company_id: companyId, unidade, tipo, orgao, numero,
          emissao: emissao || null, validade: validade || null, responsavel,
          antecedencia_renovacao_dias: Number(antecedencia) || 120, situacao, observacao,
          condicionantes: condicionantes.map((c) => ({ texto: c.texto, prazo: c.prazo || null, responsavel: c.responsavel || null })),
        },
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao salvar')
      onSaved()
    } catch (e: any) {
      onErro(e?.message || 'Falha ao salvar a licença')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(640px, 96vw)', maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 400, margin: '0 0 16px' }}>{licenca ? 'Editar licença' : 'Nova licença ambiental'}</h2>

        <Campo rotulo="Unidade" ajuda="ehs.meio_ambiente.licenca.unidade">
          <input value={unidade} onChange={(e) => setUnidade(e.target.value)} placeholder="Unidade/planta" style={inputStyle} />
        </Campo>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Tipo" ajuda="ehs.meio_ambiente.licenca.tipo" flex>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={inputStyle}>
              {Object.entries(TIPO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Situação" ajuda="ehs.meio_ambiente.licenca.situacao" flex>
            <select value={situacao} onChange={(e) => setSituacao(e.target.value)} style={inputStyle}>
              {Object.entries(SITUACAO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Órgão emissor" ajuda="ehs.meio_ambiente.licenca.orgao" flex>
            <input value={orgao} onChange={(e) => setOrgao(e.target.value)} placeholder="Órgão ambiental" style={inputStyle} />
          </Campo>
          <Campo rotulo="Número" ajuda="ehs.meio_ambiente.licenca.numero" flex>
            <input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Nº da licença" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Emissão" ajuda="ehs.meio_ambiente.licenca.emissao" flex>
            <input type="date" value={emissao || ''} onChange={(e) => setEmissao(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Validade" ajuda="ehs.meio_ambiente.licenca.validade" flex>
            <input type="date" value={validade || ''} onChange={(e) => setValidade(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Antecedência (dias)" ajuda="ehs.meio_ambiente.licenca.antecedencia" flex>
            <input type="number" min={1} max={365} value={antecedencia} onChange={(e) => setAntecedencia(e.target.value)} style={inputStyle} />
          </Campo>
        </div>
        <Campo rotulo="Responsável" ajuda="ehs.meio_ambiente.licenca.responsavel">
          <input value={responsavel} onChange={(e) => setResponsavel(e.target.value)} placeholder="Quem responde pela renovação" style={inputStyle} />
        </Campo>

        <div style={{ marginTop: 8, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label style={labelStyle}>Condicionantes<AjudaCampo chave="ehs.meio_ambiente.licenca.condicionantes" rota={ROTA_AJUDA} /></label>
            <button onClick={addCond} style={{ ...acaoBtn, color: C.espresso }}>+ Adicionar</button>
          </div>
          {condicionantes.length === 0 && (<div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>Sem condicionantes registradas.</div>)}
          {condicionantes.map((c, i) => (
            <div key={i} data-ajuda="ehs.meio_ambiente.licenca.condicionantes" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
              <input value={c.texto} onChange={(e) => setCond(i, { texto: e.target.value })} placeholder="Exigência da licença" style={{ ...inputStyle, flex: 2, minWidth: 180 }} />
              <input type="date" value={c.prazo || ''} onChange={(e) => setCond(i, { prazo: e.target.value || null })} style={{ ...inputStyle, flex: 1, minWidth: 130 }} />
              <input value={c.responsavel || ''} onChange={(e) => setCond(i, { responsavel: e.target.value || null })} placeholder="Responsável" style={{ ...inputStyle, flex: 1, minWidth: 120 }} />
              <button onClick={() => rmCond(i)} style={{ ...acaoBtn, color: C.red }}>Remover</button>
            </div>
          ))}
        </div>

        <Campo rotulo="Observação" ajuda="ehs.meio_ambiente.licenca.observacao">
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

function ExcluirModal({ licenca, onClose, onConfirmar }: { licenca: Licenca; onClose: () => void; onConfirmar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState('')
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(460px, 94vw)' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: '0 0 8px' }}>Encerrar licença</h2>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 12px' }}>{TIPO_LABEL[licenca.tipo] || licenca.tipo} · {licenca.numero}. O registro é encerrado com motivo e fica no histórico.</p>
        <div data-ajuda="ehs.meio_ambiente.licenca.excluir">
          <label style={labelStyle}>Motivo<AjudaCampo chave="ehs.meio_ambiente.licenca.excluir" rota={ROTA_AJUDA} /></label>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Ex: substituída pela LO 456/2027" style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={btnSec}>Cancelar</button>
          <button onClick={() => onConfirmar(motivo)} disabled={!motivo.trim()} style={{ ...btnPrim, backgroundColor: C.red, opacity: motivo.trim() ? 1 : 0.5 }}>Encerrar</button>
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
