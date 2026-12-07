'use client'

// #3188 (Jordana · Gean) · aba "Histórico de pagamentos" da ficha do título (Receitas e Despesas): uma linha por baixa
// (data, valor, forma, conta, quem registrou e quando, Recebido/Pago ou Conciliado) e o rodapé com valor do título,
// total pago e saldo em aberto. Leitura sob RLS (baixas, extrato importado, contas) + fn_usuario_nome.
// A montagem das baixas ATIVAS é a função pura src/lib/financeiro/historicoPagamentos.ts (gate check-historico-pagamentos).
//
// ESTORNAR (Despesas a pagar · núcleo financeiro): em título QUITADO ou PARCIAL, cada pagamento ativo manual tem um botão
// Estornar (abre confirmação com valor, data e MOTIVO obrigatório → fn_pagar_estornar_baixa). Pagamento conciliado com o
// banco fica desabilitado (desvincular na conciliação antes). "Estornar todos" desfaz todos de uma vez
// (fn_pagar_cancelar_pagamento). Os estornos aparecem aqui como linhas riscadas ("Estornado"), com o motivo e quem desfez.
// Tudo se atualiza no próprio painel, sem recarregar a página.

import React, { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { montarHistoricoPagamentos, rotuloForma, type BaixaBruta, type HistoricoPagamentos, type LinhaPagamento, type TipoTitulo } from '@/lib/financeiro/historicoPagamentos'

// rota única dos textos do "?" deste painel (aparece em Receitas e em Despesas)
const ROTA_AJUDA = '/dashboard/financeiro/historico-pagamentos'
const ESP = '#3D2314'
const ESP60 = 'rgba(61,35,20,0.6)'
const LINE = '#E7DECF'
const GOLD = '#C8941A'
const PERIGO = '#A32D2D'

const fmtBRL = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtDia = (iso: string | null) => {
  if (!iso) return '—'
  const [y, m, d] = iso.split('T')[0].split('-')
  return y && m && d ? `${d}/${m}/${y}` : iso
}
const fmtQuando = (iso: string | null) => {
  if (!iso) return ''
  try { return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return iso }
}

async function nomesContas(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {}
  const { data } = await supabase.from('erp_banco_contas').select('id, nome').in('id', ids)
  const out: Record<string, string> = {}
  ;((data ?? []) as { id: string; nome: string | null }[]).forEach((c) => { if (c.nome) out[c.id] = c.nome })
  return out
}

async function nomesUsuarios(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  await Promise.all(Array.from(new Set(ids.filter(Boolean))).map(async (u) => {
    const { data } = await supabase.rpc('fn_usuario_nome', { p_id: u })
    if (typeof data === 'string' && data.trim()) out[u] = data.trim()
  }))
  return out
}

type Estornada = { id: string; data: string | null; valor: number; forma: string; motivo: string | null; por: string; em: string | null }

// pedido de confirmação do estorno (uma baixa) ou do "estornar todos"
type Pedido =
  | { modo: 'uma'; baixaId: string; valor: number; data: string | null }
  | { modo: 'todos'; total: number }

export default function HistoricoPagamentosPanel({ tipo, tituloId }: { tipo: TipoTitulo; tituloId: string }) {
  const [hist, setHist] = useState<HistoricoPagamentos | null>(null)
  const [estornadas, setEstornadas] = useState<Estornada[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  // estado da confirmação/execução do estorno (só Despesas a pagar)
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroAcao, setErroAcao] = useState<string | null>(null)

  const podeEstornar = tipo === 'pagar' // esta entrega é de Despesas a pagar; Receber não muda (só reportado)

  useEffect(() => {
    let vivo = true
    setHist(null); setErro(null); setEstornadas([])
    ;(async () => {
      const tabela = tipo === 'receber' ? 'erp_receber' : 'erp_pagar'
      const tabBaixa = tipo === 'receber' ? 'erp_receber_baixa' : 'erp_pagar_baixa'
      const fkBaixa = tipo === 'receber' ? 'receber_id' : 'pagar_id'
      const colTitulo = tipo === 'receber' ? 'valor, conta_bancaria, conta_bancaria_id' : 'valor, conta_bancaria'
      const [{ data: titulo, error: e1 }, { data: baixas, error: e2 }] = await Promise.all([
        supabase.from(tabela).select(colTitulo).eq('id', tituloId).maybeSingle(),
        supabase.from(tabBaixa)
          .select('id, valor, data, forma, origem, movimento_banco_id, criado_por, criado_em')
          .eq(fkBaixa, tituloId)
          .is('deleted_at', null),
      ])
      if (!vivo) return
      if (e1 || e2) { setErro('Não foi possível carregar os pagamentos deste título.'); return }
      const t = (titulo ?? {}) as { valor?: number; conta_bancaria?: string | null; conta_bancaria_id?: string | null }
      const lista = (baixas ?? []) as BaixaBruta[]

      // conta de cada baixa conciliada = conta do extrato importado (movimento → lote → conta)
      const movIds = Array.from(new Set(lista.map((b) => b.movimento_banco_id).filter((x): x is string => !!x)))
      const contaPorMovimento: Record<string, string> = {}
      let contaTitulo = t.conta_bancaria ?? null
      if (movIds.length > 0) {
        const { data: movs } = await supabase.from('conciliacao_movimento').select('id, lote_id').in('id', movIds)
        const loteIds = Array.from(new Set(((movs ?? []) as { lote_id: string | null }[]).map((m) => m.lote_id).filter((x): x is string => !!x)))
        const { data: lotes } = loteIds.length ? await supabase.from('conciliacao_lote').select('id, conta_bancaria_id').in('id', loteIds) : { data: [] }
        const contaPorLote: Record<string, string> = {}
        ;((lotes ?? []) as { id: string; conta_bancaria_id: string | null }[]).forEach((l) => { if (l.conta_bancaria_id) contaPorLote[l.id] = l.conta_bancaria_id })
        const nomes = await nomesContas(Array.from(new Set([...Object.values(contaPorLote), ...(t.conta_bancaria_id ? [t.conta_bancaria_id] : [])])))
        ;((movs ?? []) as { id: string; lote_id: string | null }[]).forEach((m) => {
          const c = m.lote_id ? contaPorLote[m.lote_id] : undefined
          if (c && nomes[c]) contaPorMovimento[m.id] = nomes[c]
        })
        if (t.conta_bancaria_id && nomes[t.conta_bancaria_id]) contaTitulo = nomes[t.conta_bancaria_id]
      } else if (t.conta_bancaria_id) {
        const nomes = await nomesContas([t.conta_bancaria_id])
        if (nomes[t.conta_bancaria_id]) contaTitulo = nomes[t.conta_bancaria_id]
      }

      // quem registrou: poucos usuários por título → uma chamada por usuário distinto
      const nomePorUsuario = await nomesUsuarios(lista.map((b) => b.criado_por).filter((x): x is string => !!x))
      if (!vivo) return
      setHist(montarHistoricoPagamentos({ tipo, valorTitulo: t.valor ?? 0, contaTitulo, baixas: lista, contaPorMovimento, nomePorUsuario }))

      // Linhas ESTORNADAS (só Despesas a pagar). Query resiliente: se a coluna estorno_motivo ainda não existe
      // (preview antes da migration), cai no catch e o painel segue sem a lista de estornos.
      if (podeEstornar) {
        try {
          const { data: est } = await supabase.from('erp_pagar_baixa')
            .select('id, valor, data, forma, origem, deleted_at, deleted_by, estorno_motivo')
            .eq('pagar_id', tituloId)
            .not('deleted_at', 'is', null)
          const linhasEst = (est ?? []) as { id: string; valor: number | string | null; data: string | null; forma: string | null; origem: string | null; deleted_at: string | null; deleted_by: string | null; estorno_motivo: string | null }[]
          // só os estornos de verdade (feitos pela função): têm motivo registrado — evita confundir com baixas
          // removidas por outros fluxos (ex.: desconciliação) que não gravam motivo.
          const soEstornos = linhasEst.filter((b) => (b.estorno_motivo ?? '').trim().length > 0)
          const nomes = await nomesUsuarios(soEstornos.map((b) => b.deleted_by).filter((x): x is string => !!x))
          if (!vivo) return
          setEstornadas(soEstornos
            .map((b) => ({
              id: b.id, data: b.data, valor: Math.round((Number(b.valor) || 0) * 100) / 100,
              forma: rotuloForma(b.forma, b.origem),
              motivo: (b.estorno_motivo ?? '').trim() || null,
              por: (b.deleted_by && nomes[b.deleted_by]) || (b.deleted_by ? 'Usuário' : 'Sistema'),
              em: b.deleted_at,
            }))
            .sort((a, b) => (a.em ?? '').localeCompare(b.em ?? '')))
        } catch { if (vivo) setEstornadas([]) }
      }
    })()
    return () => { vivo = false }
  }, [tipo, tituloId, reloadKey, podeEstornar])

  async function executar() {
    if (!pedido || !motivo.trim()) return
    setEnviando(true); setErroAcao(null)
    try {
      const resp = pedido.modo === 'uma'
        ? await supabase.rpc('fn_pagar_estornar_baixa', { p_baixa_id: pedido.baixaId, p_motivo: motivo.trim() })
        : await supabase.rpc('fn_pagar_cancelar_pagamento', { p_id: tituloId, p_motivo: motivo.trim() })
      const r = (resp.data ?? null) as { sucesso?: boolean; erro?: string; orientacao?: string } | null
      if (resp.error) { setErroAcao('Não foi possível concluir o estorno. Tente de novo.'); setEnviando(false); return }
      if (r && r.sucesso === false) { setErroAcao(r.orientacao || 'Não foi possível estornar este pagamento.'); setEnviando(false); return }
      // sucesso: fecha e recarrega o próprio painel (totais, situação e a linha estornada)
      setPedido(null); setMotivo(''); setEnviando(false)
      setReloadKey((k) => k + 1)
    } catch {
      setErroAcao('Não foi possível concluir o estorno. Tente de novo.'); setEnviando(false)
    }
  }

  function abrirUma(l: LinhaPagamento) {
    setErroAcao(null); setMotivo('')
    setPedido({ modo: 'uma', baixaId: l.id, valor: l.valor, data: l.data })
  }
  function abrirTodos() {
    setErroAcao(null); setMotivo('')
    setPedido({ modo: 'todos', total: hist?.totalPago ?? 0 })
  }

  const verbo = tipo === 'receber' ? 'recebimento' : 'pagamento'
  const temAtivos = (hist?.linhas.length ?? 0) > 0
  const th: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', fontSize: 11, fontWeight: 700, color: ESP60, textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: `1px solid ${LINE}`, whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { padding: '10px', fontSize: 13, color: ESP, borderBottom: `1px solid ${LINE}`, verticalAlign: 'top' }
  const rotulo = (txt: string, chave: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{txt}<AjudaCampo chave={chave} rota={ROTA_AJUDA} /></span>
  )

  const btnEstornar: React.CSSProperties = {
    background: 'transparent', color: PERIGO, border: `1px solid ${PERIGO}`, borderRadius: 8,
    padding: '5px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
  }
  const btnDesab: React.CSSProperties = {
    background: 'transparent', color: ESP60, border: `1px solid ${LINE}`, borderRadius: 8,
    padding: '5px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'not-allowed', whiteSpace: 'nowrap',
  }

  return (
    <div data-testid="historico-pagamentos" style={{ padding: '20px 24px 24px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '0 0 4px' }}>
        <h3 style={{ margin: 0, fontSize: 17, color: ESP }}>Histórico de {tipo === 'receber' ? 'recebimentos' : 'pagamentos'}</h3>
        {podeEstornar && temAtivos && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button type="button" data-testid="historico-estornar-todos" onClick={abrirTodos} style={btnEstornar}>Estornar todos</button>
            <AjudaCampo chave="financeiro.historico_pagamentos.estornar_todos" rota={ROTA_AJUDA} />
          </span>
        )}
      </div>
      <p style={{ margin: '0 0 16px', fontSize: 12.5, color: ESP60 }}>Cada {verbo} registrado neste título, do mais antigo ao mais recente.</p>

      {erro && <div style={{ color: PERIGO, fontSize: 13 }}>{erro}</div>}
      {!erro && !hist && <div style={{ color: ESP60, fontSize: 13 }}>Carregando…</div>}
      {hist && hist.linhas.length === 0 && estornadas.length === 0 && (
        <div data-testid="historico-pagamentos-vazio" style={{ color: ESP60, fontSize: 13, padding: '12px 0' }}>Nenhum {verbo} registrado neste título ainda.</div>
      )}

      {hist && (hist.linhas.length > 0 || estornadas.length > 0) && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
            <thead>
              <tr>
                <th style={th}>{rotulo('Data', 'financeiro.historico_pagamentos.data')}</th>
                <th style={{ ...th, textAlign: 'right' }}>{rotulo('Valor', 'financeiro.historico_pagamentos.valor')}</th>
                <th style={th}>{rotulo('Forma', 'financeiro.historico_pagamentos.forma')}</th>
                <th style={th}>{rotulo('Conta', 'financeiro.historico_pagamentos.conta')}</th>
                <th style={th}>{rotulo('Registrado por', 'financeiro.historico_pagamentos.usuario')}</th>
                <th style={th}>{rotulo('Situação', 'financeiro.historico_pagamentos.status')}</th>
                {podeEstornar && <th style={{ ...th, textAlign: 'right' }}>{rotulo('Estornar', 'financeiro.historico_pagamentos.estornar')}</th>}
              </tr>
            </thead>
            <tbody>
              {hist.linhas.map((l) => {
                const conciliada = l.status === 'Conciliado'
                return (
                  <tr key={l.id} data-testid="historico-pagamentos-linha">
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{fmtDia(l.data)}</td>
                    <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtBRL(l.valor)}</td>
                    <td style={td}>{l.forma}</td>
                    <td style={td}>{l.conta}</td>
                    <td style={td}>{l.usuario}<div style={{ fontSize: 11, color: ESP60 }}>{fmtQuando(l.registradoEm)}</div></td>
                    <td style={td}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, whiteSpace: 'nowrap',
                        color: conciliada ? '#0F6E56' : '#854F0B',
                        background: conciliada ? 'rgba(15,110,86,0.10)' : 'rgba(200,148,26,0.14)' }}>{l.status}</span>
                    </td>
                    {podeEstornar && (
                      <td style={{ ...td, textAlign: 'right' }}>
                        {conciliada ? (
                          <button type="button" disabled data-testid="historico-estornar-linha-conciliada" style={btnDesab}
                            title="Pagamento conciliado com o banco. Desvincule na conciliação primeiro para poder estornar.">Estornar</button>
                        ) : (
                          <button type="button" data-testid="historico-estornar-linha" onClick={() => abrirUma(l)} style={btnEstornar}>Estornar</button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
              {estornadas.map((e) => (
                <tr key={`est-${e.id}`} data-testid="historico-pagamentos-estornada" style={{ background: '#FBF4F2' }}>
                  <td style={{ ...td, whiteSpace: 'nowrap', color: ESP60, textDecoration: 'line-through' }}>{fmtDia(e.data)}</td>
                  <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: ESP60, textDecoration: 'line-through', whiteSpace: 'nowrap' }}>{fmtBRL(e.valor)}</td>
                  <td style={{ ...td, color: ESP60, textDecoration: 'line-through' }}>{e.forma}</td>
                  <td style={{ ...td, color: ESP60 }}>—</td>
                  <td style={{ ...td, color: ESP60 }}>
                    {e.motivo && <div style={{ fontStyle: 'italic' }}>“{e.motivo}”</div>}
                    <div style={{ fontSize: 11 }}>por {e.por}{e.em ? ` · ${fmtQuando(e.em)}` : ''}</div>
                  </td>
                  <td style={td}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, whiteSpace: 'nowrap', color: PERIGO, background: 'rgba(163,45,45,0.10)' }}>Estornado</span>
                  </td>
                  {podeEstornar && <td style={td} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hist && (
        <div data-testid="historico-pagamentos-rodape" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
          {[
            { t: 'Valor do título', v: hist.valorTitulo, chave: 'financeiro.historico_pagamentos.valor_titulo', cor: ESP },
            { t: tipo === 'receber' ? 'Total recebido' : 'Total pago', v: hist.totalPago, chave: 'financeiro.historico_pagamentos.total_pago', cor: '#0F6E56' },
            { t: 'Saldo em aberto', v: hist.saldoAberto, chave: 'financeiro.historico_pagamentos.saldo_aberto', cor: hist.saldoAberto > 0 ? GOLD : ESP },
          ].map((k) => (
            <div key={k.t} style={{ flex: '1 1 160px', border: `1px solid ${LINE}`, borderRadius: 10, padding: '10px 14px', background: '#FAF7F2' }}>
              <div style={{ fontSize: 11.5, color: ESP60, fontWeight: 600 }}>{rotulo(k.t, k.chave)}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: k.cor, fontVariantNumeric: 'tabular-nums' }}>{fmtBRL(k.v)}</div>
            </div>
          ))}
        </div>
      )}

      {/* Confirmação do estorno (com motivo obrigatório) */}
      {pedido && (
        <div onClick={() => !enviando && setPedido(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={(ev) => ev.stopPropagation()} data-testid="historico-estorno-dialogo" style={{ background: '#FFFFFF', borderRadius: 12, maxWidth: 460, width: '100%', padding: '22px 22px 20px', boxShadow: '0 18px 48px rgba(61,35,20,0.28)' }}>
            <h4 style={{ margin: '0 0 6px', fontSize: 16, color: ESP }}>
              {pedido.modo === 'uma' ? 'Estornar este pagamento?' : 'Estornar todos os pagamentos?'}
            </h4>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: ESP60 }}>
              {pedido.modo === 'uma'
                ? <>Você vai desfazer o pagamento de <b style={{ color: ESP }}>{fmtBRL(pedido.valor)}</b> de <b style={{ color: ESP }}>{fmtDia(pedido.data)}</b>. O valor volta ao saldo em aberto do título.</>
                : <>Você vai desfazer <b style={{ color: ESP }}>todos os pagamentos</b> deste título ({fmtBRL(pedido.total)}). O título volta para o saldo cheio em aberto. Pagamentos conciliados com o banco impedem esta ação — nesse caso estorne pagamento a pagamento.</>}
            </p>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: ESP, marginBottom: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Motivo do estorno<AjudaCampo chave="financeiro.historico_pagamentos.estorno_motivo" rota={ROTA_AJUDA} /></span>
            </label>
            <textarea
              data-testid="historico-estorno-motivo"
              value={motivo}
              onChange={(ev) => setMotivo(ev.target.value)}
              placeholder="Ex.: pagamento lançado em duplicidade em 16/11."
              rows={3}
              autoFocus
              style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${LINE}`, borderRadius: 8, padding: '9px 11px', fontSize: 13, color: ESP, resize: 'vertical', fontFamily: 'inherit' }}
            />
            {erroAcao && <div data-testid="historico-estorno-erro" style={{ color: PERIGO, fontSize: 12.5, marginTop: 8 }}>{erroAcao}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button type="button" onClick={() => !enviando && setPedido(null)} disabled={enviando}
                style={{ background: 'transparent', color: ESP, border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: enviando ? 'default' : 'pointer' }}>Cancelar</button>
              <button type="button" data-testid="historico-estorno-confirmar" onClick={executar} disabled={enviando || !motivo.trim()}
                style={{ background: enviando || !motivo.trim() ? 'rgba(163,45,45,0.4)' : PERIGO, color: '#FFFFFF', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 700, cursor: enviando || !motivo.trim() ? 'default' : 'pointer' }}>
                {enviando ? 'Estornando…' : 'Confirmar estorno'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
