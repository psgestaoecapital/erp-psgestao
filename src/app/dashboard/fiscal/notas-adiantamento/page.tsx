'use client'
// NOTAS DE ADIANTAMENTO (Gestão Empresarial · Fiscal · radar RTC item 4). Decreto 13.194/2026 art. 11 (vigente 02/12/2026)
// e Res. CGIBS 23/2026: ao RECEBER sinal/entrada (baixa de um recebível vinculado a pedido/contrato) ANTES de faturar,
// nasce a obrigação de emitir a NOTA DE ADIANTAMENTO em até 5 dias (limitado ao 3º dia do período seguinte). Esta tela é
// a fatia 2 (o aviso no financeiro): lê a conta JÁ computada pela fn_fiscal_nota_adiantamento_pendencias (fatia 1, #7705)
// e mostra, por empresa, as pendências com o prazo e a situação, com o caminho para o recebível. Leitura only (RD-98 n/a:
// a ação de emitir a nota vive no fluxo fiscal; aqui é o alerta). RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto,
// 0 font-size solto); RD-95: "?" em todo campo/indicador; nada de window.alert/confirm. Escopo por company_id (a função é
// SECURITY DEFINER e valida a empresa do usuário).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/fiscal/notas-adiantamento'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (s: string | null) =>
  s ? new Date(`${s}T00:00:00`).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'

type Situacao = 'vencido' | 'no_prazo'
type Pend = {
  receber_id: string
  cliente: string | null
  descricao: string
  valor_recebido: number
  data_recebimento: string | null
  vinculo: 'pedido' | 'contrato' | null
  prazo_nota: string | null
  dias_restantes: number | null
  situacao: Situacao
  rota: string
}
type Resumo = { total: number; vencidos: number; no_prazo: number; valor_total: number; gerado_para?: string }
type Resp = { ok?: boolean; resumo?: Resumo; pendencias?: Pend[] }

const VINCULO: Record<string, string> = { pedido: 'Pedido', contrato: 'Contrato' }

// Dias restantes em linguagem do usuário (RD-95): nunca o número cru sem rótulo.
function prazoTexto(p: Pend): string {
  const d = p.dias_restantes ?? 0
  if (p.situacao === 'vencido') return d === -1 ? 'Vencida há 1 dia' : `Vencida há ${Math.abs(d)} dias`
  if (d === 0) return 'Vence hoje'
  return d === 1 ? 'Falta 1 dia' : `Faltam ${d} dias`
}

export default function NotasAdiantamentoPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [pendencias, setPendencias] = useState<Pend[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<'todas' | Situacao>('todas')

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_nota_adiantamento_pendencias', { p_company_id: empresa })
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar as notas de adiantamento agora; tente de novo.'))
      setResumo(null); setPendencias([])
      return
    }
    const r = (data ?? {}) as Resp
    setResumo(r.resumo ?? { total: 0, vencidos: 0, no_prazo: 0, valor_total: 0 })
    setPendencias((r.pendencias ?? []) as Pend[])
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  const linhas = useMemo(
    () => (filtro === 'todas' ? pendencias : pendencias.filter((p) => p.situacao === filtro)),
    [pendencias, filtro],
  )

  const colunas: ColunaTabela<Pend>[] = [
    { chave: 'cliente', titulo: 'Cliente', ajudaChave: 'fiscal.nota_adiantamento.col_cliente', render: (p) => p.cliente || '—', larguraMin: 180 },
    { chave: 'descricao', titulo: 'Recebimento', ajudaChave: 'fiscal.nota_adiantamento.col_descricao', render: (p) => p.descricao, larguraMin: 240 },
    { chave: 'valor_recebido', titulo: 'Valor recebido', ajudaChave: 'fiscal.nota_adiantamento.col_valor', alinhar: 'fim', render: (p) => brl(p.valor_recebido) },
    { chave: 'data_recebimento', titulo: 'Recebido em', ajudaChave: 'fiscal.nota_adiantamento.col_recebido_em', render: (p) => dataBR(p.data_recebimento) },
    { chave: 'vinculo', titulo: 'Vínculo', ajudaChave: 'fiscal.nota_adiantamento.col_vinculo', render: (p) => (p.vinculo ? VINCULO[p.vinculo] ?? p.vinculo : '—') },
    { chave: 'prazo_nota', titulo: 'Emitir a nota até', ajudaChave: 'fiscal.nota_adiantamento.col_prazo', render: (p) => dataBR(p.prazo_nota) },
    {
      chave: 'situacao', titulo: 'Situação', ajudaChave: 'fiscal.nota_adiantamento.col_situacao',
      render: (p) => (
        <span
          style={{
            display: 'inline-block', padding: '2px 10px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', fontWeight: 600,
            color: p.situacao === 'vencido' ? 'var(--ps-vermelho, #F87171)' : TEXTO,
            background: p.situacao === 'vencido'
              ? 'color-mix(in srgb, var(--ps-vermelho) 10%, transparent)'
              : 'color-mix(in srgb, var(--ps-verde) 12%, transparent)',
          }}
        >
          {prazoTexto(p)}
        </span>
      ),
    },
    {
      chave: 'rota', titulo: 'Recebível', ajudaChave: 'fiscal.nota_adiantamento.col_link', alinhar: 'fim',
      render: (p) => (
        <a href={p.rota} style={{ color: 'var(--ps-destaque)', fontWeight: 600, fontSize: 'var(--ps-fs-sm)' }}>
          Ver no receber
        </a>
      ),
    },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="Notas de adiantamento"
        ajudaChave="fiscal.nota_adiantamento.tela"
        subtitulo="Gestão Empresarial · Fiscal · Decreto 13.194/2026, art. 11"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para ver as notas de adiantamento pendentes. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Notas de adiantamento"
      ajudaChave="fiscal.nota_adiantamento.tela"
      subtitulo="Recebeu sinal/entrada antes de faturar? Emita a nota de adiantamento no prazo (Decreto 13.194/2026, art. 11)"
    >
      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Pendências', valor: String(resumo?.total ?? 0), ajudaChave: 'fiscal.nota_adiantamento.kpi_total' },
            { rotulo: 'Vencidas', valor: String(resumo?.vencidos ?? 0), apoio: 'prazo já passou', ajudaChave: 'fiscal.nota_adiantamento.kpi_vencidas' },
            { rotulo: 'No prazo', valor: String(resumo?.no_prazo ?? 0), apoio: 'ainda dá pra emitir', ajudaChave: 'fiscal.nota_adiantamento.kpi_no_prazo' },
            { rotulo: 'Valor recebido', valor: brl(resumo?.valor_total), apoio: 'soma das entradas', ajudaChave: 'fiscal.nota_adiantamento.kpi_valor' },
          ]}
        />
      </div>

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)', maxWidth: 320 }}>
        <label style={{ display: 'block' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
            Mostrar
            <AjudaCampo chave="fiscal.nota_adiantamento.filtro_situacao" rota={ROTA} />
          </span>
          <select
            value={filtro}
            onChange={(e) => setFiltro(e.target.value as 'todas' | Situacao)}
            style={inp}
            data-testid="nota-adiantamento-filtro"
          >
            <option value="todas">Todas</option>
            <option value="vencido">Só vencidas</option>
            <option value="no_prazo">Só no prazo</option>
          </select>
        </label>
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : pendencias.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma nota de adiantamento pendente"
          descricao="Não há recebimento de sinal/entrada vinculado a pedido ou contrato sem nota emitida. O alerta aparece aqui quando o dinheiro entra antes do faturamento."
        />
      ) : (
        <TabelaPremium<Pend>
          colunas={colunas}
          linhas={linhas}
          chaveLinha={(p) => p.receber_id}
          carregando={false}
          vazio={<EstadoVazio titulo="Nada neste filtro" descricao="Nenhuma pendência na situação escolhida. Troque o filtro para ver as demais." />}
        />
      )}
    </PaginaPremium>
  )
}

const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
