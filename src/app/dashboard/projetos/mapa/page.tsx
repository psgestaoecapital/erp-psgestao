'use client'
// MAPA DE OBRAS (Hub de Projetos · Comercial) — pedido do CEO em 11/12/2026, na Tryo Gessos: ver de relance onde a
// empresa atua e como está a expansão na região. Um ponto por EMPREENDIMENTO, sem duplicar: a obra (se existe), senão
// o orçamento, senão a oportunidade — cada um com a fase atual. A posição vem do GPS gravado na obra, no orçamento ou
// na oportunidade (nessa ordem). Leitura só por RLS da empresa (projetos_obras, erp_orcamentos, erp_crm_oportunidade);
// nenhuma escrita. RD-106: PaginaPremium + kit comum + tokens --ps-*; RD-95: "?" em filtro, KPI e coluna.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import MapaObras, { type PontoMapa } from '@/components/hub/MapaObras'

const ROTA = '/dashboard/projetos/mapa'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

type Fase = 'oportunidade' | 'orcamento' | 'aprovado' | 'em_execucao' | 'concluida' | 'perdida'
const FASES: { v: Fase; l: string; cor: string }[] = [
  { v: 'oportunidade', l: 'Oportunidade', cor: 'var(--ps-azul)' },
  { v: 'orcamento', l: 'Em orçamento', cor: 'var(--ps-amarelo)' },
  { v: 'aprovado', l: 'Aprovado', cor: 'var(--ps-destaque)' },
  { v: 'em_execucao', l: 'Em execução', cor: 'var(--ps-verde)' },
  { v: 'concluida', l: 'Concluída', cor: 'var(--ps-estrutura, var(--ps-texto))' },
  { v: 'perdida', l: 'Perdida / cancelada', cor: 'var(--ps-vermelho)' },
]
const FASE_INFO = Object.fromEntries(FASES.map((f) => [f.v, f])) as Record<Fase, (typeof FASES)[number]>

type Item = {
  id: string; tipo: 'obra' | 'orcamento' | 'oportunidade'; titulo: string; cliente: string; cidade: string
  fase: Fase; valor: number | null; lat: number | null; lng: number | null; rota: string
  uf?: string | null
  // sem GPS: posição aproximada pelo centro (sede) da cidade da obra — CEO 11/12: o mapa já mostra a distribuição
  aproxLat?: number | null; aproxLng?: number | null
}

// Centro de cada município (IBGE, public/dados/municipios-coord.json): nome normalizado → [lat, lng, UF][]
type Municipios = Record<string, [number, number, string][]>
const normNome = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/['-]/g, ' ').replace(/\s+/g, ' ').trim()
// siglas e grafias comuns no cadastro (o resto vai pelo nome oficial do IBGE)
const APELIDOS: Record<string, string> = { SMO: 'SAO MIGUEL DO OESTE', CHEPECO: 'CHAPECO' }
// "CHAPECÓ/SC", "Chapecó - SC", "CHAPECÓ" (+ UF à parte) → [nome, UF]
function separarCidade(cidade: string, uf?: string | null): [string, string | null] {
  const m = cidade.match(/^(.*?)\s*(?:\/|-|,)\s*([A-Za-z]{2})\s*$/)
  if (m) return [m[1], m[2].toUpperCase()]
  return [cidade, uf ? uf.trim().toUpperCase() : null]
}
// pequeno deslocamento fixo por item (~até 1,5 km) para vários pontos da mesma cidade não ficarem um em cima do outro
function deslocar(id: string): [number, number] {
  let h = 0
  for (let k = 0; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) | 0
  const ang = ((h >>> 0) % 360) * Math.PI / 180
  const r = 0.004 + ((h >>> 8) % 100) / 100 * 0.01
  return [Math.sin(ang) * r, Math.cos(ang) * r]
}

const brl = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }))
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))
const coord = (lat: unknown, lng: unknown): [number, number] | null => {
  const a = num(lat), b = num(lng)
  return a != null && b != null && Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null
}

type ObraRow = { id: string; nome: string | null; cliente_nome: string | null; cidade: string | null; uf: string | null; status: string | null; orcamento_id: string | null; latitude: number | null; longitude: number | null }
type OrcRow = { id: string; numero: string | null; cliente_nome: string | null; status: string | null; total: number | null; obra_cidade: string | null; obra_uf: string | null; obra_latitude: number | null; obra_longitude: number | null }
type OpRow = { id: string; titulo: string | null; etapa: string | null; valor_estimado: number | null; obra_cidade: string | null; obra_latitude: number | null; obra_longitude: number | null; orcamento_id: string | null; erp_clientes: { nome_fantasia: string | null; razao_social: string | null } | null }

export default function MapaObrasPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [itens, setItens] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [fases, setFases] = useState<Fase[]>(FASES.map((f) => f.v))
  const [busca, setBusca] = useState('')
  const [soSemLocal, setSoSemLocal] = useState(false)
  const [municipios, setMunicipios] = useState<Municipios | null>(null)
  useEffect(() => {
    let vivo = true
    fetch('/dados/municipios-coord.json').then((r) => (r.ok ? r.json() : null))
      .then((j: { municipios?: Municipios } | null) => { if (vivo && j?.municipios) setMunicipios(j.municipios) })
      .catch(() => { /* sem a base: só os pontos com GPS */ })
    return () => { vivo = false }
  }, [])

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true); setErro(null)
    const [ob, oc, op] = await Promise.all([
      supabase.from('projetos_obras').select('id, nome, cliente_nome, cidade, uf, status, orcamento_id, latitude, longitude')
        .eq('company_id', empresa).is('deleted_at', null).range(0, 4999),
      supabase.from('erp_orcamentos').select('id, numero, cliente_nome, status, total, obra_cidade, obra_uf, obra_latitude, obra_longitude')
        .eq('company_id', empresa).is('deleted_at', null).range(0, 4999),
      supabase.from('erp_crm_oportunidade').select('id, titulo, etapa, valor_estimado, obra_cidade, obra_latitude, obra_longitude, orcamento_id, erp_clientes(nome_fantasia, razao_social)')
        .eq('company_id', empresa).is('deleted_at', null).range(0, 4999),
    ])
    if (ob.error || oc.error || op.error) { setErro('Não foi possível carregar as obras agora. Tente de novo em instantes.'); setLoading(false); return }
    const obras = (ob.data ?? []) as ObraRow[]
    const orcs = (oc.data ?? []) as OrcRow[]
    const ops = (op.data ?? []) as unknown as OpRow[]
    const orcPorId = new Map(orcs.map((o) => [o.id, o]))
    const opPorOrc = new Map(ops.filter((o) => o.orcamento_id).map((o) => [o.orcamento_id as string, o]))
    const orcUsado = new Set<string>()
    const opUsada = new Set<string>()
    const lista: Item[] = []

    for (const o of obras) {
      const orc = o.orcamento_id ? orcPorId.get(o.orcamento_id) : undefined
      const opo = o.orcamento_id ? opPorOrc.get(o.orcamento_id) : undefined
      if (orc) orcUsado.add(orc.id)
      if (opo) opUsada.add(opo.id)
      const c = coord(o.latitude, o.longitude) ?? coord(orc?.obra_latitude, orc?.obra_longitude) ?? coord(opo?.obra_latitude, opo?.obra_longitude)
      const st = (o.status || '').toLowerCase()
      lista.push({
        id: `obra:${o.id}`, tipo: 'obra', titulo: o.nome || 'Obra', cliente: o.cliente_nome || orc?.cliente_nome || '',
        cidade: [o.cidade, o.uf].filter(Boolean).join('/') || orc?.obra_cidade || '', uf: o.uf || orc?.obra_uf || null,
        fase: st === 'concluida' ? 'concluida' : st === 'cancelada' ? 'perdida' : 'em_execucao',
        valor: num(orc?.total), lat: c?.[0] ?? null, lng: c?.[1] ?? null, rota: `/dashboard/projetos/obras/${o.id}/ficha`,
      })
    }
    for (const o of orcs) {
      if (orcUsado.has(o.id)) continue
      const opo = opPorOrc.get(o.id)
      if (opo) opUsada.add(opo.id)
      const c = coord(o.obra_latitude, o.obra_longitude) ?? coord(opo?.obra_latitude, opo?.obra_longitude)
      const st = (o.status || '').toLowerCase()
      lista.push({
        id: `orc:${o.id}`, tipo: 'orcamento', titulo: o.numero || 'Orçamento', cliente: o.cliente_nome || '',
        cidade: [o.obra_cidade, o.obra_uf].filter(Boolean).join('/') || opo?.obra_cidade || '', uf: o.obra_uf || null,
        fase: st === 'cancelado' ? 'perdida' : (st === 'aprovado' || st === 'convertido') ? 'aprovado' : 'orcamento',
        valor: num(o.total), lat: c?.[0] ?? null, lng: c?.[1] ?? null, rota: `/dashboard/projetos/orcamentos?id=${o.id}`,
      })
    }
    for (const o of ops) {
      if (opUsada.has(o.id)) continue
      const c = coord(o.obra_latitude, o.obra_longitude)
      const et = (o.etapa || '').toLowerCase()
      const cli = o.erp_clientes ? (o.erp_clientes.nome_fantasia || o.erp_clientes.razao_social || '') : ''
      lista.push({
        id: `op:${o.id}`, tipo: 'oportunidade', titulo: o.titulo || 'Oportunidade', cliente: cli, cidade: o.obra_cidade || '',
        fase: et === 'perdido' ? 'perdida' : et === 'ganho' ? 'aprovado' : 'oportunidade',
        valor: num(o.valor_estimado), lat: c?.[0] ?? null, lng: c?.[1] ?? null, rota: `/dashboard/projetos/oportunidades/${o.id}`,
      })
    }
    setItens(lista)
    setLoading(false)
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  // posição aproximada (centro da cidade) para quem não tem GPS. UF ausente e nome repetido no Brasil: usa a UF mais
  // comum entre as obras da empresa; sem como decidir, fica fora do mapa (melhor nada do que um ponto errado).
  const itensPos: Item[] = useMemo(() => {
    if (!municipios) return itens
    const ufs: Record<string, number> = {}
    for (const i of itens) { const [, u] = separarCidade(i.cidade, i.uf); if (u) ufs[u] = (ufs[u] ?? 0) + 1 }
    const ufComum = Object.entries(ufs).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return itens.map((i) => {
      if (i.lat != null || !i.cidade.trim()) return i
      const [nome, uf] = separarCidade(i.cidade, i.uf)
      const chave = normNome(nome)
      const ops = municipios[APELIDOS[chave] ?? chave]
      if (!ops?.length) return i
      const alvo = (uf && ops.find((o) => o[2] === uf)) || (ops.length === 1 ? ops[0] : null) || (ufComum ? ops.find((o) => o[2] === ufComum) : null)
      if (!alvo) return i
      const [dy, dx] = deslocar(i.id)
      return { ...i, aproxLat: alvo[0] + dy, aproxLng: alvo[1] + dx }
    })
  }, [itens, municipios])

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return itensPos.filter((i) => fases.includes(i.fase)
      && (!soSemLocal || i.lat == null)
      && (!q || `${i.titulo} ${i.cliente} ${i.cidade}`.toLowerCase().includes(q)))
  }, [itensPos, fases, busca, soSemLocal])

  const pontos: PontoMapa[] = useMemo(() => filtrados
    .filter((i) => (i.lat != null && i.lng != null) || (i.aproxLat != null && i.aproxLng != null))
    .map((i) => {
      const aprox = i.lat == null
      return {
        id: i.id, lat: (aprox ? i.aproxLat : i.lat) as number, lng: (aprox ? i.aproxLng : i.lng) as number, cor: FASE_INFO[i.fase].cor, aprox,
        titulo: `${i.titulo}${i.cliente ? ` · ${i.cliente}` : ''}`,
        detalhe: `${FASE_INFO[i.fase].l}${i.cidade ? ` · ${i.cidade}` : ''}${i.valor != null ? ` · ${brl(i.valor)}` : ''}${aprox ? ' · posição aproximada (centro da cidade, sem GPS)' : ''}`,
        rota: i.rota,
      }
    }), [filtrados])

  const kpi = useMemo(() => {
    const ativos = itens.filter((i) => i.fase !== 'perdida')
    const soma = (f: Fase[]) => itens.filter((i) => f.includes(i.fase)).reduce((s, i) => s + (i.valor ?? 0), 0)
    return {
      total: ativos.length,
      semLocal: itens.filter((i) => i.lat == null && i.fase !== 'perdida').length,
      emOrcamento: soma(['oportunidade', 'orcamento']),
      fechado: soma(['aprovado', 'em_execucao']),
      cidades: new Set(ativos.map((i) => i.cidade.trim().toUpperCase()).filter(Boolean)).size,
    }
  }, [itens])

  const contagem = useMemo(() => Object.fromEntries(FASES.map((f) => [f.v, itens.filter((i) => i.fase === f.v).length])) as Record<Fase, number>, [itens])

  const colunas: ColunaTabela<Item>[] = [
    { chave: 'fase', titulo: 'Fase', ajudaChave: 'projetos.mapa.col_fase', render: (i) => (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span aria-hidden style={{ width: 10, height: 10, borderRadius: 10, background: FASE_INFO[i.fase].cor, display: 'inline-block' }} />
        {FASE_INFO[i.fase].l}
      </span>) },
    { chave: 'titulo', titulo: 'Obra / cliente', ajudaChave: 'projetos.mapa.col_obra', larguraMin: 200, render: (i) => (
      <span><strong style={{ color: TEXTO }}>{i.titulo}</strong>{i.cliente ? <span style={{ color: TEXTM }}> · {i.cliente}</span> : null}</span>) },
    { chave: 'cidade', titulo: 'Cidade', ajudaChave: 'projetos.mapa.col_cidade', render: (i) => i.cidade || '—' },
    { chave: 'valor', titulo: 'Valor', ajudaChave: 'projetos.mapa.col_valor', alinhar: 'fim', render: (i) => brl(i.valor) },
    { chave: 'local', titulo: 'No mapa', ajudaChave: 'projetos.mapa.col_local', render: (i) => (i.lat != null ? 'GPS'
      : i.aproxLat != null ? <span style={{ color: TEXTM }}>centro da cidade</span> : <span style={{ color: TEXTM }}>sem GPS</span>) },
    { chave: 'abrir', titulo: 'Abrir', ajudaChave: 'projetos.mapa.col_abrir', render: (i) => <Link href={i.rota} style={{ color: 'var(--ps-destaque)', fontWeight: 700 }}>Abrir</Link> },
  ]

  const alternarFase = (f: Fase) => setFases((a) => (a.includes(f) ? a.filter((x) => x !== f) : [...a, f]))

  if (!empresa) {
    return (
      <PaginaPremium titulo="Mapa de obras" ajudaChave="projetos.mapa.tela" subtitulo="Hub de Projetos · onde a empresa atua">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as obras no mapa." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium titulo="Mapa de obras" ajudaChave="projetos.mapa.tela" subtitulo="Todas as obras, orçamentos e oportunidades no mapa, com a fase de cada um">
      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi carregando={loading} itens={[
          { rotulo: 'Obras e negócios ativos', valor: String(kpi.total), apoio: `${kpi.cidades} cidade(s)`, ajudaChave: 'projetos.mapa.kpi_total' },
          { rotulo: 'Em oportunidade / orçamento', valor: brl(kpi.emOrcamento), ajudaChave: 'projetos.mapa.kpi_em_orcamento' },
          { rotulo: 'Aprovado / em execução', valor: brl(kpi.fechado), ajudaChave: 'projetos.mapa.kpi_fechado' },
          { rotulo: 'Sem localização', valor: String(kpi.semLocal), apoio: 'grave o GPS na oportunidade ou no orçamento', ajudaChave: 'projetos.mapa.kpi_sem_local' },
        ]} />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 'var(--ps-space-3, 12px)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
          Fases <AjudaCampo chave="projetos.mapa.filtro_fase" rota={ROTA} />
        </span>
        {FASES.map((f) => {
          const on = fases.includes(f.v)
          return (
            <button key={f.v} type="button" onClick={() => alternarFase(f.v)} aria-pressed={on} data-testid={`mapa-fase-${f.v}`}
              style={{ ...chip, background: on ? SUPERF : 'transparent', opacity: on ? 1 : 0.55 }}>
              <span aria-hidden style={{ width: 10, height: 10, borderRadius: 10, background: f.cor, display: 'inline-block' }} />
              {f.l} · {contagem[f.v] ?? 0}
            </button>
          )
        })}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 260px', maxWidth: 420 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
            Buscar <AjudaCampo chave="projetos.mapa.busca" rota={ROTA} />
          </span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Obra, cliente ou cidade" style={inp} data-testid="mapa-busca" />
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO, cursor: 'pointer', marginTop: 18 }}>
          <input type="checkbox" checked={soSemLocal} onChange={(e) => setSoSemLocal(e.target.checked)} style={{ width: 18, height: 18 }} data-testid="mapa-sem-local" />
          Só os sem localização
          <AjudaCampo chave="projetos.mapa.so_sem_local" rota={ROTA} />
        </label>
      </div>

      {erro ? <div role="alert" style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>{erro}</div> : null}

      {!soSemLocal ? (
        <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
          <MapaObras pontos={pontos} />
          <div style={{ marginTop: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span aria-hidden style={{ width: 12, height: 12, borderRadius: 12, background: TEXTM, display: 'inline-block' }} /> ponto cheio = GPS da obra
            <span aria-hidden style={{ width: 12, height: 12, borderRadius: 12, border: `3px solid ${TEXTM}`, display: 'inline-block', boxSizing: 'border-box', marginLeft: 8 }} /> ponto vazado = sem GPS, no centro da cidade
            <AjudaCampo chave="projetos.mapa.legenda_aprox" rota={ROTA} />
          </div>
          {!loading && pontos.length === 0 ? (
            <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>
              Nenhuma obra com localização nestes filtros. Grave o GPS na nova oportunidade ou no orçamento (botão “Capturar localização da obra”) para ela aparecer aqui.
            </div>
          ) : null}
        </div>
      ) : null}

      <TabelaPremium<Item>
        colunas={colunas}
        linhas={filtrados}
        chaveLinha={(i) => i.id}
        carregando={loading}
        vazio={<EstadoVazio titulo="Nada para mostrar" descricao="Nenhuma obra, orçamento ou oportunidade com estes filtros." />}
      />
    </PaginaPremium>
  )
}

const chip: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: `1px solid ${BORDA}`, borderRadius: 999, padding: '6px 12px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO, cursor: 'pointer', minHeight: 36 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
