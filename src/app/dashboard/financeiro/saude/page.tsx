'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

interface SaudeData {
  score: number
  classificacao: string
  cor_semaforo: 'verde' | 'amarelo' | 'vermelho'
  meses_caixa: number
  saldo_total: number
  inadimplencia_pct: number
  inadimplencia_qtd: number
  inadimplencia_valor: number
  concentracao_pct: number
  top_cliente_nome: string | null
  frases: string[]
  sem_plano?: boolean
}

interface AlertaIA {
  icone?: string
  titulo: string
  mensagem: string
  acao_sugerida?: string
  severidade?: string
}

interface AlertasResposta {
  saldo_atual: number | null
  despesa_mensal_media: number | null
  meses_caixa: number | null
  inadimplencia_pct: number | null
  concentracao_top_cliente: number | null
  total_alertas: number
  alertas: AlertaIA[]
}

const COR = {
  verde: { fg: '#3B6D11', bg: '#EAF3DE' },
  amarelo: { fg: '#BA7517', bg: '#FAEEDA' },
  vermelho: { fg: '#A32D2D', bg: '#FCEBEB' },
}

function fmt(n: number | undefined | null): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function SaudeFinanceiraPage() {
  const router = useRouter()
  const { companyIds, selInfo } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null

  const [data, setData] = useState<SaudeData | null>(null)
  const [alertasIA, setAlertasIA] = useState<AlertasResposta | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let ignore = false
    if (!empresaUnica) { setLoading(false); return }
    ;(async () => {
      setLoading(true)
      const [{ data: result }, { data: alertasRet }] = await Promise.all([
        supabase.rpc('fn_ge_saude_financeira', { p_company_id: empresaUnica }),
        supabase.rpc('fn_saude_alertas_proativos', { p_company_id: empresaUnica }),
      ])
      if (!ignore) {
        setData(result as SaudeData)
        setAlertasIA(alertasRet as AlertasResposta)
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [empresaUnica])

  if (!empresaUnica) {
    return <div style={{ padding: 40, textAlign: 'center', background: '#FAF7F2', minHeight: '100vh', color: 'var(--ps-estrutura,#3D2314)' }}>
      Selecione uma empresa para ver a saúde financeira.
    </div>
  }
  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center', background: '#FAF7F2', minHeight: '100vh', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)' }}>Carregando…</div>
  }
  if (!data || data.sem_plano) {
    return (
      <div style={{ padding: 40, background: '#FAF7F2', minHeight: '100vh', color: 'var(--ps-estrutura,#3D2314)' }}>
        <div style={{ maxWidth: 460, margin: '8vh auto 0', textAlign: 'center', background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 10%, transparent)', borderRadius: 16, padding: '32px 28px' }}>
          <div style={{ fontSize: 40, marginBottom: 8 }}>📊</div>
          <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 24, fontWeight: 400, margin: '0 0 8px' }}>
            Saúde Financeira
          </h1>
          <p style={{ fontSize: 14, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 75%, transparent)', lineHeight: 1.6, margin: '0 0 24px' }}>
            Este painel acompanha caixa, inadimplência e concentração de clientes em tempo real. Ele faz parte do plano <strong>Gestão Empresarial Pró</strong>, que ainda não está ativo para esta empresa.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button onClick={() => router.push('/dashboard/gestao-empresarial')} style={{ background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '11px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              Ativar Gestão Empresarial Pró
            </button>
            <button onClick={() => router.push('/dashboard/ajuda')} style={{ background: 'transparent', color: 'var(--ps-estrutura,#3D2314)', border: '1px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 20%, transparent)', padding: '11px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              Central de Ajuda
            </button>
          </div>
        </div>
      </div>
    )
  }

  const tone = COR[data.cor_semaforo] ?? COR.amarelo

  return (
    <div style={{ background: '#FAF7F2', minHeight: '100vh', padding: '32px 24px' }}>
      <div style={{ maxWidth: 880, margin: '0 auto' }}>
        <button onClick={() => router.push('/dashboard/gestao-empresarial')} style={{ background: 'transparent', border: 'none', color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', fontSize: 12, cursor: 'pointer', marginBottom: 16, padding: 0 }}>
          ← Painel Gestão Empresarial
        </button>
        <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 28, fontWeight: 400, color: 'var(--ps-estrutura,#3D2314)', margin: '0 0 6px' }}>Saúde Financeira</h1>
        {alertasIA && (
          <div style={{ background: alertasIA.total_alertas > 0 ? '#FAEEDA' : '#EAF3DE', border: `0.5px solid ${alertasIA.total_alertas > 0 ? '#BA7517' : '#3B6D11'}`, borderRadius: 12, padding: '16px 20px', margin: '16px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 18 }}>🤖</span>
              <strong style={{ color: 'var(--ps-estrutura,#3D2314)', fontSize: 14 }}>
                Alertas Proativos IA {alertasIA.total_alertas > 0 ? `(${alertasIA.total_alertas})` : ''}
              </strong>
              <AjudaCampo chave="financeiro.saude.alertas_ia" />
            </div>
            {alertasIA.total_alertas === 0 ? (
              <div style={{ color: '#3B6D11', fontSize: 13 }}>✅ Sistema saudável · Sem alertas no momento</div>
            ) : (
              alertasIA.alertas.map((a, i) => (
                <div key={i} style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 8%, transparent)', borderRadius: 8, padding: '10px 12px' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)' }}>
                    {a.icone ? `${a.icone} ` : ''}{a.titulo}
                  </div>
                  <div style={{ fontSize: 12, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 85%, transparent)', marginTop: 2 }}>{a.mensagem}</div>
                  {a.acao_sugerida && (
                    <div style={{ fontSize: 11, color: '#854F0B', marginTop: 4, fontStyle: 'italic' }}>
                      → {a.acao_sugerida}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
        <p style={{ color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 65%, transparent)', fontSize: 13, marginBottom: 28 }}>Termômetro consolidado e drill-down dos indicadores</p>

        <div style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderRadius: 12, padding: '24px 28px', marginBottom: 24, display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
          <div style={{ width: 112, height: 112, borderRadius: '50%', background: tone.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', flexShrink: 0 }}>
            <div style={{ fontSize: 32, fontWeight: 600, color: tone.fg, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>{data.score}</div>
            <div style={{ fontSize: 10, color: tone.fg, marginTop: 2 }}>/100</div>
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>Classificação geral<AjudaCampo chave="financeiro.saude.classificacao" /></div>
            <div style={{ fontSize: 22, fontWeight: 600, color: tone.fg, marginBottom: 12 }}>{data.classificacao}</div>
            {(data.frases ?? []).filter(Boolean).map((f, i) => (
              <div key={i} style={{ fontSize: 13, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 85%, transparent)', marginBottom: 4 }}>· {f}</div>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 24 }}>
          <Indicador label="Saldo em caixa" valor={`R$ ${fmt(data.saldo_total)}`} cor="#3B6D11" chave="financeiro.saude.saldo_caixa" />
          <Indicador label="Meses de caixa" valor={`${data.meses_caixa.toLocaleString('pt-BR')} m`} cor={data.meses_caixa >= 3 ? '#3B6D11' : '#A32D2D'} chave="financeiro.saude.meses_caixa" />
          <Indicador label="Inadimplência" valor={`${data.inadimplencia_qtd} · R$ ${fmt(data.inadimplencia_valor)}`} cor={data.inadimplencia_qtd > 0 ? '#A32D2D' : '#3B6D11'} sublabel={`${data.inadimplencia_pct}% da carteira`} chave="financeiro.saude.inadimplencia" />
          <Indicador label="Concentração receita" valor={data.top_cliente_nome ? `${data.concentracao_pct}%` : '—'} cor={data.concentracao_pct >= 50 ? '#A32D2D' : data.concentracao_pct >= 30 ? '#BA7517' : '#3B6D11'} sublabel={data.top_cliente_nome ?? 'Registre vendas e recebimentos para medir a dependência de um cliente'} chave="financeiro.saude.concentracao" />
        </div>

        <button onClick={() => router.push('/dashboard/consultor-ia?contexto=saude')} style={{ background: 'var(--ps-destaque,#C8941A)', color: 'var(--ps-estrutura,#3D2314)', border: 'none', padding: '12px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          Falar com Consultor IA
        </button>
      </div>
    </div>
  )
}

function Indicador({ label, valor, cor, sublabel, chave }: { label: string; valor: string; cor: string; sublabel?: string; chave?: string }) {
  return (
    <div style={{ background: '#FFFFFF', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura,#3D2314) 12%, transparent)', borderLeft: `3px solid ${cor}`, borderRadius: 8, padding: '14px 16px' }}>
      <div style={{ fontSize: 10, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>{label}{chave && <AjudaCampo chave={chave} />}</div>
      <div style={{ fontSize: 18, fontWeight: 600, color: cor, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
      {sublabel && <div style={{ fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura,#3D2314) 55%, transparent)', marginTop: 4 }}>{sublabel}</div>}
    </div>
  )
}
