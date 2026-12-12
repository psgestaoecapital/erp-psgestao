'use client'

// Hub de Projetos (e GE) · orçamento confirmado vira pedido + pedido em aberto e sem nota volta a orçamento.
// Reusa o núcleo, sem recriar (RD-26/RD-52):
//   - fn_converter_orcamento_em_pedido(p_orcamento_id)                       → "Gerar pedido"
//   - fn_pedido_reverter_para_orcamento(p_pedido_id, p_motivo)                → "Voltar a orçamento" (trava fiscal RD-107)
//   - fn_pedidos_pode_voltar_orcamento(p_pedido_ids)                         → botão ativo/desativado + o porquê
//   - fn_orcamento_item_ligar_servico(p_item_id, p_servico_id)               → "Cadastrar agora" do item digitado
// Usado pelo editor (src/app/dashboard/orcamentos/page.tsx, que vale para Hub e GE) e pela lista de Propostas do Hub.
// Linguagem da tela: "Gerar pedido" / "Voltar a orçamento". Erro sempre em linguagem do usuário (erroAmigavel).
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import ServicoForm, { type Servico as ServicoCad } from '@/components/cadastros/ServicoForm'

// As 4 chaves de ajuda moram nesta rota (uma leitura só, vale no editor, na lista de Propostas e na GE).
export const ROTA_AJUDA_PEDIDO = '/dashboard/projetos/orcamentos'

// Dentro do Hub o pedido abre no alias do Hub (o usuário não sai do Hub); fora, na tela de pedidos da empresa.
export function rotaPedidos(pathname: string | null | undefined): string {
  return (pathname ?? '').startsWith('/dashboard/projetos') ? '/dashboard/projetos/pedidos' : '/dashboard/pedidos'
}

// Situações em que o orçamento pode virar pedido pela confirmação. Inclui 'rascunho': o caso comum é o cliente
// aprovar por fora (WhatsApp, telefone, visita) e a pessoa só querer gerar o pedido, sem precisar marcar "enviado".
// A RPC fn_converter_orcamento_em_pedido já aceita rascunho/enviado/visualizado/aprovado (mesma lista) e grava o
// status de origem no histórico (evento convertido_pedido, metadata.status_origem); a confirmação do modal evita
// conversão acidental. Antes, o rascunho ficava travado só no front — a pessoa clicava e "não dava sequência".
export const SITUACOES_GERAR_PEDIDO = ['rascunho', 'aprovado', 'enviado', 'visualizado'] as const
export const podeGerarPedido = (o: { status: string; pedido_id?: string | null }) =>
  !o.pedido_id && (SITUACOES_GERAR_PEDIDO as readonly string[]).includes(o.status)

// Item digitado na hora (sem serviço nem produto do cadastro). Despesa/omisso não conta: não vai para a NFS-e.
type ItemConf = { id: string; produto_nome: string | null; servico_descricao: string | null; servico_id: string | null; produto_id: string | null; tipo_item: string | null; preco_unitario: number | null; quantidade: number | null; aliquota_iss: number | null }
export const itemSemCadastro = (i: Pick<ItemConf, 'servico_id' | 'produto_id' | 'tipo_item'>) =>
  !i.servico_id && !i.produto_id && i.tipo_item !== 'despesa'

const TX = 'var(--ps-text,#3D2314)', TXM = 'var(--ps-text-m,#6B5D4F)', BD = 'var(--ps-border,#E0D8CC)', BG2 = 'var(--ps-bg2,#FFFFFF)', GO = 'var(--ps-gold,#C8941A)'
const VERDE = '#15803D', AMBAR = '#B45309', VERM = '#B91C1C'
const fmtR = (v: number | null | undefined) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dataCurta = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

const SITUACAO_LABEL: Record<string, string> = { rascunho: 'rascunho', em_andamento: 'em elaboração', aguardando: 'aguardando', enviado_aprovacao: 'em aprovação interna', recusado: 'recusado', expirado: 'vencido', cancelado: 'cancelado', convertido: 'pedido' }

// A mensagem do banco já vem em português (RAISE das nossas funções); só troca o vocabulário interno pelo da tela.
export function msgGerarPedido(e: unknown): string {
  const m = erroAmigavel(e, 'Não foi possível gerar o pedido agora. Tente de novo em instantes.')
  if (/já foi convertido em pedido/i.test(m)) return 'Este orçamento já virou pedido. Atualize a tela para ver o pedido.'
  const sit = /não pode virar pedido na situação atual \(([^)]+)\)/i.exec(m)
  if (sit) return `Este orçamento não pode virar pedido agora: ele está ${SITUACAO_LABEL[sit[1]] ?? sit[1].replace(/_/g, ' ')}.`
  if (/já tem o pedido/i.test(m)) return m.replace(/ em andamento\.?$/, ' em aberto. Abra o pedido existente em vez de gerar outro.')
  const code = (e && typeof e === 'object' && 'code' in e) ? String((e as { code?: unknown }).code) : ''
  if (code === '23514') return 'Algum item do orçamento está incompleto (sem descrição). Abra o orçamento, confira os itens e tente de novo.'
  return m
}

const btn = (cor: string, cheio: boolean, desativado = false): React.CSSProperties => ({
  minHeight: 40, padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: desativado ? 'not-allowed' : 'pointer',
  border: `1px solid ${cheio ? cor : BD}`, background: cheio ? cor : BG2, color: cheio ? '#fff' : cor, opacity: desativado ? 0.55 : 1,
  display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
})

function Moldura({ titulo, onClose, children, testid }: { titulo: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} data-testid={testid}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div style={{ background: BG2, color: TX, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', borderRadius: 16, padding: 18, boxShadow: '0 12px 40px rgba(0,0,0,0.25)', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>{titulo}</div>
          <button type="button" onClick={onClose} aria-label="Fechar" style={{ border: 'none', background: 'none', fontSize: 20, color: TXM, cursor: 'pointer', minWidth: 40, minHeight: 40 }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Confirmação "Gerar pedido": cliente, total, itens, obra + aviso dos itens sem cadastro (não bloqueia).
// ─────────────────────────────────────────────────────────────
export function GerarPedidoModal({ orcamentoId, rotaPedido, onClose, onGerado }: {
  orcamentoId: string; rotaPedido: string; onClose: () => void; onGerado?: (pedidoId: string) => void
}) {
  const [orc, setOrc] = useState<{ id: string; company_id: string; numero: string | null; cliente_nome: string | null; total: number | null; obra_id: string | null; status: string; pedido_id: string | null } | null>(null)
  const [itens, setItens] = useState<ItemConf[]>([])
  const [obra, setObra] = useState<string | null>(null)
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [gerando, setGerando] = useState(false)
  const [gerado, setGerado] = useState<{ id: string; numero: string } | null>(null)
  const [cadastrar, setCadastrar] = useState<ItemConf | null>(null)
  const [aviso, setAviso] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('')
    const [o, it] = await Promise.all([
      supabase.from('erp_orcamentos').select('id,company_id,numero,cliente_nome,total,obra_id,status,pedido_id').eq('id', orcamentoId).maybeSingle(),
      supabase.from('erp_orcamentos_itens').select('id,produto_nome,servico_descricao,servico_id,produto_id,tipo_item,preco_unitario,quantidade,aliquota_iss').eq('orcamento_id', orcamentoId).is('excluido_em', null).order('ordem'),
    ])
    if (o.error || !o.data) { setErro(erroAmigavel(o.error, 'Não foi possível abrir o orçamento. Tente de novo.')); setCarregando(false); return }
    setOrc(o.data as typeof orc)
    setItens((it.data ?? []) as ItemConf[])
    const obraId = (o.data as { obra_id: string | null }).obra_id
    if (obraId) {
      const { data: ob } = await supabase.from('projetos_obras').select('numero,nome').eq('id', obraId).maybeSingle()
      const r = ob as { numero?: string | null; nome?: string | null } | null
      setObra(r ? [r.numero, r.nome].filter(Boolean).join(' · ') || 'obra ligada' : 'obra ligada')
    } else setObra(null)
    setCarregando(false)
  }, [orcamentoId])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega o orçamento quando a confirmação abre
  useEffect(() => { void carregar() }, [carregar])

  const semCadastro = itens.filter(itemSemCadastro)

  const gerar = async () => {
    setGerando(true); setErro('')
    const { data, error } = await supabase.rpc('fn_converter_orcamento_em_pedido', { p_orcamento_id: orcamentoId })
    if (error || !data) { setErro(msgGerarPedido(error)); setGerando(false); return }
    const pid = String(data)
    const { data: p } = await supabase.from('erp_pedidos').select('numero').eq('id', pid).maybeSingle()
    setGerado({ id: pid, numero: ((p as { numero?: string } | null)?.numero) ?? 'novo' })
    setGerando(false)
    onGerado?.(pid)
  }

  const ligar = async (it: ItemConf, servicoId?: string) => {
    setCadastrar(null)
    if (!servicoId) return
    const { data, error } = await supabase.rpc('fn_orcamento_item_ligar_servico', { p_item_id: it.id, p_servico_id: servicoId })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error ? erroAmigavel(error, 'O serviço foi cadastrado, mas não foi possível ligá-lo ao item. Ligue pelo editor do orçamento.') : (r?.erro ?? 'Não foi possível ligar o serviço ao item.')); return }
    setAviso('Serviço cadastrado e ligado ao item.')
    await carregar()
  }

  return (
    <Moldura titulo={gerado ? 'Pedido gerado' : 'Confirmar e gerar pedido'} onClose={onClose} testid="gerar-pedido-modal">
      {carregando ? <div style={{ fontSize: 13, color: TXM }}>Carregando o orçamento…</div> : gerado ? (
        <div>
          <div role="status" data-testid="gerar-pedido-ok" style={{ padding: 12, borderRadius: 10, background: '#F0FDF4', border: `1px solid ${VERDE}55`, color: VERDE, fontWeight: 700, fontSize: 14 }}>
            Pedido {gerado.numero} gerado
          </div>
          <div style={{ fontSize: 12.5, color: TXM, marginTop: 8 }}>O orçamento agora mostra o selo &quot;Virou pedido&quot;. Enquanto o pedido estiver em aberto e sem nota, ele pode voltar a orçamento.</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            <Link href={`${rotaPedido}?id=${gerado.id}`} data-testid="gerar-pedido-ver" style={{ ...btn(GO, true), textDecoration: 'none' }}>Ver pedido</Link>
            <button type="button" onClick={onClose} style={btn(TX, false)}>Fechar</button>
          </div>
        </div>
      ) : orc && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 12px', fontSize: 13.5 }}>
            <span style={{ color: TXM }}>Orçamento</span><span style={{ fontWeight: 700, fontFamily: 'monospace' }}>{orc.numero ?? '—'}</span>
            <span style={{ color: TXM }}>Cliente</span><span style={{ fontWeight: 600 }}>{orc.cliente_nome ?? '—'}</span>
            <span style={{ color: TXM }}>Total</span><span data-testid="gerar-pedido-total" style={{ fontWeight: 700 }}>{fmtR(orc.total)}</span>
            <span style={{ color: TXM }}>Itens</span><span data-testid="gerar-pedido-itens">{itens.length} item(ns)</span>
            {obra && <><span style={{ color: TXM }}>Obra</span><span data-testid="gerar-pedido-obra">{obra}</span></>}
          </div>

          {semCadastro.length > 0 && (
            <div role="note" data-testid="gerar-pedido-sem-cadastro" style={{ marginTop: 14, padding: 12, borderRadius: 10, background: '#FFFBEB', border: `1px solid ${AMBAR}55`, fontSize: 13, color: '#7A4A06' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                {semCadastro.length} item(ns) sem serviço cadastrado — para emitir a NFS-e eles vão precisar do código de serviço.
                <AjudaCampo chave="projetos.pedido.itens_sem_cadastro" rota={ROTA_AJUDA_PEDIDO} />
              </div>
              <div style={{ fontSize: 12, marginTop: 2 }}>É só um aviso: o pedido sai com todos os itens.</div>
              <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {semCadastro.map((i) => (
                  <li key={i.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ flex: '1 1 160px' }}>{i.servico_descricao || i.produto_nome || 'Item sem descrição'} · {fmtR(i.preco_unitario)}</span>
                    <button type="button" data-testid="gerar-pedido-cadastrar" onClick={() => setCadastrar(i)} style={btn(AMBAR, false)}>Cadastrar agora</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {aviso && <div role="status" style={{ marginTop: 10, fontSize: 12.5, color: VERDE }}>{aviso}</div>}
          {erro && <div role="alert" data-testid="gerar-pedido-erro" style={{ marginTop: 10, fontSize: 13, color: VERM }}>{erro}</div>}
          {/* Caso real (construtora, Hub): o cliente costuma aprovar por fora (WhatsApp, telefone, visita).
              Gerar o pedido NÃO manda nada ao cliente — é só no sistema. Deixa isso explícito para a pessoa
              não achar que precisa "enviar a confirmação" ao cliente antes. */}
          <div data-testid="gerar-pedido-sem-envio" style={{ fontSize: 12, color: TXM, marginTop: 12, lineHeight: 1.5 }}>
            Use quando o cliente já aprovou (WhatsApp, telefone, e-mail ou presencialmente). Gerar o pedido
            <strong> não envia nada ao cliente</strong> — é só aqui no sistema.
          </div>
          <div style={{ fontSize: 11.5, color: TXM, marginTop: 8 }}>O pedido sai do orçamento como está salvo agora.</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" data-testid="gerar-pedido-confirmar" onClick={() => void gerar()} disabled={gerando} style={btn(GO, true, gerando)}>{gerando ? 'Gerando…' : 'Gerar pedido'}</button>
            <AjudaCampo chave="projetos.pedido.gerar" rota={ROTA_AJUDA_PEDIDO} />
            <button type="button" onClick={onClose} style={btn(TX, false)}>Cancelar</button>
          </div>
        </div>
      )}
      {cadastrar && orc && (
        <ServicoForm companyId={orc.company_id} servico={null}
          clonarDe={{ descricao_resumida: cadastrar.servico_descricao || cadastrar.produto_nome || '', valor_unitario: cadastrar.preco_unitario, aliquota_iss: cadastrar.aliquota_iss ?? null } as unknown as ServicoCad}
          onClose={() => setCadastrar(null)}
          onSalvo={(novoId) => void ligar(cadastrar, novoId)} />
      )}
    </Moldura>
  )
}

// ─────────────────────────────────────────────────────────────
// "Voltar a orçamento": motivo obrigatório → fn_pedido_reverter_para_orcamento(p_pedido_id, p_motivo).
// ─────────────────────────────────────────────────────────────
export function VoltarOrcamentoModal({ pedidoId, pedidoNumero, onClose, onVoltou }: {
  pedidoId: string; pedidoNumero?: string | null; onClose: () => void; onVoltou?: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [ok, setOk] = useState(false)
  const valido = motivo.trim().length >= 5

  const confirmar = async () => {
    if (!valido) { setErro('Escreva o motivo (pelo menos 5 letras): ele fica no histórico do orçamento.'); return }
    setEnviando(true); setErro('')
    const { data, error } = await supabase.rpc('fn_pedido_reverter_para_orcamento', { p_pedido_id: pedidoId, p_motivo: motivo.trim() })
    setEnviando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível voltar o pedido a orçamento agora. Tente de novo.')); return }
    const r = data as { ok?: boolean; erro?: string } | null
    if (!r?.ok) { setErro(r?.erro ?? 'Não foi possível voltar o pedido a orçamento.'); return }
    setOk(true)
    onVoltou?.()
  }

  return (
    <Moldura titulo="Voltar a orçamento" onClose={onClose} testid="voltar-orcamento-modal">
      {ok ? (
        <div>
          <div role="status" data-testid="voltar-orcamento-ok" style={{ padding: 12, borderRadius: 10, background: '#F0FDF4', border: `1px solid ${VERDE}55`, color: VERDE, fontWeight: 700, fontSize: 14 }}>
            O pedido {pedidoNumero ?? ''} voltou a orçamento.
          </div>
          <div style={{ fontSize: 12.5, color: TXM, marginTop: 8 }}>O orçamento está editável de novo. Depois de ajustar, gere o pedido outra vez.</div>
          <div style={{ marginTop: 14 }}><button type="button" onClick={onClose} style={btn(TX, false)}>Fechar</button></div>
        </div>
      ) : (
        <div>
          <div style={{ fontSize: 13.5 }}>O pedido <b style={{ fontFamily: 'monospace' }}>{pedidoNumero ?? ''}</b> deixa de valer e o orçamento volta a ser editável. As previsões de recebimento deste pedido saem do financeiro.</div>
          <label style={{ display: 'block', marginTop: 12 }}>
            <span style={{ fontSize: 12, color: TXM, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>Motivo (obrigatório)<AjudaCampo chave="projetos.pedido.voltar_motivo" rota={ROTA_AJUDA_PEDIDO} /></span>
            <textarea data-testid="voltar-orcamento-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={300}
              placeholder="Ex.: cliente pediu para trocar o material do piso"
              style={{ width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: `1px solid ${BD}`, fontSize: 14, fontFamily: 'inherit', resize: 'vertical' }} />
          </label>
          {erro && <div role="alert" data-testid="voltar-orcamento-erro" style={{ marginTop: 8, fontSize: 13, color: VERM }}>{erro}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" data-testid="voltar-orcamento-confirmar" onClick={() => void confirmar()} disabled={enviando} style={btn(VERM, true, enviando || !valido)}>{enviando ? 'Voltando…' : 'Voltar a orçamento'}</button>
            <AjudaCampo chave="projetos.pedido.voltar" rota={ROTA_AJUDA_PEDIDO} />
            <button type="button" onClick={onClose} style={btn(TX, false)}>Cancelar</button>
          </div>
        </div>
      )}
    </Moldura>
  )
}

// ─────────────────────────────────────────────────────────────
// Leitura do banco: cada pedido pode voltar? (regra única fn_pedido_voltar_orcamento_trava)
// ─────────────────────────────────────────────────────────────
export type PodeVoltar = { pedido_id: string; numero: string | null; situacao: string; pode: boolean; codigo: string | null; motivo: string | null }
export function usePodeVoltar(pedidoIds: string[]) {
  const chave = [...pedidoIds].sort().join(',')
  const [mapa, setMapa] = useState<Record<string, PodeVoltar>>({})
  const [falhou, setFalhou] = useState(false)
  const recarregar = useCallback(async () => {
    const ids = chave ? chave.split(',') : []
    if (ids.length === 0) { setMapa({}); return }
    const { data, error } = await supabase.rpc('fn_pedidos_pode_voltar_orcamento', { p_pedido_ids: ids.slice(0, 200) })
    if (error) { setFalhou(true); return }
    setFalhou(false)
    setMapa(Object.fromEntries(((data ?? []) as PodeVoltar[]).map((r) => [r.pedido_id, r])))
  }, [chave])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lê do banco se os pedidos podem voltar
  useEffect(() => { void recarregar() }, [recarregar])
  return { mapa, falhou, recarregar }
}

// Selo "Voltou de pedido em DD/MM — motivo": o último evento do orçamento é a volta de um pedido.
export function useVoltouDePedido(orcamentoId: string | null | undefined, ativo: boolean) {
  const [voltou, setVoltou] = useState<{ em: string; motivo: string | null } | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa o selo quando o orçamento muda
    if (!orcamentoId || !ativo) { setVoltou(null); return }
    let vivo = true
    void supabase.from('erp_orcamento_historico').select('evento,created_at,metadata').eq('orcamento_id', orcamentoId)
      .in('evento', ['revertido_de_pedido', 'convertido_pedido']).order('created_at', { ascending: false }).limit(1)
      .then(({ data }) => {
        if (!vivo) return
        const h = (data ?? [])[0] as { evento: string; created_at: string; metadata: { motivo?: string | null } | null } | undefined
        setVoltou(h && h.evento === 'revertido_de_pedido' ? { em: h.created_at, motivo: h.metadata?.motivo ?? null } : null)
      })
    return () => { vivo = false }
  }, [orcamentoId, ativo])
  return voltou
}

// ─────────────────────────────────────────────────────────────
// Faixa do pedido no orçamento (editor): Gerar pedido · selo Virou pedido + Ver pedido + Voltar a orçamento ·
// selo Voltou de pedido. Cabe num toque no celular (botões ≥ 40 px, quebra de linha).
// ─────────────────────────────────────────────────────────────
export function FaixaPedidoDoOrcamento({ orcamento, rotaPedido, onMudou }: {
  orcamento: { id: string; status: string; pedido_id?: string | null }; rotaPedido: string; onMudou?: () => void
}) {
  const [gerar, setGerar] = useState(false)
  const [voltar, setVoltar] = useState(false)
  const [mudou, setMudou] = useState(false)
  const pid = orcamento.pedido_id ?? null
  const { mapa, falhou, recarregar } = usePodeVoltar(pid ? [pid] : [])
  const pv = pid ? mapa[pid] : undefined
  const voltou = useVoltouDePedido(orcamento.id, !pid)
  const geravel = podeGerarPedido(orcamento)
  if (!pid && !geravel && !voltou) return null

  return (
    <div data-testid="faixa-pedido" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 10, border: `1px solid ${GO}55`, background: 'rgba(200,148,26,0.06)', marginBottom: 12 }}>
      {pid ? (
        <>
          <span data-testid="selo-virou-pedido" style={{ fontSize: 12.5, fontWeight: 800, color: GO, padding: '4px 10px', borderRadius: 999, border: `1px solid ${GO}`, background: BG2 }}>Virou pedido {pv?.numero ?? ''}</span>
          <Link href={`${rotaPedido}?id=${pid}`} data-testid="faixa-ver-pedido" style={{ ...btn(GO, false), textDecoration: 'none' }}>Ver pedido</Link>
          <button type="button" data-testid="faixa-voltar-orcamento" aria-disabled={!pv?.pode}
            onClick={() => { if (pv?.pode) setVoltar(true) }} style={btn(VERM, false, !pv?.pode)}>Voltar a orçamento</button>
          <AjudaCampo chave="projetos.pedido.voltar" rota={ROTA_AJUDA_PEDIDO} />
          {pv && !pv.pode && pv.motivo && <div data-testid="faixa-voltar-motivo" style={{ flexBasis: '100%', fontSize: 12.5, color: AMBAR }}>{pv.motivo}</div>}
          {falhou && <div style={{ flexBasis: '100%', fontSize: 12.5, color: AMBAR }}>Não foi possível conferir se o pedido pode voltar a orçamento. Atualize a tela.</div>}
        </>
      ) : (
        <>
          {voltou && <span data-testid="selo-voltou-pedido" style={{ fontSize: 12.5, fontWeight: 700, color: TX, padding: '4px 10px', borderRadius: 999, border: `1px solid ${BD}`, background: BG2 }}>Voltou de pedido em {dataCurta(voltou.em)}{voltou.motivo ? ` — ${voltou.motivo}` : ''}</span>}
          {geravel && (
            <>
              <button type="button" data-testid="faixa-gerar-pedido" onClick={() => setGerar(true)} style={btn(GO, true)}>Confirmar e gerar pedido</button>
              <AjudaCampo chave="projetos.pedido.gerar" rota={ROTA_AJUDA_PEDIDO} />
            </>
          )}
        </>
      )}
      {gerar && <GerarPedidoModal orcamentoId={orcamento.id} rotaPedido={rotaPedido} onGerado={() => setMudou(true)}
        onClose={() => { setGerar(false); if (mudou) { setMudou(false); onMudou?.() } }} />}
      {voltar && pid && <VoltarOrcamentoModal pedidoId={pid} pedidoNumero={pv?.numero} onVoltou={() => setMudou(true)}
        onClose={() => { setVoltar(false); void recarregar(); if (mudou) { setMudou(false); onMudou?.() } }} />}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Painel do pedido para o orçamento que o editor não abre direto: o que já virou pedido (o editor não edita
// pedido) e o aprovado sem edição liberada (aqui a pessoa escolhe: gerar o pedido ou liberar a edição).
// ─────────────────────────────────────────────────────────────
export function PainelPedidoModal({ orcamento, rotaPedido, onClose, onMudou, onEditar }: {
  orcamento: { id: string; numero?: string | null; cliente_nome?: string | null; status: string; pedido_id?: string | null }
  rotaPedido: string; onClose: () => void; onMudou?: () => void; onEditar?: () => void
}) {
  return (
    <Moldura titulo={`Orçamento ${orcamento.numero ?? ''}`} onClose={onClose} testid="painel-pedido-modal">
      {orcamento.cliente_nome && <div style={{ fontSize: 13, color: TXM, marginBottom: 10 }}>{orcamento.cliente_nome}</div>}
      {orcamento.pedido_id
        ? <div style={{ fontSize: 12.5, color: TXM, marginBottom: 10 }}>Este orçamento já virou pedido: as alterações são feitas no pedido. Se o pedido ainda está em aberto e sem nota, ele pode voltar a orçamento.</div>
        : <div style={{ fontSize: 12.5, color: TXM, marginBottom: 10 }}>Orçamento aprovado. Gere o pedido, ou libere a edição para alterar os itens antes.</div>}
      <FaixaPedidoDoOrcamento orcamento={orcamento} rotaPedido={rotaPedido} onMudou={() => { onMudou?.(); onClose() }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {onEditar && !orcamento.pedido_id && <button type="button" data-testid="painel-pedido-editar" onClick={onEditar} style={btn(TX, false)}>Liberar edição e editar</button>}
        <button type="button" onClick={onClose} style={btn(TX, false)}>Fechar</button>
      </div>
    </Moldura>
  )
}
