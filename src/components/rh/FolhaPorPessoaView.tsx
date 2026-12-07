'use client'

// Indústria · RH · Pessoas › aba "Folha por pessoa" (CEO 07/12). A folha do mês, pessoa a pessoa, com horas pagas,
// custo da empresa e CUSTO/HORA. Tudo vem das RPCs fn_folha_por_pessoa (mês) e fn_folha_pessoa_detalhe (painel lateral),
// SECURITY DEFINER com a guarda fn__pode_ver_folha (só RH e diretoria) e log de abertura. Nada de select solto em
// folha_competencia/folha_verba aqui (o PostgREST corta em 1.000 linhas). Tela cheia (sem largura de formulário).
// Padrão de tela PS (RD-106): casco PaginaPremium, só tokens --ps-*, 5 tamanhos de fonte (--ps-fs-xs/sm/base/lg/xl),
// números em pt-BR, "?" em todo filtro, indicador, coluna e ação (RD-95).
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import * as XLSX from 'xlsx'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowUp, Download, Lock, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { corSerie } from '@/theme/grafico-tema'
import { carregarFolhaPorPessoa, type FolhaMes, type PessoaFolha, type Totais } from '@/lib/folha/porPessoa'

const ROTA = '/dashboard/industrial/rh/pessoas'
const TXT = 'var(--ps-texto)', SUAVE = 'var(--ps-texto-suave)', LINHA = 'var(--ps-borda)', SUP = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)', DEST = 'var(--ps-destaque)', VERM = 'var(--ps-vermelho)'
const ZEBRA = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'
const SEL = 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))'
const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)', xl: 'var(--ps-fs-xl, 28px)' }

const brl = (n: number | null | undefined) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (n: number | null | undefined, casas = 1) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas })
const fmtComp = (d: string) => { const [y, m] = d.slice(0, 7).split('-'); return `${m}/${y}` }

type ColKey = 'matricula' | 'nome' | 'funcao' | 'setor' | 'horas_pagas' | 'salario_base' | 'total_proventos' | 'inss_empregado' | 'irrf'
  | 'outros_descontos' | 'liquido' | 'fgts' | 'encargos_empresa' | 'custo_total' | 'custo_hora'
type Col = { k: ColKey; t: string; ajuda: string; dinheiro?: boolean; horas?: boolean; texto?: boolean; destaque?: boolean }
const COLS: Col[] = [
  { k: 'matricula', t: 'Matrícula', ajuda: 'industrial.rh.folha_pessoa.col.matricula', texto: true },
  { k: 'nome', t: 'Nome', ajuda: 'industrial.rh.folha_pessoa.col.nome', texto: true },
  { k: 'funcao', t: 'Função', ajuda: 'industrial.rh.folha_pessoa.col.funcao', texto: true },
  { k: 'setor', t: 'Setor', ajuda: 'industrial.rh.folha_pessoa.col.setor', texto: true },
  { k: 'horas_pagas', t: 'Horas pagas', ajuda: 'industrial.rh.folha_pessoa.col.horas_pagas', horas: true },
  { k: 'salario_base', t: 'Salário base', ajuda: 'industrial.rh.folha_pessoa.col.salario_base', dinheiro: true },
  { k: 'total_proventos', t: 'Proventos', ajuda: 'industrial.rh.folha_pessoa.col.proventos', dinheiro: true },
  { k: 'inss_empregado', t: 'INSS', ajuda: 'industrial.rh.folha_pessoa.col.inss', dinheiro: true },
  { k: 'irrf', t: 'IRRF', ajuda: 'industrial.rh.folha_pessoa.col.irrf', dinheiro: true },
  { k: 'outros_descontos', t: 'Outros desc.', ajuda: 'industrial.rh.folha_pessoa.col.outros_descontos', dinheiro: true },
  { k: 'liquido', t: 'Líquido', ajuda: 'industrial.rh.folha_pessoa.col.liquido', dinheiro: true },
  { k: 'fgts', t: 'FGTS', ajuda: 'industrial.rh.folha_pessoa.col.fgts', dinheiro: true },
  { k: 'encargos_empresa', t: 'Encargos empresa', ajuda: 'industrial.rh.folha_pessoa.col.encargos_empresa', dinheiro: true },
  { k: 'custo_total', t: 'Custo total', ajuda: 'industrial.rh.folha_pessoa.col.custo_total', dinheiro: true, destaque: true },
  { k: 'custo_hora', t: 'Custo/hora', ajuda: 'industrial.rh.folha_pessoa.col.custo_hora', dinheiro: true, destaque: true },
]
const TOTAL_DE: Partial<Record<ColKey, keyof Totais>> = {
  horas_pagas: 'horas_pagas', salario_base: 'salario_base', total_proventos: 'total_proventos', inss_empregado: 'inss_empregado',
  irrf: 'irrf', outros_descontos: 'outros_descontos', liquido: 'liquido', fgts: 'fgts', encargos_empresa: 'encargos_empresa',
  custo_total: 'custo_total', custo_hora: 'custo_hora_medio',
}

export function FolhaPorPessoaView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [comp, setComp] = useState<string | null>(null)
  const [setor, setSetor] = useState<string>('')
  const [busca, setBusca] = useState('')
  const [dados, setDados] = useState<FolhaMes | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [semAcesso, setSemAcesso] = useState(false)
  const [ordem, setOrdem] = useState<{ k: ColKey; asc: boolean }>({ k: 'custo_total', asc: false })
  const [aberta, setAberta] = useState<PessoaFolha | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) return
    setCarregando(true); setErro(null)
    const { data, error } = await carregarFolhaPorPessoa(empresa, comp, setor || null)
    setCarregando(false)
    if (error) {
      if (error.code === '42501') { setSemAcesso(true); setDados(null); return }
      setErro(erroAmigavel(error, 'Não foi possível carregar a folha por pessoa.')); return
    }
    setSemAcesso(false)
    const d = data as FolhaMes
    setDados(d)
    if (!comp && d?.competencia) setComp(d.competencia)
  }, [empresa, comp, setor])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const l = (dados?.pessoas ?? []).filter((p) => !q || String(p.matricula).includes(q) || (p.nome ?? '').toLowerCase().includes(q))
    const { k, asc } = ordem
    const col = COLS.find((c) => c.k === k)
    return [...l].sort((a, b) => {
      const va = a[k], vb = b[k]
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      const r = col?.texto && k !== 'matricula' ? String(va).localeCompare(String(vb), 'pt-BR') : Number(va) - Number(vb)
      return asc ? r : -r
    })
  }, [dados, busca, ordem])

  // com busca, o rodapé soma só o que está na tela; sem busca, usa os totais do banco
  const totais: Totais | null = useMemo(() => {
    if (!dados) return null
    if (!busca.trim()) return dados.totais
    const s = (f: (p: PessoaFolha) => number | null) => linhas.reduce((a, p) => a + (Number(f(p)) || 0), 0)
    const custoComHoras = linhas.filter((p) => p.horas_pagas > 0).reduce((a, p) => a + (Number(p.custo_total) || 0), 0)
    const horas = s((p) => p.horas_pagas)
    return {
      pessoas: linhas.length, custo_total: s((p) => p.custo_total), horas_pagas: horas, custo_hora_medio: horas > 0 ? custoComHoras / horas : null,
      salario_base: s((p) => p.salario_base), total_proventos: s((p) => p.total_proventos), inss_empregado: s((p) => p.inss_empregado),
      irrf: s((p) => p.irrf), outros_descontos: s((p) => p.outros_descontos), liquido: s((p) => p.liquido), fgts: s((p) => p.fgts),
      encargos_empresa: s((p) => p.encargos_empresa), n_estimados: linhas.filter((p) => p.estimado).length,
      n_mascarados: linhas.filter((p) => p.mascarado).length, n_sem_horas: linhas.filter((p) => p.sem_horas).length,
    }
  }, [dados, busca, linhas])

  function exportarExcel() {
    if (!dados?.competencia) return
    const cab = [...COLS.map((c) => c.t), 'Observações']
    const corpo = linhas.map((p) => [...COLS.map((c) => {
      const v = p[c.k]
      return v == null ? '' : c.texto ? String(v) : Number(v)
    }), selos(p).join(' · ')])
    const rod = totais ? [...COLS.map((c, i) => {
      if (i === 0) return 'TOTAL'
      if (i === 1) return `${totais.pessoas} pessoas`
      const t = TOTAL_DE[c.k]
      return t ? Number(totais[t] ?? 0) : ''
    }), ''] : []
    const ws = XLSX.utils.aoa_to_sheet([cab, ...corpo, rod])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, `Folha ${fmtComp(dados.competencia).replace('/', '-')}`)
    XLSX.writeFile(wb, `folha-por-pessoa-${dados.competencia.slice(0, 7)}${setor ? `-${setor}` : ''}.xlsx`)
  }

  if (!empresa) {
    return <Casca><Aviso titulo="Selecione uma empresa" texto="A folha é por empresa. Escolha uma empresa específica no seletor do topo." /></Casca>
  }
  if (semAcesso) {
    return <Casca><Aviso titulo="Acesso restrito ao RH" texto="Salários e folha de pagamento são visíveis apenas ao RH e à diretoria. Se você precisa deste acesso, fale com o RH." /></Casca>
  }

  const acao = (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <button type="button" onClick={exportarExcel} disabled={!linhas.length} style={{ ...btnPri, opacity: linhas.length ? 1 : 0.5 }} data-testid="folha-pessoa-exportar">
        <Download size={15} aria-hidden /> Exportar Excel
      </button>
      <AjudaCampo chave="industrial.rh.folha_pessoa.exportar" rota={ROTA} />
    </span>
  )

  return (
    <Casca acao={acao}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', alignItems: 'flex-end', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <Filtro rotulo="Competência" ajuda="industrial.rh.folha_pessoa.filtro.competencia">
          <select value={comp ?? ''} onChange={(e) => { setComp(e.target.value || null); setAberta(null) }} style={campo} data-testid="folha-pessoa-competencia">
            {(dados?.competencias ?? []).map((c) => <option key={c} value={c}>{fmtComp(c)}</option>)}
          </select>
        </Filtro>
        <Filtro rotulo="Setor" ajuda="industrial.rh.folha_pessoa.filtro.setor">
          <select value={setor} onChange={(e) => { setSetor(e.target.value); setAberta(null) }} style={campo} data-testid="folha-pessoa-setor">
            <option value="">Todos os setores</option>
            {(dados?.setores ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Filtro>
        <Filtro rotulo="Buscar" ajuda="industrial.rh.folha_pessoa.filtro.busca">
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou matrícula" style={{ ...campo, minWidth: 220 }} data-testid="folha-pessoa-busca" />
        </Filtro>
        <span style={{ fontSize: FS.xs, color: SUAVE, display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          <Lock size={13} aria-hidden /> Dado sensível (RH). Cada abertura fica registrada.
        </span>
      </div>

      {erro && <div style={{ ...caixa, color: VERM, marginBottom: 12, fontSize: FS.sm }}>{erro}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <Kpi t="Pessoas" v={num(totais?.pessoas ?? 0, 0)} ajuda="industrial.rh.folha_pessoa.kpi.pessoas" />
        <Kpi t="Custo total" v={brl(totais?.custo_total ?? 0)} ajuda="industrial.rh.folha_pessoa.kpi.custo_total" destaque
          nota={totais?.n_estimados ? `${num(totais.n_estimados, 0)} com custo estimado (falta o Encargos)` : undefined} />
        <Kpi t="Custo/hora médio" v={brl(totais?.custo_hora_medio ?? null)} ajuda="industrial.rh.folha_pessoa.kpi.custo_hora" destaque nota="ponderado: Σ custo ÷ Σ horas" />
        <Kpi t="Horas pagas" v={`${num(totais?.horas_pagas ?? 0, 0)} h`} ajuda="industrial.rh.folha_pessoa.kpi.horas_pagas"
          nota={totais?.n_sem_horas ? `${num(totais.n_sem_horas, 0)} sem horas (fora do custo/hora)` : undefined} />
      </div>

      <div style={{ ...caixa, padding: 0, overflow: 'auto', maxHeight: 'calc(100vh - 300px)', minHeight: 320 }} data-testid="folha-pessoa-tabela">
        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: FS.sm, minWidth: 1500 }}>
          <thead>
            <tr>
              {COLS.map((c) => {
                const on = ordem.k === c.k
                return (
                  <th key={c.k} style={{ ...th, textAlign: c.texto ? 'left' : 'right', color: c.destaque ? TXT : SUAVE }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button type="button" onClick={() => setOrdem((o) => ({ k: c.k, asc: o.k === c.k ? !o.asc : !!c.texto }))}
                        style={{ all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 }} aria-label={`Ordenar por ${c.t}`}>
                        {c.t}{on ? (ordem.asc ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />) : null}
                      </button>
                      <AjudaCampo chave={c.ajuda} rota={ROTA} />
                    </span>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {carregando && !dados ? (
              <tr><td colSpan={COLS.length} style={{ padding: 28, textAlign: 'center', color: SUAVE }}>Carregando a folha…</td></tr>
            ) : linhas.length === 0 ? (
              <tr><td colSpan={COLS.length} style={{ padding: 28, textAlign: 'center', color: SUAVE }}>
                {dados?.competencia ? 'Ninguém com folha neste filtro.' : <>Nenhuma folha importada ainda. <Link href="/dashboard/industrial/folha" style={{ color: DEST, fontWeight: 700 }}>Importar a folha</Link></>}
              </td></tr>
            ) : linhas.map((p, i) => (
              <tr key={p.matricula} onClick={() => setAberta(p)} style={{ cursor: 'pointer', background: aberta?.matricula === p.matricula ? SEL : i % 2 ? ZEBRA : SUP }} data-testid="folha-pessoa-linha">
                {COLS.map((c) => <td key={c.k} style={{ ...td, textAlign: c.texto ? 'left' : 'right', fontWeight: c.destaque ? 700 : 400 }}>{celula(p, c)}</td>)}
              </tr>
            ))}
          </tbody>
          {totais && linhas.length > 0 && (
            <tfoot>
              <tr>
                {COLS.map((c, i) => {
                  const t = TOTAL_DE[c.k]
                  const v = i === 0 ? 'Total' : i === 1 ? `${num(totais.pessoas, 0)} pessoas` : t ? (c.horas ? `${num(Number(totais[t]), 0)} h` : brl(totais[t] as number | null)) : ''
                  return <td key={c.k} style={{ ...tf, textAlign: c.texto ? 'left' : 'right' }}>{v}</td>
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {aberta && empresa && dados?.competencia && (
        <PainelPessoa companyId={empresa} competencia={dados.competencia} pessoa={aberta} onFechar={() => setAberta(null)} />
      )}
    </Casca>
  )
}

function selos(p: PessoaFolha): string[] {
  const s: string[] = []
  if (p.estimado) s.push('estimado')
  if (p.mascarado) s.push('salário oculto no Domínio')
  if (p.so_recibo && !p.estimado) s.push('só Recibo')
  if (p.horas_cadastro) s.push('horas do cadastro')
  if (p.sem_horas) s.push('sem horas')
  return s
}

function celula(p: PessoaFolha, c: Col): ReactNode {
  const v = p[c.k]
  if (c.k === 'nome') {
    const s = selos(p)
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span>{p.nome ?? `matrícula ${p.matricula}`}</span>
        {s.map((x) => <Selo key={x} t={x} />)}
      </span>
    )
  }
  if (c.k === 'matricula') return String(p.matricula)
  if (c.texto) return (v as string | null) ?? '—'
  if (c.horas) return num(v as number, 1)
  if (c.k === 'custo_hora' && v == null) return <span style={{ color: SUAVE }}>—</span>
  return brl(v as number | null)
}

function Selo({ t }: { t: string }) {
  const forte = t === 'estimado' || t === 'salário oculto no Domínio'
  return (
    <span style={{ fontSize: FS.xs, fontWeight: 700, whiteSpace: 'nowrap', padding: '1px 8px', borderRadius: 999,
      color: forte ? 'color-mix(in srgb, var(--ps-destaque) 75%, var(--ps-estrutura))' : SUAVE,
      background: forte ? 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))' : 'color-mix(in srgb, var(--ps-estrutura) 8%, var(--ps-superficie))' }}>
      {t}
    </span>
  )
}

// ---- painel lateral -------------------------------------------------------------------------------------------------
type Verba = { codigo: string; descricao: string | null; referencia: string | null; referencia_horas: number | null; valor: number; tipo: string; secao: string | null }
type Detalhe = {
  ok: boolean; erro?: string; pessoa: PessoaFolha; verbas: Verba[]
  encargos: { remuneracao: number | null; total_geral: number | null; diferenca: number | null; estimado: boolean }
  serie: { competencia: string; custo_total: number | null; horas_pagas: number; custo_hora: number | null; estimado: boolean }[]
}

function PainelPessoa({ companyId, competencia, pessoa, onFechar }: { companyId: string; competencia: string; pessoa: PessoaFolha; onFechar: () => void }) {
  const [d, setD] = useState<Detalhe | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void supabase.rpc('fn_folha_pessoa_detalhe', { p_company_id: companyId, p_matricula: pessoa.matricula, p_competencia: competencia })
      .then(({ data, error }) => {
        if (!vivo) return
        if (error) { setErro(erroAmigavel(error, 'Não foi possível abrir a folha desta pessoa.')); return }
        setErro(null); setD(data as Detalhe)
      })
    return () => { vivo = false }
  }, [companyId, competencia, pessoa.matricula])

  const prov = (d?.verbas ?? []).filter((v) => v.tipo === 'provento')
  const desc = (d?.verbas ?? []).filter((v) => v.tipo === 'desconto')
  const soma = (l: Verba[]) => l.reduce((a, v) => a + (Number(v.valor) || 0), 0)
  const p = d?.pessoa ?? pessoa
  const serie = (d?.serie ?? []).map((s) => ({ mes: fmtComp(s.competencia), custo: Number(s.custo_total) || 0, hora: s.custo_hora == null ? null : Number(s.custo_hora) }))

  return (
    <div role="dialog" aria-label={`Folha de ${pessoa.nome ?? pessoa.matricula}`} style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={onFechar} style={{ position: 'absolute', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 28%, transparent)' }} />
      <aside style={{ position: 'relative', width: 'min(640px, 100vw)', height: '100%', overflowY: 'auto', background: SUP, borderLeft: `1px solid ${LINHA}`, padding: 'var(--ps-space-5, 24px)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }} data-testid="folha-pessoa-painel">
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ fontSize: FS.xs, color: SUAVE, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>Matrícula {p.matricula} · {fmtComp(competencia)}</div>
            <div style={{ fontSize: FS.lg, fontWeight: 700, color: TXT }}>{p.nome ?? '—'}</div>
            <div style={{ fontSize: FS.sm, color: SUAVE }}>{p.funcao ?? 'sem função'} · {p.setor}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>{selos(p).map((x) => <Selo key={x} t={x} />)}</div>
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" style={{ ...btnSec, padding: 8 }}><X size={16} aria-hidden /></button>
        </header>

        {erro && <div style={{ color: VERM, fontSize: FS.sm }}>{erro}</div>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <Kpi t="Custo total" v={brl(p.custo_total)} ajuda="industrial.rh.folha_pessoa.col.custo_total" destaque />
          <Kpi t="Horas pagas" v={`${num(p.horas_pagas, 1)} h`} ajuda="industrial.rh.folha_pessoa.col.horas_pagas" />
          <Kpi t="Custo/hora" v={brl(p.custo_hora)} ajuda="industrial.rh.folha_pessoa.col.custo_hora" destaque />
        </div>

        <Bloco titulo="Proventos" ajuda="industrial.rh.folha_pessoa.painel.verbas">
          <TabelaVerbas l={prov} total={soma(prov)} rotuloTotal="Subtotal proventos" />
        </Bloco>
        <Bloco titulo="Descontos" ajuda="industrial.rh.folha_pessoa.painel.verbas">
          <TabelaVerbas l={desc} total={soma(desc)} rotuloTotal="Subtotal descontos" negativo />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: FS.sm, fontWeight: 700, color: TXT, padding: '8px 4px 0' }}>
            <span>Líquido</span><span>{brl(p.liquido)}</span>
          </div>
        </Bloco>

        <Bloco titulo="Horas do mês" ajuda="industrial.rh.folha_pessoa.painel.horas">
          <Grade itens={[
            ['Normais', p.horas_cadastro ? `${num(p.jornada_cadastro, 1)} h (cadastro)` : `${num(p.horas_normais, 1)} h`],
            ['Noturnas', `${num(p.horas_noturnas, 1)} h`], ['Extras', `${num(p.horas_extras, 1)} h`],
            ['Intervalo', `${num(p.horas_intervalo, 1)} h`], ['Faltas (−)', `${num(p.horas_faltas, 1)} h`],
            ['DSR das faltas (fora da conta)', `${num(p.horas_faltas_dsr, 1)} h`], ['Afastadas (informativo)', `${num(p.horas_afastadas, 1)} h`],
            ['Horas pagas', `${num(p.horas_pagas, 1)} h`],
          ]} />
        </Bloco>

        <Bloco titulo="Encargos da empresa" ajuda="industrial.rh.folha_pessoa.painel.encargos">
          {d?.encargos?.estimado ? (
            <div style={{ fontSize: FS.sm, color: SUAVE }}>Custo <b style={{ color: TXT }}>estimado</b> ({brl(d.encargos.total_geral)}): o Encargos (Excel) deste mês ainda não foi importado.</div>
          ) : (
            <Grade itens={[
              ['Remuneração', brl(d?.encargos?.remuneracao ?? p.remuneracao)], ['Total geral (custo)', brl(d?.encargos?.total_geral ?? p.total_geral)],
              ['Encargos da empresa', brl(d?.encargos?.diferenca ?? p.encargos_empresa)], ['FGTS do mês', brl(p.fgts)],
            ]} />
          )}
        </Bloco>

        <Bloco titulo="Últimos 12 meses" ajuda="industrial.rh.folha_pessoa.painel.grafico">
          <div style={{ height: 240 }}>
            {serie.length === 0 ? <div style={{ fontSize: FS.sm, color: SUAVE }}>Carregando…</div> : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={serie} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={LINHA} vertical={false} />
                  <XAxis dataKey="mes" tick={{ fontSize: FS.xs, fill: SUAVE }} />
                  <YAxis yAxisId="c" tick={{ fontSize: FS.xs, fill: SUAVE }} tickFormatter={(v) => Number(v).toLocaleString('pt-BR', { notation: 'compact' })} />
                  <YAxis yAxisId="h" orientation="right" tick={{ fontSize: FS.xs, fill: SUAVE }} tickFormatter={(v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} />
                  <Tooltip formatter={(v, n) => [brl(Number(v)), n === 'custo' ? 'Custo total' : 'Custo/hora']} />
                  <Legend formatter={(n) => (n === 'custo' ? 'Custo total' : 'Custo/hora')} />
                  <Bar yAxisId="c" dataKey="custo" fill={corSerie(0)} radius={[4, 4, 0, 0]} />
                  <Line yAxisId="h" dataKey="hora" stroke={corSerie(1)} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </Bloco>

        <Bloco titulo="Ficha de custo" ajuda="industrial.rh.folha_pessoa.painel.ficha">
          <div style={{ fontSize: FS.sm, color: TXT, lineHeight: 1.5 }}>
            Custo/hora real da folha: <b>{brl(p.custo_hora)}</b>.{' '}
            {p.ficha_conferida
              ? 'A ficha de custo desta pessoa já foi conferida e não é alterada por esta tela.'
              : p.funcionario_id
                ? <>Use este valor como custo sugerido ao criar ou conferir a ficha em <Link href={`${ROTA}?aba=cadastro`} style={{ color: DEST, fontWeight: 700 }}>Cadastro</Link>.</>
                : 'Esta matrícula ainda não tem cadastro de pessoa; cadastre-a para criar a ficha de custo.'}
          </div>
        </Bloco>
      </aside>
    </div>
  )
}

function TabelaVerbas({ l, total, rotuloTotal, negativo }: { l: Verba[]; total: number; rotuloTotal: string; negativo?: boolean }) {
  if (l.length === 0) return <div style={{ fontSize: FS.sm, color: SUAVE }}>Sem verbas do Recibo neste mês.</div>
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: FS.sm }}>
      <thead><tr>
        <th style={{ ...thP, textAlign: 'left' }}>Verba</th><th style={{ ...thP, textAlign: 'right' }}>Ref./horas</th><th style={{ ...thP, textAlign: 'right' }}>Valor</th>
      </tr></thead>
      <tbody>
        {l.map((v, i) => (
          <tr key={`${v.codigo}-${v.secao ?? ''}-${i}`} style={{ borderTop: `1px solid ${LINHA}` }}>
            <td style={tdP}><span style={{ color: SUAVE }}>{v.codigo}</span> {v.descricao}{v.secao && v.secao !== 'Folha Mensal' ? <span style={{ color: SUAVE }}> · {v.secao}</span> : null}</td>
            <td style={{ ...tdP, textAlign: 'right', color: SUAVE }}>{v.referencia_horas != null ? `${num(v.referencia_horas, 2)} h` : (v.referencia ?? '')}</td>
            <td style={{ ...tdP, textAlign: 'right', color: negativo ? VERM : TXT }}>{brl(v.valor)}</td>
          </tr>
        ))}
        <tr style={{ borderTop: `1px solid ${LINHA}` }}>
          <td style={{ ...tdP, fontWeight: 700 }} colSpan={2}>{rotuloTotal}</td>
          <td style={{ ...tdP, textAlign: 'right', fontWeight: 700, color: negativo ? VERM : TXT }}>{brl(total)}</td>
        </tr>
      </tbody>
    </table>
  )
}

// ---- peças ----------------------------------------------------------------------------------------------------------
function Casca({ children, acao }: { children: ReactNode; acao?: ReactNode }) {
  // tela cheia: a largura de página do casco vira 100% só nesta aba
  return (
    <div style={{ ['--ps-pagina-max' as string]: '100%' } as CSSProperties}>
      <PaginaPremium titulo="Folha por pessoa" subtitulo="Horas pagas, custo da empresa e custo/hora de cada pessoa, mês a mês" ajudaChave="industrial.rh.folha_pessoa.tela" acaoPrincipal={acao}>
        {children}
      </PaginaPremium>
    </div>
  )
}
function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return <div style={{ ...caixa, textAlign: 'center', padding: 28 }}><b style={{ color: TXT, fontSize: FS.base }}>{titulo}</b><div style={{ color: SUAVE, fontSize: FS.sm, marginTop: 6 }}>{texto}</div></div>
}
function Filtro({ rotulo, ajuda, children }: { rotulo: string; ajuda: string; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: FS.xs, fontWeight: 700, color: SUAVE, textTransform: 'uppercase', letterSpacing: 0.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {rotulo}<AjudaCampo chave={ajuda} rota={ROTA} />
      </span>
      {children}
    </label>
  )
}
function Kpi({ t, v, ajuda, destaque, nota }: { t: string; v: string; ajuda: string; destaque?: boolean; nota?: string }) {
  return (
    <div style={{ ...caixa, background: destaque ? 'color-mix(in srgb, var(--ps-destaque) 7%, var(--ps-superficie))' : SUP }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, fontWeight: 700, color: SUAVE, textTransform: 'uppercase', letterSpacing: 0.5 }}>{t}<AjudaCampo chave={ajuda} rota={ROTA} /></div>
      <div style={{ fontSize: FS.xl, fontWeight: 700, color: TXT, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{v}</div>
      {nota && <div style={{ fontSize: FS.xs, color: SUAVE, marginTop: 2 }}>{nota}</div>}
    </div>
  )
}
function Bloco({ titulo, ajuda, children }: { titulo: string; ajuda: string; children: ReactNode }) {
  return (
    <section style={{ ...caixa, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, fontWeight: 700, color: TXT }}>{titulo}<AjudaCampo chave={ajuda} rota={ROTA} /></div>
      {children}
    </section>
  )
}
function Grade({ itens }: { itens: [string, string][] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 16px', fontSize: FS.sm }}>
      {itens.map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, borderBottom: `1px solid ${LINHA}`, padding: '4px 0' }}>
          <span style={{ color: SUAVE }}>{k}</span><span style={{ color: TXT, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</span>
        </div>
      ))}
    </div>
  )
}

const caixa: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
const campo: CSSProperties = { height: 'var(--ps-campo-altura, 40px)', padding: '0 12px', border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, fontSize: FS.sm, minWidth: 160 }
const btnPri: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', borderRadius: 'var(--ps-raio-botao, 8px)', border: 'none', background: DEST, color: 'var(--ps-destaque-contraste, var(--ps-superficie))', fontSize: FS.sm, fontWeight: 700, cursor: 'pointer' }
const btnSec: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 'var(--ps-raio-botao, 8px)', border: `1px solid ${LINHA}`, background: SUP, color: TXT, cursor: 'pointer' }
const th: CSSProperties = { position: 'sticky', top: 0, zIndex: 1, background: FUNDO, padding: '10px 12px', fontSize: FS.xs, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, whiteSpace: 'nowrap', borderBottom: `1px solid ${LINHA}` }
const td: CSSProperties = { padding: '9px 12px', color: TXT, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', borderBottom: `1px solid ${LINHA}` }
const tf: CSSProperties = { position: 'sticky', bottom: 0, background: FUNDO, padding: '10px 12px', fontWeight: 700, color: TXT, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', borderTop: `2px solid ${LINHA}` }
const thP: CSSProperties = { padding: '6px 4px', fontSize: FS.xs, fontWeight: 700, color: SUAVE, textTransform: 'uppercase', letterSpacing: 0.4 }
const tdP: CSSProperties = { padding: '6px 4px', fontVariantNumeric: 'tabular-nums' }
