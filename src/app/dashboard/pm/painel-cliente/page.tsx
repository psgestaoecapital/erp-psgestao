'use client'
// P&M · Tela 122 · Painel do cliente (white-label) — req 10bb6cf1
//   "ref. mercado: Dashboard white-label por cliente puxando dados dos canais de marketing (site, redes,
//    anúncios, busca)."
// FATIA 1 (CEO/Eng. Chefe 06/12, rodada 37): o painel por cliente usando SÓ os dados que a P&M já tem
// (trabalhos e peças entregues no período) e, para os canais de marketing que dependem de conector pago
// (site, redes, anúncios, busca), um estado HONESTO "conecte sua conta" — nada de número inventado (RD-38).
// FATIA 2 (Eng. Chefe 06/12, rodada 39): a MARCA do cliente no painel (white-label de verdade): logo e cor
// do kit da marca do próprio cliente (fn_agency_marca_ler, corpo vivo) aplicados no cabeçalho, com um
// "modo apresentação" que amplia a marca e esconde os filtros para mostrar ao cliente. Sem logo salvo,
// cai num monograma na cor da marca (nada inventado). O link compartilhável público vem na fatia seguinte.
// Leitura pura: nenhuma ação altera dado. Escopo por empresa (fn_agency_assert) e por cliente da própria agência.
// RD-106: casco PaginaPremium + FaixaKpi + EstadosTela; só tokens --ps-*; ícones lucide; sem cor/fonte cravada; sem emoji.
//   (a cor aplicada no cabeçalho é DADO do cliente — o hex do kit da marca, validado — não uma cor de design cravada.)
// RD-95: "?" em todo filtro/indicador/ação (chaves pm.painel_cliente.* semeadas nas migrations desta tela).
// Code: desenvolvedor_5_g
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { Globe, Share2, Megaphone, Search, Briefcase, CalendarCheck, PlugZap, Palette, Projector, Link2, Copy, Check, Ban, CalendarClock, Inbox, ArrowRight } from 'lucide-react'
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
type Cor = { nome?: string; hex?: string }
type Logo = { url?: string; nome?: string }
type Marca = { existe: boolean; cores: Cor[]; logos: Logo[] }
type LinkRow = {
  id: string; criado_em: string; expira_em: string | null; revogado_em: string | null
  ultimo_acesso_em: string | null; situacao: 'ativo' | 'vencido' | 'revogado'
}

// Validade do link público (dias). Um link ativo por cliente; gerar de novo revoga o anterior.
const VALIDADES: { dias: number; rotulo: string }[] = [
  { dias: 30, rotulo: '30 dias' },
  { dias: 60, rotulo: '60 dias' },
  { dias: 90, rotulo: '90 dias' },
]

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

function dataHoraBr(iso: string | null): string {
  if (!iso) return 'ainda não aberto'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Só aceita hex #RRGGBB vindo do kit da marca (DADO do cliente). Qualquer outra coisa → null (cai no token padrão).
function hexValido(h?: string): string | null {
  return h && /^#[0-9a-fA-F]{6}$/.test(h) ? h : null
}

function monograma(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return '?'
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
  const [marca, setMarca] = useState<Marca | null>(null)
  const [apresentacao, setApresentacao] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  // Link público do painel (fatia 3): ciclo de vida gerar/copiar/listar/revogar.
  const [links, setLinks] = useState<LinkRow[]>([])
  const [linkDias, setLinkDias] = useState(30)
  const [linkGerado, setLinkGerado] = useState<string | null>(null)
  const [linkOcupado, setLinkOcupado] = useState(false)
  const [linkCopiado, setLinkCopiado] = useState(false)
  const [linkErro, setLinkErro] = useState<string | null>(null)
  const [confirmaRevogar, setConfirmaRevogar] = useState<string | null>(null)

  const carregarLinks = useCallback(async (cli: string) => {
    if (!cli) { setLinks([]); return }
    const { data, error } = await supabase.rpc('fn_pm_painel_link_listar', { p_cliente_id: cli })
    if (error) { setLinkErro(erroAmigavel(error)); return }
    const r = data as { ok?: boolean; links?: LinkRow[] } | null
    if (r?.ok) setLinks(Array.isArray(r.links) ? r.links : [])
  }, [])

  useEffect(() => {
    setLinkGerado(null); setLinkCopiado(false); setLinkErro(null); setConfirmaRevogar(null)
    void carregarLinks(clienteId)
  }, [clienteId, carregarLinks])

  const gerarLink = useCallback(async () => {
    if (!clienteId || linkOcupado) return
    setLinkOcupado(true); setLinkErro(null); setLinkCopiado(false)
    try {
      const { data, error } = await supabase.rpc('fn_pm_painel_link_gerar', { p_cliente_id: clienteId, p_dias: linkDias })
      if (error) { setLinkErro(erroAmigavel(error)); return }
      const r = data as { ok?: boolean; erro?: string; token?: string } | null
      if (!r?.ok || !r.token) { setLinkErro(r?.erro === 'sem permissao' ? 'Você não tem acesso a este cliente.' : (r?.erro || 'Não foi possível gerar o link.')); return }
      const base = typeof window !== 'undefined' ? window.location.origin : ''
      setLinkGerado(`${base}/p/painel/${r.token}`)
      await carregarLinks(clienteId)
    } catch (e) {
      setLinkErro(erroAmigavel(e))
    } finally {
      setLinkOcupado(false)
    }
  }, [clienteId, linkDias, linkOcupado, carregarLinks])

  const copiarLink = useCallback(async () => {
    if (!linkGerado) return
    try {
      await navigator.clipboard.writeText(linkGerado)
      setLinkCopiado(true)
      setTimeout(() => setLinkCopiado(false), 2500)
    } catch {
      // navegador bloqueou a cópia automática — o endereço continua visível para seleção manual
      setLinkErro('Não foi possível copiar automaticamente — selecione o endereço acima e copie manualmente.')
    }
  }, [linkGerado])

  const revogarLink = useCallback(async (id: string) => {
    if (linkOcupado) return
    setLinkOcupado(true); setLinkErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_painel_link_revogar', { p_id: id })
      if (error) { setLinkErro(erroAmigavel(error)); return }
      const r = data as { ok?: boolean; erro?: string } | null
      if (!r?.ok) { setLinkErro(r?.erro === 'sem permissao' ? 'Você não tem acesso a este cliente.' : (r?.erro || 'Não foi possível revogar o link.')); return }
      setConfirmaRevogar(null)
      if (linkGerado) setLinkGerado(null)
      await carregarLinks(clienteId)
    } catch (e) {
      setLinkErro(erroAmigavel(e))
    } finally {
      setLinkOcupado(false)
    }
  }, [clienteId, linkOcupado, linkGerado, carregarLinks])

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

  // Marca do cliente (kit) — para o cabeçalho white-label. Leitura separada do resumo: sem marca o painel segue.
  useEffect(() => {
    if (!companyId || !clienteId) { setMarca(null); return }
    let vivo = true
    void (async () => {
      const { data, error } = await supabase.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
      if (!vivo) return
      if (error || !data || (data as { ok?: boolean }).ok === false) { setMarca(null); return }
      const d = data as Record<string, unknown>
      setMarca({
        existe: Boolean(d.existe),
        cores: Array.isArray(d.cores) ? (d.cores as Cor[]) : [],
        logos: Array.isArray(d.logos) ? (d.logos as Logo[]) : [],
      })
    })()
    return () => { vivo = false }
  }, [key, companyId, clienteId])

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

  const corMarca = useMemo(() => hexValido(marca?.cores?.[0]?.hex), [marca])
  const logoUrl = useMemo(() => {
    const u = marca?.logos?.find((l) => l.url)?.url
    return u && /^https?:\/\//.test(u) ? u : null
  }, [marca])

  const kpis: KpiBloco[] = useMemo(() => {
    const r = resumo
    return [
      { rotulo: 'Trabalhos no período', valor: r ? r.jobs.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_jobs' },
      { rotulo: 'Peças entregues', valor: r ? r.pecas.toLocaleString('pt-BR') : '—', ajudaChave: 'pm.painel_cliente.kpi_pecas' },
      { rotulo: 'Última entrega', valor: r ? dataBr(r.ultima_entrega) : '—', ajudaChave: 'pm.painel_cliente.kpi_ultima' },
    ]
  }, [resumo])

  // Cabeçalho da marca (white-label): logo do kit se houver, senão monograma na cor da marca. Barra de destaque
  // na cor da marca (dado do cliente). No modo apresentação fica maior, para mostrar ao cliente.
  const cabecalhoMarca = clienteId && nomeCliente ? (() => {
    const acento = corMarca ?? 'var(--ps-destaque)'
    const lado = apresentacao ? 96 : 56
    return (
      <section
        aria-label="Marca do cliente"
        style={{
          display: 'grid', gridTemplateColumns: 'auto 1fr auto', alignItems: 'center',
          gap: 'var(--ps-space-4, 16px)', border: `1px solid ${BORDA}`,
          borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF, overflow: 'hidden',
          padding: apresentacao ? 'var(--ps-space-5, 24px)' : 'var(--ps-space-4, 16px)',
          borderLeft: `6px solid ${acento}`,
        }}
      >
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt={`Logo de ${nomeCliente}`} style={{ width: lado, height: lado, objectFit: 'contain', borderRadius: 'var(--ps-raio-botao, 8px)' }} />
        ) : (
          <div
            aria-hidden
            style={{
              width: lado, height: lado, borderRadius: 'var(--ps-raio-botao, 8px)',
              display: 'grid', placeItems: 'center', background: 'var(--ps-estrutura)',
              color: acento, border: `2px solid ${acento}`,
              fontSize: apresentacao ? 'var(--ps-fs-xl, 28px)' : 'var(--ps-fs-lg, 20px)', fontWeight: 700,
            }}
          >
            {monograma(nomeCliente)}
          </div>
        )}
        <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: apresentacao ? 'var(--ps-fs-xl, 28px)' : 'var(--ps-fs-lg, 20px)', fontWeight: 700, color: TEXTO, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {nomeCliente}
            </span>
            <AjudaCampo chave="pm.painel_cliente.marca" rota={ROTA} />
          </div>
          {/* Paleta da marca (swatches) — a identidade visual que criação/legenda/revisão usam. */}
          {marca && marca.cores.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Palette size={14} strokeWidth={1.75} aria-hidden style={{ color: TEXTM }} />
              {marca.cores.map((c, i) => {
                const h = hexValido(c.hex)
                return (
                  <span key={i} title={c.nome ? `${c.nome}${h ? ` (${h})` : ''}` : (h ?? '')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span aria-hidden style={{ width: 16, height: 16, borderRadius: 4, border: `1px solid ${BORDA}`, background: h ?? 'transparent' }} />
                    <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>{c.nome || h}</span>
                  </span>
                )
              })}
            </div>
          ) : (
            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
              Sem kit da marca ainda — defina cores e logo na aba Marca do cadastro do cliente.
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setApresentacao((v) => !v)}
          aria-pressed={apresentacao}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
            padding: '0 14px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
            background: apresentacao ? 'var(--ps-destaque)' : SUPERF, color: apresentacao ? 'var(--ps-destaque-contraste)' : TEXTO,
            fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
          }}
        >
          <Projector size={16} strokeWidth={1.75} aria-hidden />
          {apresentacao ? 'Sair da apresentação' : 'Modo apresentação'}
        </button>
      </section>
    )
  })() : null

  return (
    <PaginaPremium
      titulo="Painel do cliente"
      subtitulo={nomeCliente ? `Visão do cliente ${nomeCliente}` : 'Escolha um cliente para ver o painel white-label'}
      ajudaChave="pm.painel_cliente.tela"
    >
      {/* Filtros: cliente + período. No modo apresentação ficam ocultos (a tela vira a vista do cliente). */}
      {!apresentacao && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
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
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, paddingBottom: 10 }}>
            Modo apresentação<AjudaCampo chave="pm.painel_cliente.apresentacao" rota={ROTA} />
          </span>
        </div>
      )}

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
          {cabecalhoMarca}

          {carregando && !resumo ? <Esqueleto linhas={3} /> : <FaixaKpi itens={kpis} carregando={carregando} />}

          {/* Estado vazio com próximo passo (req 4968ba7f): cliente sem nenhuma produção no período → leva a quem gera o dado. */}
          {!carregando && resumo && resumo.jobs === 0 && resumo.pecas === 0 && (
            <EstadoVazio
              titulo="Nenhuma produção deste cliente no período"
              descricao="Assim que a agência registrar trabalhos e peças para este cliente, eles aparecem aqui. Comece abrindo a Produção."
              icone={<Inbox size={28} strokeWidth={1.75} aria-hidden />}
              acao={
                <Link
                  href="/dashboard/producao"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
                    padding: '0 14px', borderRadius: 'var(--ps-raio-botao, 8px)',
                    background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)',
                    fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, textDecoration: 'none',
                  }}
                >
                  Abrir a Produção<ArrowRight size={16} strokeWidth={1.75} aria-hidden />
                </Link>
              }
            />
          )}

          {/* Link público do painel — fatia 3 (gerar/copiar/listar/revogar). Some no modo apresentação (é controle interno). */}
          {!apresentacao && (
            <section aria-label="Link público do painel" style={{ ...cartao, gap: 'var(--ps-space-3, 12px)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Link2 size={18} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-icone, #C8941A)' }} />
                <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-md, 16px)', color: TEXTO, fontWeight: 700 }}>Link público do painel</h2>
                <AjudaCampo chave="pm.painel_cliente.link_secao" rota={ROTA} />
              </div>
              <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
                Gere um endereço para {nomeCliente ?? 'o cliente'} acompanhar o próprio painel sem login. Você escolhe a validade, copia para enviar e revoga quando quiser.
              </p>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 'var(--ps-space-3, 12px)' }}>
                <label style={{ display: 'grid', gap: 4, minWidth: 150 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
                    Validade<AjudaCampo chave="pm.painel_cliente.link_dias" rota={ROTA} />
                  </span>
                  <select style={campo} value={linkDias} onChange={(e) => setLinkDias(Number(e.target.value))} aria-label="Validade do link">
                    {VALIDADES.map((v) => <option key={v.dias} value={v.dias}>{v.rotulo}</option>)}
                  </select>
                </label>
                <button
                  type="button" onClick={() => void gerarLink()} disabled={linkOcupado}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
                    padding: '0 14px', border: 'none', borderRadius: 'var(--ps-raio-botao, 8px)',
                    background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)', fontSize: 'var(--ps-fs-sm, 14px)',
                    fontWeight: 600, cursor: linkOcupado ? 'default' : 'pointer', opacity: linkOcupado ? 0.7 : 1,
                  }}
                >
                  <Link2 size={16} strokeWidth={1.75} aria-hidden />{linkOcupado ? 'Gerando…' : 'Gerar link'}
                  <AjudaCampo chave="pm.painel_cliente.link_gerar" rota={ROTA} />
                </button>
              </div>

              {linkGerado && (
                <div style={{ ...cartao, background: 'var(--ps-estrutura)', gap: 'var(--ps-space-2, 8px)' }}>
                  <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>Copie e envie agora — por segurança a chave não é mostrada de novo:</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
                    <code style={{ flex: '1 1 260px', minWidth: 0, overflowWrap: 'anywhere', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', padding: '8px 10px' }}>{linkGerado}</code>
                    <button
                      type="button" onClick={() => void copiarLink()}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)', padding: '0 14px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer' }}
                    >
                      {linkCopiado ? <Check size={16} strokeWidth={1.75} aria-hidden /> : <Copy size={16} strokeWidth={1.75} aria-hidden />}
                      {linkCopiado ? 'Copiado' : 'Copiar'}
                      <AjudaCampo chave="pm.painel_cliente.link_copiar" rota={ROTA} />
                    </button>
                  </div>
                </div>
              )}

              {linkErro && <ErroAmigavel descricao={linkErro} />}

              <div style={{ display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, fontWeight: 600 }}>Links deste cliente</span>
                  <AjudaCampo chave="pm.painel_cliente.link_lista" rota={ROTA} />
                </div>
                {links.length === 0 ? (
                  <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>Nenhum link gerado ainda.</span>
                ) : (
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--ps-space-2, 8px)' }}>
                    {links.map((l) => {
                      const cor = l.situacao === 'ativo' ? 'var(--ps-ok, #1F7A3D)' : l.situacao === 'vencido' ? 'var(--ps-alerta, #92600A)' : TEXTM
                      const rotulo = l.situacao === 'ativo' ? 'Ativo' : l.situacao === 'vencido' ? 'Vencido' : 'Revogado'
                      return (
                        <li key={l.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-2, 8px)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, padding: '8px 10px' }}>
                          <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, fontWeight: 600 }}>
                              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: cor }} />{rotulo}
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>
                              <CalendarClock size={14} strokeWidth={1.75} aria-hidden />
                              {l.expira_em ? `vence ${dataBr(l.expira_em)}` : 'sem validade'} · último acesso: {dataHoraBr(l.ultimo_acesso_em)}
                            </span>
                          </div>
                          {l.situacao === 'ativo' && (
                            confirmaRevogar === l.id ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM }}>Revogar este link?</span>
                                <button type="button" onClick={() => void revogarLink(l.id)} disabled={linkOcupado}
                                  style={{ height: 32, padding: '0 10px', border: 'none', borderRadius: 'var(--ps-raio-botao, 8px)', background: 'var(--ps-perigo, #B91C1C)', color: 'var(--ps-perigo-contraste, #fff)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer' }}>Confirmar</button>
                                <button type="button" onClick={() => setConfirmaRevogar(null)}
                                  style={{ height: 32, padding: '0 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer' }}>Cancelar</button>
                              </span>
                            ) : (
                              <button type="button" onClick={() => setConfirmaRevogar(l.id)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 32, padding: '0 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer' }}>
                                <Ban size={14} strokeWidth={1.75} aria-hidden />Revogar
                                <AjudaCampo chave="pm.painel_cliente.link_revogar" rota={ROTA} />
                              </button>
                            )
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </section>
          )}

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
