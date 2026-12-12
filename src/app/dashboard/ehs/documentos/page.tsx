'use client'

// PS EHS · M18 Documentos e guarda — req 163f6985 (GED: Versões, vigência).
// Lista central dos documentos de compliance (funcionários, prestadores e empresa) com a VERSÃO de cada
// documento (cadeia por documento_anterior_id) e a VIGÊNCIA (emissão, validade, situação, dias para vencer).
// Casco do kit RD-106 (PaginaPremium/FaixaKpi/TabelaPremium) + tokens --ps-*; sem hex, sem emoji. "?" RD-95.
// Code: desenvolvedor_5_g

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { History } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto, ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'

type Doc = {
  id: string
  tipo: string | null
  grupo: string | null
  base_legal: string | null
  numero_documento: string | null
  versao: number
  versoes_total: number
  lineage_root: string | null
  eh_versao_atual: boolean
  data_emissao: string | null
  data_validade: string | null
  status_validade: string | null
  dias_para_vencer: number | null
  sem_validade: boolean
  emissor: string | null
  vinculo: string
  vinculo_nome: string | null
  situacao: string
  guarda_legal_meses: number | null
  guarda_legal_base_legal: string | null
  guarda_legal_referencia: string | null
}

const REF_GUARDA: Record<string, string> = {
  desligamento: 'após o desligamento',
  emissao: 'a partir da emissão',
  validade: 'após o vencimento',
}
function fmtGuarda(meses: number | null): string {
  if (meses == null) return 'A confirmar'
  if (meses % 12 === 0) { const a = meses / 12; return `${a} ${a === 1 ? 'ano' : 'anos'}` }
  return `${meses} ${meses === 1 ? 'mês' : 'meses'}`
}
type Resumo = { total: number; vigente: number; a_vencer: number; vencido: number; sem_validade: number }

const SITUACOES: { v: string; rotulo: string }[] = [
  { v: '', rotulo: 'Todas as situações' },
  { v: 'vigente', rotulo: 'Vigente' },
  { v: 'a_vencer', rotulo: 'A vencer (até 30 dias)' },
  { v: 'vencido', rotulo: 'Vencido' },
  { v: 'sem_validade', rotulo: 'Sem validade' },
]

function metaSituacao(s: string): { rotulo: string; token: string } {
  switch (s) {
    case 'vigente': return { rotulo: 'Vigente', token: 'var(--ps-verde)' }
    case 'a_vencer': return { rotulo: 'A vencer', token: 'var(--ps-amarelo)' }
    case 'vencido': return { rotulo: 'Vencido', token: 'var(--ps-vermelho)' }
    default: return { rotulo: 'Sem validade', token: 'var(--ps-texto-suave, #6B5D50)' }
  }
}
const fmtData = (d: string | null) => {
  if (!d) return '—'
  const [a, m, dia] = d.split('-')
  return a && m && dia ? `${dia}/${m}/${a}` : d
}

export default function DocumentosGuardaPage() {
  const { sel, selInfo, loading: loadingSel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' ? sel : null

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [docs, setDocs] = useState<Doc[]>([])
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [grupos, setGrupos] = useState<string[]>([])
  const [fStatus, setFStatus] = useState('')
  const [fGrupo, setFGrupo] = useState('')
  const [historico, setHistorico] = useState<Doc | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); setDocs([]); setResumo(null); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_documentos_ged_listar', {
      p_company_id: companyId,
      p_status: fStatus || null,
      p_grupo: fGrupo || null,
    })
    if (error || !data?.ok) {
      setErro(error?.message || data?.erro || 'Não foi possível carregar os documentos agora.')
      setDocs([])
    } else {
      setDocs((data.documentos ?? []) as Doc[])
      setResumo((data.resumo ?? null) as Resumo | null)
      setGrupos((data.grupos ?? []) as string[])
    }
    setLoading(false)
  }, [companyId, fStatus, fGrupo])

  useEffect(() => { void carregar() }, [carregar])

  // versões da cadeia do documento aberto (a partir das linhas já carregadas)
  const versoesDoHistorico = useMemo(() => {
    if (!historico) return []
    const raiz = historico.lineage_root ?? historico.id
    return docs
      .filter((d) => (d.lineage_root ?? d.id) === raiz)
      .sort((a, b) => a.versao - b.versao)
  }, [historico, docs])

  const kpis = useMemo(() => ([
    { rotulo: 'Total', valor: resumo?.total ?? 0, ajudaChave: 'ehs.documentos.painel' },
    { rotulo: 'Vigentes', valor: resumo?.vigente ?? 0, ajudaChave: 'ehs.documentos.vigencia' },
    { rotulo: 'A vencer', valor: resumo?.a_vencer ?? 0, ajudaChave: 'ehs.documentos.vigencia' },
    { rotulo: 'Vencidos', valor: resumo?.vencido ?? 0, ajudaChave: 'ehs.documentos.vigencia' },
    { rotulo: 'Sem validade', valor: resumo?.sem_validade ?? 0, ajudaChave: 'ehs.documentos.vigencia' },
  ]), [resumo])

  const colunas: ColunaTabela<Doc>[] = [
    {
      chave: 'tipo', titulo: 'Tipo', ajudaChave: 'ehs.documentos.tipo', larguraMin: 200,
      render: (d) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 600 }}>{d.tipo ?? '—'}</span>
          {d.grupo && <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>{d.grupo}</span>}
        </div>
      ),
    },
    {
      chave: 'vinculo', titulo: 'Vínculo', ajudaChave: 'ehs.documentos.vinculo', larguraMin: 170,
      render: (d) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{d.vinculo_nome ?? d.vinculo}</span>
          {d.vinculo_nome && <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>{d.vinculo}</span>}
        </div>
      ),
    },
    {
      chave: 'versao', titulo: 'Versão', ajudaChave: 'ehs.documentos.versao', alinhar: 'centro', larguraMin: 90,
      render: (d) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>v{d.versao}</span>
          {d.versoes_total > 1 && (
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>{d.versoes_total} versões</span>
          )}
        </div>
      ),
    },
    {
      chave: 'vigencia', titulo: 'Vigência', ajudaChave: 'ehs.documentos.vigencia', larguraMin: 200,
      render: (d) => {
        const m = metaSituacao(d.situacao)
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="inline-flex items-center" style={{ gap: 6 }}>
              <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: m.token }} />
              <span style={{ fontWeight: 600 }}>{m.rotulo}</span>
            </span>
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
              {d.sem_validade ? 'Sem data de validade' : `Válido até ${fmtData(d.data_validade)}`}
              {!d.sem_validade && d.dias_para_vencer != null && (
                d.dias_para_vencer < 0 ? ` · ${Math.abs(d.dias_para_vencer)} dias vencido` : ` · faltam ${d.dias_para_vencer} dias`
              )}
            </span>
          </div>
        )
      },
    },
    {
      chave: 'guarda_legal', titulo: 'Guarda legal', ajudaChave: 'ehs.documentos.guarda_legal', larguraMin: 150,
      render: (d) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }} title={d.guarda_legal_base_legal ?? 'Período legal de guarda ainda a confirmar.'}>
          <span style={{ fontWeight: 600, color: d.guarda_legal_meses == null ? 'var(--ps-texto-suave, #6B5D50)' : 'var(--ps-texto)' }}>
            {fmtGuarda(d.guarda_legal_meses)}
          </span>
          {d.guarda_legal_meses != null && d.guarda_legal_referencia && (
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
              {REF_GUARDA[d.guarda_legal_referencia] ?? ''}
            </span>
          )}
        </div>
      ),
    },
    {
      chave: 'emissor', titulo: 'Emissor', ajudaChave: 'ehs.documentos.emissor', larguraMin: 160,
      render: (d) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{d.emissor ?? '—'}</span>
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>Emitido {fmtData(d.data_emissao)}</span>
        </div>
      ),
    },
  ]

  return (
    <PaginaPremium
      titulo="Documentos e guarda"
      subtitulo="Todos os documentos de compliance da empresa, com a versão de cada um e a situação da validade."
      ajudaChave="ehs.documentos.painel"
    >
      {loadingSel || loading ? (
        <Esqueleto linhas={6} />
      ) : !companyId ? (
        <EstadoVazio
          titulo="Escolha uma empresa"
          descricao="A guarda de documentos é por empresa. Selecione uma empresa específica no topo (não Consolidado/Grupo)."
        />
      ) : erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          <FaixaKpi itens={kpis.map((k) => ({ rotulo: k.rotulo, valor: String(k.valor), ajudaChave: k.ajudaChave }))} />

          {/* filtros */}
          <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-4, 20px)', alignItems: 'flex-end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                Situação<AjudaCampo chave="ehs.documentos.filtro_status" />
              </span>
              <select
                value={fStatus} onChange={(e) => setFStatus(e.target.value)} data-testid="ehs-docs-filtro-status"
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }}>
                {SITUACOES.map((s) => <option key={s.v} value={s.v}>{s.rotulo}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                Grupo<AjudaCampo chave="ehs.documentos.filtro_grupo" />
              </span>
              <select
                value={fGrupo} onChange={(e) => setFGrupo(e.target.value)} data-testid="ehs-docs-filtro-grupo"
                style={{ minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)' }}>
                <option value="">Todos os grupos</option>
                {grupos.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          </div>

          <TabelaPremium<Doc>
            colunas={colunas}
            linhas={docs}
            chaveLinha={(d) => d.id}
            acoesPrimarias={[
              { rotulo: 'Ver histórico', icone: <History size={15} />, onClick: (d) => setHistorico(d) },
            ]}
            vazio={
              <EstadoVazio
                titulo="Nenhum documento nesta seleção"
                descricao="Ajuste os filtros de situação e grupo, ou envie os documentos pela ficha de cada pessoa e pela Matriz de documentos."
              />
            }
          />
        </div>
      )}

      {/* histórico de versões */}
      <FormularioLateral
        aberto={!!historico}
        aoFechar={() => setHistorico(null)}
        titulo={historico ? `Histórico — ${historico.tipo ?? 'Documento'}` : 'Histórico de versões'}
        subtitulo={historico?.vinculo_nome ?? historico?.vinculo}
        ajudaChave="ehs.documentos.historico"
      >
        {historico && (
          <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            {versoesDoHistorico.map((v) => {
              const m = metaSituacao(v.situacao)
              return (
                <div key={v.id} style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 4, background: v.eh_versao_atual ? 'var(--ps-superficie)' : 'transparent' }}>
                  <div className="flex items-center" style={{ gap: 8, justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)' }}>v{v.versao}{v.eh_versao_atual ? ' · versão atual' : ''}</span>
                    <span className="inline-flex items-center" style={{ gap: 6, fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                      <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: m.token }} />{m.rotulo}
                    </span>
                  </div>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                    Emitido {fmtData(v.data_emissao)}{v.sem_validade ? ' · sem validade' : ` · válido até ${fmtData(v.data_validade)}`}
                    {v.emissor ? ` · ${v.emissor}` : ''}
                  </span>
                </div>
              )
            })}
            <div style={{ borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-2, 8px)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                Guarda legal: {fmtGuarda(historico.guarda_legal_meses)}
                {historico.guarda_legal_meses != null && historico.guarda_legal_referencia ? ` ${REF_GUARDA[historico.guarda_legal_referencia] ?? ''}` : ''}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                {historico.guarda_legal_base_legal ?? 'Período legal de guarda ainda a confirmar — não descarte sem checar a norma aplicável.'}
              </span>
            </div>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
              Cada renovação cria uma nova versão e mantém as anteriores — a guarda legal exige preservar o histórico.
            </p>
          </div>
        )}
      </FormularioLateral>
    </PaginaPremium>
  )
}
