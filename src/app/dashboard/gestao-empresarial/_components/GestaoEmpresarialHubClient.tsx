'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Building2, Rocket, ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PSGC_COLORS, PSGC_RADIUS } from '@/lib/psgc-tokens'
import PSGCMetric from '@/components/psgc/PSGCMetric'
import { GestaoEmpresarialHubSkeleton } from './GestaoEmpresarialHubSkeleton'
import { ModuleCard, type ModuloHub } from './ModuleCard'
import { FluxoCaixaWidget } from './FluxoCaixaWidget'

// Rota das chaves de ajuda (RD-95) deste hub — fixa, pois o componente também
// renderiza como fallback de outras seleções (o pathname pode não ser a rota da chave).
const ROTA_AJUDA = '/dashboard/gestao-empresarial'

interface HubData {
  empty_state: boolean
  mensagem?: string
  empresa_id?: string
  empresa_nome?: string
  area_titulo?: string
  area_descricao?: string
  kpis?: {
    total_modulos: number
    modulos_prontos: number
    modulos_em_construcao: number
    modulos_previstos: number
    pct_evolucao_media: number
    registros_fluxo: number
    registros_dre: number
    registros_financiamentos: number
    registros_pagar: number
    registros_receber: number
  }
  cards_modulos?: ModuloHub[]
  plano_nome?: string
  plano_valor_mensal?: number
  status_comercial?: string
}

// O RPC fn_gestao_empresarial_hub_kpis opera por empresa única (p_company_id
// uuid). Consolidado/grupo → null → o próprio RPC devolve o empty_state.
export default function GestaoEmpresarialHubClient() {
  const { companyIds, selInfo } = useCompanyIds()
  const [data, setData] = useState<HubData | null>(null)
  const [loading, setLoading] = useState(true)

  const empresaUnica =
    selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null

  // useCompanyIds recria o array a cada render — estabiliza pelo CSV ordenado.
  const companyIdsKey = useMemo(
    () => [...(companyIds ?? [])].sort().join(','),
    [companyIds],
  )

  useEffect(() => {
    let ignore = false
    ;(async () => {
      setLoading(true)
      const { data: result, error } = await supabase.rpc(
        'fn_gestao_empresarial_hub_kpis',
        { p_company_id: empresaUnica },
      )
      if (ignore) return
      if (error) {
        console.error('[GestaoEmpresarial] erro RPC:', error.message)
        setData(null)
      } else {
        setData(result as HubData)
      }
      setLoading(false)
    })()
    return () => {
      ignore = true
    }
    // companyIdsKey cobre a mudança de seleção; empresaUnica é derivado dela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyIdsKey])

  if (loading) return <GestaoEmpresarialHubSkeleton />
  if (!data) return null

  if (data.empty_state) {
    return (
      <div style={{ backgroundColor: PSGC_COLORS.offWhite, minHeight: '100vh' }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '60vh',
            padding: '24px',
            textAlign: 'center',
          }}
        >
          <Building2 size={64} color={PSGC_COLORS.dourado} style={{ opacity: 0.4, marginBottom: 16 }} />
          {/* RD-95: título principal (h1) também no empty-state — a tela não pode ficar sem h1 (gap do auditor). */}
          <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, fontWeight: 400, color: PSGC_COLORS.espresso, margin: '0 0 8px' }}>
            Gestão Empresarial Pró
          </h1>
          <p style={{ color: PSGC_COLORS.espressoLight, maxWidth: 420, margin: '0 0 20px', fontSize: 14 }}>
            {data.mensagem || 'Selecione uma empresa para acessar a Gestão Empresarial.'}
          </p>
          <NudgeImplantacao />
        </div>
      </div>
    )
  }

  // Empresa nova/vazia: tem empresa única, mas ainda sem nenhum registro financeiro → nudge de onboarding
  // (não-bloqueante; o dashboard segue aberto — não regride o fix do router).
  const k = data.kpis
  const semDados = !!k && (k.registros_fluxo + k.registros_dre + k.registros_financiamentos + k.registros_pagar + k.registros_receber) === 0

  return (
    <div style={{ backgroundColor: PSGC_COLORS.offWhite, minHeight: '100vh', color: PSGC_COLORS.espresso }}>
      <div style={{ maxWidth: 1280, margin: '0 auto', padding: '32px 24px' }}>
        {semDados && (<div style={{ marginBottom: 24 }}><NudgeImplantacao /></div>)}
        {/* Cabeçalho */}
        <header style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 32 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', color: PSGC_COLORS.dourado, margin: 0 }}>
              Gestão Empresarial
            </p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>
              {data.area_titulo}
            </h1>
            <p style={{ margin: 0, fontSize: 14, color: PSGC_COLORS.espressoLight, maxWidth: 640 }}>
              {data.area_descricao}
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: PSGC_COLORS.espressoLight }}>
              Plano comercial · V1.5
            </div>
            <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, color: PSGC_COLORS.espresso }}>
              {data.plano_nome}
            </div>
            <div style={{ fontSize: 13, color: PSGC_COLORS.espressoLight }}>
              R$ {data.plano_valor_mensal?.toFixed(2)}/mês ·{' '}
              <span style={{ textTransform: 'uppercase', color: PSGC_COLORS.dourado, fontWeight: 600 }}>
                {data.status_comercial}
              </span>
            </div>
          </div>
        </header>

        {/* KPIs sumários */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 40 }}>
          {/* RD-106: sem emoji como ícone — indicadores do kit não usam emoji (medição Eng. Chefe 29/11). */}
          <PSGCMetric label="Módulos totais" valor={data.kpis?.total_modulos ?? 0} ajuda="ge.hub.modulos_totais" ajudaRota={ROTA_AJUDA} />
          <PSGCMetric label="Em construção" valor={data.kpis?.modulos_em_construcao ?? 0} cor={PSGC_COLORS.dourado} destaque ajuda="ge.hub.modulos_em_construcao" ajudaRota={ROTA_AJUDA} />
          <PSGCMetric label="Previstos" valor={data.kpis?.modulos_previstos ?? 0} ajuda="ge.hub.modulos_previstos" ajudaRota={ROTA_AJUDA} />
          <PSGCMetric label="Evolução média" valor={`${data.kpis?.pct_evolucao_media ?? 0}%`} ajuda="ge.hub.evolucao_media" ajudaRota={ROTA_AJUDA} />
        </section>

        {/* Widget Fluxo de Caixa — projeção 30 dias */}
        {data.empresa_id && (
          <section style={{ marginBottom: 40 }}>
            <FluxoCaixaWidget companyId={data.empresa_id} />
          </section>
        )}

        {/* Cards de módulos */}
        <h2 style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: PSGC_COLORS.espressoLight, margin: '0 0 12px' }}>
          Módulos da área
        </h2>
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
          {data.cards_modulos?.map((mod) => (
            <ModuleCard key={mod.id} modulo={mod} />
          ))}
        </section>

        {/* Rodapé — base operacional */}
        <div style={{ marginTop: 48, paddingTop: 24, borderTop: `1px solid ${PSGC_COLORS.offWhiteDarker}` }}>
          <h2 style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: PSGC_COLORS.espressoLight, margin: '0 0 16px' }}>
            Base operacional ({data.empresa_nome})
          </h2>
          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
            <PSGCMetric label="Fluxo realizado" valor={(data.kpis?.registros_fluxo ?? 0).toLocaleString('pt-BR')} pequeno ajuda="ge.hub.fluxo_realizado" ajudaRota={ROTA_AJUDA} />
            <PSGCMetric label="DRE divisional" valor={(data.kpis?.registros_dre ?? 0).toLocaleString('pt-BR')} pequeno ajuda="ge.hub.dre_divisional" ajudaRota={ROTA_AJUDA} />
            <PSGCMetric label="Financiamentos" valor={(data.kpis?.registros_financiamentos ?? 0).toLocaleString('pt-BR')} pequeno ajuda="ge.hub.financiamentos" ajudaRota={ROTA_AJUDA} />
            <PSGCMetric label="Contas a pagar" valor={(data.kpis?.registros_pagar ?? 0).toLocaleString('pt-BR')} pequeno ajuda="ge.hub.contas_pagar" ajudaRota={ROTA_AJUDA} />
            <PSGCMetric label="Contas a receber" valor={(data.kpis?.registros_receber ?? 0).toLocaleString('pt-BR')} pequeno ajuda="ge.hub.contas_receber" ajudaRota={ROTA_AJUDA} />
          </section>
        </div>
      </div>
    </div>
  )
}

// Nudge "Comece por aqui" (FILA VIVA GE item 1) — atalho não-bloqueante ao Guia de Implantação
// para empresa nova/vazia. Aparece no empty-state e quando a empresa única ainda não tem registros.
function NudgeImplantacao() {
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', justifyContent: 'center',
        maxWidth: 560, margin: '0 auto', padding: '16px 20px', textAlign: 'left',
        background: '#FFFFFF', border: `1px solid ${PSGC_COLORS.offWhiteDarker}`,
        borderRadius: 12, boxShadow: '0 1px 3px rgba(61,35,20,0.06)',
      }}
    >
      <div style={{ flexShrink: 0, width: 40, height: 40, borderRadius: 10, background: `${PSGC_COLORS.dourado}1A`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Rocket size={20} color={PSGC_COLORS.dourado} />
      </div>
      <div style={{ flex: '1 1 220px', minWidth: 200 }}>
        <p style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700, color: PSGC_COLORS.espresso }}>
          Comece por aqui
          <AjudaCampo chave="ge.onboarding.nudge" rota={ROTA_AJUDA} />
        </p>
        <p style={{ margin: 0, fontSize: 13, color: PSGC_COLORS.espressoLight }}>
          5 passos rápidos para a empresa começar: contas, lançamentos, contratos, plano de contas e DRE.
        </p>
      </div>
      <Link
        href="/dashboard/gestao-empresarial/implantacao"
        style={{
          flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none',
          padding: '10px 16px', borderRadius: 8, background: PSGC_COLORS.espresso, color: '#fff', fontSize: 13, fontWeight: 600,
        }}
      >
        Abrir o Guia <ArrowRight size={15} />
      </Link>
    </div>
  )
}
