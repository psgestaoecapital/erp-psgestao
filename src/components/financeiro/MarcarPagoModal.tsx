'use client'

// MarcarPagoModal · ONDA 1 inundação (CEO 27/05/2026)
// Componente reusável pra baixar pagamento em erp_pagar/erp_receber
// via RPCs prontas fn_pagar_baixar_pagamento / fn_receber_baixar_pagamento.

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import CartaoRecebimentoModal from './CartaoRecebimentoModal'

interface ContaBancaria {
  id: string
  nome: string
}

interface Props {
  open: boolean
  onClose: () => void
  onSucesso: () => void
  companyId: string
  tipo: 'pagar' | 'receber'
  itemId: string
  descricao: string
  valorTotal: number
}

const FORMAS = ['PIX', 'Boleto', 'Transferência', 'Dinheiro', 'Cartão']

function hoje(): string {
  return new Date().toISOString().split('T')[0]
}

function fmtBRL(v: number): string {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function MarcarPagoModal({
  open, onClose, onSucesso, companyId, tipo, itemId, descricao, valorTotal,
}: Props) {
  const [contas, setContas] = useState<ContaBancaria[]>([])
  const [dataPag, setDataPag] = useState(hoje())
  const [contaId, setContaId] = useState('')
  const [forma, setForma] = useState('PIX')
  const [valorPago, setValorPago] = useState(valorTotal.toFixed(2))
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // o saldo chega do banco de forma assíncrona; se o usuário já digitou o valor, ele NÃO é sobrescrito
  // (antes: digitar 300 antes da busca voltar virava o saldo cheio e o título era baixado inteiro)
  const editouValor = useRef(false)
  // chamado #2688: sem conta o Confirmar ficava travado sem explicar; agora avisa e deixa tentar de novo
  const [contasMsg, setContasMsg] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)
  // #3740: recebimento em cartão não é dinheiro na conta hoje — vai para a tela do cartão (bandeira/modalidade/parcelas)
  // e vira títulos da operadora por parcela
  const cartao = tipo === 'receber' && forma === 'Cartão'

  useEffect(() => {
    if (!open || !companyId) return
    let ignore = false
    setContasMsg(null)
    ;(async () => {
      const { data, error } = await supabase
        .from('erp_banco_contas')
        .select('id, nome')
        .eq('company_id', companyId)
        .eq('ativo', true)
        .order('nome')
      if (ignore) return
      const lista = (data ?? []) as ContaBancaria[]
      setContas(lista)
      if (lista.length > 0 && !contaId) setContaId(lista[0].id)
      if (error) setContasMsg('Não conseguimos carregar as contas bancárias agora. Toque em "Tentar de novo".')
      else if (lista.length === 0) setContasMsg('Nenhuma conta bancária ativa encontrada para esta empresa. Cadastre uma em Financeiro › Contas bancárias ou toque em "Tentar de novo".')
    })()
    return () => { ignore = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, companyId, tentativa])

  useEffect(() => {
    if (!open) return
    setDataPag(hoje())
    setErro(null)
    editouValor.current = false
    // FIX baixa parcial: o campo default vira o SALDO restante (valor − valor_pago),
    // não o valor total — senão confirmar re-baixaria o total inteiro (acumula → overpay).
    let ignore = false
    ;(async () => {
      const tabela = tipo === 'pagar' ? 'erp_pagar' : 'erp_receber'
      const { data } = await supabase.from(tabela).select('valor_pago').eq('id', itemId).maybeSingle()
      if (ignore || editouValor.current) return
      const jaPago = Number((data as { valor_pago?: number } | null)?.valor_pago ?? 0)
      const saldo = Math.max(valorTotal - jaPago, 0)
      setValorPago((saldo > 0 ? saldo : valorTotal).toFixed(2))
    })()
    return () => { ignore = true }
  }, [open, valorTotal, itemId, tipo])

  async function confirmar() {
    if (!contaId) { setErro('Selecione a conta bancária'); return }
    setLoading(true)
    setErro(null)
    const rpcName = tipo === 'pagar' ? 'fn_pagar_baixar_pagamento' : 'fn_receber_baixar_pagamento'
    const params = tipo === 'pagar'
      ? { p_pagar_id: itemId, p_data_pagamento: dataPag, p_conta_bancaria_id: contaId, p_forma_pagamento: forma, p_valor_pago: Number(valorPago) }
      : { p_receber_id: itemId, p_data_pagamento: dataPag, p_conta_bancaria_id: contaId, p_forma_pagamento: forma, p_valor_pago: Number(valorPago) }
    const { error } = await supabase.rpc(rpcName, params)
    setLoading(false)
    if (error) { setErro(error.message); return }
    onSucesso()
    onClose()
  }

  if (!open) return null

  if (cartao) {
    return (
      <CartaoRecebimentoModal
        companyId={companyId}
        receber={{ id: itemId, descricao, valor: valorTotal }}
        dataVenda={dataPag}
        onClose={() => setForma('PIX')}
        onSucesso={() => { setForma('PIX'); onSucesso(); onClose() }}
      />
    )
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'var(--ps-overlay, rgba(0,0,0,0.5))',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000, padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--ps-superficie, #FFFFFF)', borderRadius: 12, padding: '24px',
          maxWidth: 480, width: '100%',
          boxShadow: 'var(--ps-sombra, 0 10px 30px rgba(61,35,20,0.25))',
        }}
      >
        <div style={{ marginBottom: 18 }}>
          <h2 style={{ fontFamily: 'var(--ps-font-title, Fraunces), Georgia, serif', fontSize: 20, fontWeight: 400, color: 'var(--ps-texto, #3D2314)', margin: 0 }}>
            {tipo === 'pagar' ? 'Marcar como pago' : 'Marcar como recebido'}
          </h2>
          <div style={{ fontSize: 12, color: 'var(--ps-texto-suave, rgba(61,35,20,0.65))', marginTop: 4 }}>
            {descricao} · R$ {fmtBRL(valorTotal)}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Field label={`Data ${tipo === 'pagar' ? 'do pagamento' : 'do recebimento'}`}>
            <input type="date" value={dataPag} onChange={(e) => setDataPag(e.target.value)} style={inputStyle} />
          </Field>

          <Field label="Conta bancária">
            <select value={contaId} onChange={(e) => setContaId(e.target.value)} style={inputStyle}>
              {contas.length === 0 && <option value="">Sem contas cadastradas</option>}
              {contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
            {contasMsg && (
              <div style={{ fontSize: 12, color: 'var(--ps-vermelho, #A32D2D)', marginTop: 6 }}>
                {contasMsg}{' '}
                <button type="button" onClick={() => setTentativa((n) => n + 1)} style={{ textDecoration: 'underline', background: 'none', border: 'none', color: 'var(--ps-vermelho, #A32D2D)', cursor: 'pointer', fontSize: 12 }}>
                  Tentar de novo
                </button>
              </div>
            )}
          </Field>

          <Field label="Forma de pagamento">
            <select value={forma} onChange={(e) => setForma(e.target.value)} style={inputStyle}>
              {FORMAS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </Field>

          <Field label="Valor pago (R$)">
            <input
              type="number" step="0.01" min="0"
              value={valorPago}
              onChange={(e) => { editouValor.current = true; setValorPago(e.target.value) }}
              style={inputStyle}
            />
            <div style={{ fontSize: 10, color: 'var(--ps-texto-suave, rgba(61,35,20,0.5))', marginTop: 4 }}>
              Pagamento parcial permitido · default é o valor total
            </div>
          </Field>

          {erro && (
            <div style={{ background: 'var(--ps-vermelho-suave, #FCEBEB)', color: 'var(--ps-vermelho, #A32D2D)', padding: '8px 12px', borderRadius: 6, fontSize: 12 }}>
              {erro}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end' }}>
          <button onClick={onClose} disabled={loading} style={secondaryBtn(loading)}>Cancelar</button>
          <button onClick={confirmar} disabled={loading || !contaId} style={primaryBtn(loading)}>
            {loading ? 'Confirmando…' : 'Confirmar'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span style={{ fontSize: 10, color: 'var(--ps-texto-suave, rgba(61,35,20,0.55))', textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 600, display: 'block', marginBottom: 4 }}>{label}</span>
      {children}
    </label>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%', background: 'var(--ps-superficie, #FFFFFF)',
  border: '0.5px solid var(--ps-borda, rgba(61,35,20,0.2))', borderRadius: 6,
  padding: '8px 10px', fontSize: 13, color: 'var(--ps-texto, #3D2314)',
  fontFamily: 'inherit', boxSizing: 'border-box',
}

function primaryBtn(loading: boolean): React.CSSProperties {
  return {
    background: loading ? 'var(--ps-destaque-suave, rgba(200,148,26,0.5))' : 'var(--ps-destaque, #C8941A)',
    color: 'var(--ps-texto, #3D2314)', border: 'none', padding: '10px 18px', borderRadius: 6,
    fontSize: 13, fontWeight: 600, cursor: loading ? 'wait' : 'pointer',
  }
}

function secondaryBtn(disabled: boolean): React.CSSProperties {
  return {
    background: 'transparent', color: 'var(--ps-texto, #3D2314)',
    border: '0.5px solid var(--ps-borda, rgba(61,35,20,0.2))',
    padding: '10px 18px', borderRadius: 6, fontSize: 13, fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
  }
}
