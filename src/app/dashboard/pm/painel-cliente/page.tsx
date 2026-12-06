'use client'
// P&M · Tela 122 · Painel do cliente (white-label) — req 10bb6cf1
//   "ref. mercado: Dashboard white-label por cliente puxando dados dos canais de marketing (site, redes,
//    anúncios, busca)."
// FATIA 1 (rodada 37): painel por cliente com os dados que a P&M já tem; canais de marketing em estado
//   honesto "conecte sua conta" (RD-38) até existir conector pago.
// FATIA 2 (rodada 39, 06/12): MARCA DO CLIENTE no painel — logo e cor do cadastro do cliente, para o painel
//   ficar de fato white-label, com MODO APRESENTAÇÃO (esconde os controles internos e amplia o topo para
//   mostrar ao cliente). A edição grava só logo_url/cor_marca via fn_pm_cliente_marca_salvar (guarda de empresa).
//   Canais seguem "conecte sua conta" até haver credencial do cliente (RD-42, fatia posterior).
// Leitura por empresa (fn_agency_assert) e por cliente da própria agência.
// RD-106: casco PaginaPremium + FaixaKpi + EstadosTela; só tokens --ps-*; ícones lucide; sem cor/fonte cravada; sem emoji.
//   A ÚNICA cor dinâmica é a cor_marca do próprio cliente (white-label), nunca um hex de design cravado.
// RD-95: "?" em todo filtro/indicador/ação (chaves pm.painel_cliente.* semeadas nas migrations desta tela).
// Code: desenvolvedor_5_g
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { Globe, Share2, Megaphone, Search, Briefcase, CalendarCheck, PlugZap, Presentation, Palette } from 'lucide-react'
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
const botaoSec: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
  padding: '0 14px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
  background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer',
}

type Cliente = { id: string; nome: string; nome_fantasia: string | null; segmento: string | null; logo_url: string | null; cor_marca: string | null }
type Resumo = { jobs: number; pecas: number; ultima_entrega: string | null }

// Canais de marketing do painel white-label. Sem conector pago, cada canal mostra o estado honesto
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

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return '—'
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase()
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase()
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

  // Marca do cliente (fatia 2)
  const [apresentacao, setApresentacao] = useState(false)
  const [editandoMarca, setEditandoMarca] = useState(false)
  const [logoInput, setLogoInput] = useState('')
  const [corInput, setCorInput] = useState('')
  const [salvandoMarca, setSalvandoMarca] = useState(false)
  const [erroMarca, setErroMarca] = useState<string | null>(null)

  useEffect(() => {
    if (!companyId) { setClientes([]); return }
    void (async () => {
      const { data, error } = await supabase
        .from('agency_clientes')
        .select('id, nome, nome_fantasia, segmento, logo_url, cor_marca')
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
  // Cor de destaque: a do cliente (white-label) ou o destaque padrão do tema. Não é hex de design cravado.
  const accent = clienteSel?.cor_marca || 'var(--ps-destaque)'

  // Sincroniza os campos de edição com o cliente selecionado.
  useEffect(() => {
    setEditandoMarca(false)
    setErroMarca(null)
    setLogoInput(clienteSel?.logo_url ?? '')
    setCorInput(clienteSel?.cor_marca ?? '')
  }, [clienteId, clienteSel?.logo_url, clienteSel?.cor_marca])

  async function salvarMarca() {
    if (!companyId || !clienteId) return
    setSalvandoMarca(true); setErroMarca(null)
    try {
      const logo = logoInput.trim() || null
      const cor = corInput.trim() || null
      const { data, error } = await supabase.rpc('fn_pm_cliente_marca_salvar', {
        p_company_id: companyId, p_cliente_id: clienteId, p_logo_url: logo, p_cor_marca: cor,
      })
      if (error) { setErroMarca(erroAmigavel(error)); return }
      const r = (data ?? {}) as { logo_url?: string | null; cor_marca?: string | null }
      setClientes((prev) => prev.map((c) => c.id === clienteId
        ? { ...c, logo_url: r.logo_url ?? null, cor_marca: r.cor_marca ?? null } : c))
      setEditandoMarca(false)
    } catch (e) {
      setErroMarca(erroAmigavel(e))
    } finally {
      setSalvandoMarca(false)
    }
  }

  const kpis: KpiBloco[] = useMemo(() => {
    const r = resumo
    return [
      { rotulo: 'Trabalhos no período', valor: r ? r.jobs.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_jobs' },
      { rotulo: 'Peças entregues', valor: r ? r.pecas.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_pecas' },
      { rotulo: 'Última entrega', valor: r ? dataBr(r.ultima_entrega) : '—', ajudaChave: 'pm.painel_cliente.kpi_ultima' },
    ]
  }, [resumo])

  const avatar = (lado: number): ReactNode => clienteSel?.logo_url
    ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={clienteSel.logo_url}
        alt={`Logo de ${nomeCliente ?? 'cliente'}`}
        style={{ width: lado, height: lado, objectFit: 'contain', borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, border: `1px solid ${BORDA}` }}
      />
    )
    : (
      <div
        aria-hidden
        style={{
          width: lado, height: lado, borderRadius: 'var(--ps-raio-botao, 8px)', display: 'grid', placeItems: 'center',
          background: accent, color: 'var(--ps-destaque-contraste)', fontWeight: 700, fontSize: Math.round(lado * 0.38),
        }}
      >
        {iniciais(nomeCliente ?? '—')}
      </div>
    )

  return (
    <PaginaPremium
      titulo="Painel do cliente"
      subtitulo={nomeCliente ? `Visão do cliente ${nomeCliente}` : 'Escolha um cliente para ver o painel white-label'}
      ajudaChave="pm.painel_cliente.tela"
    >
      {/* Linha de controles: filtros (escondidos no modo apresentação) + botão do modo apresentação */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', alignItems: 'flex-end', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {!apresentacao && (
          <>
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
          </>
        )}
        <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            style={{ ...botaoSec, borderColor: apresentacao ? accent : BORDA, color: apresentacao ? accent : TEXTO }}
            aria-pressed={apresentacao}
            onClick={() => { setApresentacao((v) => !v); setEditandoMarca(false) }}
          >
            <Presentation size={16} strokeWidth={1.75} aria-hidden />
            {apresentacao ? 'Sair da apresentação' : 'Modo apresentação'}
          </button>
          <AjudaCampo chave="pm.painel_cliente.apresentacao" rota={ROTA} />
        </div>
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
          {/* Faixa white-label: logo (ou iniciais) + nome + segmento, com a cor do cliente no topo. */}
          <section
            aria-label="Marca do cliente"
            style={{
              display: 'flex', alignItems: 'center', gap: 'var(--ps-space-4, 16px)',
              padding: apresentacao ? 'var(--ps-space-6, 24px)' : 'var(--ps-space-4, 16px)',
              border: `1px solid ${BORDA}`, borderTop: `4px solid ${accent}`,
              borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF,
            }}
          >
            {avatar(apresentacao ? 72 : 48)}
            <div style={{ display: 'grid', gap: 2 }}>
              <strong style={{ color: TEXTO, fontSize: apresentacao ? 'var(--ps-fs-lg, 20px)' : 'var(--ps-fs-md, 16px)' }}>{nomeCliente}</strong>
              {clienteSel?.segmento && (
                <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>{clienteSel.segmento}</span>
              )}
            </div>
            {!apresentacao && (
              <button
                type="button"
                style={{ ...botaoSec, marginLeft: 'auto' }}
                onClick={() => setEditandoMarca((v) => !v)}
                aria-expanded={editandoMarca}
              >
                <Palette size={16} strokeWidth={1.75} aria-hidden />
                {editandoMarca ? 'Fechar' : 'Marca do cliente'}
                <AjudaCampo chave="pm.painel_cliente.marca" rota={ROTA} />
              </button>
            )}
          </section>

          {/* Editor da marca (só fora do modo apresentação). */}
          {!apresentacao && editandoMarca && (
            <div style={{ ...cartao }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', alignItems: 'flex-end' }}>
                <label style={{ display: 'grid', gap: 4, flex: '1 1 280px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
                    Logo (endereço https)<AjudaCampo chave="pm.painel_cliente.logo" rota={ROTA} />
                  </span>
                  <input
                    style={campo}
                    type="url"
                    placeholder="https://…/logo.png"
                    value={logoInput}
                    onChange={(e) => setLogoInput(e.target.value)}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
                    Cor da marca<AjudaCampo chave="pm.painel_cliente.cor" rota={ROTA} />
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {/* Amostra viva: usa a própria cor digitada (dado do cliente), nunca um hex de design cravado. */}
                    <span
                      aria-hidden
                      style={{
                        width: 'var(--ps-campo-altura, 40px)', height: 'var(--ps-campo-altura, 40px)',
                        borderRadius: 'var(--ps-raio-botao, 8px)', border: `1px solid ${BORDA}`,
                        background: /^#[0-9A-Fa-f]{6}$/.test(corInput) ? corInput : 'var(--ps-superficie)',
                      }}
                    />
                    <input
                      style={{ ...campo, width: 140 }}
                      type="text"
                      inputMode="text"
                      pattern="#[0-9A-Fa-f]{6}"
                      placeholder="cor em #RRGGBB"
                      value={corInput}
                      onChange={(e) => setCorInput(e.target.value)}
                      aria-label="Cor da marca"
                    />
                  </div>
                </label>
                <button
                  type="button"
                  style={{ ...botaoSec, background: accent, color: 'var(--ps-destaque-contraste)', borderColor: accent }}
                  disabled={salvandoMarca}
                  onClick={() => { void salvarMarca() }}
                >
                  {salvandoMarca ? 'Salvando…' : 'Salvar marca'}
                </button>
              </div>
              {erroMarca && <ErroAmigavel descricao={erroMarca} />}
            </div>
          )}

          {carregando && !resumo ? <Esqueleto linhas={3} /> : <FaixaKpi itens={kpis} carregando={carregando} />}

          {/* Canais de marketing — estado honesto "conecte sua conta" até existir conector (RD-38). */}
          <section aria-label="Canais de marketing" style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: accent, fontWeight: 700 }}>Canais de marketing</h2>
              <AjudaCampo chave="pm.painel_cliente.canais" rota={ROTA} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
              {CANAIS.map((c) => (
                <article key={c.chave} style={cartao}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: TEXTO }}>
                    <span style={{ color: 'var(--ps-icone)' }}>{c.icone}</span>
                    <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700 }}>{c.rotulo}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>{c.desc}</p>
                  {!apresentacao && (
                    <Link
                      href="/dashboard/pm/integracoes"
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm, 14px)',
                        color: 'var(--ps-destaque)', fontWeight: 600, textDecoration: 'none',
                      }}
                    >
                      <PlugZap size={16} strokeWidth={1.75} aria-hidden />Conecte sua conta
                    </Link>
                  )}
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
