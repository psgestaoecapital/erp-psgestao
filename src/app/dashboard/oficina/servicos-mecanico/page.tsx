'use client'
// OFICINA · SERVIÇOS POR MECÂNICO (#ajuste5, pedido Jordana) — relatório gerencial, só leitura.
// Para cada mecânico que atuou na OS (erp_os_mecanico ativo), o total de SERVIÇOS (itens aprovados, preço×qtd)
// RATEADO igualmente entre os mecânicos de cada OS. Peças NÃO entram. Recorte por DATA DE ENTREGA. Mostra a situação
// do financeiro de cada OS. Fonte única: fn_oficina_servicos_por_mecanico (SECURITY DEFINER, guarda de empresa).
import React, { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Wrench } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/oficina/servicos-mecanico'
const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'; const ESP60 = 'rgba(61,35,20,0.55)'; const OK = '#166534'
const brl = (n: number | null | undefined) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0)
const dataBR = (s: string | null) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR') : '—')

type OSrat = { numero: string | null; data_entrega: string | null; servico_total_os: number; rateio: number; financeiro: 'gerado' | 'por_fora' | 'pendente' }
type MecRow = { mecanico: string; qtd_os: number; total_servicos: number; os: OSrat[] }
type Resp = { ok?: boolean; erro?: string; mecanicos?: MecRow[]; total_rateado?: number; total_servicos_os?: number }

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => { if (typeof window === 'undefined') return null; const v = localStorage.getItem('ps_empresa_sel'); if (!v || v === 'consolidado' || v.startsWith('group_')) return null; return v }
    setId(read()); const t = setInterval(() => { const v = read(); setId((p) => (p === v ? p : v)) }, 800); return () => clearInterval(t)
  }, [])
  return id
}
function isoHoje() { return new Date().toISOString().slice(0, 10) }
function isoInicioMes() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10) }

const FIN: Record<string, { txt: string; cor: string; bg: string }> = {
  gerado:   { txt: 'Financeiro gerado', cor: '#047857', bg: '#ECFDF5' },
  por_fora: { txt: 'Financeiro por fora', cor: '#1D4ED8', bg: '#EFF6FF' },
  pendente: { txt: 'Financeiro pendente', cor: '#92400E', bg: '#FFF8E1' },
}

export default function ServicosPorMecanicoPage() {
  const router = useRouter()
  const companyId = useCompanyId()
  const [ini, setIni] = useState(isoInicioMes())
  const [fim, setFim] = useState(isoHoje())
  const [dados, setDados] = useState<Resp | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aberto, setAberto] = useState<string | null>(null)

  const calcular = useCallback(async () => {
    if (!companyId) { setDados(null); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_oficina_servicos_por_mecanico', { p_company_id: companyId, p_de: ini, p_ate: fim })
    setCarregando(false)
    if (error) { setErro(error.message); return }
    const r = data as Resp | null
    if (r?.ok === false) { setErro(r.erro ?? 'Não foi possível gerar o relatório.'); return }
    setDados(r)
  }, [companyId, ini, fim])

  useEffect(() => { void calcular() }, [companyId]) // eslint-disable-line react-hooks/exhaustive-deps

  const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: ESP60, fontWeight: 600, marginBottom: 4 }
  const inp: CSSProperties = { minHeight: 42, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 14, color: ESP, background: '#fff' }
  const mecs = dados?.mecanicos ?? []
  const diff = Math.abs(Number(dados?.total_rateado ?? 0) - Number(dados?.total_servicos_os ?? 0))

  return (
    <div style={{ minHeight: '100dvh', background: BG, padding: 16, maxWidth: 820, margin: '0 auto' }}>
      <button onClick={() => router.push('/dashboard/oficina')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: ESP60, cursor: 'pointer', fontSize: 13, marginBottom: 8 }}>
        <ChevronLeft size={16} /> Oficina
      </button>
      <h1 style={{ fontSize: 20, fontWeight: 800, color: ESP, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Wrench size={20} /> Serviços por mecânico
      </h1>
      <p style={{ fontSize: 12.5, color: ESP60, margin: '0 0 16px' }}>
        O total de serviços das OS entregues no período, rateado igualmente entre os mecânicos que atuaram em cada OS. Peças não entram.
      </p>

      {!companyId ? (
        <div style={{ textAlign: 'center', padding: 40, color: ESP60, fontSize: 13, background: '#fff', borderRadius: 10, border: `1px solid ${LINE}` }}>
          Selecione uma empresa específica no menu superior.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12 }}>
            <label style={{ display: 'block' }}>
              <span style={lbl}>De (entrega)<AjudaCampo chave="oficina.rel.servicos_mecanico.periodo" /></span>
              <input type="date" value={ini} onChange={(e) => setIni(e.target.value)} data-testid="rel-mec-de" style={inp} />
            </label>
            <label style={{ display: 'block' }}>
              <span style={lbl}>Até (entrega)<AjudaCampo chave="oficina.rel.servicos_mecanico.periodo" /></span>
              <input type="date" value={fim} onChange={(e) => setFim(e.target.value)} data-testid="rel-mec-ate" style={inp} />
            </label>
            <button onClick={() => void calcular()} disabled={carregando} data-testid="rel-mec-gerar"
              style={{ minHeight: 42, padding: '0 18px', borderRadius: 8, background: carregando ? LINE : GOLD, color: carregando ? ESP60 : '#fff', border: 'none', fontWeight: 700, cursor: carregando ? 'wait' : 'pointer' }}>
              {carregando ? 'Gerando…' : 'Gerar'}
            </button>
          </div>

          {erro && <div role="alert" style={{ fontSize: 13, color: '#B91C1C', background: '#FEE2E2', borderRadius: 8, padding: 10, marginBottom: 12 }}>{erro}</div>}

          {dados && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: ESP60, marginBottom: 10, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>Total rateado: <b style={{ color: ESP, marginLeft: 4 }}>{brl(dados.total_rateado)}</b><AjudaCampo chave="oficina.rel.servicos_mecanico.rateio" /></span>
              <span>· Total de serviços das OS: <b style={{ color: ESP }}>{brl(dados.total_servicos_os)}</b></span>
              <span style={{ color: diff < 0.01 ? OK : '#92400E' }}>{diff < 0.01 ? '✓ fecha' : `⚠ diferença de ${brl(diff)} (arredondamento do rateio)`}</span>
            </div>
          )}

          {dados && mecs.length === 0 && !carregando && (
            <div style={{ textAlign: 'center', padding: 40, color: ESP60, fontSize: 13, background: '#fff', borderRadius: 10, border: `1px solid ${LINE}` }}>
              Nenhuma OS entregue com mecânico indicado neste período. Indique o mecânico na ficha da OS.
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {mecs.map((m) => (
              <div key={m.mecanico} data-testid="rel-mec-card" style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12 }}>
                <button onClick={() => setAberto(aberto === m.mecanico ? null : m.mecanico)}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', padding: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: ESP }}>🔧 {m.mecanico}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 11, color: ESP60 }}>{m.qtd_os} {m.qtd_os === 1 ? 'OS' : 'OS'}</span>
                    <span style={{ fontSize: 15, fontWeight: 800, color: OK }}>{brl(m.total_servicos)}</span>
                  </span>
                </button>
                {aberto === m.mecanico && (
                  <div style={{ marginTop: 10, borderTop: `1px solid ${LINE}`, paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {m.os.map((o, i) => {
                      const f = FIN[o.financeiro] ?? FIN.pendente
                      return (
                        <div key={(o.numero ?? '') + i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5, flexWrap: 'wrap' }}>
                          <span style={{ color: ESP, fontWeight: 600 }}>OS {o.numero ?? '—'} <span style={{ color: ESP60, fontWeight: 400 }}>· {dataBR(o.data_entrega)}</span></span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: f.cor, background: f.bg, borderRadius: 999, padding: '2px 8px' }}>{f.txt}</span>
                            <span style={{ color: ESP60 }}>serviço {brl(o.servico_total_os)}</span>
                            <b style={{ color: ESP }}>rateio {brl(o.rateio)}</b>
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
