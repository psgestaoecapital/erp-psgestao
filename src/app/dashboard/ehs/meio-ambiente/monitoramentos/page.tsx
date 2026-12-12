// src/app/dashboard/ehs/meio-ambiente/monitoramentos/page.tsx
// PS EHS · M23 Meio Ambiente — Fatia 5: Monitoramentos ambientais (efluentes, emissões, água, ruído).
// Dados só por RPC guardada (fn_ehs_ma_monitoramento_*); RLS por empresa. RD-95 "?" em todo campo,
// RD-98 incluir/editar/excluir (excluir pede motivo e é rastreável), RD-96 design próprio PS.
// A flag `fora_limite` (resultado > limite) é derivada no banco; a abertura automática de não
// conformidade + plano de ação depende do módulo de NC do EHS (ainda a construir).
// Code: aud8claudeps

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/ehs/meio-ambiente/monitoramentos'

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
  efluente: 'Efluente',
  emissao: 'Emissão atmosférica',
  agua: 'Água',
  ruido: 'Ruído externo',
}
const FONTE_LABEL: Record<string, string> = {
  legal: 'Legal',
  licenca: 'Licença',
}
const FREQ_LABEL: Record<string, string> = {
  continua: 'Contínua',
  diaria: 'Diária',
  semanal: 'Semanal',
  mensal: 'Mensal',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  eventual: 'Eventual',
}

type Monitoramento = {
  id: string
  unidade: string | null
  tipo: string
  parametro: string
  ponto: string | null
  data_medicao: string | null
  valor_medido: number
  unidade_medida: string | null
  limite: number | null
  limite_fonte: string | null
  licenca_ref: string | null
  frequencia: string | null
  laudo_numero: string | null
  laudo_url: string | null
  responsavel: string | null
  fora_limite: boolean
  falta_laudo: boolean
  observacao: string | null
}

function fmtNum(n: number | null): string {
  if (n === null || n === undefined) return '—'
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 4 })
}
function fmtData(d: string | null): string {
  if (!d) return '—'
  const [y, m, dd] = d.slice(0, 10).split('-')
  return `${dd}/${m}/${y}`
}

export default function MonitoramentosPage() {
  const { companyIds } = useCompanyIds()
  const companyAlvo = useMemo(() => (companyIds && companyIds.length > 0 ? companyIds[0] : ''), [companyIds])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [itens, setItens] = useState<Monitoramento[]>([])
  const [busca, setBusca] = useState('')
  const [soFora, setSoFora] = useState(false)
  const [editando, setEditando] = useState<Monitoramento | null>(null)
  const [novo, setNovo] = useState(false)
  const [excluindo, setExcluindo] = useState<Monitoramento | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const showToast = useCallback((msg: string, ok = true) => {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500)
  }, [])

  const carregar = useCallback(async () => {
    if (!companyAlvo) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_monitoramento_listar', { p_company_id: companyAlvo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'falha')
      setItens((data.itens || []) as Monitoramento[])
    } catch (e: any) {
      setErro(e?.message || 'Falha ao carregar os monitoramentos ambientais')
    } finally {
      setLoading(false)
    }
  }, [companyAlvo])

  useEffect(() => { carregar() }, [carregar])

  const filtrados = useMemo(() => itens.filter((m) => {
    if (soFora && !m.fora_limite) return false
    if (busca.trim()) {
      const hay = `${m.parametro} ${m.unidade || ''} ${TIPO_LABEL[m.tipo] || m.tipo} ${m.ponto || ''} ${m.licenca_ref || ''} ${m.responsavel || ''}`.toLowerCase()
      if (!hay.includes(busca.trim().toLowerCase())) return false
    }
    return true
  }), [itens, busca, soFora])

  const resumo = useMemo(() => ({
    total: itens.length,
    foraLimite: itens.filter((m) => m.fora_limite).length,
    faltaLaudo: itens.filter((m) => m.falta_laudo).length,
  }), [itens])

  const excluir = useCallback(async (m: Monitoramento, motivo: string) => {
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_monitoramento_excluir', { p_id: m.id, p_motivo: motivo })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao excluir')
      showToast('Monitoramento removido'); setExcluindo(null); await carregar()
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
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Monitoramentos ambientais</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>
              Efluentes, emissões, água e ruído externo: parâmetro, limite legal ou da licença, laudo e frequência. Resultado acima do limite é marcado para abrir não conformidade.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/dashboard/ehs/meio-ambiente" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>← Aspectos e impactos</Link>
            <Link href="/dashboard/ehs/meio-ambiente/licencas" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>Licenças</Link>
            <button onClick={() => setNovo(true)} style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Novo monitoramento</button>
            <AjudaCampo chave="ehs.meio_ambiente.monitoramento.novo" rota={ROTA_AJUDA} />
          </div>
        </header>

        {erro && (<div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{erro}</div>)}

        <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <KpiCard rotulo="Monitoramentos" valor={String(resumo.total)} />
          <KpiCard rotulo="Fora do limite" valor={String(resumo.foraLimite)} cor={C.red} ajuda="ehs.meio_ambiente.monitoramento.fora_limite" />
          <KpiCard rotulo="Sem laudo" valor={String(resumo.faltaLaudo)} cor={C.amber} ajuda="ehs.meio_ambiente.monitoramento.laudo_numero" />
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: '10px 12px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', flex: 1, minWidth: 220 }}>
            <input type="text" placeholder="Parâmetro, meio, ponto, licença ou responsável…" value={busca} onChange={(e) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite }} />
            <AjudaCampo chave="ehs.meio_ambiente.monitoramento.parametro" rota={ROTA_AJUDA} />
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
            <input type="checkbox" checked={soFora} onChange={(e) => setSoFora(e.target.checked)} />
            Só fora do limite
            <AjudaCampo chave="ehs.meio_ambiente.monitoramento.fora_limite" rota={ROTA_AJUDA} />
          </label>
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13, width: '100%' }}>
              <thead>
                <tr>
                  <Th><span style={thLabel}>Meio / Parâmetro<AjudaCampo chave="ehs.meio_ambiente.monitoramento.parametro" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ponto<AjudaCampo chave="ehs.meio_ambiente.monitoramento.ponto" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Data<AjudaCampo chave="ehs.meio_ambiente.monitoramento.data_medicao" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Medido<AjudaCampo chave="ehs.meio_ambiente.monitoramento.valor_medido" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Limite<AjudaCampo chave="ehs.meio_ambiente.monitoramento.limite" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Frequência<AjudaCampo chave="ehs.meio_ambiente.monitoramento.frequencia" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Laudo<AjudaCampo chave="ehs.meio_ambiente.monitoramento.laudo_numero" rota={ROTA_AJUDA} /></span></Th>
                  <Th><span style={thLabel}>Ações</span></Th>
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && filtrados.length === 0 && (
                  <tr><td colSpan={8} style={{ padding: 24, textAlign: 'center', color: C.muted }}>
                    <div style={{ fontSize: 14, marginBottom: 10 }}>Nenhum monitoramento registrado ainda.</div>
                    <button onClick={() => setNovo(true)} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ Registrar o primeiro monitoramento</button>
                  </td></tr>
                )}
                {filtrados.map((m, i) => (
                  <tr key={m.id} style={{ background: i % 2 === 0 ? 'white' : C.offwhite }}>
                    <Td>
                      <div style={{ fontWeight: 600 }}>{m.parametro}</div>
                      <div style={{ fontSize: 11, color: C.muted }}>{TIPO_LABEL[m.tipo] || m.tipo}{m.unidade ? ` · ${m.unidade}` : ''}</div>
                    </Td>
                    <Td>{m.ponto || '—'}</Td>
                    <Td>{fmtData(m.data_medicao)}</Td>
                    <Td>
                      <span style={{ fontWeight: 700, color: m.fora_limite ? C.red : C.ink }}>
                        {fmtNum(m.valor_medido)} {m.unidade_medida || ''}
                      </span>
                      {m.fora_limite && (
                        <div>
                          <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: C.redBg, color: C.red }}>Fora do limite</span>
                        </div>
                      )}
                    </Td>
                    <Td>
                      <div>{m.limite !== null ? `${fmtNum(m.limite)} ${m.unidade_medida || ''}` : '—'}</div>
                      {m.limite_fonte && <div style={{ fontSize: 11, color: C.muted }}>{FONTE_LABEL[m.limite_fonte] || m.limite_fonte}{m.licenca_ref ? ` · ${m.licenca_ref}` : ''}</div>}
                    </Td>
                    <Td>{m.frequencia ? (FREQ_LABEL[m.frequencia] || m.frequencia) : '—'}</Td>
                    <Td>
                      <div style={{ fontSize: 12 }}>{m.laudo_numero || '—'}</div>
                      {m.falta_laudo && (
                        <span style={{ display: 'inline-block', marginTop: 2, padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: C.amberBg, color: C.amber }}>Sem laudo</span>
                      )}
                    </Td>
                    <Td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => setEditando(m)} title="Editar" style={acaoBtn}>Editar<AjudaCampo chave="ehs.meio_ambiente.monitoramento.editar" rota={ROTA_AJUDA} /></button>
                        <button onClick={() => setExcluindo(m)} title="Excluir" style={{ ...acaoBtn, color: C.red }}>Excluir<AjudaCampo chave="ehs.meio_ambiente.monitoramento.excluir" rota={ROTA_AJUDA} /></button>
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
        <MonitoramentoFormModal
          companyId={companyAlvo}
          monitoramento={editando || undefined}
          onClose={() => { setNovo(false); setEditando(null) }}
          onSaved={() => { setNovo(false); setEditando(null); showToast('Monitoramento salvo'); carregar() }}
          onErro={(m) => showToast(m, false)}
        />
      )}

      {excluindo && (
        <ExcluirModal monitoramento={excluindo} onClose={() => setExcluindo(null)} onConfirmar={(motivo) => excluir(excluindo, motivo)} />
      )}

      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200, padding: '12px 18px', borderRadius: 8, background: toast.ok ? C.espresso : C.red, color: 'white', fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxWidth: 'min(90vw, 420px)' }}>{toast.msg}</div>
      )}
    </div>
  )
}

function MonitoramentoFormModal({ companyId, monitoramento, onClose, onSaved, onErro }: {
  companyId: string; monitoramento?: Monitoramento; onClose: () => void; onSaved: () => void; onErro: (m: string) => void
}) {
  const [unidade, setUnidade] = useState(monitoramento?.unidade || '')
  const [tipo, setTipo] = useState(monitoramento?.tipo || 'efluente')
  const [parametro, setParametro] = useState(monitoramento?.parametro || '')
  const [ponto, setPonto] = useState(monitoramento?.ponto || '')
  const [dataMedicao, setDataMedicao] = useState(monitoramento?.data_medicao ? monitoramento.data_medicao.slice(0, 10) : '')
  const [valor, setValor] = useState(monitoramento?.valor_medido !== undefined && monitoramento?.valor_medido !== null ? String(monitoramento.valor_medido) : '')
  const [um, setUm] = useState(monitoramento?.unidade_medida || '')
  const [limite, setLimite] = useState(monitoramento?.limite !== undefined && monitoramento?.limite !== null ? String(monitoramento.limite) : '')
  const [fonte, setFonte] = useState(monitoramento?.limite_fonte || '')
  const [licencaRef, setLicencaRef] = useState(monitoramento?.licenca_ref || '')
  const [frequencia, setFrequencia] = useState(monitoramento?.frequencia || '')
  const [laudoNumero, setLaudoNumero] = useState(monitoramento?.laudo_numero || '')
  const [laudoUrl, setLaudoUrl] = useState(monitoramento?.laudo_url || '')
  const [responsavel, setResponsavel] = useState(monitoramento?.responsavel || '')
  const [observacao, setObservacao] = useState(monitoramento?.observacao || '')
  const [salvando, setSalvando] = useState(false)

  const salvar = async () => {
    if (!parametro.trim()) { onErro('Informe o parâmetro medido'); return }
    if (valor.trim() === '' || Number.isNaN(Number(valor))) { onErro('Informe o valor medido'); return }
    setSalvando(true)
    try {
      const { data, error } = await supabase.rpc('fn_ehs_ma_monitoramento_salvar', {
        p_dados: {
          id: monitoramento?.id || null, company_id: companyId, unidade, tipo, parametro,
          ponto, data_medicao: dataMedicao || null, valor_medido: Number(valor),
          unidade_medida: um, limite: limite.trim() === '' ? null : Number(limite),
          limite_fonte: fonte || null, licenca_ref: licencaRef, frequencia: frequencia || null,
          laudo_numero: laudoNumero, laudo_url: laudoUrl, responsavel, observacao,
        },
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.erro || 'Falha ao salvar')
      onSaved()
    } catch (e: any) {
      onErro(e?.message || 'Falha ao salvar o monitoramento')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(680px, 96vw)', maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 400, margin: '0 0 16px' }}>{monitoramento ? 'Editar monitoramento' : 'Novo monitoramento'}</h2>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Meio monitorado" ajuda="ehs.meio_ambiente.monitoramento.tipo" flex>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={inputStyle}>
              {Object.entries(TIPO_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
          <Campo rotulo="Parâmetro" ajuda="ehs.meio_ambiente.monitoramento.parametro" flex>
            <input value={parametro} onChange={(e) => setParametro(e.target.value)} placeholder="Ex: DBO, pH, NOx, ruído" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Unidade" ajuda="ehs.meio_ambiente.monitoramento.unidade" flex>
            <input value={unidade} onChange={(e) => setUnidade(e.target.value)} placeholder="Unidade/planta" style={inputStyle} />
          </Campo>
          <Campo rotulo="Ponto de medição" ajuda="ehs.meio_ambiente.monitoramento.ponto" flex>
            <input value={ponto} onChange={(e) => setPonto(e.target.value)} placeholder="Ex: Saída da ETE; divisa norte" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Data da medição" ajuda="ehs.meio_ambiente.monitoramento.data_medicao" flex>
            <input type="date" value={dataMedicao} onChange={(e) => setDataMedicao(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Valor medido" ajuda="ehs.meio_ambiente.monitoramento.valor_medido" flex>
            <input type="number" step="any" value={valor} onChange={(e) => setValor(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Unidade de medida" ajuda="ehs.meio_ambiente.monitoramento.unidade_medida" flex>
            <input value={um} onChange={(e) => setUm(e.target.value)} placeholder="Ex: mg/L, dB(A), µg/m³" style={inputStyle} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Limite (teto)" ajuda="ehs.meio_ambiente.monitoramento.limite" flex>
            <input type="number" step="any" value={limite} onChange={(e) => setLimite(e.target.value)} placeholder="Limite máximo permitido" style={inputStyle} />
          </Campo>
          <Campo rotulo="Origem do limite" ajuda="ehs.meio_ambiente.monitoramento.limite_fonte" flex>
            <select value={fonte} onChange={(e) => setFonte(e.target.value)} style={inputStyle}>
              <option value="">— selecione —</option>
              {Object.entries(FONTE_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Licença/condicionante" ajuda="ehs.meio_ambiente.monitoramento.licenca_ref" flex>
            <input value={licencaRef} onChange={(e) => setLicencaRef(e.target.value)} placeholder="Ex: LO 123/2025, cond. 4.2" style={inputStyle} />
          </Campo>
          <Campo rotulo="Frequência" ajuda="ehs.meio_ambiente.monitoramento.frequencia" flex>
            <select value={frequencia} onChange={(e) => setFrequencia(e.target.value)} style={inputStyle}>
              <option value="">— selecione —</option>
              {Object.entries(FREQ_LABEL).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Campo rotulo="Laudo (número)" ajuda="ehs.meio_ambiente.monitoramento.laudo_numero" flex>
            <input value={laudoNumero} onChange={(e) => setLaudoNumero(e.target.value)} placeholder="Nº do laudo/relatório de ensaio" style={inputStyle} />
          </Campo>
          <Campo rotulo="Laudo (anexo)" ajuda="ehs.meio_ambiente.monitoramento.laudo_url" flex>
            <input value={laudoUrl} onChange={(e) => setLaudoUrl(e.target.value)} placeholder="Link do PDF do laudo" style={inputStyle} />
          </Campo>
        </div>
        <Campo rotulo="Responsável/laboratório" ajuda="ehs.meio_ambiente.monitoramento.responsavel">
          <input value={responsavel} onChange={(e) => setResponsavel(e.target.value)} placeholder="Laboratório ou responsável técnico" style={inputStyle} />
        </Campo>
        <Campo rotulo="Observação" ajuda="ehs.meio_ambiente.monitoramento.observacao">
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

function ExcluirModal({ monitoramento, onClose, onConfirmar }: { monitoramento: Monitoramento; onClose: () => void; onConfirmar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState('')
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(460px, 94vw)' }}>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: '0 0 8px' }}>Remover monitoramento</h2>
        <p style={{ fontSize: 13, color: C.muted, margin: '0 0 12px' }}>{monitoramento.parametro}{monitoramento.data_medicao ? ` · ${fmtData(monitoramento.data_medicao)}` : ''}. O registro é removido com motivo e fica no histórico.</p>
        <div data-ajuda="ehs.meio_ambiente.monitoramento.excluir">
          <label style={labelStyle}>Motivo<AjudaCampo chave="ehs.meio_ambiente.monitoramento.excluir" rota={ROTA_AJUDA} /></label>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Ex: lançado em duplicidade" style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }} />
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
