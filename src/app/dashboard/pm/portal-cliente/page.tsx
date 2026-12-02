'use client'
// P&M · Portal e relatório ao cliente (tela 119) — FATIA 1 (CEO 30/11, pedido da Pdois · sugestão 5456:
// "o cliente acompanha as produções"). Antes era "em breve"; agora o portal mostra, SÓ LEITURA, os jobs do
// cliente e as peças já entregues, para ele acompanhar o andamento e o que já saiu. As próximas fatias trazem
// o acesso por link do próprio cliente e o relatório mensal.
// Saldo do fee (fatia 2): KPI do mês com o escopo contratado × produzido dos fees recorrentes, lido da RPC já
// existente da tela de Fees (fn_pm_fee_queima) — leitura pura, uma chamada, RLS por empresa.
// Leitura pura: nenhuma ação altera dado (a aprovação de job continua em /dashboard/pm/aprovacao). RLS por empresa.
// RD-106: casco PaginaPremium + FaixaKpi + TabelaPremium + EstadosTela; só tokens --ps-*; ícones lucide; sem migration.
import { useEffect, useMemo, useState } from 'react'
import { LayoutDashboard, ExternalLink, Hourglass, Clock } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi, type KpiBloco } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'

type Job = {
  id: string
  titulo: string | null
  numero: number | null
  cliente_id: string | null
  status: string
  data_prazo: string | null
}
type Cli = { id: string; nome: string; nome_fantasia: string | null }
type PecaMin = { job_id: string; link_nuvem: string | null }
// Saldo do fee do mês (agregado da empresa): soma do escopo contratado × produzido dos fees recorrentes com limite.
type FeeSaldo = { contratado: number; criados: number; itensLimite: number; estouro: number }

// Status que fazem sentido PARA O CLIENTE ver (o backlog interno "não iniciada" fica de fora do portal).
const CLIENTE_VISIVEL = ['em_aprovacao', 'em_producao', 'aguardando', 'publicado', 'concluida']
const ENTREGUE = ['publicado', 'concluida']

const STATUS_ROTULO: Record<string, string> = {
  em_aprovacao: 'Aguardando aprovação',
  em_producao: 'Em produção',
  aguardando: 'Aguardando',
  publicado: 'Entregue',
  concluida: 'Entregue',
}
// cor do selo pelos tokens do kit (semáforo FIXO + destaque da marca); nada cravado
function statusCor(status: string): { fundo: string; texto: string } {
  if (ENTREGUE.includes(status)) return { fundo: 'color-mix(in srgb, var(--ps-verde) 18%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  if (status === 'em_aprovacao') return { fundo: 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  return { fundo: 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
}

function dataCurta(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR')
}

export default function PortalClientePage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [clientes, setClientes] = useState<Cli[]>([])
  const [pecasPorJob, setPecasPorJob] = useState<Record<string, PecaMin[]>>({})
  const [feeSaldo, setFeeSaldo] = useState<FeeSaldo | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(false)

  async function carregar() {
    if (!empresa) { setCarregando(false); return }
    setCarregando(true); setErro(false)
    try {
      const j = await supabase.from('agency_jobs')
        // RD-98 p4: não lista job com exclusão rastreável (excluido_em).
        .select('id, titulo, numero, cliente_id, status, data_prazo')
        .eq('company_id', empresa).is('excluido_em', null)
        .in('status', CLIENTE_VISIVEL).order('data_prazo', { nullsFirst: false })
      if (j.error) throw j.error
      const jobsData = (j.data ?? []) as Job[]

      // Nomes só dos clientes REFERENCIADOS (evita estourar 1000 linhas do PostgREST em empresa grande).
      const ids = Array.from(new Set(jobsData.map((x) => x.cliente_id).filter((v): v is string => !!v)))
      let clientesData: Cli[] = []
      if (ids.length) {
        const { data: cl } = await supabase.from('agency_clientes')
          .select('id, nome, nome_fantasia').eq('company_id', empresa).in('id', ids)
        clientesData = (cl ?? []) as Cli[]
      }

      // Peças entregues (aprovadas) pela RPC já existente da Biblioteca — leitura, RLS por empresa.
      const pmap: Record<string, PecaMin[]> = {}
      const { data: pd } = await supabase.rpc('fn_agency_biblioteca_pecas_listar', { p_cliente_id: null })
      const pecas = (pd && (pd as { pecas?: PecaMin[] }).pecas) || []
      for (const p of pecas as PecaMin[]) {
        if (!p.job_id) continue
        ;(pmap[p.job_id] ??= []).push(p)
      }

      // Saldo do fee do mês (fn_pm_fee_queima, uma chamada): se a RPC não responder, o KPI só não aparece —
      // não derruba o resto do portal.
      let saldo: FeeSaldo | null = null
      const fq = await supabase.rpc('fn_pm_fee_queima', { p_company_id: empresa })
      const fqr = fq.data as { ok?: boolean; fees?: { contratado: number; criados: number; n_itens_limite: number; n_estouro: number }[] } | null
      if (!fq.error && fqr?.ok && Array.isArray(fqr.fees)) {
        saldo = fqr.fees.reduce<FeeSaldo>((a, f) => ({
          contratado: a.contratado + (Number(f.contratado) || 0),
          criados: a.criados + (Number(f.criados) || 0),
          itensLimite: a.itensLimite + (Number(f.n_itens_limite) || 0),
          estouro: a.estouro + (Number(f.n_estouro) || 0),
        }), { contratado: 0, criados: 0, itensLimite: 0, estouro: 0 })
      }

      setJobs(jobsData); setClientes(clientesData); setPecasPorJob(pmap); setFeeSaldo(saldo)
    } catch {
      setErro(true); setJobs([]); setClientes([]); setPecasPorJob({}); setFeeSaldo(null)
    } finally {
      setCarregando(false)
    }
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps

  const nomeCli = (id: string | null) => {
    if (!id) return 'Sem cliente vinculado'
    const c = clientes.find((x) => x.id === id)
    return c ? (c.nome_fantasia ?? c.nome) : 'Cliente não encontrado'
  }

  const kpis = useMemo<KpiBloco[]>(() => {
    const aprov = jobs.filter((x) => x.status === 'em_aprovacao').length
    const prod = jobs.filter((x) => x.status === 'em_producao').length
    const entr = jobs.filter((x) => ENTREGUE.includes(x.status)).length
    const itens: KpiBloco[] = [
      { rotulo: 'Aguardando aprovação', valor: String(aprov), apoio: 'peças que esperam seu aval' },
      { rotulo: 'Em produção', valor: String(prod), apoio: 'em andamento na agência' },
      { rotulo: 'Entregues', valor: String(entr), apoio: 'já publicadas/concluídas' },
    ]
    // Saldo do fee do mês: só quando há escopo com limite contratado (fee recorrente). "produzidos de contratados".
    if (feeSaldo && feeSaldo.itensLimite > 0) {
      const restante = feeSaldo.contratado - feeSaldo.criados
      itens.push({
        rotulo: 'Saldo do fee (mês)',
        valor: String(restante),
        apoio: feeSaldo.estouro > 0
          ? `${feeSaldo.criados} de ${feeSaldo.contratado} produções · acima do contrato`
          : `${feeSaldo.criados} de ${feeSaldo.contratado} produções do escopo usadas`,
        ajudaChave: 'pm.contratos.fee_queima',
      })
    }
    return itens
  }, [jobs, feeSaldo])

  const colunas: ColunaTabela<Job>[] = [
    { chave: 'cliente', titulo: 'Cliente', render: (l) => nomeCli(l.cliente_id) },
    {
      chave: 'job', titulo: 'Produção',
      render: (l) => (
        <span style={{ fontWeight: 600, color: 'var(--ps-estrutura)' }}>
          {l.numero != null ? `#${l.numero} · ` : ''}{l.titulo || 'Sem título'}
        </span>
      ),
    },
    {
      chave: 'status', titulo: 'Situação',
      render: (l) => {
        const c = statusCor(l.status)
        return (
          <span style={{ display: 'inline-block', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: c.fundo, color: c.texto, textTransform: 'uppercase', letterSpacing: 0.3 }}>
            {STATUS_ROTULO[l.status] ?? l.status}
          </span>
        )
      },
    },
    { chave: 'prazo', titulo: 'Prazo', alinhar: 'centro', render: (l) => dataCurta(l.data_prazo) },
    {
      chave: 'pecas', titulo: 'Peças entregues', alinhar: 'centro',
      render: (l) => {
        const ps = pecasPorJob[l.id] ?? []
        if (!ps.length) return <span style={{ color: 'var(--ps-texto-suave)' }}>—</span>
        const comLink = ps.find((p) => p.link_nuvem)
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ps-estrutura)' }}>
            {ps.length}
            {comLink?.link_nuvem && (
              <a href={comLink.link_nuvem} target="_blank" rel="noopener noreferrer"
                 style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--ps-destaque)', textDecoration: 'none', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600 }}>
                <ExternalLink size={13} aria-hidden /> abrir
              </a>
            )}
          </span>
        )
      },
    },
  ]

  return (
    <PaginaPremium titulo="Portal do cliente" subtitulo="P&M · o cliente acompanha as produções (só leitura)">
      {!empresa ? (
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as produções do cliente." icone={<LayoutDashboard size={28} strokeWidth={1.75} />} />
      ) : erro ? (
        <ErroAmigavel aoTentar={() => void carregar()} />
      ) : (
        <>
          <FaixaKpi itens={kpis} carregando={carregando} />
          <div style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
            {carregando ? (
              <Esqueleto linhas={6} />
            ) : (
              <TabelaPremium<Job>
                colunas={colunas}
                linhas={jobs}
                chaveLinha={(l) => l.id}
                vazio={
                  <EstadoVazio
                    titulo="Nenhuma produção para mostrar"
                    descricao="Quando houver jobs em produção, em aprovação ou entregues, eles aparecem aqui para o cliente acompanhar."
                    icone={<Hourglass size={28} strokeWidth={1.75} />}
                  />
                }
              />
            )}
          </div>
          <p style={{ marginTop: 'var(--ps-space-4, 16px)', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Clock size={13} aria-hidden /> Em breve nesta tela: acesso do próprio cliente por link e o relatório mensal.
          </p>
        </>
      )}
    </PaginaPremium>
  )
}
