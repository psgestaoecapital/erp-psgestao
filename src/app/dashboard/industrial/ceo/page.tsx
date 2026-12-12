'use client'
import React, { useState, useEffect, useCallback } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { useEmpresaSelecionada } from '@/hooks/useEmpresaSelecionada'

const ROTA_CEO = '/dashboard/industrial/ceo'

interface KpiDiario {
  data: string
  cabecas_dia: number
  toneladas_dia: number
  rendimento_pct: number
  oee_pct: number
  custo_kg_total: number
  condenacao_pct: number
  ph_medio: number | null
  receita_dia: number
  ebitda_dia: number
  margem_pct: number
  custo_condenacao: number
}

interface Alerta { id: string; titulo: string; urgencia: string; descricao: string }

export default function IndustrialCEOPage() {
  const [unidades, setUnidades] = useState<any[]>([])
  const [unidadeId, setUnidadeId] = useState<string>('')
  const [periodo, setPeriodo] = useState<'today'|'week'|'month'>('today')
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const { companyId } = useEmpresaSelecionada()

  const brl = (v: number) => 'R$ '+(v||0).toLocaleString('pt-BR',{maximumFractionDigits:0})
  const brl2 = (v: number) => 'R$ '+(v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})
  const pct = (v: number, d=1) => (v||0).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d})+'%'
  const num = (v: number, d=0) => (v||0).toLocaleString('pt-BR',{maximumFractionDigits:d})
  const dec = (v: number, d=2) => (v||0).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d})

  useEffect(() => {
    if (!companyId) return
    // Busca unidades da empresa SELECIONADA (useEmpresaSelecionada), não da URL — a URL vinha vazia
    // e a API respondia 400, deixando o painel sem unidade e com todos os KPIs zerados.
    fetch('/api/industrial/unidades?company_id='+encodeURIComponent(companyId))
      .then(r=>r.json()).then(d=>{ if(d.unidades?.length) { setUnidades(d.unidades); setUnidadeId(d.unidades[0].id) } else { setUnidades([]); setUnidadeId('') } })
      .catch(()=>{})
  }, [companyId])

  const carregar = useCallback(async () => {
    if (!unidadeId) return
    setLoading(true)
    try {
      const r = await fetch(`/api/industrial/bovinos/kpis?unidade_id=${unidadeId}&periodo=${periodo}`)
      const d = await r.json()
      setData(d)
    } finally { setLoading(false) }
  }, [unidadeId, periodo])

  useEffect(() => { if (unidadeId) carregar() }, [unidadeId, periodo, carregar])

  const agg = data?.agregados || {}
  const ultimo = data?.ultimo_dia as KpiDiario | null
  const alertas = (data?.alertas || []) as Alerta[]
  const criticos = alertas.filter(a => a.urgencia === 'critico' || a.urgencia === 'alto')

  return (
    <div className='p-6 mx-auto space-y-6' style={{ maxWidth: 'var(--ps-pagina-max, 1440px)' }}>
      {/* Header */}
      <div className='flex items-center justify-between flex-wrap gap-3'>
        <div>
          <h1 className='text-2xl font-bold'>Painel CEO — Bovinos</h1>
          <p className='text-sm text-muted-foreground mt-0.5'>
            Visão N5 · Presidente · Dados em tempo real
          </p>
        </div>
        <div className='flex gap-2 flex-wrap items-center'>
          {unidades.length > 1 && (
            <label className='inline-flex items-center gap-1'>
              <select value={unidadeId} onChange={e=>setUnidadeId(e.target.value)}
                className='border rounded px-3 py-1.5 text-sm bg-background'>
                {unidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
              <AjudaCampo chave='industria.ceo.unidade' rota={ROTA_CEO} />
            </label>
          )}
          <span className='inline-flex items-center gap-1'>
            {(['today','week','month'] as const).map(p => (
              <button key={p} onClick={()=>setPeriodo(p)}
                className={'px-3 py-1.5 text-sm rounded border '+
                  (periodo===p?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-muted')}>
                {p==='today'?'Hoje':p==='week'?'7 dias':'Mês'}
              </button>
            ))}
            <AjudaCampo chave='industria.ceo.periodo' rota={ROTA_CEO} />
          </span>
          <span className='inline-flex items-center gap-1'>
            <button onClick={carregar} disabled={loading} aria-label='Atualizar'
              className='px-3 py-1.5 text-sm border rounded hover:bg-muted disabled:opacity-50 inline-flex items-center'>
              <RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : ''} />
            </button>
            <AjudaCampo chave='industria.ceo.atualizar' rota={ROTA_CEO} />
          </span>
        </div>
      </div>

      {/* Alertas críticos */}
      {criticos.length > 0 && (
        <div className='bg-red-50 border border-red-200 rounded-xl p-4'>
          <p className='font-semibold text-red-800 mb-2 flex items-center gap-1.5'><AlertTriangle size={16} aria-hidden /> {criticos.length} alerta(s) crítico(s)<AjudaCampo chave='industria.ceo.alertas' rota={ROTA_CEO} /></p>
          <div className='space-y-1'>
            {criticos.map(a => (
              <p key={a.id} className='text-sm text-red-700'>• {a.titulo}</p>
            ))}
          </div>
        </div>
      )}

      {/* KPIs principais — grid */}
      {loading && <div className='text-sm text-muted-foreground text-center py-8'>Carregando KPIs...</div>}

      {!loading && (
        <>
        {/* Produção */}
        <div>
          <p className='text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3'>Produção</p>
          <div className='grid grid-cols-2 md:grid-cols-4 gap-3'>
            {[
              { l:'Cabeças',      v:num(agg.cabecas_total),    s:'cab período', c:'text-foreground', ch:'industria.ceo.cabecas' },
              { l:'Toneladas',    v:num(agg.toneladas_total,1),s:'ton período', c:'text-foreground', ch:'industria.ceo.toneladas' },
              { l:'Rendimento',   v:pct(ultimo?.rendimento_pct||0), s:'% carcaça/vivo', c:'text-blue-600', ch:'industria.ceo.rendimento' },
              { l:'OEE',          v:pct(ultimo?.oee_pct||0),   s:'eficiência linha', c:((ultimo?.oee_pct||0)>80?'text-green-600':'text-amber-600'), ch:'industria.ceo.oee' },
            ].map((k,i)=>(
              <div key={i} className='bg-card border rounded-xl p-4'>
                <p className={'text-2xl font-bold '+k.c}>{k.v}</p>
                <p className='text-sm font-medium mt-1 inline-flex items-center'>{k.l}<AjudaCampo chave={k.ch} rota={ROTA_CEO} /></p>
                <p className='text-xs text-muted-foreground'>{k.s}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Custo */}
        <div>
          <p className='text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3'>Custo</p>
          <div className='grid grid-cols-2 md:grid-cols-4 gap-3'>
            {[
              { l:'Custo/kg total',  v:brl2(ultimo?.custo_kg_total||0), s:'último dia', c:'text-foreground', ch:'industria.ceo.custo_kg' },
              { l:'Receita/kg',      v:brl2((Number(agg.toneladas_total)||0)>0 ? (Number(agg.receita_total||0)/(Number(agg.toneladas_total)*1000)) : 0), s:'receita ÷ kg período', c:'text-foreground', ch:'industria.ceo.receita_kg' },
              { l:'Custo Condenação',v:brl(agg.custo_condenacao_total||0), s:'período', c:'text-red-600', ch:'industria.ceo.custo_condenacao' },
              { l:'EBITDA',          v:brl(agg.ebitda_total),  s:pct(Number(agg.margem_media_pct||0))+' margem', c:(agg.ebitda_total>=0?'text-green-600':'text-red-600'), ch:'industria.ceo.ebitda' },
            ].map((k,i)=>(
              <div key={i} className='bg-card border rounded-xl p-4'>
                <p className={'text-2xl font-bold '+k.c}>{k.v}</p>
                <p className='text-sm font-medium mt-1 inline-flex items-center'>{k.l}<AjudaCampo chave={k.ch} rota={ROTA_CEO} /></p>
                <p className='text-xs text-muted-foreground'>{k.s}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Qualidade */}
        <div>
          <p className='text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3'>Qualidade SIF</p>
          <div className='grid grid-cols-2 md:grid-cols-3 gap-3'>
            {[
              { l:'Condenação SIF',  v:pct(ultimo?.condenacao_pct||0,2), s:'últimas 24h', c:((ultimo?.condenacao_pct||0)<2?'text-green-600':'text-red-600'), ch:'industria.ceo.condenacao' },
              { l:'pH Médio',        v:ultimo?.ph_medio!=null ? dec(ultimo.ph_medio) : '—', s:'ideal: 5,5–6,2', c:((ultimo?.ph_medio||0)>=5.5&&(ultimo?.ph_medio||0)<=6.2?'text-green-600':'text-amber-600'), ch:'industria.ceo.ph' },
              { l:'Receita total',   v:brl(agg.receita_total), s:'período', c:'text-foreground', ch:'industria.ceo.receita' },
            ].map((k,i)=>(
              <div key={i} className='bg-card border rounded-xl p-4'>
                <p className={'text-2xl font-bold '+k.c}>{k.v}</p>
                <p className='text-sm font-medium mt-1 inline-flex items-center'>{k.l}<AjudaCampo chave={k.ch} rota={ROTA_CEO} /></p>
                <p className='text-xs text-muted-foreground'>{k.s}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Histórico */}
        {data?.historico?.length > 1 && (
          <div className='bg-card border rounded-xl p-4'>
            <p className='font-semibold mb-3 inline-flex items-center'>Histórico do Período<AjudaCampo chave='industria.ceo.historico' rota={ROTA_CEO} /></p>
            <div className='overflow-x-auto'>
              <table className='w-full text-sm'>
                <thead>
                  <tr className='text-xs text-muted-foreground border-b'>
                    <th className='text-left py-2 pr-4'>Data</th>
                    <th className='text-right py-2 px-2'>Cabeças</th>
                    <th className='text-right py-2 px-2'>Rend.</th>
                    <th className='text-right py-2 px-2'>OEE</th>
                    <th className='text-right py-2 px-2'>Custo/kg</th>
                    <th className='text-right py-2 px-2'>Cond. SIF</th>
                    <th className='text-right py-2 px-2'>EBITDA</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.historico as KpiDiario[]).map((k,i) => (
                    <tr key={i} className='border-b hover:bg-muted/30'>
                      <td className='py-2 pr-4 text-muted-foreground'>{k.data}</td>
                      <td className='py-2 px-2 text-right'>{num(k.cabecas_dia)}</td>
                      <td className='py-2 px-2 text-right'>{pct(k.rendimento_pct)}</td>
                      <td className={'py-2 px-2 text-right '+(k.oee_pct>80?'text-green-600':'text-amber-600')}>{pct(k.oee_pct)}</td>
                      <td className='py-2 px-2 text-right font-mono'>{brl2(k.custo_kg_total||0)}</td>
                      <td className={'py-2 px-2 text-right '+(k.condenacao_pct<2?'text-green-600':'text-red-600')}>{pct(k.condenacao_pct,2)}</td>
                      <td className={'py-2 px-2 text-right '+(k.ebitda_dia>=0?'text-green-600':'text-red-600')}>{brl(k.ebitda_dia)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        </>
      )}

      {/* Botão apontamento */}
      <div className='flex gap-3 pt-2'>
        <a href='/dashboard/industrial/apontamento'
           className='text-sm border rounded-lg px-4 py-2 hover:bg-muted'>
          + Registrar Turno
        </a>
        <a href='/dashboard/industrial/lote-animal'
           className='text-sm border rounded-lg px-4 py-2 hover:bg-muted'>
          + Lote de Animais
        </a>
      </div>
    </div>
  )
}
