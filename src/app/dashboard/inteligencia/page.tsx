'use client'

// Hub de BI — CONFIG-DRIVEN e ÁREA-AWARE (RD-26/35). Lê o catálogo da área (query ?area=) via a RPC certa
// e renderiza por seção. Card "acende sozinho" quando a fonte tem dado (RD-58). Empresa = seletor global.
//   area=industrial → fn_bi_temas_industrial (não regride — RD-53)
//   area=agro       → fn_bi_temas_agro
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { usePapelUsuario, ehRhIndustrial } from '@/hooks/usePapelUsuario'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import {
  Truck, Milestone, Factory, ClipboardCheck, Trophy, Snowflake, Ruler, Package, PackageCheck,
  ShoppingCart, ShieldCheck, Users, Zap, Wrench, CircleDollarSign, Tag, BarChart3, GitCompareArrows,
  Sparkles, TrendingUp, HeartPulse, Pill, Building2, Banknote, Landmark, ArrowRight, type LucideIcon,
} from 'lucide-react'

// RD-106: cores do design system (tokens --ps-*). Tons intermediários via color-mix sobre os tokens da marca
// (estrutura/destaque) e do semáforo; sem hex cravado.
const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)'
const MUT = 'var(--ps-texto-suave)', VERDE = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))'
const ACCENT_BG = 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))', SURF1 = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'

type Tema = {
  codigo: string; nome: string; subtitulo: string | null; icone: string | null
  secao: string; ordem: number; rota_detalhe: string | null; destaque: string | null
  previsto: boolean; tem_dado: boolean; metrica: string | null; dado_ate?: string | null
}

// Catálogo diz o NOME do ícone (tabler); o hub mapeia p/ ícone do kit (lucide) — RD-106, sem emoji.
const ICONE_DEFAULT: LucideIcon = BarChart3
const ICONE: Record<string, LucideIcon> = {
  // industrial
  truck: Truck, fence: Milestone, meat: Factory, 'clipboard-check': ClipboardCheck, award: Trophy, snowflake: Snowflake,
  cut: Ruler, droplet: BarChart3, package: Package, 'truck-delivery': PackageCheck, 'shopping-cart': ShoppingCart,
  'shield-check': ShieldCheck, users: Users, bolt: Zap, tools: Wrench, coin: CircleDollarSign, cow: Tag,
  'chart-bar': BarChart3, 'arrows-cross': GitCompareArrows,
  // agro
  plant: Sparkles, 'chart-line': TrendingUp, heart: HeartPulse, vaccine: Pill, 'building-warehouse': Building2,
  milk: BarChart3, 'report-money': Banknote, 'building-bank': Landmark, 'trending-up': TrendingUp,
}

// Onde LANÇAR o dado que acende cada tema (critério d do PDCA: card "sem dados" indica o caminho).
// Só rotas operacionais REAIS e verificadas; tema sem origem conhecida cai no texto genérico do card.
const ORIGEM: Record<string, { rota: string; label: string }> = {
  producao:    { rota: '/dashboard/industrial/producao', label: 'Produção (abate)' },
  tipificacao: { rota: '/dashboard/industrial/producao', label: 'Produção (abate)' },
  rendimentos: { rota: '/dashboard/industrial/producao', label: 'Produção (abate)' },
  rh:          { rota: '/dashboard/industrial/ponto',     label: 'Registro de ponto' },
  produtividade: { rota: '/dashboard/produtividade',      label: 'Produtividade' },
}

type AreaCfg = { rpc: string; kicker: string; subtitulo: string; secoes: { key: string; label: string }[]; soRh: boolean }
const AREAS: Record<string, AreaCfg> = {
  industrial: {
    rpc: 'fn_bi_temas_industrial',
    kicker: 'Inteligência (BI) · industrial · bovino',
    subtitulo: 'Inteligência (BI) · industrial · bovino — você vê só o que seu escopo permite.',
    secoes: [
      { key: 'entrada', label: 'Entrada e gado' }, { key: 'abate', label: 'Abate e carcaça' },
      { key: 'frio_desossa', label: 'Frio e desossa' }, { key: 'saida', label: 'Saída e mercado' },
      { key: 'transversais', label: 'Transversais · toda a cadeia' },
    ],
    soRh: true,
  },
  agro: {
    rpc: 'fn_bi_temas_agro',
    kicker: 'Inteligência (BI) · agro · pecuária',
    subtitulo: 'Inteligência (BI) · agro · pecuária — você vê só o que seu escopo permite.',
    secoes: [
      { key: 'rebanho', label: 'Rebanho e campo' }, { key: 'desempenho', label: 'Desempenho' },
      { key: 'nutricao', label: 'Nutrição' }, { key: 'financeiro', label: 'Financeiro' },
      { key: 'cruzamento', label: 'Cruzamento' },
    ],
    soRh: false,
  },
}

export default function InteligenciaHubPage() {
  return (
    <Suspense fallback={<div style={{ background: BG, minHeight: '100vh', padding: 40, textAlign: 'center', color: MUT, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando…</div>}>
      <Hub />
    </Suspense>
  )
}

function Hub() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const area = (searchParams.get('area') ?? 'industrial') === 'agro' ? 'agro' : 'industrial'
  const cfg = AREAS[area]

  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null
  const { papel } = usePapelUsuario()
  const soRh = cfg.soRh && ehRhIndustrial(papel) // RH industrial: só o card de RH (só na área industrial)

  const [temas, setTemas] = useState<Tema[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc(cfg.rpc, { p_company_id: companyId })
    if (error) setErro(erroAmigavel(error, 'Não foi possível carregar os indicadores. Tente de novo.'))
    setTemas((data ?? []) as Tema[])
    setLoading(false)
  }, [companyId, cfg.rpc])

  /* eslint-disable-next-line react-hooks/set-state-in-effect */
  useEffect(() => { void carregar() }, [carregar])

  const visiveis = useMemo(() => soRh ? temas.filter((t) => t.codigo === 'rh') : temas, [temas, soRh])
  const porSecao = useMemo(() => {
    const m: Record<string, Tema[]> = {}
    for (const t of visiveis) (m[t.secao] = m[t.secao] || []).push(t)
    return m
  }, [visiveis])

  if (!companyId) {
    return (
      <div style={{ fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif', background: BG, minHeight: '100vh', padding: '48px 20px', display: 'flex', justifyContent: 'center' }}>
        <div style={{ maxWidth: 460, background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 14, padding: 28, textAlign: 'center' }}>
          <div style={{ width: 48, height: 48, borderRadius: 12, background: ACCENT_BG, color: GOLD, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><BarChart3 size={24} aria-hidden /></div>
          <h1 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: ESP, margin: '0 0 8px' }}>Escolha uma empresa</h1>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: MUT, lineHeight: 1.5, margin: 0 }}>
            A Análise de dados é <strong style={{ color: ESP }}>por empresa</strong>. No <strong style={{ color: ESP }}>seletor de empresa, no topo da tela</strong>, escolha uma empresa específica — não funciona com o consolidado nem com um grupo.
          </p>
          <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, lineHeight: 1.5, margin: '10px 0 0' }}>
            Assim que selecionar, os cards dos indicadores da operação (industrial ou agro) aparecem aqui e acendem sozinhos conforme a empresa tem dado.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif', background: BG, minHeight: '100vh', padding: '28px 20px' }}>
      <div style={{ maxWidth: 'var(--ps-pagina-max, 1440px)', margin: '0 auto' }}>
        <header style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><BarChart3 size={13} aria-hidden />{cfg.kicker}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <h1 style={{ fontSize: 'var(--ps-fs-xl, 28px)', fontWeight: 600, color: ESP, margin: '2px 0 0' }}>Análise de dados</h1>
            <AjudaCampo chave="bi.hub_como_funciona" rota="/dashboard/inteligencia" />
          </div>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: MUT, margin: '4px 0 0' }}>{cfg.subtitulo}</p>
        </header>

        {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 14%, var(--ps-superficie))', color: 'color-mix(in srgb, var(--ps-vermelho) 72%, var(--ps-estrutura))', padding: '8px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 12 }}>{erro}</div>}

        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: MUT, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando…</div>
        ) : (
          <>
            {cfg.secoes.filter((s) => (porSecao[s.key] ?? []).length > 0).map((s) => {
              const faixa = s.key === 'transversais' || s.key === 'cruzamento'
              return (
                <section key={s.key} style={{ marginBottom: 18, ...(faixa ? { background: SURF1, borderRadius: 12, padding: '14px 14px 4px' } : {}) }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginBottom: 10 }}>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.8, color: MUT, fontWeight: 700 }}>{s.label}</span>
                    <AjudaCampo chave={`bi.secao.${area}.${s.key}`} rota="/dashboard/inteligencia" />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(196px, 1fr))', gap: 12 }}>
                    {(porSecao[s.key] ?? []).map((t) => <Card key={t.codigo} t={t} onOpen={() => t.rota_detalhe && router.push(t.rota_detalhe)} onOrigem={(rota) => router.push(rota)} />)}
                  </div>
                </section>
              )
            })}
            <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              ● card aceso = a fonte já tem dado (acende sozinho) · ○ em breve = aparece mas ainda sem dado
              <AjudaCampo chave="bi.card_estado" rota="/dashboard/inteligencia" />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Card({ t, onOpen, onOrigem }: { t: Tema; onOpen: () => void; onOrigem: (rota: string) => void }) {
  const fase1 = t.destaque === 'fase1' && t.tem_dado
  const novo = t.destaque === 'novo'
  const pill = t.tem_dado
    ? { txt: '● ativo', cor: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, var(--ps-superficie))' }
    : fase1 ? { txt: 'fase 1', cor: GOLD, bg: ACCENT_BG }
    : novo ? { txt: 'novo', cor: GOLD, bg: ACCENT_BG }
    : { txt: 'em breve', cor: MUT, bg: 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))' }
  // rodapé: a métrica + "dado até dd/mm" quando a fonte informa a data do último import (Frioeste B)
  const ate = t.dado_ate ? new Date(t.dado_ate).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : null
  const rodape = t.tem_dado && t.metrica ? (ate ? `${t.metrica} · dado até ${ate}` : t.metrica) : 'aguarda dados'
  const origem = !t.tem_dado ? ORIGEM[t.codigo] : undefined
  return (
    <div
      role="button" tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpen() }}
      style={{
        background: 'var(--ps-superficie)', border: fase1 ? `2px solid ${GOLD}` : `0.5px solid ${LINE}`, borderRadius: 12,
        padding: 16, display: 'flex', flexDirection: 'column', minHeight: 132, cursor: 'pointer',
        transition: 'border-color .15s',
      }}
      onMouseEnter={(e) => { if (!fase1) e.currentTarget.style.borderColor = GOLD }}
      onMouseLeave={(e) => { if (!fase1) e.currentTarget.style.borderColor = LINE }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ width: 34, height: 34, borderRadius: 9, background: ACCENT_BG, color: GOLD, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: t.tem_dado ? 1 : 0.55 }}>
          {(() => { const Ic = ICONE[t.icone ?? ''] ?? ICONE_DEFAULT; return <Ic size={19} aria-hidden /> })()}
        </div>
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: pill.cor, background: pill.bg, padding: '2px 8px', borderRadius: 20 }}>{pill.txt}</span>
      </div>
      <div style={{ marginTop: 10, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 500, color: ESP }}>{t.nome}</div>
      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, marginTop: 2 }}>{t.subtitulo}</div>
      <div style={{ marginTop: 'auto', paddingTop: 10, fontSize: 'var(--ps-fs-xs, 12px)', color: t.tem_dado ? VERDE : MUT, fontWeight: t.tem_dado ? 600 : 400 }}>{rodape}</div>
      {!t.tem_dado && (
        origem ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOrigem(origem.rota) }}
            style={{ marginTop: 8, alignSelf: 'flex-start', background: 'transparent', border: 'none', padding: 0, color: GOLD, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer', textAlign: 'left', display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <ArrowRight size={13} aria-hidden /> Ativar: lançar em {origem.label}
          </button>
        ) : (
          <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, lineHeight: 1.4 }}>
            Acende sozinho quando a operação for registrada no sistema.
          </div>
        )
      )}
    </div>
  )
}
