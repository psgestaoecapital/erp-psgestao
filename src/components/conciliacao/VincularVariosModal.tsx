'use client'

// conciliacao-n-para-1-fatura-cartao-v1
// Painel "Vincular varios" · N contas a pagar -> 1 movimento (pagamento de fatura).
// RPCs: fn_conciliacao_buscar_lancamentos · fn_conciliacao_vincular ·
// fn_conciliacao_desvincular_item · fn_conciliacao_vinculos · fn_conciliacao_fechar_agrupado.

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { conferirBaixaParcial, saldoTitulo } from '@/lib/conciliacao/baixaParcial'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/financeiro/conciliacao/inbox'

interface Vinculo {
  vinculo_id: string
  tabela: 'erp_pagar' | 'erp_receber'
  lancamento_id: string
  valor: number
  descricao: string | null
  vencimento: string | null
}

interface ResumoRPC {
  ok: boolean
  erro?: string
  msg?: string   // mensagem amigável (ex.: trava anti-duplicação "titulo_ja_conciliado")
  valor_movimento: number
  soma_vinculada: number
  saldo: number
  fecha: boolean
  qtd_vinculos?: number
  itens?: Vinculo[]
  // fn_conciliacao_vincular sinaliza quando o vínculo 1:1 já conciliou + deu baixa canônica.
  conciliado_1x1?: boolean
}

interface Sugestao {
  lancamento_tabela: 'erp_pagar' | 'erp_receber'
  lancamento_id: string
  data_lancamento: string | null
  valor_lancamento: number
  contraparte: string | null
  descricao_lancamento: string | null
  status: string | null
  ja_conciliado: boolean
}

interface Props {
  movimentoId: string
  companyId: string
  valorMovimento: number
  natureza: 'debito' | 'credito' | null
  descricao: string | null
  onClose: () => void
  onConciliado?: () => void
}

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDate(s: string | null): string {
  if (!s) return '—'
  const d = s.split('T')[0]
  const [y, m, dd] = d.split('-')
  return `${dd}/${m}/${y}`
}

export default function VincularVariosModal({
  movimentoId, companyId, valorMovimento, natureza, descricao, onClose, onConciliado,
}: Props) {
  const [resumo, setResumo] = useState<ResumoRPC | null>(null)
  const [loading, setLoading] = useState(true)
  const [busca, setBusca] = useState('')
  const [valorMin, setValorMin] = useState('')
  const [valorMax, setValorMax] = useState('')
  // RD-41 · filtro de data por vencimento. Default: janela ±90 dias (a lista sem recorte trazia 2028).
  // Limpar os campos = sem recorte (comportamento antigo).
  const isoOffset = (dias: number) => { const d = new Date(); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10) }
  const [dataIni, setDataIni] = useState<string>(() => isoOffset(-90))
  const [dataFim, setDataFim] = useState<string>(() => isoOffset(90))
  const [sugestoes, setSugestoes] = useState<Sugestao[]>([])
  const [buscando, setBuscando] = useState(false)
  const [acao, setAcao] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [fechando, setFechando] = useState(false)
  // Pedido Jordana · desconto E acréscimo em CADA título vinculado (fecha a diferença por linha).
  // Mapa por título (chave = tabela:lancamento_id): desconto, acréscimo e observação daquele título.
  const [ajustes, setAjustes] = useState<Record<string, { desconto: string; acrescimo: string; obs: string }>>({})
  // #22 · rateio de PIX/avulso: distribui o valor do movimento entre os títulos vinculados, com baixa
  // parcial no que sobrar (por ordem de vencimento). Só em crédito (recebimento).
  const [modoRateio, setModoRateio] = useState(false)
  const [rateioVals, setRateioVals] = useState<Record<string, string>>({})
  const [saldos, setSaldos] = useState<Record<string, number>>({})
  const [rateando, setRateando] = useState(false)
  // #145 · baixa PARCIAL por conta: o vínculo guarda o valor que esta fatura paga daquela conta; o resto fica em aberto.
  const [parcialDe, setParcialDe] = useState<string | null>(null)       // vinculo_id em edição
  const [parcialValor, setParcialValor] = useState('')
  const [parcialSaldo, setParcialSaldo] = useState<number | null>(null)

  const naturezaBusca: 'debito' | 'credito' = natureza === 'credito' ? 'credito' : 'debito'
  const parseNum = (s: string) => Number((s || '0').replace(/\s/g, '').replace(',', '.')) || 0

  // chave e acessores do ajuste por título
  const chaveAj = (v: Vinculo) => `${v.tabela}:${v.lancamento_id}`
  const ajDe = (v: Vinculo) => ajustes[chaveAj(v)] ?? { desconto: '', acrescimo: '', obs: '' }
  const descDe = (v: Vinculo) => Math.round(parseNum(ajDe(v).desconto) * 100) / 100
  const acrDe = (v: Vinculo) => Math.round(parseNum(ajDe(v).acrescimo) * 100) / 100
  const netDe = (v: Vinculo) => Math.round((v.valor + acrDe(v) - descDe(v)) * 100) / 100
  const setAj = (v: Vinculo, campo: 'desconto' | 'acrescimo' | 'obs', valor: string) =>
    setAjustes((m) => ({ ...m, [chaveAj(v)]: { ...(m[chaveAj(v)] ?? { desconto: '', acrescimo: '', obs: '' }), [campo]: valor } }))

  // os campos começam com o desconto e o juros que o título JÁ tem (pedido Jordana) — semeia só o que faltar.
  useEffect(() => {
    const itens = resumo?.itens ?? []
    if (itens.length === 0) return
    const faltam = itens.filter((v) => ajustes[chaveAj(v)] === undefined)
    if (faltam.length === 0) return
    let vivo = true
    ;(async () => {
      const novo: Record<string, { desconto: string; acrescimo: string; obs: string }> = {}
      for (const tab of ['erp_receber', 'erp_pagar'] as const) {
        const ids = faltam.filter((v) => v.tabela === tab).map((v) => v.lancamento_id)
        if (ids.length === 0) continue
        const { data } = await supabase.from(tab).select('id, desconto, juros').in('id', ids)
        for (const t of (data ?? []) as { id: string; desconto: number | null; juros: number | null }[]) {
          const d = Number(t.desconto ?? 0); const j = Number(t.juros ?? 0)
          novo[`${tab}:${t.id}`] = { desconto: d > 0 ? d.toFixed(2) : '', acrescimo: j > 0 ? j.toFixed(2) : '', obs: '' }
        }
      }
      if (vivo && Object.keys(novo).length) setAjustes((m) => ({ ...novo, ...m }))
    })()
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumo])

  useEffect(() => {
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [onClose])

  useEffect(() => {
    void carregarResumo()
    void buscar('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movimentoId])

  async function carregarResumo() {
    setLoading(true)
    const { data, error } = await supabase.rpc('fn_conciliacao_vinculos', { p_movimento_id: movimentoId })
    setLoading(false)
    if (error) { setErro(error.message); return }
    setResumo(data as ResumoRPC)
  }

  async function buscar(termo: string) {
    setBuscando(true)
    const args: Record<string, unknown> = {
      p_company_id: companyId,
      p_natureza: naturezaBusca,
      p_valor_min: valorMin ? Number(valorMin.replace(',', '.')) : null,
      p_valor_max: valorMax ? Number(valorMax.replace(',', '.')) : null,
      p_termo: termo || null,
      p_valor_ref: null,
      p_limite: 50,
      p_data_ini: dataIni || null,
      p_data_fim: dataFim || null,
    }
    const { data, error } = await supabase.rpc('fn_conciliacao_buscar_lancamentos', args)
    setBuscando(false)
    if (error) { setErro(error.message); return }
    setSugestoes((data as Sugestao[]) ?? [])
  }

  async function vincular(s: Sugestao) {
    setAcao(s.lancamento_id)
    setErro(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_conciliacao_vincular', {
      p_movimento_id: movimentoId,
      p_lancamento_tabela: s.lancamento_tabela,
      p_lancamento_id: s.lancamento_id,
      p_valor: null,
      p_operador_id: user?.id ?? null,
    })
    setAcao(null)
    if (error) { setErro(error.message); return }
    const r = data as ResumoRPC
    if (!r.ok) { setErro(r.msg ?? r.erro ?? 'Erro ao vincular'); return }
    // 1:1 fechou sozinho: já conciliou + deu baixa canônica — reflete na lista e fecha.
    if (r.conciliado_1x1) { onConciliado?.(); onClose(); return }
    await carregarResumo()
  }

  async function abrirParcial(v: Vinculo) {
    setErro(null); setParcialDe(v.vinculo_id); setParcialValor(v.valor.toFixed(2).replace('.', ',')); setParcialSaldo(null)
    const { data } = await supabase.from(v.tabela).select('valor, juros, multa, desconto, valor_pago').eq('id', v.lancamento_id).maybeSingle()
    const t = data as { valor: number; juros: number | null; multa: number | null; desconto: number | null; valor_pago: number | null } | null
    // o que JÁ está vinculado a este movimento não foi pago ainda: o saldo é o do título antes desta fatura
    setParcialSaldo(t ? saldoTitulo(t) : null)
  }

  async function aplicarParcial(v: Vinculo) {
    if (parcialSaldo == null) return
    const valor = parseNum(parcialValor)
    const conf = conferirBaixaParcial(parcialSaldo, valor)
    if (!conf.ok) { setErro(conf.erro); return }
    setAcao(v.vinculo_id); setErro(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_conciliacao_vincular', {
      p_movimento_id: movimentoId, p_lancamento_tabela: v.tabela, p_lancamento_id: v.lancamento_id,
      p_valor: Math.round(valor * 100) / 100, p_operador_id: user?.id ?? null,
    })
    setAcao(null)
    if (error) { setErro(error.message); return }
    const r = data as ResumoRPC
    if (!r.ok) { setErro(r.msg ?? r.erro ?? 'Erro ao ajustar o valor'); return }
    setParcialDe(null)
    await carregarResumo()
  }

  async function desvincular(v: Vinculo) {
    setAcao(v.vinculo_id)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_conciliacao_desvincular_item', {
      p_vinculo_id: v.vinculo_id,
    })
    setAcao(null)
    if (error) { setErro(error.message); return }
    const r = data as ResumoRPC
    if (!r.ok) { setErro(r.erro ?? 'Erro ao desvincular'); return }
    await carregarResumo()
  }

  async function fecharFatura() {
    const itens = resumo?.itens ?? []
    if (itens.length === 0) return
    const somaAj = Math.round(itens.reduce((s, v) => s + netDe(v), 0) * 100) / 100
    const saldo = Math.round((Math.abs(valorMovimento) - somaAj) * 100) / 100
    if (Math.abs(saldo) > 0.05) return
    const somaDescL = Math.round(itens.reduce((s, v) => s + descDe(v), 0) * 100) / 100
    const somaAcrL = Math.round(itens.reduce((s, v) => s + acrDe(v), 0) * 100) / 100
    // monta p_ajustes só com os títulos que têm desconto/acréscimo (os demais seguem como hoje)
    const pAjustes = itens
      .filter((v) => descDe(v) > 0 || acrDe(v) > 0)
      .map((v) => ({ lancamento_tabela: v.tabela, lancamento_id: v.lancamento_id, desconto: descDe(v), acrescimo: acrDe(v), observacao: (ajDe(v).obs || '').trim() || null }))
    const nQtd = resumo?.qtd_vinculos ?? itens.length
    const linhaAj = (somaDescL > 0 || somaAcrL > 0) ? `\nDescontos R$ ${fmt(somaDescL)} · Acréscimos R$ ${fmt(somaAcrL)} (por título).` : ''
    if (!window.confirm(`CONCILIAR a fatura?\n\n${nQtd} conta(s) baixadas pelo valor líquido de cada uma.${linhaAj}`)) return
    setFechando(true)
    setErro(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_conciliacao_fechar_agrupado_v2', {
      p_movimento_id: movimentoId,
      p_operador_id: user?.id ?? null,
      p_tolerancia: 0.05,
      p_ajustes: pAjustes,
    })
    setFechando(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; msg?: string }
    if (!r.ok) {
      setErro(r.erro === 'desconto_maior_que_titulo' ? 'O desconto não pode ser maior que o valor do título.'
        : r.erro === 'soma nao fecha com a fatura' ? 'A soma dos títulos (com desconto/acréscimo) não fecha com o valor do banco.'
        : (r.msg ?? r.erro ?? 'Erro ao conciliar')); return
    }
    onConciliado?.()
    onClose()
  }

  // SPEC receita antecipada: concilia o crédito como ANTECIPAÇÃO — o "desconto" de cada título é a TAXA.
  // NÃO dá baixa nem muda o título; grava a antecipação e marca o movimento. Exige todos os títulos marcados.
  async function fecharAntecipacao() {
    const itens = resumo?.itens ?? []
    if (itens.length === 0) return
    const somaAj = Math.round(itens.reduce((s, v) => s + netDe(v), 0) * 100) / 100
    const saldo = Math.round((Math.abs(valorMovimento) - somaAj) * 100) / 100
    if (Math.abs(saldo) > 0.05) return
    const somaTaxa = Math.round(itens.reduce((s, v) => s + descDe(v), 0) * 100) / 100
    const pAjustes = itens.filter((v) => descDe(v) > 0).map((v) => ({ lancamento_id: v.lancamento_id, desconto: descDe(v) }))
    if (!window.confirm(`CONCILIAR como ANTECIPAÇÃO?\n\nO título continua EM ABERTO até o cliente pagar. ` +
      `Taxa total de antecipação: R$ ${fmt(somaTaxa)}. O crédito entra no caixa uma vez.`)) return
    setFechando(true); setErro(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_conciliacao_fechar_antecipacao', {
      p_movimento_id: movimentoId, p_operador_id: user?.id ?? null, p_tolerancia: 0.05, p_ajustes: pAjustes })
    setFechando(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; msg?: string }
    if (!r.ok) {
      setErro(r.erro === 'soma nao fecha com o crédito' ? 'A soma dos títulos (menos a taxa) não fecha com o crédito do banco.'
        : (r.msg ?? r.erro ?? 'Erro ao conciliar como antecipação')); return
    }
    onConciliado?.()
    onClose()
  }

  // #22 · entra no modo rateio: busca o saldo real de cada título vinculado e pré-preenche a
  // distribuição por ordem de vencimento (mais antigo primeiro) até esgotar o valor do movimento.
  async function entrarRateio() {
    const ids = (resumo?.itens ?? []).map((v) => v.lancamento_id)
    if (ids.length === 0) { setErro('Adicione os títulos do cliente primeiro (busque e clique "+ adicionar").'); return }
    setErro(null)
    const { data } = await supabase.from('erp_receber').select('id, valor, valor_pago, data_vencimento').in('id', ids)
    const sMap: Record<string, number> = {}
    const vencMap: Record<string, string> = {}
    for (const r of (data ?? []) as { id: string; valor: number; valor_pago: number | null; data_vencimento: string | null }[]) {
      sMap[r.id] = Math.round((r.valor - (r.valor_pago ?? 0)) * 100) / 100
      vencMap[r.id] = r.data_vencimento ?? ''
    }
    setSaldos(sMap)
    const ordenados = (resumo?.itens ?? []).slice().sort((a, b) => (vencMap[a.lancamento_id] || '').localeCompare(vencMap[b.lancamento_id] || ''))
    let restante = Math.abs(valorMovimento)
    const next: Record<string, string> = {}
    for (const it of ordenados) {
      const saldo = sMap[it.lancamento_id] ?? 0
      const aplica = Math.max(0, Math.min(saldo, Math.round(restante * 100) / 100))
      next[it.lancamento_id] = aplica.toFixed(2)
      restante = Math.round((restante - aplica) * 100) / 100
    }
    setRateioVals(next)
    setModoRateio(true)
  }

  async function ratearAvulso() {
    const dist = (resumo?.itens ?? [])
      .map((v) => ({ lancamento_id: v.lancamento_id, valor: parseNum(rateioVals[v.lancamento_id] ?? '0') }))
      .filter((d) => d.valor > 0)
    if (dist.length === 0) { setErro('Informe ao menos um valor a aplicar.'); return }
    if (!window.confirm(`Ratear R$ ${fmt(Math.abs(valorMovimento))} entre ${dist.length} título(s)?\nO título que não for coberto pelo total fica PARCIAL (saldo segue em aberto).`)) return
    setRateando(true); setErro(null)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_conciliacao_ratear_avulso', {
      p_movimento_id: movimentoId, p_distribuicao: dist, p_operador_id: user?.id ?? null,
    })
    setRateando(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; diferenca?: number }
    if (!r.ok) {
      setErro(r.erro === 'distribuicao_nao_fecha'
        ? `A distribuição não soma o valor do movimento (falta/sobra R$ ${fmt(Math.abs(r.diferenca ?? 0))}).`
        : (r.erro ?? 'Erro ao ratear')); return
    }
    onConciliado?.(); onClose()
  }

  const valorAbs = Math.abs(valorMovimento)
  const itensVinc = resumo?.itens ?? []
  // "Vinculado" = soma dos líquidos (valor + acréscimo − desconto) de cada título — recalcula ao digitar.
  const somaAjustada = Math.round(itensVinc.reduce((s, v) => s + netDe(v), 0) * 100) / 100
  const somaDesc = Math.round(itensVinc.reduce((s, v) => s + descDe(v), 0) * 100) / 100
  const somaAcr = Math.round(itensVinc.reduce((s, v) => s + acrDe(v), 0) * 100) / 100
  const saldoAjustado = Math.round((valorAbs - somaAjustada) * 100) / 100
  const fechaAjuste = itensVinc.length > 0 && Math.abs(saldoAjustado) <= 0.05
  const pct = fechaAjuste ? 100 : (itensVinc.length > 0 && valorAbs > 0 ? Math.min(100, (somaAjustada / valorAbs) * 100) : 0)
  const corBarra = fechaAjuste ? '#3B6D11' : '#C8941A'
  // #22 · rateio
  const somaRateio = Math.round((resumo?.itens ?? []).reduce((s, v) => s + parseNum(rateioVals[v.lancamento_id] ?? '0'), 0) * 100) / 100
  const rateioFecha = Math.abs(valorAbs - somaRateio) <= 0.01
  const podeRatear = naturezaBusca === 'credito' && (resumo?.itens?.length ?? 0) >= 1

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        padding: '40px 16px', zIndex: 60, overflowY: 'auto',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#FAF7F2', borderRadius: 12, width: '100%', maxWidth: 1000,
          boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '14px 20px', borderBottom: '1px solid rgba(61,35,20,0.12)',
          background: '#3D2314', borderRadius: '12px 12px 0 0',
        }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 600, color: '#C8941A', margin: 0, fontFamily: 'Fraunces, Georgia, serif' }}>
              🔗 Vincular vários · fatura agrupada
            </h2>
            <div style={{ fontSize: 11, color: 'rgba(250,247,242,0.75)', marginTop: 2 }}>
              {descricao ?? '(sem descrição)'} · R$ {fmt(valorAbs)}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            style={{
              background: 'transparent', border: 'none', color: '#FAF7F2',
              cursor: 'pointer', padding: 6, display: 'flex',
              minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center',
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: 20 }}>
          {/* Resumo + barra de progresso */}
          <div style={{ background: '#FFFFFF', border: '0.5px solid rgba(61,35,20,0.12)', borderRadius: 8, padding: 14, marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 12, color: '#3D2314', marginBottom: 8 }}>
              <span><strong>Fatura:</strong> R$ {fmt(valorAbs)}</span>
              <span><strong>Vinculado:</strong> R$ {fmt(somaAjustada)}</span>
              <span style={{ color: fechaAjuste ? '#3B6D11' : '#BA7517' }}>
                {fechaAjuste ? '✅ Fatura fechada' : `Faltam R$ ${fmt(Math.max(0, saldoAjustado))} pra fechar`}
              </span>
            </div>
            <div style={{ height: 10, background: 'rgba(61,35,20,0.08)', borderRadius: 6, overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: corBarra, transition: 'width 0.2s' }} />
            </div>
            {/* resumo dos ajustes por título (pedido Jordana) */}
            {(somaDesc > 0 || somaAcr > 0) && (
              <div style={{ marginTop: 8, fontSize: 11.5, color: '#3D2314', display: 'inline-flex', alignItems: 'center', gap: 4 }} data-testid="vv-resumo-ajustes">
                Descontos: <strong>R$ {fmt(somaDesc)}</strong> · Acréscimos: <strong>R$ {fmt(somaAcr)}</strong>
                <AjudaCampo chave="financeiro.conciliacao.resumo_ajustes" rota={ROTA} />
              </div>
            )}
          </div>

          {erro && (
            <div style={{ background: '#FCEBEB', color: '#A32D2D', padding: '8px 12px', borderRadius: 6, fontSize: 12, marginBottom: 12 }}>
              {erro}
            </div>
          )}

          {/* Vinculados */}
          {(resumo?.itens ?? []).length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.55)', textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 600, marginBottom: 6 }}>
                Contas vinculadas ({resumo!.itens!.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {resumo!.itens!.map((v) => (
                  <div key={v.vinculo_id} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    gap: 10, padding: '8px 10px', background: '#EAF3DE', borderRadius: 6, flexWrap: 'wrap',
                  }}>
                    <div style={{ flex: 1, minWidth: 200, fontSize: 12 }}>
                      <div style={{ fontWeight: 600, color: '#3D2314' }}>
                        {v.descricao ?? '(sem descrição)'}
                      </div>
                      <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.65)' }}>
                        {v.tabela} · venc {fmtDate(v.vencimento)}
                      </div>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#3B6D11', fontVariantNumeric: 'tabular-nums' }} data-testid={`vv-vinculado-valor-${v.lancamento_id}`}>
                      R$ {fmt(v.valor)}
                    </div>
                    <button
                      onClick={() => (parcialDe === v.vinculo_id ? setParcialDe(null) : void abrirParcial(v))}
                      disabled={acao === v.vinculo_id || fechando}
                      style={ghostBtn}
                      data-testid={`vv-parcial-${v.lancamento_id}`}
                      title="Baixar só parte desta conta nesta fatura; o resto fica em aberto"
                    >
                      baixa parcial
                    </button>
                    <button
                      onClick={() => void desvincular(v)}
                      disabled={acao === v.vinculo_id || fechando}
                      style={ghostBtn}
                    >
                      remover
                    </button>
                    {/* pedido Jordana · desconto e acréscimo NESTE título (fecha a diferença por linha) */}
                    <div style={{ flexBasis: '100%', display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 4, paddingTop: 8, borderTop: '0.5px dashed rgba(61,35,20,0.15)' }}>
                      <label style={{ fontSize: 10.5, color: '#3D2314', fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span>Desconto (R$)<AjudaCampo chave="financeiro.conciliacao.linha_desconto" rota={ROTA} /></span>
                        <input value={ajDe(v).desconto} onChange={(e) => setAj(v, 'desconto', e.target.value)} inputMode="decimal" placeholder="0,00"
                          data-testid={`vv-desconto-${v.lancamento_id}`} style={{ ...inputStyle, maxWidth: 110, minWidth: 90 }} />
                      </label>
                      <label style={{ fontSize: 10.5, color: '#3D2314', fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span>Acréscimo (R$)<AjudaCampo chave="financeiro.conciliacao.linha_acrescimo" rota={ROTA} /></span>
                        <input value={ajDe(v).acrescimo} onChange={(e) => setAj(v, 'acrescimo', e.target.value)} inputMode="decimal" placeholder="0,00"
                          data-testid={`vv-acrescimo-${v.lancamento_id}`} style={{ ...inputStyle, maxWidth: 110, minWidth: 90 }} />
                      </label>
                      <label style={{ flex: 1, minWidth: 140, fontSize: 10.5, color: '#3D2314', fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span>Observação<AjudaCampo chave="financeiro.conciliacao.linha_observacao" rota={ROTA} /></span>
                        <input value={ajDe(v).obs} onChange={(e) => setAj(v, 'obs', e.target.value)} placeholder="opcional"
                          data-testid={`vv-obs-${v.lancamento_id}`} style={{ ...inputStyle, width: '100%' }} />
                      </label>
                      <span style={{ fontSize: 11, color: '#3B6D11', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }} data-testid={`vv-liquido-${v.lancamento_id}`}>
                        líquido R$ {fmt(netDe(v))}
                      </span>
                      {Math.abs(saldoAjustado) > 0.05 && (
                        <button type="button" onClick={() => setAj(v, 'desconto', Math.max(0, Math.round((descDe(v) - saldoAjustado) * 100) / 100).toFixed(2))}
                          data-testid={`vv-aplicar-diferenca-${v.lancamento_id}`} style={ghostBtn}
                          title="Joga o que falta fechar como desconto deste título">
                          Aplicar a diferença como desconto neste título<AjudaCampo chave="financeiro.conciliacao.linha_aplicar_diferenca" rota={ROTA} />
                        </button>
                      )}
                    </div>
                    {/* #145 · valor que esta fatura baixa desta conta; o que sobrar fica em aberto (título parcial) */}
                    {parcialDe === v.vinculo_id && (() => {
                      const conf = parcialSaldo == null ? null : conferirBaixaParcial(parcialSaldo, parseNum(parcialValor))
                      return (
                        <div style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11.5, color: '#3D2314' }}>
                          <span>Baixar nesta fatura R$</span>
                          <AjudaCampo chave="financeiro.conciliacao.vincular_parcial" rota={ROTA} />
                          <input value={parcialValor} onChange={(e) => setParcialValor(e.target.value)} inputMode="decimal"
                            data-testid={`vv-parcial-valor-${v.lancamento_id}`} style={{ ...inputStyle, width: 110 }} />
                          <span data-testid={`vv-parcial-info-${v.lancamento_id}`} style={{ color: conf && !conf.ok ? '#A32D2D' : 'rgba(61,35,20,0.7)' }}>
                            {parcialSaldo == null ? 'carregando saldo…'
                              : !conf?.ok ? conf?.erro
                              : conf.parcial ? `saldo do título R$ ${fmt(parcialSaldo)} · ficará parcial: restam R$ ${fmt(conf.restante)}`
                              : `quita o título (saldo R$ ${fmt(parcialSaldo)})`}
                          </span>
                          <button onClick={() => void aplicarParcial(v)} disabled={!conf?.ok || acao === v.vinculo_id}
                            data-testid={`vv-parcial-aplicar-${v.lancamento_id}`} style={ghostBtn}>aplicar</button>
                        </div>
                      )
                    })()}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* #22 · Rateio de avulso — distribuição por título com baixa parcial (por vencimento) */}
          {modoRateio && (resumo?.itens ?? []).length > 0 && (
            <div style={{ background: '#FFFFFF', border: '0.5px solid rgba(200,148,26,0.55)', borderRadius: 8, padding: 14, marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#3D2314', marginBottom: 2 }}>Ratear R$ {fmt(valorAbs)} entre os títulos</div>
              <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.6)', marginBottom: 10 }}>
                Pré-preenchido por vencimento (mais antigo primeiro). O que não cobrir o total do título fica <strong>parcial</strong> (saldo em aberto).
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(resumo?.itens ?? []).map((v) => {
                  const saldo = saldos[v.lancamento_id] ?? v.valor
                  const aplica = parseNum(rateioVals[v.lancamento_id] ?? '0')
                  const resta = Math.round((saldo - aplica) * 100) / 100
                  return (
                    <div key={v.lancamento_id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', background: '#FAF7F2', borderRadius: 6, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 180, fontSize: 12 }}>
                        <div style={{ fontWeight: 600, color: '#3D2314' }}>{v.descricao ?? '(sem descrição)'}</div>
                        <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.65)' }}>venc {fmtDate(v.vencimento)} · saldo R$ {fmt(saldo)}</div>
                      </div>
                      <label style={{ fontSize: 11, color: '#3D2314', display: 'flex', alignItems: 'center', gap: 6 }}>
                        aplicar R$<AjudaCampo chave="financeiro.conciliacao.vincular_rateio" rota={ROTA} />
                        <input value={rateioVals[v.lancamento_id] ?? ''} onChange={(e) => setRateioVals((m) => ({ ...m, [v.lancamento_id]: e.target.value }))}
                          inputMode="decimal" style={{ ...inputStyle, maxWidth: 110, minWidth: 90 }} />
                      </label>
                      <div style={{ fontSize: 11, minWidth: 150, textAlign: 'right', color: resta > 0.01 ? '#BA7517' : '#3B6D11' }}>
                        {resta > 0.01 ? `ficará parcial: saldo R$ ${fmt(resta)}` : aplica > 0 ? 'quita o título ✓' : '—'}
                      </div>
                    </div>
                  )
                })}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10, fontSize: 12.5, fontWeight: 700 }}>
                <span style={{ color: rateioFecha ? '#3B6D11' : '#A32D2D' }}>
                  {rateioFecha
                    ? `✅ distribuído R$ ${fmt(somaRateio)} de R$ ${fmt(valorAbs)}`
                    : `distribuído R$ ${fmt(somaRateio)} de R$ ${fmt(valorAbs)} · ${somaRateio > valorAbs ? 'sobra' : 'faltam'} R$ ${fmt(Math.abs(valorAbs - somaRateio))}`}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setModoRateio(false)} disabled={rateando} style={ghostBtn}>Cancelar rateio</button>
                  <button onClick={() => void ratearAvulso()} disabled={!rateioFecha || rateando} style={primaryBtn(rateando)}>
                    {rateando ? 'Rateando…' : '✅ Ratear e conciliar'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Busca de contas */}
          <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.55)', textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: 600, marginBottom: 6 }}>
            Buscar contas a {naturezaBusca === 'debito' ? 'pagar' : 'receber'}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
            <AjudaCampo chave="financeiro.conciliacao.vincular_busca" rota={ROTA} />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void buscar(busca) }}
              placeholder="Buscar por nome ou descrição"
              style={inputStyle}
            />
            <input
              value={valorMin}
              onChange={(e) => setValorMin(e.target.value)}
              placeholder="Valor min"
              style={{ ...inputStyle, maxWidth: 110 }}
            />
            <input
              value={valorMax}
              onChange={(e) => setValorMax(e.target.value)}
              placeholder="Valor max"
              style={{ ...inputStyle, maxWidth: 110 }}
            />
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 9.5, color: 'rgba(61,35,20,0.5)' }}>Venc. de<AjudaCampo chave="financeiro.conciliacao.vincular_venc" rota={ROTA} /></span>
              <input type="date" value={dataIni} onChange={(e) => setDataIni(e.target.value)} title="Vencimento inicial" style={{ ...inputStyle, maxWidth: 150 }} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 9.5, color: 'rgba(61,35,20,0.5)' }}>Venc. até<AjudaCampo chave="financeiro.conciliacao.vincular_venc" rota={ROTA} /></span>
              <input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} title="Vencimento final" style={{ ...inputStyle, maxWidth: 150 }} />
            </label>
            {(dataIni || dataFim) && (
              <button onClick={() => { setDataIni(''); setDataFim('') }} title="Sem recorte de data"
                style={{ ...inputStyle, maxWidth: 70, cursor: 'pointer', color: 'rgba(61,35,20,0.6)' }}>limpar</button>
            )}
            <button onClick={() => void buscar(busca)} disabled={buscando} style={primaryBtn(buscando)}>
              {buscando ? 'Buscando…' : '🔍 Buscar'}
            </button>
          </div>

          <div style={{ border: '0.5px solid rgba(61,35,20,0.12)', borderRadius: 8, overflow: 'auto', maxHeight: 320, marginBottom: 16 }}>
            {loading ? (
              <div style={{ padding: 12, fontSize: 12, color: 'rgba(61,35,20,0.55)' }}>Carregando…</div>
            ) : sugestoes.length === 0 ? (
              <div style={{ padding: 12, fontSize: 12, color: 'rgba(61,35,20,0.55)' }}>Nenhuma conta encontrada · ajuste filtros.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {sugestoes.map((s) => {
                  const jaVinc = (resumo?.itens ?? []).some(
                    (v) => v.tabela === s.lancamento_tabela && v.lancamento_id === s.lancamento_id,
                  )
                  return (
                    <div key={`${s.lancamento_tabela}:${s.lancamento_id}`} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      gap: 10, padding: '8px 12px', borderBottom: '0.5px solid rgba(61,35,20,0.06)', flexWrap: 'wrap',
                    }}>
                      <div style={{ flex: 1, minWidth: 200, fontSize: 12 }}>
                        <div style={{ fontWeight: 600, color: '#3D2314' }}>
                          {s.contraparte ?? s.descricao_lancamento ?? '(sem nome)'}
                        </div>
                        <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.65)' }}>
                          venc {fmtDate(s.data_lancamento)} · {s.status ?? '—'}
                          {s.ja_conciliado && <span style={{ color: '#BA7517' }}> · ja conciliado</span>}
                        </div>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#3D2314', fontVariantNumeric: 'tabular-nums' }}>
                        R$ {fmt(s.valor_lancamento)}
                      </div>
                      <button
                        onClick={() => void vincular(s)}
                        disabled={jaVinc || acao === s.lancamento_id || fechando}
                        style={jaVinc ? ghostBtn : primaryBtn(acao === s.lancamento_id)}
                      >
                        {jaVinc ? 'vinculada' : acao === s.lancamento_id ? '...' : '+ adicionar'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={onClose} style={ghostBtn}>Fechar</button>
            {/* #22 · rateio avulso (recebimento): distribui o valor entre os títulos, com baixa parcial */}
            {podeRatear && !modoRateio && (
              <button onClick={() => void entrarRateio()} disabled={fechando} style={ghostBtn} title="Distribuir um PIX/recebimento avulso entre os títulos, com baixa parcial no que sobrar">
                ➗ Ratear avulso (baixa parcial)
              </button>
            )}
            {!modoRateio && (
              <button
                onClick={() => void fecharFatura()}
                disabled={!fechaAjuste || fechando}
                style={primaryBtn(fechando)}
              >
                {fechando ? 'Conciliando…' : '✅ Conciliar fatura'}
              </button>
            )}
            {/* SPEC receita antecipada: só crédito (natureza='credito'); o título segue em aberto */}
            {!modoRateio && natureza === 'credito' && (
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <button onClick={() => void fecharAntecipacao()} disabled={!fechaAjuste || fechando}
                  data-testid="conciliar-antecipacao" style={ghostBtn}
                  title="O crédito é a antecipação de títulos marcados. O título continua em aberto até o cliente pagar.">
                  Conciliar como antecipação
                </button>
                <AjudaCampo chave="financeiro.conciliacao.antecipacao" rota={ROTA} />
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  flex: 1, minWidth: 140, padding: '8px 10px', border: '0.5px solid rgba(61,35,20,0.2)',
  borderRadius: 6, fontSize: 12, color: '#3D2314', background: '#FFFFFF', fontFamily: 'inherit',
}
function primaryBtn(loading: boolean): React.CSSProperties {
  return {
    background: loading ? 'rgba(200,148,26,0.5)' : '#C8941A',
    color: '#3D2314', border: 'none', padding: '8px 14px', borderRadius: 6,
    fontSize: 12, fontWeight: 600, cursor: loading ? 'wait' : 'pointer', minHeight: 44,
  }
}
const ghostBtn: React.CSSProperties = {
  background: 'transparent', color: '#3D2314',
  border: '0.5px solid rgba(61,35,20,0.2)',
  padding: '6px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 36,
}
