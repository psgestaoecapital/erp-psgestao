'use client'
// P&M · Tela 122 · Painel do cliente (white-label) — req 10bb6cf1 (FATIA 1)
//   "ref. mercado: Dashboard white-label por cliente puxando dados dos canais de marketing (site, redes,
//    anúncios, busca)."
// FATIA 1 (CEO/Eng. Chefe 06/12, rodada 37): o painel por cliente usando SÓ os dados que a P&M já tem
// (trabalhos e peças entregues no período) e, para os canais de marketing que dependem de conector pago
// (site, redes, anúncios, busca), um estado HONESTO "conecte sua conta" — nada de número inventado (RD-38).
// As próximas fatias trazem o link vivo que atualiza sozinho, o relatório em PDF agendado e as metas do cliente.
// Leitura pura: nenhuma ação altera dado. Escopo por empresa (fn_agency_assert) e por cliente da própria agência.
// RD-106: casco PaginaPremium + FaixaKpi + EstadosTela; só tokens --ps-*; ícones lucide; sem cor/fonte cravada; sem emoji.
// RD-95: "?" em todo filtro/indicador (chaves pm.painel_cliente.* semeadas na migration desta PR).
// Code: desenvolvedor_5_g
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { Globe, Share2, Megaphone, Search, Briefcase, CalendarCheck, PlugZap } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi, type KpiBloco } from '@/components/comum/FaixaKpi'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA = '/dashboard/pm/painel-cliente'
const BORDA = 'var(--ps-borda)'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const SUPERF = 'var(--ps-superficie)'

const campo: CSSProperties = {
  height: 'var(--ps-campo-altura, 40px)', padding: '0 10px', border: `1px solid ${BORDA}`,
  borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)',
}
const cartao: CSSProperties = {
  border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF,
  padding: 'var(--ps-space-4, 16px)', display: 'grid', gap: 'var(--ps-space-2, 8px)',
}

type Cliente = { id: string; nome: string; nome_fantasia: string | null }
type Resumo = { jobs: number; pecas: number; ultima_entrega: string | null }

// Canais de marketing do painel white-label. Fatia 1: sem conector pago, cada canal mostra o estado honesto
// "conecte sua conta" (RD-38) e leva à tela de integrações. Rótulos genéricos (RD-100: sem nome de terceiro).
const CANAIS: { chave: string; rotulo: string; icone: ReactNode; desc: string }[] = [
  { chave: 'site', rotulo: 'Site', icone: <Globe size={18} strokeWidth={1.75} aria-hidden />, desc: 'Visitas e origem de quem chega ao site do cliente.' },
  { chave: 'redes', rotulo: 'Redes sociais', icone: <Share2 size={18} strokeWidth={1.75} aria-hidden />, desc: 'Alcance e engajamento dos perfis do cliente.' },
  { chave: 'anuncios', rotulo: 'Anúncios', icone: <Megaphone size={18} strokeWidth={1.75} aria-hidden />, desc: 'Investimento, cliques e retorno das campanhas pagas.' },
  { chave: 'busca', rotulo: 'Busca', icone: <Search size={18} strokeWidth={1.75} aria-hidden />, desc: 'Posição e tráfego vindo das buscas.' },
]

const PERIODOS: { dias: number; rotulo: string }[] = [
  { dias: 30, rotulo: 'Últimos 30 dias' },
  { dias: 90, rotulo: 'Últimos 90 dias' },
  { dias: 365, rotulo: 'Últimos 12 meses' },
]

function dataBr(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function PainelClientePage() {
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  const key = useMemo(() => companyId ?? '', [companyId])

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteId, setClienteId] = useState('')
  const [dias, setDias] = useState(90)
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!companyId) { setClientes([]); return }
    void (async () => {
      const { data, error } = await supabase
        .from('agency_clientes')
        .select('id, nome, nome_fantasia')
        .eq('company_id', companyId)
        .is('excluido_em', null)
        .order('nome')
      if (!error) setClientes((data ?? []) as Cliente[])
    })()
  }, [key, companyId])

  useEffect(() => {
    if (!companyId || !clienteId) { setResumo(null); return }
    let vivo = true
    setCarregando(true); setErro(null)
    void (async () => {
      try {
        const desde = new Date()
        desde.setDate(desde.getDate() - dias)
        const desdeIso = desde.toISOString().slice(0, 10)
        const { data, error } = await supabase.rpc('fn_pm_painel_cliente_resumo', {
          p_company_id: companyId, p_cliente_id: clienteId, p_desde: desdeIso,
        })
        if (!vivo) return
        if (error) { setErro(erroAmigavel(error)); setResumo(null); return }
        const r = (data ?? {}) as Partial<Resumo>
        setResumo({ jobs: r.jobs ?? 0, pecas: r.pecas ?? 0, ultima_entrega: r.ultima_entrega ?? null })
      } catch (e) {
        if (vivo) { setErro(erroAmigavel(e)); setResumo(null) }
      } finally {
        if (vivo) setCarregando(false)
      }
    })()
    return () => { vivo = false }
  }, [key, companyId, clienteId, dias])

  const clienteSel = useMemo(() => clientes.find((c) => c.id === clienteId) ?? null, [clientes, clienteId])
  const nomeCliente = clienteSel ? (clienteSel.nome_fantasia || clienteSel.nome) : null

  const kpis: KpiBloco[] = useMemo(() => {
    const r = resumo
    return [
      { rotulo: 'Trabalhos no período', valor: r ? r.jobs.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_jobs' },
      { rotulo: 'Peças entregues', valor: r ? r.pecas.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_pecas' },
      { rotulo: 'Última entrega', valor: r ? dataBr(r.ultima_entrega) : '—', ajudaChave: 'pm.painel_cliente.kpi_ultima' },
    ]
  }, [resumo])

  return (
    <PaginaPremium
      titulo="Painel do cliente"
      subtitulo={nomeCliente ? `Visão do cliente ${nomeCliente}` : 'Escolha um cliente para ver o painel white-label'}
      ajudaChave="pm.painel_cliente.tela"
    >
      {/* Filtros: cliente + período (RD-95: "?" em cada um, coberto pelo <label> que contém o AjudaCampo) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <label style={{ display: 'grid', gap: 4, minWidth: 220 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
            Cliente<AjudaCampo chave="pm.painel_cliente.cliente" rota={ROTA} />
          </span>
          <select style={campo} value={clienteId} onChange={(e) => setClienteId(e.target.value)} aria-label="Cliente">
            <option value="">Escolha o cliente…</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>{c.nome_fantasia || c.nome}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 4, minWidth: 200 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
            Período<AjudaCampo chave="pm.painel_cliente.periodo" rota={ROTA} />
          </span>
          <select style={campo} value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Período">
            {PERIODOS.map((p) => (
              <option key={p.dias} value={p.dias}>{p.rotulo}</option>
            ))}
          </select>
        </label>
      </div>

      {!companyId ? (
        <EstadoVazio
          titulo="Escolha uma empresa"
          descricao="Selecione uma única empresa (agência) no topo para ver o painel de um cliente dela."
        />
      ) : !clienteId ? (
        <EstadoVazio
          titulo="Escolha um cliente"
          descricao="O painel white-label mostra, por cliente, os trabalhos e as peças já entregues no período e os canais de marketing a conectar."
          icone={<Briefcase size={28} strokeWidth={1.75} aria-hidden />}
        />
      ) : erro ? (
        <ErroAmigavel descricao={erro} />
      ) : (
        <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)' }}>
          {carregando && !resumo ? <Esqueleto linhas={3} /> : <FaixaKpi itens={kpis} carregando={carregando} />}

          {/* Canais de marketing — estado honesto "conecte sua conta" até existir conector (RD-38). */}
          <section aria-label="Canais de marketing" style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700 }}>Canais de marketing</h2>
              <AjudaCampo chave="pm.painel_cliente.canais" rota={ROTA} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
              {CANAIS.map((c) => (
                <article key={c.chave} style={cartao}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: TEXTO }}>
                    <span style={{ color: 'var(--ps-icone, #C8941A)' }}>{c.icone}</span>
                    <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700 }}>{c.rotulo}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>{c.desc}</p>
                  <Link
                    href="/dashboard/pm/integracoes"
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm, 14px)',
                      color: 'var(--ps-destaque)', fontWeight: 600, textDecoration: 'none',
                    }}
                  >
                    <PlugZap size={16} strokeWidth={1.75} aria-hidden />Conecte sua conta
                  </Link>
                </article>
              ))}
            </div>
            <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CalendarCheck size={16} strokeWidth={1.75} aria-hidden />
              Enquanto o canal não tem conta conectada, o painel não inventa números — mostra só os trabalhos e as peças que a agência já registrou.
            </p>
          </section>
        </div>
      )}
    </PaginaPremium>
  )
}
