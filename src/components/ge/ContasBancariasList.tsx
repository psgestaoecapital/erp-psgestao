'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Landmark, PiggyBank, Wallet, ArrowLeftRight, CreditCard, TrendingUp,
  AlertTriangle, Check, Plug, ArrowLeft, Plus,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import ContasBancariasForm, { type Conta } from './ContasBancariasForm'
import BancoIntegracaoPanel from './BancoIntegracaoPanel'
import AjudaCampo from '@/components/ajuda/AjudaCampo'

const ROTA_AJUDA = '/dashboard/cadastros/contas-bancarias'

// RD-106: ícone lucide, nunca emoji.
const TIPOS_LABELS: Record<string, { label: string; Icone: LucideIcon }> = {
  corrente: { label: 'Conta Corrente', Icone: Landmark },
  poupanca: { label: 'Poupança', Icone: PiggyBank },
  caixinha: { label: 'Caixinha / Cofre', Icone: Wallet },
  permuta: { label: 'Permuta', Icone: ArrowLeftRight },
  cartao: { label: 'Cartão de Crédito', Icone: CreditCard },
  investimento: { label: 'Investimento', Icone: TrendingUp },
}

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function ContasBancariasList({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [contas, setContas] = useState<Conta[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Conta | null>(null)
  const [integracao, setIntegracao] = useState<Conta | null>(null)
  // Camada1/Fatia1 item 6: conciliações pendentes por conta (badge)
  const [pendentesPorConta, setPendentesPorConta] = useState<Record<string, number>>({})

  async function load() {
    setLoading(true)
    const { data } = await supabase
      .from('erp_banco_contas')
      .select('id, nome, banco, agencia, conta, tipo_conta, saldo_inicial, data_saldo_inicial, soma_no_saldo, incluir_no_resumo, incluir_no_fluxo, incluir_no_orcamento, limite_credito, cor, ativo, conta_corrente_vinculada_id, dia_fechamento_fatura, dia_vencimento_fatura, numero_cartao_final')
      .eq('company_id', companyId)
      .eq('ativo', true)
      .order('nome')
    if (data) setContas(data as Conta[])
    const { data: pend } = await supabase.rpc('fn_conciliacao_pendentes_por_conta', { p_company_id: companyId })
    const map: Record<string, number> = {}
    ;((pend ?? []) as { conta_bancaria_id: string; pendentes: number }[]).forEach((r) => {
      if (r.conta_bancaria_id) map[r.conta_bancaria_id] = Number(r.pendentes)
    })
    setPendentesPorConta(map)
    setLoading(false)
  }

  useEffect(() => {
    if (companyId) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  async function handleInativar(id: string) {
    if (!confirm('Inativar essa conta? Você pode reativá-la depois nas configurações.')) return
    await supabase.from('erp_banco_contas').update({ ativo: false }).eq('id', id)
    load()
  }

  const saldoTotal = contas
    .filter((c) => c.soma_no_saldo)
    .reduce((s, c) => s + Number(c.saldo_inicial ?? 0), 0)

  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--ps-texto-suave, #6B5D50)' }}>Carregando contas…</div>
  }

  return (
    <div style={{ background: 'var(--ps-fundo, #FFFFFF)', minHeight: '100vh', padding: '32px 28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>
            Cadastros · Gestão Empresarial
          </div>
          <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 'var(--ps-fs-xl, 28px)', color: 'var(--ps-texto, #2A1E16)', margin: 0, fontWeight: 400 }}>
            Contas Bancárias
          </h1>
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 4, maxWidth: 560 }}>
            Cadastre seus bancos, caixinhas e cartões de crédito. O saldo total alimenta o dashboard.
          </div>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => {
              setEditing(null)
              setShowForm(true)
            }}
            style={{ background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-estrutura, #3D2314)', border: 'none', padding: '10px 20px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Plus size={18} strokeWidth={1.75} aria-hidden /> Nova conta
          </button>
          <AjudaCampo chave="ge.contas_bancarias.nova" rota={ROTA_AJUDA} />
        </span>
      </div>

      {contas.length > 0 && (
        <div style={{ background: 'var(--ps-estrutura, #3D2314)', color: 'var(--ps-superficie, #FFFFFF)', borderRadius: 'var(--ps-raio-cartao, 12px)', padding: '20px 24px', marginBottom: 20 }}>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', opacity: 0.7, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4, display: 'flex', alignItems: 'center' }}>
            Saldo consolidado (contas com "Soma no saldo")<AjudaCampo chave="ge.contas_bancarias.saldo_consolidado" rota={ROTA_AJUDA} alinhar="fim" />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xl, 28px)', fontWeight: 600, color: 'var(--ps-destaque, #C8941A)', fontVariantNumeric: 'tabular-nums' }}>
            R$ {fmt(saldoTotal)}
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', opacity: 0.7, marginTop: 4 }}>
            {contas.filter((c) => c.soma_no_saldo).length} de {contas.length} conta(s)
          </div>
        </div>
      )}

      {contas.length === 0 ? (
        <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 12%, transparent)', borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 60, textAlign: 'center' }}>
          <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center' }} aria-hidden>
            <Landmark size={40} strokeWidth={1.75} color="var(--ps-destaque, #C8941A)" />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', marginBottom: 16 }}>
            Você ainda não tem nenhuma conta cadastrada.
            <br />
            Cadastre o primeiro banco para começar a usar o dashboard.
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing(null)
              setShowForm(true)
            }}
            style={{ background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-estrutura, #3D2314)', border: 'none', padding: '10px 24px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Plus size={18} strokeWidth={1.75} aria-hidden /> Cadastrar primeira conta
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '0 18px 6px', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Dados da conta<AjudaCampo chave="ge.contas_bancarias.dados_conta" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Saldo inicial<AjudaCampo chave="ge.contas_bancarias.col_saldo_inicial" rota={ROTA_AJUDA} /></span>
            <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>Integração bancária<AjudaCampo chave="ge.contas_bancarias.integracao" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Editar<AjudaCampo chave="ge.contas_bancarias.editar" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Inativar / Reativar<AjudaCampo chave="ge.contas_bancarias.inativar" rota={ROTA_AJUDA} /></span>
          </div>
          {contas.map((c) => (
            <CardConta
              key={c.id}
              conta={c}
              pendentes={pendentesPorConta[c.id] ?? 0}
              onEditar={() => {
                setEditing(c)
                setShowForm(true)
              }}
              onInativar={() => handleInativar(c.id)}
              onIntegracao={() => setIntegracao(c)}
            />
          ))}
        </div>
      )}

      <div style={{ marginTop: 32, textAlign: 'center' }}>
        <button
          type="button"
          onClick={() => router.push('/dashboard/gestao-empresarial')}
          style={{ background: 'transparent', color: 'var(--ps-destaque, #C8941A)', border: '0.5px solid var(--ps-destaque, #C8941A)', padding: '10px 24px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={18} strokeWidth={1.75} aria-hidden /> Voltar ao Dashboard
        </button>
      </div>

      {showForm && (
        <ContasBancariasForm
          companyId={companyId}
          conta={editing}
          contas={contas}
          onClose={() => {
            setShowForm(false)
            setEditing(null)
          }}
          onSaved={() => {
            setShowForm(false)
            setEditing(null)
            load()
          }}
        />
      )}

      {integracao && (
        <BancoIntegracaoPanel
          companyId={companyId}
          conta={integracao}
          onClose={() => setIntegracao(null)}
        />
      )}
    </div>
  )
}

function CardConta({ conta, pendentes, onEditar, onInativar, onIntegracao }: { conta: Conta; pendentes: number; onEditar: () => void; onInativar: () => void; onIntegracao: () => void }) {
  const tipoInfo = TIPOS_LABELS[conta.tipo_conta ?? 'corrente'] ?? TIPOS_LABELS.corrente
  const TipoIcone = tipoInfo.Icone
  // conta.cor é dado do usuário (cor da conta); fallback por token.
  const corBarra = conta.cor || 'var(--ps-estrutura, #3D2314)'

  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 12%, transparent)',
        borderLeft: `4px solid ${corBarra}`,
        borderRadius: 'var(--ps-raio-campo, 8px)',
        padding: '14px 18px',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        flexWrap: 'wrap',
      }}
    >
      <div aria-hidden style={{ display: 'inline-flex' }}>
        <TipoIcone size={22} strokeWidth={1.75} color="var(--ps-estrutura, #3D2314)" />
      </div>
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {conta.nome}
          {pendentes > 0 ? (
            <a
              href="/dashboard/financeiro/conciliacao"
              title="Ir para a conciliação"
              style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-amarelo, #FBBF24) 18%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-texto, #2A1E16)', padding: '2px 8px', borderRadius: 8, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <AlertTriangle size={12} strokeWidth={2} color="var(--ps-amarelo, #FBBF24)" aria-hidden /> {pendentes} conciliaç{pendentes === 1 ? 'ão' : 'ões'} pendente{pendentes === 1 ? '' : 's'}
            </a>
          ) : (
            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-verde, #34D399) 18%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-texto, #2A1E16)', padding: '2px 8px', borderRadius: 8, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Check size={12} strokeWidth={2.5} color="var(--ps-verde, #34D399)" aria-hidden /> Sem pendências
            </span>
          )}
          {!conta.soma_no_saldo && (
            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-amarelo, #FBBF24) 15%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-texto, #2A1E16)', padding: '2px 6px', borderRadius: 3, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 }}>
              Não soma
            </span>
          )}
          {conta.incluir_no_resumo === false && (
            <span title="Não incluída no Resumo" style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-vermelho, #F87171) 12%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-vermelho, #F87171)', padding: '2px 6px', borderRadius: 3, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <AlertTriangle size={12} strokeWidth={2} aria-hidden /> Resumo
            </span>
          )}
          {conta.incluir_no_fluxo === false && (
            <span title="Não incluída no Fluxo de Caixa" style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-vermelho, #F87171) 12%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-vermelho, #F87171)', padding: '2px 6px', borderRadius: 3, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <AlertTriangle size={12} strokeWidth={2} aria-hidden /> Fluxo
            </span>
          )}
          {conta.incluir_no_orcamento === false && (
            <span title="Não incluída no Orçamento" style={{ fontSize: 'var(--ps-fs-xs, 12px)', background: 'color-mix(in srgb, var(--ps-vermelho, #F87171) 12%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-vermelho, #F87171)', padding: '2px 6px', borderRadius: 3, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <AlertTriangle size={12} strokeWidth={2} aria-hidden /> Orçamento
            </span>
          )}
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 2 }}>
          {tipoInfo.label}
          {conta.banco ? ` · ${conta.banco}` : ''}
          {conta.agencia ? ` · Ag. ${conta.agencia}` : ''}
          {conta.conta ? ` · CC ${conta.conta}` : ''}
        </div>
      </div>
      <div style={{ textAlign: 'right', minWidth: 140 }}>
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Saldo inicial</div>
        <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', fontVariantNumeric: 'tabular-nums' }}>
          R$ {fmt(conta.saldo_inicial)}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" onClick={onIntegracao} style={{ background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-estrutura, #3D2314)', border: '0.5px solid var(--ps-destaque, #C8941A)', padding: '6px 12px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Plug size={14} strokeWidth={1.75} aria-hidden /> Integração bancária
        </button>
        <button type="button" onClick={onEditar} style={{ background: 'transparent', color: 'var(--ps-estrutura, #3D2314)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 25%, transparent)', padding: '6px 12px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer' }}>
          Editar
        </button>
        <button type="button" onClick={onInativar} style={{ background: 'transparent', color: 'var(--ps-vermelho, #F87171)', border: '0.5px solid color-mix(in srgb, var(--ps-vermelho, #F87171) 35%, transparent)', padding: '6px 12px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer' }}>
          Inativar
        </button>
      </div>
    </div>
  )
}
