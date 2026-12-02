'use client'

import { useState } from 'react'
import {
  Landmark, PiggyBank, Wallet, ArrowLeftRight, CreditCard, TrendingUp, Lock, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'

// RD-95: chaves ge.contas_bancarias.form.* cadastradas na rota canônica (o formulário abre dentro dela).
const ROTA_AJUDA = '/dashboard/cadastros/contas-bancarias'

// RD-106: ícone lucide, nunca emoji.
const TIPOS: { value: string; label: string; Icone: LucideIcon }[] = [
  { value: 'corrente', label: 'Conta Corrente', Icone: Landmark },
  { value: 'poupanca', label: 'Poupança', Icone: PiggyBank },
  { value: 'caixinha', label: 'Caixinha / Cofre', Icone: Wallet },
  { value: 'permuta', label: 'Permuta', Icone: ArrowLeftRight },
  { value: 'cartao', label: 'Cartão de Crédito', Icone: CreditCard },
  { value: 'investimento', label: 'Investimento', Icone: TrendingUp },
]

// Paleta do seletor "Cor identificadora" — valor escolhido pelo usuário (DADO da conta, não cromo da tela);
// precisa de cores variadas e distinguíveis, por isso fica fora da tokenização de RD-106.
const CORES_SUGERIDAS = ['#3D2314', '#C8941A', '#3B6D11', '#A32D2D', '#854F0B', '#3B82F6', '#8B5CF6', '#EC4899']

// Schema real: erp_banco_contas usa `tipo_conta` (não `tipo`) e NÃO tem
// coluna `digito` (audited 2026-05-23). Form trabalha em tipo_conta direto.
export interface Conta {
  id: string
  nome: string
  banco: string | null
  agencia: string | null
  conta: string | null
  tipo_conta: string | null
  saldo_inicial: number
  data_saldo_inicial: string | null
  soma_no_saldo: boolean
  cor: string | null
  ativo: boolean
  incluir_no_resumo: boolean
  incluir_no_fluxo: boolean
  incluir_no_orcamento: boolean
  limite_credito: number
  // Cartão de crédito (só relevante quando tipo_conta = 'cartao')
  conta_corrente_vinculada_id?: string | null
  dia_fechamento_fatura?: number | null
  dia_vencimento_fatura?: number | null
  numero_cartao_final?: string | null
}

interface Props {
  companyId: string
  conta: Conta | null
  // Lista de contas da empresa — usada pra oferecer a conta corrente vinculada do cartão.
  contas?: Conta[]
  onClose: () => void
  onSaved: () => void
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 12px',
  border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 25%, transparent)',
  borderRadius: 'var(--ps-raio-campo, 8px)',
  fontSize: 'var(--ps-fs-sm, 14px)',
  color: 'var(--ps-texto, #2A1E16)',
  background: 'var(--ps-superficie, #FFFFFF)',
  boxSizing: 'border-box',
}

export default function ContasBancariasForm({ companyId, conta, contas = [], onClose, onSaved }: Props) {
  const [nome, setNome] = useState(conta?.nome ?? '')
  const [banco, setBanco] = useState(conta?.banco ?? '')
  const [agencia, setAgencia] = useState(conta?.agencia ?? '')
  const [contaNumero, setContaNumero] = useState(conta?.conta ?? '')
  const [tipoConta, setTipoConta] = useState(conta?.tipo_conta ?? 'corrente')
  const [saldoInicial, setSaldoInicial] = useState(conta?.saldo_inicial?.toString() ?? '0')
  const [dataSaldoInicial, setDataSaldoInicial] = useState(
    conta?.data_saldo_inicial ?? new Date().toISOString().split('T')[0],
  )
  const [somaNoSaldo, setSomaNoSaldo] = useState(conta?.soma_no_saldo ?? true)
  const [incluirResumo, setIncluirResumo] = useState(conta?.incluir_no_resumo ?? true)
  const [incluirFluxo, setIncluirFluxo] = useState(conta?.incluir_no_fluxo ?? true)
  const [incluirOrcamento, setIncluirOrcamento] = useState(conta?.incluir_no_orcamento ?? true)
  const [limiteCredito, setLimiteCredito] = useState(numeroParaMoeda(conta?.limite_credito ?? 0))
  const [cor, setCor] = useState(conta?.cor ?? '#3D2314')
  // Cartão de crédito
  const [ccVinculada, setCcVinculada] = useState(conta?.conta_corrente_vinculada_id ?? '')
  const [diaFechamento, setDiaFechamento] = useState(conta?.dia_fechamento_fatura?.toString() ?? '')
  const [diaVencimento, setDiaVencimento] = useState(conta?.dia_vencimento_fatura?.toString() ?? '')
  const [cartaoFinal, setCartaoFinal] = useState(conta?.numero_cartao_final ?? '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // Guarda anti-perda-de-dado: snapshot inicial pra detectar "sujo" ao tentar fechar.
  const [snapInicial] = useState(() => JSON.stringify(montarSnapshot()))
  const ehCartao = tipoConta === 'cartao'

  // Só contas correntes da empresa (exclui a própria) pra oferecer como conta que paga a fatura.
  const contasCorrentes = contas.filter(
    (c) => c.id !== conta?.id && (c.tipo_conta === 'corrente' || c.tipo_conta === 'checking_account'),
  )

  function montarSnapshot() {
    return {
      nome, banco, agencia, contaNumero, tipoConta, saldoInicial, dataSaldoInicial,
      somaNoSaldo, incluirResumo, incluirFluxo, incluirOrcamento, limiteCredito, cor,
      ccVinculada, diaFechamento, diaVencimento, cartaoFinal,
    }
  }

  // Fecha só pelo X/Cancelar. Se o form está sujo, confirma o descarte (nunca perde dado por clique).
  function tentarFechar() {
    if (salvando) return
    if (JSON.stringify(montarSnapshot()) !== snapInicial && !confirm('Descartar alterações não salvas?')) return
    onClose()
  }

  async function handleSalvar() {
    if (!nome.trim()) {
      setErro('Nome é obrigatório (ex: "BB Principal", "Caixinha")')
      return
    }
    setSalvando(true)
    setErro(null)

    const payload = {
      company_id: companyId,
      nome: nome.trim(),
      banco: banco.trim() || null,
      agencia: agencia.trim() || null,
      conta: contaNumero.trim() || null,
      tipo_conta: tipoConta,
      saldo_inicial: parseFloat(saldoInicial) || 0,
      data_saldo_inicial: dataSaldoInicial || null,
      soma_no_saldo: somaNoSaldo,
      incluir_no_resumo: incluirResumo,
      incluir_no_fluxo: incluirFluxo,
      incluir_no_orcamento: incluirOrcamento,
      limite_credito: moedaParaNumero(limiteCredito) ?? 0,
      cor,
      ativo: true,
      // Cartão: só grava o bloco quando tipo = cartão; troca de tipo limpa os campos.
      conta_corrente_vinculada_id: ehCartao ? (ccVinculada || null) : null,
      dia_fechamento_fatura: ehCartao && diaFechamento !== '' ? parseInt(diaFechamento, 10) : null,
      dia_vencimento_fatura: ehCartao && diaVencimento !== '' ? parseInt(diaVencimento, 10) : null,
      numero_cartao_final: ehCartao ? (cartaoFinal.replace(/\D/g, '').slice(0, 4) || null) : null,
    }

    const result = conta?.id
      ? await supabase.from('erp_banco_contas').update(payload).eq('id', conta.id)
      : await supabase.from('erp_banco_contas').insert(payload)

    setSalvando(false)
    if (result.error) setErro('Erro: ' + result.error.message)
    else onSaved()
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 55%, transparent)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 20,
      }}
    >
      {/* Clicar fora NÃO fecha (evita perder o que foi digitado). Só X / Cancelar fecham. */}
      <div
        style={{
          background: 'var(--ps-fundo, #FFFFFF)',
          borderRadius: 'var(--ps-raio-cartao, 12px)',
          maxWidth: 580,
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        <div
          style={{
            background: 'var(--ps-estrutura, #3D2314)',
            color: 'var(--ps-superficie, #FFFFFF)',
            padding: '16px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTopLeftRadius: 'var(--ps-raio-cartao, 12px)',
            borderTopRightRadius: 'var(--ps-raio-cartao, 12px)',
            position: 'sticky',
            top: 0,
            zIndex: 1,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600 }}>
            {conta?.id ? 'Editar' : 'Nova'} conta bancária
          </h2>
          <button
            type="button"
            onClick={tentarFechar}
            aria-label="Fechar"
            style={{ background: 'transparent', color: 'var(--ps-superficie, #FFFFFF)', border: 'none', cursor: 'pointer', lineHeight: 1, display: 'inline-flex', padding: 0 }}
          >
            <X size={22} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        <div style={{ padding: 24 }}>
          {erro && (
            <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho, #F87171) 14%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-vermelho, #F87171)', padding: '10px 14px', borderRadius: 'var(--ps-raio-campo, 8px)', marginBottom: 16, fontSize: 'var(--ps-fs-sm, 14px)' }}>
              {erro}
            </div>
          )}

          <Campo ajuda="ge.contas_bancarias.form.nome" label="Nome / Apelido *" hint="Como você vai identificar essa conta no dia-a-dia">
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="BB Principal · Caixinha Reserva" style={inputStyle} />
          </Campo>

          <Campo ajuda="ge.contas_bancarias.form.tipo" label="Tipo *">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6 }}>
              {TIPOS.map((t) => {
                const ativo = tipoConta === t.value
                const TipoIcone = t.Icone
                return (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setTipoConta(t.value)}
                    style={{
                      background: ativo ? 'var(--ps-estrutura, #3D2314)' : 'var(--ps-superficie, #FFFFFF)',
                      color: ativo ? 'var(--ps-superficie, #FFFFFF)' : 'var(--ps-texto, #2A1E16)',
                      border: `0.5px solid ${ativo ? 'var(--ps-estrutura, #3D2314)' : 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 15%, transparent)'}`,
                      padding: '10px 8px',
                      borderRadius: 'var(--ps-raio-botao, 8px)',
                      fontSize: 'var(--ps-fs-xs, 12px)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <TipoIcone size={18} strokeWidth={1.75} aria-hidden />
                    <span>{t.label}</span>
                  </button>
                )
              })}
            </div>
          </Campo>

          <Campo ajuda="ge.contas_bancarias.form.banco" label="Banco" hint="Opcional · ex: '001 - Banco do Brasil'">
            <input value={banco} onChange={(e) => setBanco(e.target.value)} style={inputStyle} />
          </Campo>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
            <Campo ajuda="ge.contas_bancarias.form.agencia" label="Agência">
              <input value={agencia} onChange={(e) => setAgencia(e.target.value)} style={inputStyle} />
            </Campo>
            <Campo ajuda="ge.contas_bancarias.form.conta" label="Conta">
              <input value={contaNumero} onChange={(e) => setContaNumero(e.target.value)} style={inputStyle} />
            </Campo>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
            <Campo ajuda="ge.contas_bancarias.form.saldo_inicial" label="Saldo inicial (R$)">
              <input type="number" step="0.01" value={saldoInicial} onChange={(e) => setSaldoInicial(e.target.value)} style={inputStyle} />
            </Campo>
            <Campo ajuda="ge.contas_bancarias.form.data_saldo" label="Data do saldo">
              <input type="date" value={dataSaldoInicial} onChange={(e) => setDataSaldoInicial(e.target.value)} style={inputStyle} />
            </Campo>
          </div>

          <Campo ajuda="ge.contas_bancarias.form.limite_credito" label="Limite de crédito (R$)" hint="Cartão de crédito ou cheque especial · zero se não houver">
            <CampoMoeda value={limiteCredito} onChange={setLimiteCredito} style={inputStyle} />
          </Campo>

          {ehCartao && (
            <div style={{ background: 'color-mix(in srgb, var(--ps-verde, #34D399) 8%, var(--ps-superficie, #FFFFFF))', border: '0.5px solid color-mix(in srgb, var(--ps-verde, #34D399) 30%, transparent)', borderRadius: 'var(--ps-raio-campo, 8px)', padding: 14, marginBottom: 14 }}>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                <CreditCard size={14} strokeWidth={1.75} aria-hidden /> Cartão de crédito
              </div>

              <Campo ajuda="ge.contas_bancarias.form.cc_vinculada" label="Conta corrente vinculada" hint="A fatura deste cartão debita desta conta">
                <select value={ccVinculada} onChange={(e) => setCcVinculada(e.target.value)} style={inputStyle}>
                  <option value="">— selecionar —</option>
                  {contasCorrentes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}{c.banco ? ` · ${c.banco}` : ''}
                    </option>
                  ))}
                </select>
                {contasCorrentes.length === 0 && (
                  <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 4 }}>
                    Cadastre uma conta corrente primeiro pra poder vincular.
                  </div>
                )}
              </Campo>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Campo ajuda="ge.contas_bancarias.form.dia_fechamento" label="Dia de fechamento" hint="Dia 1–31 em que a fatura fecha">
                  <input
                    type="number" min="1" max="31" inputMode="numeric"
                    value={diaFechamento}
                    onChange={(e) => {
                      const n = e.target.value.replace(/\D/g, '')
                      setDiaFechamento(n === '' ? '' : String(Math.min(31, Math.max(1, parseInt(n, 10)))))
                    }}
                    placeholder="ex.: 28"
                    style={inputStyle}
                  />
                </Campo>
                <Campo ajuda="ge.contas_bancarias.form.dia_vencimento" label="Dia de vencimento" hint="Dia 1–31 em que a fatura vence">
                  <input
                    type="number" min="1" max="31" inputMode="numeric"
                    value={diaVencimento}
                    onChange={(e) => {
                      const n = e.target.value.replace(/\D/g, '')
                      setDiaVencimento(n === '' ? '' : String(Math.min(31, Math.max(1, parseInt(n, 10)))))
                    }}
                    placeholder="ex.: 5"
                    style={inputStyle}
                  />
                </Campo>
              </div>

              <Campo ajuda="ge.contas_bancarias.form.cartao_final" label="Número do cartão (final)" hint="Só os 4 últimos dígitos, pra identificar (ex.: 'MasterCard final 1234')">
                <input
                  inputMode="numeric"
                  value={cartaoFinal}
                  onChange={(e) => setCartaoFinal(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="1234"
                  maxLength={4}
                  style={{ ...inputStyle, maxWidth: 120, letterSpacing: 2, fontFamily: 'ui-monospace, monospace' }}
                />
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Lock size={12} strokeWidth={1.75} aria-hidden /> Por segurança, o sistema guarda só os 4 últimos dígitos — nunca o número completo.
                </div>
              </Campo>
            </div>
          )}

          <Campo ajuda="ge.contas_bancarias.form.cor" label="Cor identificadora">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {CORES_SUGERIDAS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCor(c)}
                  aria-label={`Cor ${c}`}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 'var(--ps-raio-botao, 8px)',
                    background: c,
                    cursor: 'pointer',
                    border: cor === c ? '2px solid var(--ps-estrutura, #3D2314)' : '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 15%, transparent)',
                  }}
                  title={c}
                />
              ))}
            </div>
          </Campo>

          <div style={{ background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 8%, var(--ps-superficie, #FFFFFF))', border: '0.5px solid color-mix(in srgb, var(--ps-destaque, #C8941A) 30%, transparent)', borderRadius: 'var(--ps-raio-campo, 8px)', padding: 14, marginTop: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input type="checkbox" checked={somaNoSaldo} onChange={(e) => setSomaNoSaldo(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--ps-destaque, #C8941A)' }} />
              <div>
                <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', display: 'flex', alignItems: 'center' }}>Somar no saldo consolidado<AjudaCampo chave="ge.contas_bancarias.form.soma_saldo" rota={ROTA_AJUDA} /></div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                  Marque para contas operacionais. Desmarque para cartões de crédito ou investimentos que você quer ver separado.
                </div>
              </div>
            </label>
          </div>

          <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 15%, transparent)', borderRadius: 'var(--ps-raio-campo, 8px)', padding: 14, marginTop: 8 }}>
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700, marginBottom: 10 }}>
              Onde considerar esta conta
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '6px 0' }}>
              <input type="checkbox" checked={incluirResumo} onChange={(e) => setIncluirResumo(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--ps-destaque, #C8941A)' }} />
              <div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', display: 'flex', alignItems: 'center' }}>Incluir no Resumo<AjudaCampo chave="ge.contas_bancarias.form.incluir_resumo" rota={ROTA_AJUDA} /></div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>Aparece no saldo total do hub</div>
              </div>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '6px 0' }}>
              <input type="checkbox" checked={incluirFluxo} onChange={(e) => setIncluirFluxo(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--ps-destaque, #C8941A)' }} />
              <div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', display: 'flex', alignItems: 'center' }}>Incluir no Fluxo de Caixa<AjudaCampo chave="ge.contas_bancarias.form.incluir_fluxo" rota={ROTA_AJUDA} /></div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>Movimentos somam na visão diária</div>
              </div>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '6px 0' }}>
              <input type="checkbox" checked={incluirOrcamento} onChange={(e) => setIncluirOrcamento(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--ps-destaque, #C8941A)' }} />
              <div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', display: 'flex', alignItems: 'center' }}>Incluir no Orçamento<AjudaCampo chave="ge.contas_bancarias.form.incluir_orcamento" rota={ROTA_AJUDA} /></div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>Lançamentos entram no Budget Anual</div>
              </div>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20 }}>
            <button
              type="button"
              onClick={tentarFechar}
              disabled={salvando}
              style={{ background: 'transparent', color: 'var(--ps-texto, #2A1E16)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 25%, transparent)', padding: '10px 20px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer' }}
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSalvar}
              disabled={salvando}
              style={{ background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-estrutura, #3D2314)', border: 'none', padding: '10px 24px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: salvando ? 'wait' : 'pointer' }}
            >
              {salvando ? 'Salvando...' : conta?.id ? 'Salvar alterações' : 'Cadastrar conta'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Campo({ label, hint, ajuda, children }: { label: string; hint?: string; ajuda?: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>
        {label}
        {ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}
      </label>
      {children}
      {hint && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 4 }}>{hint}</div>}
    </div>
  )
}
