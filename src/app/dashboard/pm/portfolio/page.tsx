'use client'
// PORTFOLIO (P&M). Jobs publicados (entregas concluídas) por cliente/período. Galeria simples.
// Escopo por company_id (RD-45). RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco),
// sem hex/largura/fonte solta no chrome e sem emoji como ícone. Code: desenvolvedor_4_g.
// Capa real da entrega: usa a 1ª imagem de agency_jobs.arquivos quando houver (fallback para o ícone por tipo).
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { Palette, Clapperboard, Megaphone, ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Data do banco (ISO/aaaa-mm-dd) na língua do usuário (dd/mm/aaaa). Sem parse por fuso: só reordena os campos da data
// pura, para não cair no dia anterior. Devolve o original quando o formato não for reconhecido.
const dataBR = (iso: string | null | undefined) => {
  const s = (iso ?? '').trim(); if (!s) return ''
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s
}

type Arquivo = { url?: string | null; nome?: string | null }
type Job = { id: string; titulo: string; tipo: string | null; valor_job: number | null; cliente_id: string | null; data_entrega: string | null; data_prazo: string | null; arquivos: Arquivo[] | null }
type Cli = { id: string; nome: string; nome_fantasia: string | null }

const IMG_RE = /\.(png|jpe?g|webp|gif|svg|avif)(\?|#|$)/i
const iconeTipo = (tipo: string | null): ReactNode => (tipo === 'design' ? <Palette size={46} strokeWidth={1.5} aria-hidden /> : tipo === 'video' ? <Clapperboard size={46} strokeWidth={1.5} aria-hidden /> : <Megaphone size={46} strokeWidth={1.5} aria-hidden />)
const rotuloTipo = (tipo: string | null) => (tipo === 'design' ? 'Design' : tipo === 'video' ? 'Vídeo' : 'Campanha')
// Paleta da capa gerada por tipo (vitrine — gradiente decorativo da miniatura). RD-106: só tokens --ps-* (nunca hex
// cravado); cada tipo usa um par de cores do gráfico da marca, e o selo um tom claro do mesmo par (color-mix).
const capaTema = (tipo: string | null) =>
  tipo === 'design' ? { a: 'var(--ps-grafico-1)', b: 'var(--ps-grafico-2)', ac: 'color-mix(in srgb, var(--ps-grafico-1) 22%, var(--ps-superficie))' }
  : tipo === 'video' ? { a: 'var(--ps-grafico-5)', b: 'var(--ps-grafico-6)', ac: 'color-mix(in srgb, var(--ps-grafico-5) 22%, var(--ps-superficie))' }
  : { a: 'var(--ps-grafico-3)', b: 'var(--ps-grafico-4)', ac: 'color-mix(in srgb, var(--ps-grafico-3) 22%, var(--ps-superficie))' }
// Variação sutil do ângulo do gradiente por job (0..20), para dois cards do mesmo tipo não ficarem idênticos.
function anguloJob(id: string): number { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 21; return 110 + h }
// 1ª imagem anexada ao job (por extensão do nome ou da url); null quando não há.
function capaDoJob(j: Job): string | null {
  const arr = Array.isArray(j.arquivos) ? j.arquivos : []
  for (const a of arr) {
    const u = (a?.url ?? '').trim(); const n = (a?.nome ?? '').trim()
    if (u && (IMG_RE.test(n) || IMG_RE.test(u))) return u
  }
  return null
}

function Capa({ job }: { job: Job }) {
  const [erro, setErro] = useState(false)
  const url = capaDoJob(job)
  const wrap: CSSProperties = { position: 'relative', height: 132, overflow: 'hidden' }
  if (url && !erro) {
    return (
      <div style={wrap}>
        <img src={url} alt={`Capa da entrega: ${job.titulo}`} loading="lazy" referrerPolicy="no-referrer"
          onError={() => setErro(true)} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </div>
    )
  }
  // Capa gerada (sem imagem anexada): gradiente + ícone grande + selo do tipo — vitrine com cara boa já no DEMO.
  const t = capaTema(job.tipo)
  return (
    <div style={{ ...wrap, background: `linear-gradient(${anguloJob(job.id)}deg, ${t.a}, ${t.b})` }}
      aria-label={`Entrega sem imagem anexada — capa gerada (${rotuloTipo(job.tipo)})`} title="Capa gerada — anexe a imagem da entrega no job para usá-la aqui">
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(120% 90% at 82% 14%, color-mix(in srgb, var(--ps-contraste) 20%, transparent), transparent 55%)' }} />
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ps-contraste)', filter: 'drop-shadow(0 2px 10px color-mix(in srgb, var(--ps-texto) 28%, transparent))' }}>{iconeTipo(job.tipo)}</div>
      <span style={{ position: 'absolute', top: 8, left: 8, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: t.a, background: t.ac, padding: '3px 8px', borderRadius: 999 }}>{rotuloTipo(job.tipo)}</span>
    </div>
  )
}

export default function PortfolioPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([]); const [clientes, setClientes] = useState<Cli[]>([]); const [loading, setLoading] = useState(true)
  const [fCli, setFCli] = useState('todos')

  useEffect(() => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    Promise.all([
      supabase.from('agency_jobs').select('id, titulo, tipo, valor_job, cliente_id, data_entrega, data_prazo, arquivos').eq('company_id', empresa).in('status', ['publicado', 'concluida']).is('excluido_em', null).order('data_prazo', { ascending: false }),
      supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa),
    ]).then(([j, c]) => { setJobs((j.data ?? []) as Job[]); setClientes((c.data ?? []) as Cli[]); setLoading(false) })
  }, [empresa])

  const nomeCli = (id: string | null) => { const c = clientes.find((x) => x.id === id); return c ? (c.nome_fantasia ?? c.nome) : '—' }
  const filtrados = useMemo(() => fCli === 'todos' ? jobs : jobs.filter((j) => j.cliente_id === fCli), [jobs, fCli])
  const totalValor = useMemo(() => filtrados.reduce((s, j) => s + (Number(j.valor_job) || 0), 0), [filtrados])

  const filtro = (
    <div className="inline-flex items-center" style={{ gap: 2 }}>
      <select aria-label="Filtrar por cliente" value={fCli} onChange={(e) => setFCli(e.target.value)} style={inp}>
        <option value="todos">Todos os clientes</option>
        {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome_fantasia ?? c.nome}</option>)}
      </select>
      <AjudaCampo chave="pm.portfolio.filtro_cliente" />
    </div>
  )

  if (!empresa) {
    return (
      <PaginaPremium titulo="Portfolio" subtitulo="Entregas publicadas por cliente.">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as entregas publicadas." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium titulo="Portfolio" subtitulo="Entregas publicadas por cliente." acaoPrincipal={filtro}>
      {loading ? (
        <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div>
      ) : filtrados.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma entrega publicada ainda"
          descricao="Publique um job na Pauta para ele aparecer aqui, com capa e cliente."
          acao={(
            <Link href="/dashboard/pm/pauta" className="inline-flex items-center" style={{ gap: 'var(--ps-space-2)', padding: '10px 20px', borderRadius: 'var(--ps-raio-botao)', background: 'var(--ps-destaque)', color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 600, fontSize: 'var(--ps-fs-sm)', textDecoration: 'none' }}>
              Abrir a Pauta
            </Link>
          )}
        />
      ) : (
        <>
          <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-1)', margin: '0 0 var(--ps-space-2)', fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
            <span>{filtrados.length} {filtrados.length === 1 ? 'entrega' : 'entregas'}{totalValor > 0 ? ` · ${brl(totalValor)}` : ''}</span>
            <AjudaCampo chave="pm.portfolio.contador" />
            <span className="inline-flex items-center" style={{ marginLeft: 'auto', gap: 'var(--ps-space-1)' }}>
              Prévia da entrega
              <AjudaCampo chave="pm.portfolio.capa" />
            </span>
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px,1fr))', gap: 'var(--ps-space-3)' }}>
            {filtrados.map((j) => (
              <Link key={j.id} href={`/dashboard/pm/pauta?job=${j.id}`} title={`Abrir o job: ${j.titulo}`}
                aria-label={`Abrir o job ${j.titulo}`}
                style={{ background: 'var(--ps-superficie)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', overflow: 'hidden', display: 'block', color: 'inherit', textDecoration: 'none' }}>
                <Capa job={j} />
                <div style={{ padding: '10px 12px' }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)' }}>{j.titulo}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{nomeCli(j.cliente_id)}{j.valor_job ? ` · ${brl(Number(j.valor_job))}` : ''}</div>
                  {j.data_entrega ? <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>entregue em {dataBR(j.data_entrega)}</div>
                    : j.data_prazo ? <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>prazo {dataBR(j.data_prazo)}</div> : null}
                  <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-destaque)', fontWeight: 600, marginTop: 6, gap: 'var(--ps-space-1)' }}>Abrir job<ArrowRight size={14} strokeWidth={2} aria-hidden /></div>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </PaginaPremium>
  )
}
const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', minHeight: 40, background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }
