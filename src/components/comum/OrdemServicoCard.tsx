'use client'

// FEAT-OS-ONDA4-O41-FICHA-GENERICA-v1
import CarregandoPS from '@/components/comum/CarregandoPS'
// Card de Ordem de Servico GENERICA (zero referencia a vertical).
// Le erp_os por pedido_id · cria via fn_os_criar_de_pedido · edita via fn_os_salvar.
// Mobile-first · touch 44px+ · linguagem CRIOU/ALTEROU.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import ConfirmarExclusaoOS from '@/components/comum/ConfirmarExclusaoOS'
import NovaReceitaModal from '@/components/financeiro/NovaReceitaModal'   // chamado #20 §2.4 · "Gerar financeiro"
import EmitirNFSeOSButton from '@/components/comum/EmitirNFSeOSButton'   // chamado #20 Fase 2 · NFS-e (serviços) da OS
import EmitirNFeOSButton from '@/components/comum/EmitirNFeOSButton'   // chamado #20 Fase 3 · NF-e (peças) da OS
import OSNotasFiscaisSelo from '@/components/comum/OSNotasFiscaisSelo'   // chamado #3242 · indicador de NF emitida na ficha
import OSNFForaDaOS from '@/components/comum/OSNFForaDaOS'   // chamado #2167 · marcação "NF fora da OS"
import OSFinForaDaOS from '@/components/comum/OSFinForaDaOS'   // pedido Jordana · marcação "Financeiro por fora da OS"
import OSMecanicosCard from '@/components/comum/OSMecanicosCard'   // #ajuste5 · mecânicos que atenderam a OS (centralizado)
import OSExecucaoResumo from '@/components/comum/OSExecucaoResumo'   // SPEC4 · "Execução: X de Y feitos" + liberação do master
import OSItemMecanicosInline from '@/components/comum/OSItemMecanicosInline'   // SPEC3 · mecânico(s) por serviço (comissão por serviço)
import { orFiltroClienteBusca } from '@/lib/clienteBusca'
import { fmtData } from '@/lib/psgc-tokens'   // formata date puro em LOCAL (sem drift −1 dia de UTC)
import { useOficinaRamo } from '@/lib/oficina/ramo'   // HB0 item 6 · campos de oficina só no ramo automotivo
import { useOficinaModelo } from '@/lib/oficina/modelo'   // #135 · atendimento centralizado (sem tablet)
import { itensPendentesOS, podeAprovarNaOS } from '@/lib/oficina/aprovarNaOS'
import { edicaoInicialOS, idsRemovidosNaEdicao, itemEditavelNaOS, montarDadosDiagnosticoOS, motivoItensBloqueadosOS, podeEditarItensNaOS, validarEdicaoOS, type EdicaoItemOS } from '@/lib/oficina/itensNaOS'
import ServicoAutocomplete, { type ServicoSelecionado } from '@/components/comum/ServicoAutocomplete'   // #centralizado · vínculo fiscal do serviço (erp_servicos/LC116)
import ProdutoAutocomplete, { type ProdutoSelecionado } from '@/components/comum/ProdutoAutocomplete'   // #centralizado · peça do estoque (nome/código/descrição + preço de venda)
import { aprovaPendentesAoAvancar, proximoPassoOS } from '@/lib/oficina/avancoNaOS'   // #135 · Iniciar → Finalizar → Entregar na ficha
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { TIPOS_ITEM_SPED } from '@/lib/produtos/fiscalMassa'   // #5452 item 2 · rótulo do Tipo de item (SPED) na linha da OS
import FotosOS from '@/components/oficina/FotosOS'   // #135 item 6 · fotos da OS em lote
import OSCustosAvulsos from '@/components/oficina/OSCustosAvulsos'   // #6714 · custo avulso (sem NF) na OS
import { Lock, Package, PencilLine, Play, Trash2, Wrench } from 'lucide-react'

// #5452 item 2 · "00 - Mercadoria para revenda" / "99 - Outras" a partir do código SPED do produto.
// Reusa o catálogo único TIPOS_ITEM_SPED (RD-26); código desconhecido volta como está.
function rotuloTipoItemSped(cod: string | null | undefined): string | null {
  if (!cod) return null
  const o = TIPOS_ITEM_SPED.find((t) => t.codigo === cod)
  return o ? `${o.codigo} - ${o.rotulo}` : cod
}

interface OS {
  id: string
  numero: string | null
  status: string
  nasceu_orcamento?: boolean | null  // #2867 · OS criada como orçamento
  total: number | null
  company_id: string
  pedido_id: string | null
  cliente_id: string | null
  cliente_nome: string | null
  cliente_cnpj: string | null
  placa?: string | null
  km?: number | null
  titulos_gerados: boolean | null
  lancamento_id: string | null
  equipamento: string | null
  defeito_relatado: string | null
  descricao_servico: string | null
  endereco_servico: string | null
  observacoes_cliente: string | null
  observacoes_internas: string | null
  // O4.2 · execucao
  tecnico_nome: string | null
  horas_previstas: number | null
  horas_executadas: number | null
  valor_hora: number | null
  // #108 · desconto na OS (antes de faturar): grava em valor; % é derivado; autoria/data de quem concedeu.
  desconto_valor: number | null
  desconto_percentual: number | null
  desconto_concedido_em: string | null
  // O4.3 · assinatura
  assinatura_cliente: string | null
  assinatura_data: string | null
  data_abertura: string | null
  data_execucao: string | null
  data_conclusao: string | null
  // #9726 item 3 · baixa de estoque pelo botão "Baixar estoque" (modo 'baixar_estoque')
  estoque_baixado?: boolean | null
  estoque_baixado_em?: string | null
  estoque_baixado_por?: string | null
}

interface Props {
  pedidoId?: string
  osId?: string
  onFlash?: (msg: string) => void
  onExcluida?: (acao: 'excluida' | 'cancelada', numero: string | null) => void
  onSalvoFecha?: () => void   // #ajuste1 · centralizado: ao Salvar OS, o modal pode fechar (o pai decide)
  // CRUD-OS · o botão excluir/cancelar só aparece onde a missão é GERIR a OS
  // (tela /dashboard/os). No fluxo OTC o contexto é venda/faturamento — um 🗑️
  // ali é perigoso (regra CEO: "uma tela, uma missão"). Default: escondido.
  podeExcluir?: boolean
}

const C = {
  espresso: '#3D2314',
  espressoM: '#6B5D4F',
  espressoL: '#9C8E80',
  white: '#FFFFFF',
  cream: '#F0ECE3',
  border: '#E0D8CC',
  borderL: '#EDE7DA',
  gold: '#C8941A',
  goldD: '#A57A15',
  goldBg: '#FDF7E8',
  green: '#10B981',
  greenBg: '#ECFDF5',
  greenD: '#047857',
  amber: '#C88A1A',
  amberBg: '#FFF8E1',
  red: '#EF4444',
  redBg: '#FEE2E2',
  neutralBg: '#F5F2EB',
}

const fmtBRL = (v: number) => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// RD-41 · data/hora do selo pós-entrega (DD/MM/AAAA HH:MM), tolerante a valor inválido.
const fmtQuando = (iso: string) => {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const STATUS: Array<{ value: string; label: string; cor: string; bg: string }> = [
  { value: 'orcamento',              label: 'Orçamento',               cor: C.amber,    bg: C.amberBg },   // #2867 · OS criada como orçamento
  { value: 'aberta',                 label: 'Aberta',                  cor: C.espresso, bg: C.neutralBg },
  { value: 'em_execucao',            label: 'Em execução',             cor: C.goldD,    bg: C.goldBg },
  { value: 'aguardando_peca',        label: 'Aguardando peça/material', cor: C.amber,    bg: C.amberBg },
  { value: 'aguardando_aprovacao',   label: 'Aguardando aprovação',     cor: C.amber,    bg: C.amberBg },
  { value: 'aprovada',               label: 'Aprovada',                 cor: C.greenD,   bg: C.goldBg },   // #134
  { value: 'pronta',                 label: 'Pronta',                  cor: C.green,    bg: C.greenBg },
  { value: 'entregue',               label: 'Entregue',                cor: C.greenD,   bg: C.greenBg },
  { value: 'cancelada',              label: 'Cancelada',               cor: C.red,      bg: C.redBg },
]

const inp: React.CSSProperties = {
  width: '100%', minHeight: 44, padding: '10px 12px',
  border: `1px solid ${C.border}`, borderRadius: 8,
  fontSize: 13, color: C.espresso, background: C.white, outline: 'none',
}
const ta: React.CSSProperties = { ...inp, minHeight: 64, resize: 'vertical' }
const lbl: React.CSSProperties = { display: 'block', fontSize: 11, color: C.espressoM, fontWeight: 600, marginBottom: 4 }
const btnPri: React.CSSProperties = {
  minHeight: 44, padding: '10px 18px', borderRadius: 8,
  border: 'none', background: C.gold, color: C.white,
  fontSize: 13, fontWeight: 700, cursor: 'pointer',
}
const btnSec: React.CSSProperties = {
  minHeight: 36, padding: '6px 12px', borderRadius: 6,
  border: `1px solid ${C.border}`, background: 'transparent',
  color: C.espressoM, fontSize: 11, cursor: 'pointer',
}

function StatusBadge({ status }: { status: string }) {
  const s = STATUS.find((x) => x.value === status) ?? STATUS[0]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '4px 10px', borderRadius: 999,
      background: s.bg, color: s.cor,
      fontSize: 11, fontWeight: 700, letterSpacing: 0.2,
    }}>
      {s.label}
    </span>
  )
}

export default function OrdemServicoCard({ pedidoId, osId, onFlash, onExcluida, onSalvoFecha, podeExcluir = false }: Props) {
  const [os, setOs] = useState<OS | null>(null)
  const [loading, setLoading] = useState(true)
  const [criando, setCriando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [msgOk, setMsgOk] = useState<string | null>(null)
  // CRUD-OS · exclusão / cancelamento
  const [excluirAberto, setExcluirAberto] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)
  // OS → GE · faturar (gera título em Contas a Receber)
  const [faturando, setFaturando] = useState(false)
  // RD-41 · edição pós-entrega restrita a Master (CLIENT_OWNER) — e agora também ao BPO (BUG #16b).
  const [papel, setPapel] = useState<string | null>(null)
  const [isBpo, setIsBpo] = useState(false)
  const [reabrindo, setReabrindo] = useState(false)
  const [selo, setSelo] = useState<{ user_email?: string; quando?: string } | null>(null)
  // RD-41 · itens do diagnóstico (peças + serviços). A ficha reabria SEM eles → impresso zerado.
  const [itensDiag, setItensDiag] = useState<Array<{ id?: string | null; tipo?: string; produto_id?: string | null; servico_fiscal_id?: string | null; descricao?: string; quantidade?: number | string | null; preco?: number | null; subtotal?: number | null; custo_unitario?: number | null; status_item?: string | null; desconto_valor?: number | null; valor_liquido?: number | null; desconto_percentual?: number | null; desconto_motivo?: string | null }>>([])
  // A2 Path 2 · substituir item texto-livre por peça do estoque (na tela de finalização, sem preço)
  const [substItem, setSubstItem] = useState<string | null>(null)
  const [substTermo, setSubstTermo] = useState('')
  const [substResult, setSubstResult] = useState<Array<{ id: string; nome: string; codigo: string | null; estoque_atual: number | null }>>([])
  const [substindo, setSubstindo] = useState(false)
  // #135 (Triches) · etapa 2: incluir/editar itens, quantidade e preço na própria OS (atendimento centralizado)
  const [edItens, setEdItens] = useState<EdicaoItemOS[] | null>(null)
  const [salvandoItens, setSalvandoItens] = useState(false)
  const [fiscalPickerChave, setFiscalPickerChave] = useState<string | null>(null)   // #centralizado · linha com o seletor de serviço fiscal aberto
  const [pecaPickerChave, setPecaPickerChave] = useState<string | null>(null)       // #centralizado · linha com o seletor de peça do estoque aberto
  // OS avulsa · banco da cobrança escolhido no faturamento (OS via pedido usa a conta das parcelas, #1211)
  const [receitaAberta, setReceitaAberta] = useState(false)   // #20 §2.4 · form de receita a partir da OS
  const [finForaMarcado, setFinForaMarcado] = useState(false)   // pedido Jordana · financeiro por fora marcado → esconde "Gerar Financeiro"
  // #108 · desconto na OS (ponto único, antes de faturar): entrada em R$ OU %, grava sempre em valor.
  const [descInput, setDescInput] = useState('')
  const [descModo, setDescModo] = useState<'valor' | 'pct'>('valor')
  const [aplicandoDesc, setAplicandoDesc] = useState(false)
  const [descPrecisaAprovacao, setDescPrecisaAprovacao] = useState(false)
  // #135 (Triches) · atendimento centralizado: aprovar o orçamento na própria OS (sem a tela de Aprovação)
  const [aprovandoOrc, setAprovandoOrc] = useState(false)
  const [avancando, setAvancando] = useState(false)   // #135 · Iniciar/Finalizar/Entregar (centralizado)
  // #9726 item 3 · modo de baixa da empresa + ação "Baixar estoque" na OS (só modo 'baixar_estoque')
  const [modoBaixaEstoque, setModoBaixaEstoque] = useState<string>('faturamento')
  const [baixandoEstoque, setBaixandoEstoque] = useState(false)
  const [baixadoPorNome, setBaixadoPorNome] = useState<string | null>(null)
  // Desconto por ITEM (pedido Jordana): linha aberta + entrada em R$ OU % (sincronizados) + motivo opcional.
  const [descItemAberto, setDescItemAberto] = useState<string | null>(null)   // id do item com o editor aberto
  const [descItemInput, setDescItemInput] = useState('')
  const [descItemModo, setDescItemModo] = useState<'valor' | 'pct'>('valor')
  const [descItemMotivo, setDescItemMotivo] = useState('')
  const [descItemAplicando, setDescItemAplicando] = useState(false)
  const [descItemPrecisaAprovacao, setDescItemPrecisaAprovacao] = useState(false)

  const faturada = Boolean(os?.titulos_gerados) || os?.lancamento_id != null
  const podeFaturar = !faturada && ['pronta', 'entregue', 'concluida', 'concluída', 'finalizada'].includes(String(os?.status ?? ''))
  // RD-41 · OS entregue: só Master (CLIENT_OWNER) ajusta. Não-Master fica somente-leitura.
  const entregue = os?.status === 'entregue'
  const isMaster = papel === 'CLIENT_OWNER'
  const podeAjustarEntregue = isMaster || isBpo             // BUG #16b: Master OU BPO ajustam pós-entrega
  const bloqueadoEntrega = Boolean(entregue && !podeAjustarEntregue)
  const roEntrega = bloqueadoEntrega                         // readOnly nos campos quando bloqueado
  const { config: ramoCfg, carregado: ramoCarregado } = useOficinaRamo(os?.company_id ?? null)
  const mostraPlaca = !ramoCarregado || ramoCfg.automotivo   // desconhecido/carregando = automotiva (regressão zero)
  const oficina = useOficinaModelo(os?.company_id ?? null)   // #135 · modelo de atendimento da empresa da OS
  const tipEntrega = 'OS entregue — ajustes só por Master ou BPO.'

  async function faturar() {
    if (!os) return
    setFaturando(true); setErro(null); setMsgOk(null)
    // OS avulsa: repassa a conta escolhida; OS via pedido ignora (conta vem das parcelas)
    const { data, error } = await supabase.rpc('fn_os_faturar', { p_os_id: os.id, p_conta_bancaria_id: null })
    setFaturando(false)
    const r = data as { ok?: boolean; erro?: string; valor?: number } | null
    if (error || r?.ok === false) { setErro(error?.message || r?.erro || 'Falha ao faturar'); return }
    const v = r?.valor != null ? ` — R$ ${Number(r.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''
    flash(`Financeiro gravado ✓ título gerado na GE${v}. Veja em Financeiro → Contas a Receber.`)
    void carregar()
  }

  // #9726 item 3 · "Baixar estoque": dá saída das peças da OS (quente e frio) reaproveitando a MESMA baixa do
  // faturamento (fn_os_baixar_estoque → núcleo compartilhado). Idempotente: não baixa duas vezes.
  async function baixarEstoque() {
    if (!os) return
    setBaixandoEstoque(true); setErro(null); setMsgOk(null)
    const { data, error } = await supabase.rpc('fn_os_baixar_estoque', { p_os_id: os.id })
    setBaixandoEstoque(false)
    const r = data as { ok?: boolean; erro?: string; itens_baixados?: number; ja_baixado?: boolean } | null
    if (error || r?.ok === false) { setErro(error?.message || r?.erro || 'Falha ao baixar o estoque'); return }
    if (r?.ja_baixado) {
      flash('O estoque desta OS já tinha sido baixado — nada foi baixado de novo.')
    } else {
      const n = r?.itens_baixados ?? 0
      flash(`Estoque baixado ✓ ${n} ${n === 1 ? 'peça saiu' : 'peças saíram'} do estoque.`)
    }
    void carregar()
  }

  // #20 §2.4 · "Gerar financeiro" (OS avulsa): o form de receita cria o(s) título(s) com forma de
  // pagamento/parcelas; aqui só VINCULO à OS + baixa de estoque/snapshot (fn_os_vincular_financeiro).
  async function vincularFinanceiro(receberId: string) {
    if (!os) return
    const { data, error } = await supabase.rpc('fn_os_vincular_financeiro', { p_os_id: os.id, p_receber_id: receberId })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || r?.ok === false) { setErro(error?.message || r?.erro || 'Financeiro criado, mas falhou ao vincular à OS. Confira em Contas a Receber.'); return }
    flash('Financeiro lançado ✓ vinculado à OS. Veja em Financeiro → Contas a Receber.')
    void carregar()
  }

  // #108 · aplica desconto na OS (ponto único). Converte % → valor pelo BRUTO; acima do teto pede aprovação
  // (Master/BPO aplicam com a própria alçada). Bloqueado se já faturada (o servidor também recusa).
  async function aplicarDesconto(aprovar = false, override?: number) {
    if (!os) return
    const bruto = (Number(os.total) || 0) + (Number(os.desconto_valor) || 0)
    const raw = Number((descInput || '0').replace(',', '.')) || 0
    const valor = override != null ? Math.round(override * 100) / 100
      : descModo === 'pct' ? Math.round(bruto * raw) / 100 : Math.round(raw * 100) / 100
    if (valor < 0) { setErro('Desconto não pode ser negativo.'); return }
    if (valor > bruto) { setErro(`Desconto não pode ultrapassar o total da OS (${fmtBRL(bruto)}).`); return }
    setAplicandoDesc(true); setErro(null)
    let aprovadoPor: string | null = null
    if (aprovar) { const { data: u } = await supabase.auth.getUser(); aprovadoPor = u?.user?.id ?? null }
    const { data, error } = await supabase.rpc('fn_os_aplicar_desconto', { p_os_id: os.id, p_desconto_valor: valor, p_aprovado_por: aprovadoPor })
    setAplicandoDesc(false)
    const r = data as { ok?: boolean; erro?: string; precisa_aprovacao?: boolean; teto_valor?: number; total?: number } | null
    if (error || r?.ok === false) {
      if (r?.precisa_aprovacao) {
        setDescPrecisaAprovacao(true)
        setErro((isMaster || isBpo)
          ? `Desconto acima do teto (máx ${fmtBRL(r.teto_valor ?? 0)}). Você tem alçada — confirme em "Aplicar com aprovação".`
          : `Desconto acima do teto (máx ${fmtBRL(r.teto_valor ?? 0)}). Precisa de aprovação de quem tem alçada.`)
        return
      }
      setErro(error?.message || r?.erro || 'Falha ao aplicar desconto'); return
    }
    setDescInput(''); setDescPrecisaAprovacao(false)
    flash(valor > 0 ? `Desconto aplicado ✓ ${fmtBRL(valor)}` : 'Desconto removido ✓')
    void carregar()
  }

  // Desconto por ITEM (pedido Jordana): R$ ou % (sobre o valor cheio do item) → fn_os_item_aplicar_desconto.
  // Acima do teto (somando os descontos de item + o da OS) pede aprovação; valor 0 remove. Bloqueado se faturada.
  function abrirDescItem(it: { id?: string | null; desconto_valor?: number | null; desconto_motivo?: string | null }) {
    const aberto = descItemAberto === it.id
    setDescItemAberto(aberto ? null : (it.id ?? null))
    setErro(null); setDescItemPrecisaAprovacao(false); setDescItemModo('valor')
    setDescItemInput(aberto ? '' : (it.desconto_valor && Number(it.desconto_valor) > 0 ? String(it.desconto_valor).replace('.', ',') : ''))
    setDescItemMotivo(aberto ? '' : (it.desconto_motivo ?? ''))
  }
  async function aplicarDescontoItem(it: { id?: string | null; preco?: number | null; quantidade?: number | string | null }, aprovar = false, override?: number) {
    if (!os || !it.id) return
    const bruto = (Number(it.preco) || 0) * (it.quantidade != null && String(it.quantidade) !== '' ? Number(it.quantidade) : 1)
    const raw = Number((descItemInput || '0').replace(',', '.')) || 0
    const valor = override != null ? Math.round(override * 100) / 100
      : descItemModo === 'pct' ? Math.round(bruto * raw) / 100 : Math.round(raw * 100) / 100
    if (valor < 0) { setErro('Desconto não pode ser negativo.'); return }
    if (valor > bruto) { setErro(`Desconto não pode ultrapassar o valor do item (${fmtBRL(bruto)}).`); return }
    setDescItemAplicando(true); setErro(null)
    let aprovadoPor: string | null = null
    if (aprovar) { const { data: u } = await supabase.auth.getUser(); aprovadoPor = u?.user?.id ?? null }
    const { data, error } = await supabase.rpc('fn_os_item_aplicar_desconto',
      { p_item_id: it.id, p_desconto_valor: valor, p_aprovado_por: aprovadoPor, p_motivo: descItemMotivo.trim() || null })
    setDescItemAplicando(false)
    const r = data as { ok?: boolean; erro?: string; precisa_aprovacao?: boolean; teto_valor?: number } | null
    if (error || r?.ok === false) {
      if (r?.precisa_aprovacao) {
        setDescItemPrecisaAprovacao(true)
        setErro((isMaster || isBpo)
          ? `Desconto acima do teto (máx ${fmtBRL(r.teto_valor ?? 0)} somando os descontos). Você tem alçada — confirme em "Aplicar com aprovação".`
          : `Desconto acima do teto (máx ${fmtBRL(r.teto_valor ?? 0)} somando os descontos). Precisa de aprovação de quem tem alçada.`)
        return
      }
      setErro(error?.message || r?.erro || 'Falha ao aplicar desconto no item'); return
    }
    setDescItemAberto(null); setDescItemInput(''); setDescItemMotivo(''); setDescItemPrecisaAprovacao(false)
    flash(valor > 0 ? `Desconto no item aplicado ✓ ${fmtBRL(valor)}` : 'Desconto do item removido ✓')
    void carregar()
  }

  // #135 (Triches) · no atendimento centralizado a oficina aprova o orçamento na própria OS, depois de mandar o PDF ao
  // cliente. Mesma RPC da tela de Aprovação (fn_oficina_orcamento_registrar): marca os itens PENDENTES como aprovados,
  // grava erp_os_aprovacao (canal "presencial") e o gatilho do #134 passa a OS para "Aprovada". Item já recusado não muda.
  const itensPendentes = itensPendentesOS(itensDiag)
  async function aprovarOrcamento() {
    if (!os || itensPendentes.length === 0) return
    const semPreco = itensPendentes.filter((it) => (it.subtotal ?? it.preco) == null || Number(it.subtotal ?? it.preco) <= 0).length
    const aviso = semPreco > 0 ? `\n\nAtenção: ${semPreco === 1 ? '1 item está' : `${semPreco} itens estão`} sem preço e entra${semPreco === 1 ? '' : 'm'} com R$ 0,00.` : ''
    if (!window.confirm(`Aprovar o orçamento da OS ${os.numero ?? ''} (${itensPendentes.length} ${itensPendentes.length === 1 ? 'item' : 'itens'})? A OS passa para "Aprovada".${aviso}`)) return
    setAprovandoOrc(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_oficina_orcamento_registrar', {
      p_company_id: os.company_id, p_os_id: os.id,
      p_dados: { aprovador_nome: clienteNome || os.cliente_nome || null, canal: 'presencial', observacao: 'Aprovado na Ordem de Serviço (atendimento centralizado)',
        itens: itensPendentes.map((it) => ({ item_id: it.id, aprovado: true })) },
    })
    setAprovandoOrc(false)
    const r = data as { ok?: boolean; erro?: string; itens_aprovados?: number; itens_total?: number; valor_total?: number } | null
    if (error || r?.ok === false) { setErro(error?.message ?? (r?.erro === 'sem_permissao_valor' ? 'Seu perfil não pode aprovar orçamento (valor).' : r?.erro ?? 'Falha ao aprovar o orçamento')); return }
    flash(`Orçamento APROVADO · ${r?.itens_aprovados ?? 0}/${r?.itens_total ?? 0} itens · ${fmtBRL(Number(r?.valor_total ?? 0))}.`)
    await carregar()
  }

  // #135 (Triches) · etapa 2: grava pela MESMA RPC do Diagnóstico (fn_oficina_diagnostico_salvar). Relê o diagnóstico
  // na hora de salvar e devolve TODOS os itens atuais (a RPC apaga o que não vier) + texto e km como estão.
  const editarItens = podeEditarItensNaOS(oficina.modelo, oficina.podePreco, String(os?.status ?? ''), faturada)
  const motivoItensBloq = motivoItensBloqueadosOS(oficina.modelo, String(os?.status ?? ''), faturada)
  // #jordana · centralizado SEM aprovação (163): a aprovação é automática → o item aprovado continua editável
  // (é por isso que a edição abria vazia). Com aprovação, o aprovado/recusado fica travado (RD-55).
  const semAprovacao = oficina.modelo === 'centralizado' && !oficina.trabalhaAprovacao
  function addItemOS(tipo: 'peca' | 'servico') {
    setEdItens((p) => [...(p ?? []), { id: null, chave: `novo-${Date.now()}-${(p ?? []).length}`, tipo, descricao: '', quantidade: '1', preco: '', servico_fiscal_id: null, servico_fiscal_nome: null, produto_id: null, produto_nome: null, unidade: null }])
  }
  function excluirItemOS(chave: string) {
    const it = (edItens ?? []).find((e) => e.chave === chave)
    if (!it) return
    if (it.id && !window.confirm(`Excluir "${it.descricao.trim() || 'este item'}" da OS?`)) return
    setEdItens((p) => (p ?? []).filter((e) => e.chave !== chave))
  }
  function mudarItemOS(chave: string, campo: 'descricao' | 'quantidade' | 'preco', valor: string) {
    setEdItens((p) => (p ?? []).map((e) => (e.chave === chave ? { ...e, [campo]: valor } : e)))
  }
  // #centralizado · liga (ou tira) o serviço fiscal (erp_servicos) do item de serviço. Ao ligar, preenche
  // descrição/preço se ainda vazios (o usuário pode ajustar). Tirar volta a item de texto livre (sem vínculo).
  function ligarServicoFiscalOS(chave: string, s: ServicoSelecionado | null) {
    setEdItens((p) => (p ?? []).map((e) => {
      if (e.chave !== chave) return e
      if (!s) return { ...e, servico_fiscal_id: null, servico_fiscal_nome: null }
      return {
        ...e,
        servico_fiscal_id: s.id,
        servico_fiscal_nome: s.descricao_resumida,
        descricao: e.descricao.trim() ? e.descricao : s.descricao_resumida,
        preco: e.preco.trim() ? e.preco : (s.valor_unitario != null ? String(s.valor_unitario).replace('.', ',') : e.preco),
      }
    }))
    setFiscalPickerChave(null)
  }
  // #centralizado · liga (ou tira) a peça do estoque (erp_produtos) ao item de peça. Ao ligar, preenche descrição/
  // unidade se vazias e traz o preço de VENDA como valor unitário (fica editável). Sem preço de venda no estoque →
  // preço fica VAZIO (nunca assume 0; mostra aviso). Tirar volta a item de texto livre (sem vínculo de estoque).
  function ligarPecaEstoque(chave: string, p: ProdutoSelecionado | null) {
    setEdItens((pr) => (pr ?? []).map((e) => {
      if (e.chave !== chave) return e
      if (!p) return { ...e, produto_id: null, produto_nome: null, unidade: null, custo_unitario: null }
      const precoVenda = p.preco_venda != null && Number(p.preco_venda) > 0 ? String(p.preco_venda).replace('.', ',') : ''
      // #ajuste-custo-edicao · mostra o custo já na seleção, com a MESMA prioridade da gravação (preco_custo_medio → preco_custo)
      const custo = p.preco_custo_medio ?? p.preco_custo ?? null
      return {
        ...e,
        produto_id: p.id,
        produto_nome: p.nome,
        unidade: p.unidade ?? null,
        custo_unitario: custo != null ? Number(custo) : null,
        descricao: e.descricao.trim() ? e.descricao : p.nome,
        preco: e.preco.trim() ? e.preco : precoVenda,   // sem preço_venda → vazio (aviso); nunca 0
      }
    }))
    setPecaPickerChave(null)
  }
  async function salvarItensOS() {
    if (!os || !edItens) return
    const inval = validarEdicaoOS(edItens)
    if (inval) { setErro(inval); return }
    setSalvandoItens(true); setErro(null)
    const { data: diag, error: e1 } = await supabase.rpc('fn_oficina_diagnostico_obter', { p_company_id: os.company_id, p_os_id: os.id })
    const dd = diag as { os?: { diagnostico?: string | null; km?: number | null } | null; itens?: typeof itensDiag } | null
    if (e1 || !dd?.os) { setSalvandoItens(false); setErro(e1?.message ?? 'Não foi possível ler os itens da OS. Tente de novo.'); return }
    const p_dados = montarDadosDiagnosticoOS({ diagnostico: dd.os.diagnostico, km: dd.os.km, itens: Array.isArray(dd.itens) ? dd.itens : [] }, edItens, idsRemovidosNaEdicao(itensDiag, edItens, semAprovacao), semAprovacao)
    const { data, error } = await supabase.rpc('fn_oficina_diagnostico_salvar', { p_company_id: os.company_id, p_os_id: os.id, p_dados })
    setSalvandoItens(false)
    const r = data as { ok?: boolean; erro?: string; itens?: number; nao_removidos?: number } | null
    if (error || r?.ok === false) { setErro(error?.message ?? r?.erro ?? 'Falha ao salvar os itens'); return }
    setEdItens(null)
    if (Number(r?.nao_removidos ?? 0) > 0) setErro('Algum item excluído não saiu: ele já foi para cotação ou apontamento da oficina.')
    const n = r?.itens ?? p_dados.itens.length
    flash(`Itens da OS salvos ✓ ${n} ${n === 1 ? 'item' : 'itens'}.`)
    await carregar()
  }

  function flash(msg: string) {
    setMsgOk(msg)
    onFlash?.(msg)
    window.setTimeout(() => setMsgOk((m) => (m === msg ? null : m)), 3500)
  }

  // A2 Path 2 · busca de peça no estoque para substituir um item texto-livre
  useEffect(() => {
    const cid = os?.company_id
    if (!substItem || !cid || substTermo.trim().length < 2) { setSubstResult([]); return }
    let alive = true
    const t = setTimeout(() => {
      void supabase.rpc('fn_oficina_pecas_buscar', { p_company_id: cid, p_termo: substTermo.trim() })
        .then(({ data }) => { if (alive) setSubstResult((Array.isArray(data) ? data : []) as typeof substResult) })
    }, 300)
    return () => { alive = false; clearTimeout(t) }
  }, [substTermo, substItem, os?.company_id])

  async function substituirPeca(itemId: string, produtoId: string) {
    setSubstindo(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_diag_item_substituir', { p_diag_item_id: itemId, p_produto_id: produtoId })
    setSubstindo(false)
    // #257: com a OS faturada o servidor liga só o produto e dá a saída de estoque; o que não puder ser feito
    // volta em `erro` (sem saldo, OS cancelada…) e aparece aqui — nunca some em silêncio.
    const r = data as { ok?: boolean; erro?: string; aviso?: string | null; faturada?: boolean; baixado?: boolean; quantidade?: number } | null
    if (error || r?.ok === false) { setErro(error?.message || r?.erro || 'Falha ao substituir a peça'); return }
    setSubstItem(null); setSubstTermo(''); setSubstResult([])
    if (r?.aviso) flash(`Peça ligada ao estoque ✓ ${r.aviso}`)
    else if (r?.faturada && r?.baixado) flash(`Peça ligada ao estoque ✓ saída de ${r.quantidade ?? 1} registrada. Valor da OS e título não mudam.`)
    else flash('Peça vinculada ao estoque ✓')
    void carregar()
  }

  // Form state
  const [equipamento, setEquipamento] = useState('')
  const [defeito, setDefeito] = useState('')
  const [km, setKm] = useState('')   // #ajuste4 · KM do veículo (opcional) — grava em erp_os.km
  const [descricao, setDescricao] = useState('')
  const [endereco, setEndereco] = useState('')
  const [obsCliente, setObsCliente] = useState('')
  // O4.2 · execucao (strings pra preservar input vazio sem sobrescrever DB)
  const [tecnicoNome, setTecnicoNome] = useState('')
  const [horasPrevistas, setHorasPrevistas] = useState('')
  const [horasExecutadas, setHorasExecutadas] = useState('')
  const [valorHora, setValorHora] = useState('')
  // FIX 1 · cliente editável/re-vinculável em qualquer status (KGF/Kleiton)
  const [clienteId, setClienteId] = useState<string | null>(null)
  const [clienteNome, setClienteNome] = useState('')
  const [clienteCnpj, setClienteCnpj] = useState('')
  const [trocarCli, setTrocarCli] = useState(false)          // abre a busca de re-vínculo
  // #121 (Gean) · placa editável na ficha: "OKG8B38" lançada no lugar de "OKG8D38" não tinha como corrigir.
  const [placaEdit, setPlacaEdit] = useState('')
  const [salvandoPlaca, setSalvandoPlaca] = useState(false)
  const [msgPlaca, setMsgPlaca] = useState<string | null>(null)
  const [buscaCli, setBuscaCli] = useState('')
  const [cliOpts, setCliOpts] = useState<Array<{ id: string; nome: string; doc: string | null }>>([])
  // SPEC (Jordana) · cliente digitado na OS nasce no cadastro geral e fica ligado à OS.
  const [cadastrandoCli, setCadastrandoCli] = useState(false)
  // duplicidade sem documento: nome já existe → a tela escolhe (usar existente × cadastrar novo), nunca liga sozinho.
  const [dupCandidatos, setDupCandidatos] = useState<Array<{ cliente_id: string; nome: string; doc: string | null }> | null>(null)
  // #5452 item 2 · Tipo de item (SPED) por produto dos itens da OS (produto_id → código). Leitura additiva,
  // guardada por company_id (RLS de erp_produtos); peça texto-livre fica sem rótulo.
  const [spedPorProduto, setSpedPorProduto] = useState<Record<string, string>>({})
  // SPEC3 (163, por empresa) · parâmetros da mecânica: comissão por serviço + OS simplificada (esconde 3 campos)
  const [mecanicoPorServico, setMecanicoPorServico] = useState(false)
  const [camposSimplificados, setCamposSimplificados] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    // ONDA-OS-MECANICO-MOBILE-v1 · osId tem prioridade · permite OS avulsa
    const cols = 'id,numero,status,nasceu_orcamento,total,company_id,pedido_id,cliente_id,cliente_nome,cliente_cnpj,placa,km,titulos_gerados,lancamento_id,equipamento,defeito_relatado,descricao_servico,endereco_servico,observacoes_cliente,observacoes_internas,tecnico_nome,horas_previstas,horas_executadas,valor_hora,desconto_valor,desconto_percentual,desconto_concedido_em,assinatura_cliente,assinatura_data,data_abertura,data_execucao,data_conclusao,estoque_baixado,estoque_baixado_em,estoque_baixado_por'
    const q = supabase.from('erp_os').select(cols)
    const { data, error } = osId
      ? await q.eq('id', osId).maybeSingle()
      : await q.eq('pedido_id', pedidoId as string).neq('status', 'cancelada').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) setErro(error.message)
    const row = (data ?? null) as OS | null
    setOs(row)
    if (row) {
      setEquipamento(row.equipamento ?? '')
      setDefeito(row.defeito_relatado ?? '')
      setKm(row.km != null ? String(row.km) : '')
      setDescricao(row.descricao_servico ?? '')
      setEndereco(row.endereco_servico ?? '')
      setObsCliente(row.observacoes_cliente ?? '')
      setTecnicoNome(row.tecnico_nome ?? '')
      setHorasPrevistas(row.horas_previstas != null ? String(row.horas_previstas) : '')
      setHorasExecutadas(row.horas_executadas != null ? String(row.horas_executadas) : '')
      setValorHora(row.valor_hora != null ? String(row.valor_hora) : '')
      setClienteId(row.cliente_id ?? null)
      setPlacaEdit(row.placa ?? '')
      setClienteNome(row.cliente_nome ?? '')
      setClienteCnpj(row.cliente_cnpj ?? '')
      setTrocarCli(false); setBuscaCli(''); setCliOpts([]); setDupCandidatos(null)
      // SPEC3 · parâmetros por empresa (comissão por serviço / OS simplificada) — leitura aditiva, RLS por empresa
      if (row.company_id) {
        const { data: par } = await supabase
          .from('erp_oficina_parametros')
          .select('mecanico_por_servico,os_campos_simplificados')
          .eq('company_id', row.company_id)
          .maybeSingle()
        const p = (par ?? null) as { mecanico_por_servico?: boolean | null; os_campos_simplificados?: boolean | null } | null
        setMecanicoPorServico(!!p?.mecanico_por_servico)
        setCamposSimplificados(!!p?.os_campos_simplificados)
      }
    }
    // RD-41 · carrega os itens do diagnóstico (a ficha reabria SEM eles ao editar OS entregue → impresso zerado)
    if (row?.id && row.company_id) {
      const { data: diag } = await supabase.rpc('fn_oficina_diagnostico_obter', { p_company_id: row.company_id, p_os_id: row.id })
      const dd = diag as { itens?: typeof itensDiag } | null   // o retorno traz {diagnostico,km,itens,resumo} (sem 'ok')
      const itens = Array.isArray(dd?.itens) ? (dd?.itens ?? []) : []
      setItensDiag(itens)
      // #5452 item 2 · busca o Tipo de item (SPED) dos produtos ligados aos itens (uma chamada por OS).
      const prodIds = Array.from(new Set(itens.map((it) => it.produto_id).filter((x): x is string => !!x)))
      if (prodIds.length > 0) {
        const { data: prods } = await supabase
          .from('erp_produtos')
          .select('id, tipo_item_sped')
          .eq('company_id', row.company_id)
          .in('id', prodIds)
        const mapa: Record<string, string> = {}
        for (const p of (prods ?? []) as Array<{ id: string; tipo_item_sped: string | null }>) {
          if (p.tipo_item_sped) mapa[p.id] = p.tipo_item_sped
        }
        setSpedPorProduto(mapa)
      } else {
        setSpedPorProduto({})
      }
    } else {
      setItensDiag([])
      setSpedPorProduto({})
    }
    // #9726 item 3 · modo de baixa da empresa (faturamento × baixar_estoque) + quem baixou (nome)
    if (row?.company_id) {
      const { data: par } = await supabase
        .from('erp_oficina_parametros')
        .select('modo_baixa_estoque')
        .eq('company_id', row.company_id)
        .maybeSingle()
      setModoBaixaEstoque((par as { modo_baixa_estoque?: string | null } | null)?.modo_baixa_estoque ?? 'faturamento')
      if (row.estoque_baixado && row.estoque_baixado_por) {
        const { data: nome } = await supabase.rpc('fn_usuario_nome', { p_id: row.estoque_baixado_por })
        setBaixadoPorNome(typeof nome === 'string' && nome.trim() ? nome : null)
      } else {
        setBaixadoPorNome(null)
      }
    } else {
      setModoBaixaEstoque('faturamento')
      setBaixadoPorNome(null)
    }
    setLoading(false)
  }, [pedidoId, osId])

  // Busca de cliente pra RE-VINCULAR (reusa o filtro compartilhado — RD-26). Escopo da empresa da OS.
  useEffect(() => {
    const termo = buscaCli.trim()
    const filtro = orFiltroClienteBusca(termo)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!trocarCli || !filtro || !os?.company_id) { setCliOpts([]); return }
    const companyId = os.company_id
    let alive = true
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from('erp_clientes')
        .select('id, razao_social, nome_fantasia, cpf_cnpj')
        .eq('company_id', companyId).eq('ativo', true)
        .or(filtro).limit(8)
      if (!alive) return
      const list = (data ?? []) as Array<{ id: string; razao_social: string | null; nome_fantasia: string | null; cpf_cnpj: string | null }>
      setCliOpts(list.map((c) => ({ id: c.id, nome: c.nome_fantasia || c.razao_social || '—', doc: c.cpf_cnpj })))
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [buscaCli, trocarCli, os?.company_id])

  function escolherCliente(c: { id: string; nome: string; doc: string | null }) {
    setClienteId(c.id); setClienteNome(c.nome); setClienteCnpj(c.doc ?? '')
    setTrocarCli(false); setBuscaCli(''); setCliOpts([]); setDupCandidatos(null)
  }

  // SPEC (Jordana) · cadastra o cliente digitado (sem escolher da lista) no Cadastro geral e liga à OS.
  // Devolve true quando a tela deve PERMANECER aberta (duplicidade pendente ou erro a mostrar).
  async function cadastrarEligarCliente(forcarNovo = false): Promise<boolean> {
    if (!os?.id || !os.company_id || !clienteNome.trim() || faturada) return false
    setCadastrandoCli(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_cliente_inline', {
      p_company_id: os.company_id, p_os_id: os.id,
      p_nome: clienteNome.trim(), p_cpf_cnpj: clienteCnpj.trim() || null,
      p_extra: {}, p_forcar_novo: forcarNovo,
    })
    setCadastrandoCli(false)
    if (error) { setErro(error.message); return true }
    const r = data as { ok?: boolean; erro?: string; cliente_id?: string; cliente_nome?: string
      candidatos?: Array<{ cliente_id: string; nome: string; doc: string | null }> }
    if (r?.ok === false) {
      if (r.erro === 'nome_existe') { setDupCandidatos(r.candidatos ?? []); return true }
      if (r.erro === 'ja_faturada') { setErro('OS já faturada — o cliente não pode ser cadastrado/trocado aqui.'); return true }
      setErro(r.erro === 'nome_obrigatorio' ? 'Informe o nome do cliente.' : (r.erro ?? 'Falha ao cadastrar o cliente.'))
      return true
    }
    setDupCandidatos(null)
    flash('Cliente cadastrado no Cadastro geral e ligado à OS.')
    await carregar()
    return false
  }

  // "usar o cliente existente" (duplicidade por nome, sem documento) → liga ao cadastro já existente.
  async function ligarClienteExistente(id: string) {
    if (!os?.id || !os.company_id) return
    setCadastrandoCli(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_vincular_cliente', {
      p_company_id: os.company_id, p_os_id: os.id, p_cliente_id: id,
    })
    setCadastrandoCli(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string }
    if (r?.ok === false) { setErro(r.erro === 'ja_faturada' ? 'OS já faturada — não dá para trocar o cliente aqui.' : (r.erro ?? 'Falha ao ligar o cliente.')); return }
    setDupCandidatos(null)
    flash('Cliente existente ligado à OS.')
    await carregar()
  }

  useEffect(() => { void carregar() }, [carregar])

  // #134 · OS aprovada pelo cliente com parte dos itens recusada: o status vira "Aprovada" (há o que executar),
  // mas a oficina precisa ver que nem tudo foi aprovado.
  const [recusadosDe, setRecusadosDe] = useState<{ osId: string; n: number } | null>(null)
  useEffect(() => {
    const oid = os?.id
    if (!oid || os?.status !== 'aprovada') return
    let alive = true
    void (async () => {
      const { count } = await supabase.from('erp_os_diagnostico_item')
        .select('id', { count: 'exact', head: true }).eq('os_id', oid).eq('aprovado', false)
      if (alive) setRecusadosDe({ osId: oid, n: count ?? 0 })
    })()
    return () => { alive = false }
  }, [os?.id, os?.status])
  const recusados = os?.status === 'aprovada' && recusadosDe?.osId === os.id ? recusadosDe.n : 0

  // RD-41 · papel do usuário na empresa da OS (Master = CLIENT_OWNER) + selo "editada após entrega".
  useEffect(() => {
    const cid = os?.company_id; const oid = os?.id
    if (!cid || !oid) { setPapel(null); setSelo(null); return }
    let alive = true
    void (async () => {
      const { data: userData } = await supabase.auth.getUser()
      const uid = userData?.user?.id
      const [p, s, b] = await Promise.all([
        supabase.rpc('fn_oficina_papel', { p_company_id: cid }),
        supabase.rpc('fn_os_editado_pos_entrega', { p_os_id: oid }),
        uid
          ? supabase.from('bpo_companies_assignment').select('id').eq('company_id', cid).eq('user_id', uid).eq('ativo', true).limit(1)
          : Promise.resolve({ data: null }),
      ])
      if (!alive) return
      setPapel(typeof p.data === 'string' ? p.data : null)
      setIsBpo(Array.isArray(b.data) && b.data.length > 0)
      const sel = s.data as { user_email?: string; quando?: string } | null
      setSelo(sel ?? null)
    })()
    return () => { alive = false }
  }, [os?.id, os?.company_id, os?.status])

  async function abrirOS() {
    setCriando(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_os_criar_de_pedido', { p_pedido_id: pedidoId })
    setCriando(false)
    if (error) { setErro(error.message); return }
    const resp = data as { ok?: boolean; erro?: string; ja_existia?: boolean; numero?: string; os_id?: string }
    if (resp?.ok === false) { setErro(resp.erro ?? 'Falha ao criar OS'); return }
    // FIX-OS-ABRIR-COM-OS-ID-v1
    // Abrir ficha SEMPRE com resp.os_id (campo da RPC), independente de
    // ja_existia. Fetch direto por id e mais robusto que filtrar por
    // pedido_id + status na re-query.
    if (resp?.os_id) {
      const { data: row } = await supabase
        .from('erp_os')
        .select('id,numero,status,nasceu_orcamento,total,company_id,pedido_id,cliente_id,cliente_nome,cliente_cnpj,km,titulos_gerados,lancamento_id,equipamento,defeito_relatado,descricao_servico,endereco_servico,observacoes_cliente,observacoes_internas,tecnico_nome,horas_previstas,horas_executadas,valor_hora,desconto_valor,desconto_percentual,desconto_concedido_em,assinatura_cliente,assinatura_data,data_abertura,data_execucao,data_conclusao')
        .eq('id', resp.os_id)
        .maybeSingle()
      if (row) {
        const r = row as OS
        setOs(r)
        setEquipamento(r.equipamento ?? '')
        setDefeito(r.defeito_relatado ?? '')
        setKm(r.km != null ? String(r.km) : '')
        setDescricao(r.descricao_servico ?? '')
        setEndereco(r.endereco_servico ?? '')
        setObsCliente(r.observacoes_cliente ?? '')
        setTecnicoNome(r.tecnico_nome ?? '')
        setHorasPrevistas(r.horas_previstas != null ? String(r.horas_previstas) : '')
        setHorasExecutadas(r.horas_executadas != null ? String(r.horas_executadas) : '')
        setValorHora(r.valor_hora != null ? String(r.valor_hora) : '')
        setClienteId(r.cliente_id ?? null); setClienteNome(r.cliente_nome ?? ''); setClienteCnpj(r.cliente_cnpj ?? '')
      } else {
        await carregar() // fallback
      }
    } else {
      await carregar()
    }
    flash(resp?.ja_existia ? `Ordem de serviço Nº ${resp.numero} já existia.` : `Ordem de serviço CRIADA · Nº ${resp.numero}.`)
  }

  async function alterarStatus(novoStatus: string) {
    if (!os) return
    // BUG #16a · não deixar "entregar" com os valores zerados sem avisar (não passa silencioso).
    if (novoStatus === 'entregue' && Number(os.total ?? 0) === 0) {
      if (!window.confirm('Esta OS está com total R$ 0,00 (sem peças/mão de obra fechados). Entregar assim mesmo? O custo/lucro sairá zerado nos relatórios.')) return
    }
    // #2867 · OS nascida de orçamento: o orçamento pode ter sido feito só com o relato do cliente; avisa para conferir o diagnóstico.
    if (os.nasceu_orcamento && novoStatus !== os.status) {
      if (!window.confirm('Ordem de serviço gerada através de um orçamento, verifique o diagnóstico.\n\nO orçamento pode ter sido feito só com as informações do cliente; confira se o serviço é realmente o solicitado. Continuar e alterar o status?')) return
    }
    setErro(null)
    const { data, error } = await supabase.rpc('fn_os_salvar', {
      p_os_id: os.id,
      p_dados: { status: novoStatus },
    })
    if (error) { setErro(error.message); return }
    const resp = data as { ok?: boolean; erro?: string }
    if (resp?.ok === false) { setErro(resp.erro ?? 'Falha ao alterar status'); return }
    flash('Status ALTERADO.')
    await carregar()
  }

  // #135 (Triches) · ajuste 21/10: no centralizado a OS anda na própria ficha, sem Diagnóstico nem Aprovação.
  // Itens sem decisão são aprovados junto (mesma RPC do botão "Aprovar orçamento"), senão o total ficaria R$ 0,00.
  // O status grava pela fn_os_salvar, a mesma do seletor: quem mudou e quando ficam em audit_log_global.
  const passoOS = proximoPassoOS(oficina.modelo, String(os?.status ?? ''))
  async function avancarOS() {
    if (!os || !passoOS) return
    const aprovar = aprovaPendentesAoAvancar(passoOS, oficina.podePreco, itensPendentes.length)
    const semValor = passoOS.para === 'entregue' && Number(os.total ?? 0) === 0 && !aprovar
    const extra = aprovar ? `\n\n${itensPendentes.length === 1 ? 'O item ainda sem aprovação será aprovado' : `Os ${itensPendentes.length} itens ainda sem aprovação serão aprovados`} junto (entram no total da OS).` : ''
    const aviso0 = semValor ? '\n\nAtenção: a OS está com total R$ 0,00 — o custo/lucro sairá zerado nos relatórios.' : ''
    if (!window.confirm(`${passoOS.rotulo} a OS ${os.numero ?? ''}?${extra}${aviso0}`)) return
    setAvancando(true); setErro(null)
    if (aprovar) {
      const { data, error } = await supabase.rpc('fn_oficina_orcamento_registrar', {
        p_company_id: os.company_id, p_os_id: os.id,
        p_dados: { aprovador_nome: clienteNome || os.cliente_nome || null, canal: 'presencial', observacao: `Aprovado ao clicar em "${passoOS.rotulo}" na Ordem de Serviço (atendimento centralizado)`,
          itens: itensPendentes.map((it) => ({ item_id: it.id, aprovado: true })) },
      })
      const r = data as { ok?: boolean; erro?: string } | null
      if (error || r?.ok === false) { setAvancando(false); setErro(error?.message ?? r?.erro ?? 'Falha ao aprovar os itens'); return }
    }
    const { data, error } = await supabase.rpc('fn_os_salvar', { p_os_id: os.id, p_dados: { status: passoOS.para } })
    setAvancando(false)
    const resp = data as { ok?: boolean; erro?: string } | null
    if (error || resp?.ok === false) { setErro(error?.message ?? resp?.erro ?? 'Falha ao alterar status'); await carregar(); return }
    flash(passoOS.para === 'em_execucao' ? 'Serviço INICIADO.' : passoOS.para === 'pronta' ? 'OS FINALIZADA (pronta).' : 'OS ENTREGUE.')
    await carregar()
  }

  // BUG #16b · reabrir OS entregue → em_execucao (Master/BPO/admin), com log. Destrava o ajuste de valores.
  async function reabrir() {
    if (!os) return
    const motivo = window.prompt('Reabrir esta OS entregue para ajustar valores. Motivo (fica no log):', '')
    if (motivo === null) return
    setReabrindo(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_os_reabrir', { p_os_id: os.id, p_motivo: motivo.trim() || null })
    setReabrindo(false)
    if (error) { setErro(error.message); return }
    const resp = data as { ok?: boolean; erro?: string; faturada?: boolean }
    if (resp?.ok === false) { setErro(resp.erro ?? 'Falha ao reabrir'); return }
    flash(resp?.faturada ? 'OS reaberta — atenção: já faturada, os valores seguem travados na GE.' : 'OS reaberta para ajuste. Lance os valores e reentregue.')
    await carregar()
  }

  async function salvar() {
    if (!os) return
    setSalvando(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_os_salvar', {
      p_os_id: os.id,
      p_dados: {
        // FIX 1 · cliente (nome sempre; cliente_id só quando re-vinculado a um cadastro)
        cliente_nome: clienteNome.trim() || null,
        cliente_cnpj: clienteCnpj.trim() || null,
        ...(clienteId ? { cliente_id: clienteId } : {}),
        equipamento: equipamento.trim() || null,
        defeito_relatado: defeito.trim() || null,
        km: km.trim() || null,   // #ajuste4 · fn_os_salvar grava erp_os.km (NULLIF no server descarta vazio)
        descricao_servico: descricao.trim() || null,
        endereco_servico: endereco.trim() || null,
        observacoes_cliente: obsCliente.trim() || null,
        // O4.2 · execucao · NULLIF no server descarta '' sem sobrescrever
        tecnico_nome: tecnicoNome.trim() || null,
        horas_previstas: horasPrevistas.replace(',', '.'),
        horas_executadas: horasExecutadas.replace(',', '.'),
        valor_hora: valorHora.replace(',', '.'),
      },
    })
    setSalvando(false)
    if (error) { setErro(error.message); return }
    const resp = data as { ok?: boolean; erro?: string }
    if (resp?.ok === false) { setErro(resp.erro ?? 'Falha ao salvar OS'); return }
    flash('Ordem de serviço ALTERADA.')
    // SPEC (Jordana) · cliente digitado sem escolher da lista → nasce no Cadastro geral e liga à OS.
    if (clienteNome.trim() && !clienteId && !faturada) {
      const manterAberto = await cadastrarEligarCliente()
      if (manterAberto) return   // duplicidade a resolver (ou erro) — mantém o modal aberto
    } else {
      await carregar()
    }
    onSalvoFecha?.()   // #ajuste1 · centralizado: Salvar fecha o modal (o pai controla)
  }

  // CRUD-OS · exclusão (soft-delete) / cancelamento (se faturada) — servidor decide
  async function excluir(motivo: string) {
    if (!os) return
    setExcluindo(true)
    setErroExcluir(null)
    const { data, error } = await supabase.rpc('fn_os_excluir', {
      p_os_id: os.id,
      p_motivo: motivo || null,
    })
    setExcluindo(false)
    if (error) { setErroExcluir(error.message); return }
    const resp = data as { ok?: boolean; erro?: string; acao?: 'excluida' | 'cancelada'; numero?: string } | null
    if (!resp?.ok) { setErroExcluir(resp?.erro ?? 'Falha ao excluir OS'); return }
    setExcluirAberto(false)
    flash(resp.acao === 'cancelada' ? 'Ordem de serviço CANCELADA.' : 'Ordem de serviço EXCLUÍDA.')
    if (onExcluida) onExcluida(resp.acao ?? 'excluida', resp.numero ?? os.numero)
    else await carregar() // sem handler (ex.: OTC) — atualiza o status na própria ficha
  }

  if (loading) {
    return <CarregandoPS tamanho={28} rotulo="Carregando" mostrarRotulo />
  }

  if (!os) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>
          Nenhuma ordem de serviço aberta para este pedido.
        </p>
        <button
          type="button"
          onClick={abrirOS}
          disabled={criando}
          data-testid="os-abrir"
          style={{ ...btnPri, alignSelf: 'flex-start', opacity: criando ? 0.6 : 1 }}
        >
          {criando ? 'Abrindo…' : 'Abrir Ordem de Serviço'}
        </button>
        {erro && <p style={{ fontSize: 12, color: C.red, margin: 0 }}>❌ {erro}</p>}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13, color: C.espresso, fontFamily: 'monospace' }}>OS Nº {os.numero ?? '—'}</strong>
        <StatusBadge status={os.status} />
      </div>

      {recusados > 0 && (
        <div data-testid="os-aviso-recusados" style={{ fontSize: 12, color: C.espresso, background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 8, padding: '8px 10px' }}>
          ⚠️ Aprovada com {recusados === 1 ? '1 item recusado' : `${recusados} itens recusados`} pelo cliente — execute só os itens aprovados.
        </div>
      )}
      {/* RD-41 · selo de auditoria: OS ajustada após a entrega (controle pedido pela Jordana) */}
      {selo && (
        <div data-testid="os-selo-pos-entrega" style={{ fontSize: 11.5, color: C.espresso, background: C.neutralBg, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px' }}>
          ✏️ Editada após entrega{selo.user_email ? ` por ${selo.user_email}` : ''}{selo.quando ? ` em ${fmtQuando(selo.quando)}` : ''}
        </div>
      )}
      {/* RD-41 · avisos de edição pós-entrega */}
      {entregue && podeAjustarEntregue && (
        <div data-testid="os-aviso-master" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12, color: C.espresso, background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 8, padding: '8px 10px' }}>
          <span>⚠️ OS já entregue — você ({isMaster ? 'Master' : 'BPO'}) pode ajustar os valores. A alteração fica registrada.</span>
          <button type="button" onClick={reabrir} disabled={reabrindo} data-testid="os-reabrir"
            style={{ ...btnSec, borderColor: C.amber, color: C.goldD, background: C.white }}>
            {reabrindo ? 'Reabrindo…' : '↩︎ Reabrir OS (voltar p/ execução)'}
          </button>
        </div>
      )}
      {bloqueadoEntrega && (
        <div data-testid="os-bloqueio-entrega" style={{ fontSize: 12, color: C.espresso, background: C.neutralBg, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px' }}>
          🔒 {tipEntrega}
        </div>
      )}

      <label style={{ display: 'block' }}>
        <span style={lbl}>Status</span>
        <select
          value={os.status}
          onChange={(e) => void alterarStatus(e.target.value)}
          data-testid="os-status-select"
          disabled={bloqueadoEntrega}
          title={bloqueadoEntrega ? tipEntrega : undefined}
          style={{ ...inp, cursor: bloqueadoEntrega ? 'not-allowed' : 'pointer', opacity: bloqueadoEntrega ? 0.6 : 1 }}
        >
          {STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>

      {/* #135 (Triches) · ajuste 21/10: centralizado — Iniciar serviço → Finalizar → Entregar aqui mesmo */}
      {passoOS && !bloqueadoEntrega && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" onClick={() => void avancarOS()} disabled={avancando} data-testid={passoOS.testid}
            style={{ ...btnPri, minHeight: 44, flex: 1 }}>
            {!avancando && <Play size={14} strokeWidth={1.5} style={{ verticalAlign: '-2px', marginRight: 6 }} />}{avancando ? 'Salvando…' : passoOS.rotulo}
          </button>
          <AjudaCampo chave="oficina.os.avancar_status" rota="/dashboard/os" />
        </div>
      )}

      {/* #2867 etapa 3 · OS-orçamento: agenda o serviço direto daqui (a agenda abre já preenchida; na chegada do veículo faz-se a recepção/checklist). */}
      {os.status === 'orcamento' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <a
            href={`/dashboard/oficina/agenda?${new URLSearchParams({ os: os.id, osn: os.numero ?? '', cliente: os.cliente_nome ?? '', clienteId: os.cliente_id ?? '', placa: os.placa ?? '' }).toString()}`}
            data-testid="os-agendar-orcamento"
            style={{ ...btnPri, minHeight: 44, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}
          >
            Agendar serviço
          </a>
          <AjudaCampo chave="os.orcamento.agendar" rota="/dashboard/os" />
        </div>
      )}

      {/* #135 (Triches) · atendimento centralizado: aprovar o orçamento aqui mesmo (a tela de Aprovação fica opcional) */}
      {podeAprovarNaOS(oficina.modelo, oficina.podePreco, os.status, itensPendentes.length, oficina.trabalhaAprovacao) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" onClick={() => void aprovarOrcamento()} disabled={aprovandoOrc} data-testid="os-aprovar-orcamento"
            style={{ ...btnPri, minHeight: 44, flex: 1 }}>
            {aprovandoOrc ? 'Aprovando…' : `✓ Aprovar orçamento (${itensPendentes.length} ${itensPendentes.length === 1 ? 'item' : 'itens'})`}
          </button>
          <AjudaCampo chave="oficina.os.aprovar_orcamento" rota="/dashboard/os" />
        </div>
      )}

      {/* #121 · placa editável (erro de digitação ao abrir a OS). Mesma RPC do pátio (fn_oficina_os_set_placa):
          normaliza (maiúsculas, sem traço) e exige ≥ 5 caracteres. Salva na hora, separado do "Salvar" da ficha. */}
      {mostraPlaca && <div style={{ display: 'block' }}>
        <span style={lbl}>Placa <AjudaCampo chave="os.ficha.placa" rota="/dashboard/os" /></span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            value={placaEdit}
            onChange={(e) => { setPlacaEdit(e.target.value.toUpperCase()); setMsgPlaca(null) }}
            placeholder="ABC1D23"
            data-testid="os-placa"
            readOnly={roEntrega}
            style={{ ...inp, maxWidth: 160, fontFamily: 'ui-monospace, Menlo, monospace', fontWeight: 700, letterSpacing: 1 }}
          />
          {!roEntrega && placaEdit.replace(/[^A-Za-z0-9]/g, '').toUpperCase() !== (os.placa ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() && (
            <button
              type="button"
              data-testid="os-placa-salvar"
              disabled={salvandoPlaca}
              onClick={async () => {
                if (placaEdit.replace(/[^A-Za-z0-9]/g, '').length < 5) { setMsgPlaca('Placa inválida: informe ao menos 5 letras/números.'); return }
                setSalvandoPlaca(true)
                const { data, error } = await supabase.rpc('fn_oficina_os_set_placa', { p_company_id: os.company_id, p_os_id: os.id, p_placa: placaEdit })
                setSalvandoPlaca(false)
                const j = data as { ok?: boolean; placa?: string; erro?: string } | null
                if (error || !j?.ok || !j.placa) { setMsgPlaca(`Não salvou a placa: ${error?.message || j?.erro || 'erro desconhecido'}`); return }
                setOs({ ...os, placa: j.placa })
                setPlacaEdit(j.placa)
                setMsgPlaca(`Placa SALVA: ${j.placa}`)
              }}
              style={{ background: C.gold, color: C.espresso, border: 'none', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 700, cursor: salvandoPlaca ? 'wait' : 'pointer', minHeight: 36 }}
            >
              {salvandoPlaca ? 'Salvando…' : 'Salvar placa'}
            </button>
          )}
        </div>
        {msgPlaca && <div data-testid="os-placa-msg" style={{ fontSize: 12, marginTop: 4, color: msgPlaca.startsWith('Placa SALVA') ? C.green : C.red }}>{msgPlaca}</div>}
      </div>}

      {/* #ajuste4 · KM do veículo (opcional) — só no centralizado; salva com o botão "Salvar OS". Tablet inalterado. */}
      {oficina.modelo === 'centralizado' && (
        <div style={{ display: 'block' }}>
          <span style={lbl}>KM do veículo <AjudaCampo chave="os.km" rota="/dashboard/os" /></span>
          <input
            value={km}
            onChange={(e) => setKm(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="opcional — só números"
            inputMode="numeric"
            data-testid="os-km"
            disabled={roEntrega}
            style={{ ...inp, ...(roEntrega ? { background: C.neutralBg, color: C.espressoM } : {}) }}
          />
        </div>
      )}

      {/* #ajuste5 · mecânico(s) que atenderam a OS — só centralizado (tablet usa o fluxo do box) */}
      {oficina.modelo === 'centralizado' && os.id && os.company_id && (
        <OSMecanicosCard osId={os.id} companyId={os.company_id} />
      )}

      {/* SPEC4 · resumo de execução (X de Y feitos + liberação do master) — só onde a conferência está ligada */}
      {os.id && os.company_id && <OSExecucaoResumo osId={os.id} companyId={os.company_id} />}

      {/* FIX 1 · cliente editável em qualquer status + re-vínculo a outro cadastro */}
      <div style={{ display: 'block' }}>
        <span style={lbl}>Cliente</span>
        <input
          value={clienteNome}
          onChange={(e) => setClienteNome(e.target.value)}
          placeholder="Nome do cliente"
          data-testid="os-cliente-nome"
          readOnly={roEntrega}
          style={inp}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
          {clienteCnpj && <span style={{ fontSize: 11, color: C.espressoM }}>Doc: {clienteCnpj}</span>}
          {!roEntrega && (
            <button type="button" onClick={() => { setTrocarCli((v) => !v); setBuscaCli('') }}
              style={{ background: 'none', border: 'none', color: C.gold, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
              {trocarCli ? '− cancelar' : '🔍 Trocar / re-vincular cliente'}
            </button>
          )}
        </div>
        {trocarCli && (
          <div style={{ marginTop: 6, position: 'relative' }}>
            <input
              value={buscaCli}
              onChange={(e) => setBuscaCli(e.target.value)}
              placeholder="Buscar por nome ou CNPJ/CPF…"
              autoFocus
              style={inp}
            />
            {cliOpts.length > 0 && (
              <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, marginTop: 4, background: C.white, maxHeight: 220, overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,.06)' }}>
                {cliOpts.map((c) => (
                  <button key={c.id} type="button" onClick={() => escolherCliente(c)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: '8px 10px', fontSize: 13, cursor: 'pointer', color: C.espresso }}>
                    {c.nome}{c.doc ? <span style={{ color: C.espressoM, fontSize: 11, marginLeft: 6 }}>· {c.doc}</span> : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {/* SPEC (Jordana) · nome digitado e ainda sem cadastro: cadastra no Cadastro geral e liga à OS */}
        {!roEntrega && !faturada && !clienteId && clienteNome.trim() !== '' && !trocarCli && (
          <div style={{ marginTop: 8 }}>
            {dupCandidatos && dupCandidatos.length > 0 ? (
              <div style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 8, padding: '10px 12px', fontSize: 12, color: C.espresso }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Já existe cliente com esse nome. Usar um cadastro existente ou cadastrar como novo?</div>
                {dupCandidatos.map((c) => (
                  <button key={c.cliente_id} type="button" disabled={cadastrandoCli} onClick={() => ligarClienteExistente(c.cliente_id)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', border: `1px solid ${C.border}`, background: C.white, borderRadius: 8, padding: '8px 10px', fontSize: 13, cursor: 'pointer', color: C.espresso, marginBottom: 6 }}>
                    Usar: {c.nome}{c.doc ? <span style={{ color: C.espressoM, fontSize: 11, marginLeft: 6 }}>· {c.doc}</span> : null}
                  </button>
                ))}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" disabled={cadastrandoCli} onClick={() => void cadastrarEligarCliente(true)}
                    style={{ border: 'none', background: C.gold, color: C.white, borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                    Cadastrar como NOVO cliente
                  </button>
                  <button type="button" disabled={cadastrandoCli} onClick={() => setDupCandidatos(null)}
                    style={{ border: 'none', background: 'none', color: C.espressoM, fontSize: 12, cursor: 'pointer', padding: 0 }}>cancelar</button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" data-testid="os-cadastrar-cliente" disabled={cadastrandoCli} onClick={() => void cadastrarEligarCliente(false)}
                  style={{ border: `1px solid ${C.gold}`, background: C.white, color: C.gold, borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 700, cursor: cadastrandoCli ? 'default' : 'pointer' }}>
                  {cadastrandoCli ? 'Cadastrando…' : 'Cadastrar este cliente'}
                </button>
                <AjudaCampo chave="os.cliente.cadastrar" rota="/dashboard/os" />
              </div>
            )}
            <div style={{ fontSize: 11, color: C.espressoM, marginTop: 4 }}>
              Este nome ainda não está no Cadastro de Clientes. Cadastre para ligá-lo à OS e vê-lo em Cadastros › Clientes.
            </div>
          </div>
        )}
        {os.pedido_id && (
          <div style={{ marginTop: 8, background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 8, padding: '8px 10px', fontSize: 12, color: C.espresso }}>
            ⚠️ Esta OS já gerou um pedido/faturamento. Alterar o cliente aqui atualiza a OS; o pedido mantém o cliente original.
          </div>
        )}
      </div>

      {/* SPEC3 · OS simplificada (163): esconde Equipamento/Item e Problema relatado. Colunas ficam no banco. */}
      {!camposSimplificados && (
      <label style={{ display: 'block' }}>
        <span style={lbl}>Equipamento / Item</span>
        <input
          value={equipamento}
          onChange={(e) => setEquipamento(e.target.value)}
          placeholder="Ex: Compressor 3HP / Notebook Dell / etc"
          data-testid="os-equipamento"
          readOnly={roEntrega}
          style={inp}
        />
      </label>
      )}

      {!camposSimplificados && (
      <label style={{ display: 'block' }}>
        <span style={lbl}>Problema ou solicitação relatada</span>
        <textarea
          value={defeito}
          onChange={(e) => setDefeito(e.target.value)}
          rows={2}
          placeholder="O que o cliente relatou?"
          data-testid="os-defeito"
          readOnly={roEntrega}
          style={ta}
        />
      </label>
      )}

      <label style={{ display: 'block' }}>
        <span style={lbl}>Descrição do serviço</span>
        <textarea
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          rows={2}
          placeholder="O que foi/será feito"
          data-testid="os-descricao"
          readOnly={roEntrega}
          style={ta}
        />
      </label>

      <label style={{ display: 'block' }}>
        <span style={lbl}>Local de execução</span>
        <input
          value={endereco}
          onChange={(e) => setEndereco(e.target.value)}
          placeholder="Ex: no cliente / endereço de execução"
          data-testid="os-endereco"
          readOnly={roEntrega}
          style={inp}
        />
      </label>

      {/* SPEC3 · OS simplificada (163): esconde Observações ao cliente (mantém-se as internas). Coluna fica no banco. */}
      {!camposSimplificados && (
      <label style={{ display: 'block' }}>
        <span style={lbl}>Observações ao cliente</span>
        <textarea
          value={obsCliente}
          onChange={(e) => setObsCliente(e.target.value)}
          rows={2}
          data-testid="os-obs-cliente"
          readOnly={roEntrega}
          style={ta}
        />
      </label>
      )}

      {/* FEAT-OS-ONDA4-O42-EXECUCAO-v1 · bloco Execução */}
      <div style={{
        marginTop: 4, padding: '12px 0 0',
        borderTop: `1px solid ${C.border}`,
        display: 'flex', flexDirection: 'column', gap: 12,
      }}>
        <div style={{
          fontSize: 10, fontWeight: 700, color: C.espressoM,
          textTransform: 'uppercase', letterSpacing: 1,
        }}>Execução</div>

        <label style={{ display: 'block' }}>
          <span style={lbl}>Responsável</span>
          <input
            value={tecnicoNome}
            onChange={(e) => setTecnicoNome(e.target.value)}
            placeholder="Nome do responsável pela execução"
            data-testid="os-tecnico"
            readOnly={roEntrega}
            style={inp}
          />
        </label>

        {/* Horas NÃO são digitadas (regra CEO): previstas vêm do Tempário e
            executadas do Apontamento (início/fim). Aqui são só LEITURA — o tempo
            é MEDIDO, não chutado (protege tempário/eficiência/custo real). */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <span style={lbl}>Horas previstas</span>
            <div data-testid="os-horas-previstas" style={{ ...inp, background: C.neutralBg, color: C.espresso, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 600 }}>{horasPrevistas ? `${horasPrevistas}h` : '—'}</span>
              <span style={{ fontSize: 10, color: '#9C8E80' }}>via Tempário</span>
            </div>
          </div>
          <div>
            <span style={lbl}>Horas executadas</span>
            <div data-testid="os-horas-executadas" style={{ ...inp, background: C.neutralBg, color: C.espresso, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 600 }}>{horasExecutadas ? `${horasExecutadas}h` : '—'}</span>
              <span style={{ fontSize: 10, color: '#9C8E80' }}>via Apontamento</span>
            </div>
          </div>
        </div>

        <label style={{ display: 'block' }}>
          <span style={lbl}>Valor/hora (R$)</span>
          <input
            type="number" inputMode="decimal" step="0.01" min="0"
            value={valorHora}
            onChange={(e) => setValorHora(e.target.value)}
            data-testid="os-valor-hora"
            readOnly={roEntrega || faturada}
            title={faturada ? 'Valores travados: OS já lançada na GE.' : (roEntrega ? tipEntrega : undefined)}
            style={{ ...inp, ...(faturada ? { background: C.neutralBg, color: C.espressoM } : {}) }}
          />
          {faturada && <span style={{ fontSize: 10, color: C.espressoL, fontStyle: 'italic' }}>🔒 Valores travados: OS já lançada na GE. Dados de veículo/cliente permanecem editáveis.</span>}
        </label>

        <div style={{
          padding: '10px 12px', borderRadius: 8, background: C.neutralBg,
          fontSize: 12, color: C.espresso, display: 'flex', flexDirection: 'column', gap: 4,
        }}>
          <span>
            Mão de obra estimada: <strong style={{ color: C.gold }}>
              {fmtBRL((Number((horasExecutadas || '0').replace(',', '.')) || 0) * (Number((valorHora || '0').replace(',', '.')) || 0))}
            </strong>
          </span>
          <span style={{ fontSize: 10, color: C.espressoL, fontStyle: 'italic' }}>
            valor informativo — o faturamento é pelo pedido.
          </span>
        </div>
      </div>

      {/* #6714 · custos avulsos (sem NF) da OS — compõem o custo real do serviço */}
      <OSCustosAvulsos companyId={os.company_id} osId={os.id} />

      {/* RD-41 · a assinatura única "de recebimento da OS" saiu daqui. Agora são 2
          assinaturas operacionais tipadas: "Ciente do checklist" (na Recepção) e
          "Entrega" (no Pátio), gravadas em erp_os_assinatura via AssinaturaModal.
          O orçamento é aprovado por WhatsApp (fn_oficina_aprovacao_registrar). */}

      {erro && <p style={{ fontSize: 12, color: C.red, margin: 0 }}>❌ {erro}</p>}
      {msgOk && <p style={{ fontSize: 12, color: C.green, fontWeight: 600, margin: 0 }}>✓ {msgOk}</p>}

      {/* RD-41 · Itens da OS (peças + serviços). Vinham vazios ao reabrir OS entregue → impresso zerado. */}
      {(itensDiag.length > 0 || editarItens) && (
        <div data-testid="os-itens" style={{ border: '1px solid rgba(61,35,20,0.12)', borderRadius: 10, padding: 12, background: C.white }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.espresso, flex: 1 }}>Itens da OS ({itensDiag.length})</div>
            {editarItens && edItens === null && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button type="button" data-testid="os-editar-itens" onClick={() => { setErro(null); setEdItens(edicaoInicialOS(itensDiag, semAprovacao)) }}
                  style={{ fontSize: 12, fontWeight: 700, color: C.gold, background: 'none', border: `1px solid ${C.gold}`, borderRadius: 8, padding: '6px 12px', minHeight: 36, cursor: 'pointer' }}>
                  <PencilLine size={14} strokeWidth={1.5} style={{ verticalAlign: '-2px', marginRight: 4 }} />{itensDiag.length > 0 ? 'Editar itens e preços' : 'Incluir itens'}
                </button>
                <AjudaCampo chave="oficina.os.editar_itens" />
              </span>
            )}
          </div>
          {motivoItensBloq && edItens === null && (
            <div data-testid="os-itens-bloqueados" style={{ fontSize: 12, color: C.espresso, background: C.neutralBg, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
              <Lock size={14} strokeWidth={1.5} style={{ verticalAlign: '-2px', marginRight: 6 }} />{motivoItensBloq}
            </div>
          )}
          {edItens !== null && (
            <div data-testid="os-itens-edicao" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
              {itensDiag.some((it) => !itemEditavelNaOS(it, semAprovacao)) && (
                <div style={{ fontSize: 11, color: C.espressoL }}>Itens já aprovados ou recusados pelo cliente não mudam aqui.</div>
              )}
              {edItens.length > 0 && (
                <div style={{ display: 'flex', gap: 6, fontSize: 10.5, fontWeight: 700, color: C.espressoL, alignItems: 'center', paddingLeft: 22 }}>
                  <span style={{ flex: 1, minWidth: 0 }}>Descrição <AjudaCampo chave="oficina.os.item_descricao" /></span>
                  <span style={{ width: 64 }}>Qtd <AjudaCampo chave="oficina.os.item_quantidade" /></span>
                  <span style={{ width: 96 }}>Preço un. <AjudaCampo chave="oficina.os.item_preco" /></span>
                </div>
              )}
              {edItens.map((e, i) => (
                // RD-95: o "?" de cada coluna (descrição, qtd, preço) fica no cabeçalho logo acima
                <div key={e.chave} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div data-ajuda="oficina.os.item_descricao oficina.os.item_quantidade oficina.os.item_preco" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span title={e.tipo === 'servico' ? 'Serviço' : 'Peça'} style={{ width: 16, display: 'inline-flex', color: C.espressoL }}>{e.tipo === 'servico' ? <Wrench size={14} strokeWidth={1.5} /> : <Package size={14} strokeWidth={1.5} />}</span>
                  <input data-testid={`os-item-ed-descricao-${i}`} value={e.descricao} onChange={(ev) => mudarItemOS(e.chave, 'descricao', ev.target.value)}
                    placeholder={e.tipo === 'servico' ? 'Ex.: Troca de embreagem' : 'Ex.: Filtro de óleo'}
                    style={{ flex: 1, minWidth: 0, minHeight: 36, padding: '6px 8px', fontSize: 12.5, border: '1px solid rgba(61,35,20,0.2)', borderRadius: 6, boxSizing: 'border-box' }} />
                  <input data-testid={`os-item-ed-qtd-${i}`} value={e.quantidade} inputMode="decimal" onChange={(ev) => mudarItemOS(e.chave, 'quantidade', ev.target.value)}
                    style={{ width: 64, minHeight: 36, padding: '6px 8px', fontSize: 12.5, border: '1px solid rgba(61,35,20,0.2)', borderRadius: 6, boxSizing: 'border-box' }} />
                  <input data-testid={`os-item-ed-preco-${i}`} value={e.preco} inputMode="decimal" placeholder="0,00" onChange={(ev) => mudarItemOS(e.chave, 'preco', ev.target.value)}
                    style={{ width: 96, minHeight: 36, padding: '6px 8px', fontSize: 12.5, border: '1px solid rgba(61,35,20,0.2)', borderRadius: 6, boxSizing: 'border-box' }} />
                  <button type="button" data-testid={`os-item-ed-excluir-${i}`} aria-label={`Excluir ${e.descricao.trim() || 'item'}`} title="Excluir item" onClick={() => excluirItemOS(e.chave)}
                    style={{ width: 36, minHeight: 36, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: C.red, background: 'none', border: '1px solid rgba(61,35,20,0.2)', borderRadius: 6, cursor: 'pointer' }}><Trash2 size={14} strokeWidth={1.5} /></button>
                  </div>
                  {/* #centralizado · serviço pode ser VINCULADO a um cadastro fiscal (erp_servicos/LC116) p/ a NFS-e sair preenchida. Texto livre = sem vínculo. */}
                  {e.tipo === 'servico' && (
                    <div style={{ paddingLeft: 22, fontSize: 11, color: C.espressoL, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {fiscalPickerChave === e.chave ? (
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 6, alignItems: 'center' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <ServicoAutocomplete companyId={os?.company_id ?? ''} selecionado={null} onSelect={(s) => ligarServicoFiscalOS(e.chave, s)} placeholder="Buscar serviço cadastrado (NFS-e)…" />
                          </div>
                          <button type="button" onClick={() => setFiscalPickerChave(null)} style={{ background: 'none', border: 'none', color: C.espressoL, cursor: 'pointer', fontSize: 11 }}>cancelar</button>
                        </div>
                      ) : e.servico_fiscal_id ? (
                        <>
                          <span>🧾 Serviço fiscal: <b style={{ color: C.espresso }}>{e.servico_fiscal_nome ?? 'vinculado'}</b></span>
                          <button type="button" onClick={() => ligarServicoFiscalOS(e.chave, null)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 11 }}>remover</button>
                          <AjudaCampo chave="oficina.os.servico_fiscal" rota="/dashboard/os" />
                        </>
                      ) : (
                        <>
                          <button type="button" data-testid={`os-item-fiscal-${i}`} onClick={() => setFiscalPickerChave(e.chave)} style={{ background: 'none', border: `1px dashed ${C.border}`, borderRadius: 6, padding: '3px 8px', color: C.espresso, cursor: 'pointer', fontSize: 11 }}>+ Vincular serviço fiscal (NFS-e)</button>
                          <AjudaCampo chave="oficina.os.servico_fiscal" rota="/dashboard/os" />
                        </>
                      )}
                    </div>
                  )}
                  {/* #centralizado · peça pode ser VINCULADA ao estoque (erp_produtos): busca por nome/código/código de barras/descrição (sem acento) e traz o preço de venda. Texto livre = sem vínculo. */}
                  {e.tipo === 'peca' && (
                    <div style={{ paddingLeft: 22, fontSize: 11, color: C.espressoL, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {pecaPickerChave === e.chave ? (
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 6, alignItems: 'center' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <ProdutoAutocomplete companyId={os?.company_id ?? ''} selecionado={null} rpcBusca="fn_oficina_pecas_buscar_v2" minChars={2} mostrarCusto modoBusca onSelect={(p) => ligarPecaEstoque(e.chave, p)} placeholder="Buscar peça no estoque (nome, código ou descrição)…" testId={`os-item-peca-busca-${i}`} />
                          </div>
                          <button type="button" onClick={() => setPecaPickerChave(null)} style={{ background: 'none', border: 'none', color: C.espressoL, cursor: 'pointer', fontSize: 11 }}>cancelar</button>
                        </div>
                      ) : e.produto_id ? (
                        <>
                          <span>📦 Estoque: <b style={{ color: C.espresso }}>{e.produto_nome ?? 'vinculado'}</b>{e.unidade ? <span style={{ color: C.espressoL }}> · {e.unidade}</span> : null}</span>
                          {/* #ajuste-custo-edicao · custo interno já na seleção (mesmo valor que grava em custo_unitario). Nulo → "—". Não vai p/ cliente/NF. */}
                          <span data-testid={`os-item-ed-custo-${i}`} style={{ color: C.espressoL, display: 'inline-flex', alignItems: 'center' }}>Custo un.: <b style={{ color: C.espresso, marginLeft: 3 }}>{e.custo_unitario != null ? fmtBRL(Number(e.custo_unitario)) : '—'}</b><AjudaCampo chave="os.item_custo" rota="/dashboard/os" /></span>
                          {!e.preco.trim() && (<span style={{ color: C.red }}>⚠ produto sem preço de venda no estoque — informe o valor</span>)}
                          <button type="button" onClick={() => ligarPecaEstoque(e.chave, null)} style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontSize: 11 }}>remover</button>
                          <AjudaCampo chave="oficina.os.peca_estoque" rota="/dashboard/os" />
                        </>
                      ) : (
                        <>
                          <button type="button" data-testid={`os-item-peca-${i}`} onClick={() => setPecaPickerChave(e.chave)} style={{ background: 'none', border: `1px dashed ${C.border}`, borderRadius: 6, padding: '3px 8px', color: C.espresso, cursor: 'pointer', fontSize: 11 }}>+ Buscar peça no estoque (preço de venda)</button>
                          <AjudaCampo chave="oficina.os.peca_estoque" rota="/dashboard/os" />
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" data-testid="os-item-add-peca" onClick={() => addItemOS('peca')}
                  style={{ fontSize: 12, fontWeight: 700, color: C.espresso, background: 'none', border: '1px dashed rgba(61,35,20,0.3)', borderRadius: 8, padding: '6px 12px', minHeight: 36, cursor: 'pointer' }}>+ Peça</button>
                <button type="button" data-testid="os-item-add-servico" onClick={() => addItemOS('servico')}
                  style={{ fontSize: 12, fontWeight: 700, color: C.espresso, background: 'none', border: '1px dashed rgba(61,35,20,0.3)', borderRadius: 8, padding: '6px 12px', minHeight: 36, cursor: 'pointer' }}>+ Serviço</button>
                <span style={{ flex: 1 }} />
                <button type="button" onClick={() => setEdItens(null)} disabled={salvandoItens}
                  style={{ fontSize: 12, fontWeight: 600, color: C.espressoL, background: 'none', border: 'none', padding: '6px 10px', minHeight: 36, cursor: 'pointer' }}>Cancelar</button>
                <button type="button" data-testid="os-itens-salvar" onClick={() => void salvarItensOS()} disabled={salvandoItens}
                  style={{ fontSize: 12, fontWeight: 700, color: C.white, background: C.green, border: 'none', borderRadius: 8, padding: '8px 14px', minHeight: 36, cursor: salvandoItens ? 'wait' : 'pointer' }}>
                  {salvandoItens ? 'Salvando…' : 'Salvar itens'}
                </button>
              </div>
              <div style={{ fontSize: 10.5, color: C.espressoL }}>Peça do estoque: use <b>+ Buscar peça no estoque</b> na linha para achar por nome, código ou descrição — o preço de venda vem junto. Ou digite o texto livre e deixe sem vínculo.</div>
            </div>
          )}
          {edItens === null && itensDiag.map((it, i) => {
            const qtd = it.quantidade != null && String(it.quantidade) !== '' ? Number(it.quantidade) : 1
            const val = it.subtotal ?? it.preco
            const ehPeca = it.tipo === 'peca' || it.tipo === 'peça'
            const pecaLivre = ehPeca && !it.produto_id && !!it.id       // digitada, sem vínculo de estoque
            const pecaLigada = ehPeca && !!it.produto_id
            // Desconto por ITEM (pedido Jordana): cheio riscado + líquido; botão só para quem lança valor e item precificado.
            const descItem = Number(it.desconto_valor) || 0
            const temDescItem = descItem > 0 && it.status_item !== 'recusado'
            const liqItem = it.valor_liquido != null ? Number(it.valor_liquido) : (val != null ? Number(val) : null)
            const podeDescItem = oficina.podePreco && !!it.id && it.status_item !== 'recusado' && val != null && os.status !== 'cancelada'
            return (
              <div key={it.id ?? i} style={{ borderTop: i ? '1px solid rgba(61,35,20,0.07)' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', fontSize: 12.5 }}>
                  <span>{it.tipo === 'servico' ? '🔧' : '📦'}</span>
                  <span style={{ flex: 1, minWidth: 0, color: C.espresso, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {it.descricao || (it.tipo === 'servico' ? 'Serviço' : 'Peça')}
                    {pecaLigada && <span style={{ fontSize: 9.5, fontWeight: 700, color: '#1B3608', background: '#E8F4DC', borderRadius: 6, padding: '1px 5px', marginLeft: 6 }}>estoque</span>}
                    {pecaLivre && <span style={{ fontSize: 9.5, fontWeight: 700, color: C.espressoL, background: 'rgba(61,35,20,0.06)', borderRadius: 6, padding: '1px 5px', marginLeft: 6 }}>texto livre</span>}
                  </span>
                  {/* A2 Path 2 · substituir peça digitada por peça do estoque. #257: também com a OS faturada
                      (liga só o produto + saída de estoque; preço/quantidade travados). Cancelada: não. */}
                  {pecaLivre && os.status !== 'cancelada' && (
                    <button type="button" data-testid={`os-item-substituir-${i}`}
                      onClick={() => { setSubstItem(substItem === it.id ? null : (it.id ?? null)); setSubstTermo(''); setSubstResult([]) }}
                      style={{ fontSize: 10.5, fontWeight: 700, color: C.gold, background: 'none', border: `1px solid ${C.gold}`, borderRadius: 6, padding: '2px 7px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                      🔍 estoque
                    </button>
                  )}
                  {podeDescItem && (
                    <button type="button" data-testid={`os-item-desconto-abrir-${i}`}
                      onClick={() => { if (!faturada) abrirDescItem(it) }}
                      disabled={faturada}
                      title={faturada ? 'OS faturada — desconto do item travado (alterar exige estorno).' : (temDescItem ? 'Editar/remover desconto do item' : 'Dar desconto neste item')}
                      style={{ fontSize: 10.5, fontWeight: 700, color: faturada ? C.espressoL : (temDescItem ? C.red : C.gold), background: 'none', border: `1px solid ${faturada ? C.border : (temDescItem ? C.red : C.gold)}`, borderRadius: 6, padding: '2px 7px', cursor: faturada ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap', opacity: faturada ? 0.6 : 1 }}>
                      {faturada ? '🔒' : '%'} desconto
                    </button>
                  )}
                  <span style={{ color: C.espressoL, whiteSpace: 'nowrap' }}>{qtd.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}×</span>
                  {it.status_item === 'recusado'
                    ? <span style={{ fontSize: 11, fontWeight: 700, color: C.espressoL }}>recusado</span>
                    : val != null
                      ? (temDescItem
                          ? <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, whiteSpace: 'nowrap' }} data-testid={`os-item-liquido-${i}`}>
                              <s style={{ fontSize: 11, fontWeight: 600, color: C.espressoL }}>{fmtBRL(Number(val))}</s>
                              <span style={{ fontSize: 10, fontWeight: 700, color: C.red }}>− {fmtBRL(descItem)}</span>
                              <strong style={{ fontWeight: 800, color: C.espresso }}>{fmtBRL(Number(liqItem))}</strong>
                            </span>
                          : <span style={{ fontWeight: 700, color: C.espresso, whiteSpace: 'nowrap' }}>{fmtBRL(Number(val))}</span>)
                      : <span style={{ fontSize: 10.5, fontWeight: 700, color: C.amber, background: C.amberBg, borderRadius: 6, padding: '2px 6px', whiteSpace: 'nowrap' }}>precificar</span>}
                </div>
                {/* #ajuste2 · peça: custo (interno) e venda, unitário. O total da linha é o valor acima. Custo NÃO vai
                    no link público/PDF do cliente nem na NF. Nulo → "—" (não 0,00). Só para quem pode lançar valor. */}
                {ehPeca && oficina.podePreco && (
                  <div data-testid={`os-item-custo-venda-${i}`} style={{ fontSize: 10.5, color: C.espressoL, paddingLeft: 26, marginTop: -2, paddingBottom: 3, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span>Custo un.: <b style={{ color: C.espresso }}>{it.custo_unitario != null ? fmtBRL(Number(it.custo_unitario)) : '—'}</b></span>
                    <span>Venda un.: <b style={{ color: C.espresso }}>{it.preco != null ? fmtBRL(Number(it.preco)) : '—'}</b></span>
                    <AjudaCampo chave="os.item_custo" rota="/dashboard/os" />
                  </div>
                )}
                {/* #5452 item 2 · Tipo de item (SPED) do produto, em letra menor sob o nome: distingue estoque
                    quente (00) de frio (99) para a baixa e o faturamento. Só para peça ligada ao estoque. */}
                {it.produto_id && rotuloTipoItemSped(spedPorProduto[it.produto_id]) && (
                  <div data-testid={`os-item-tipo-sped-${i}`} style={{ fontSize: 10.5, color: C.espressoL, paddingLeft: 26, marginTop: -3, paddingBottom: 3 }}>
                    {rotuloTipoItemSped(spedPorProduto[it.produto_id])} <AjudaCampo chave="oficina.os.item_tipo_sped" rota="/dashboard/os" />
                  </div>
                )}
                {/* SPEC3 · mecânico(s) por serviço — só quando a empresa liga "Comissão por serviço" e o item já existe */}
                {mecanicoPorServico && it.tipo === 'servico' && it.id && os.company_id && (
                  <OSItemMecanicosInline itemId={it.id} osId={os.id} companyId={os.company_id} />
                )}
                {descItemAberto === it.id && !faturada && (
                  <div data-testid={`os-item-desconto-editor-${i}`} style={{ padding: '2px 0 8px 26px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <div style={{ display: 'inline-flex', border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
                        <button type="button" onClick={() => setDescItemModo('valor')} style={{ padding: '6px 9px', border: 'none', fontSize: 11.5, cursor: 'pointer', fontWeight: 700, background: descItemModo === 'valor' ? C.gold : C.white, color: descItemModo === 'valor' ? C.white : C.espressoM }}>R$</button>
                        <button type="button" onClick={() => setDescItemModo('pct')} style={{ padding: '6px 9px', border: 'none', fontSize: 11.5, cursor: 'pointer', fontWeight: 700, background: descItemModo === 'pct' ? C.gold : C.white, color: descItemModo === 'pct' ? C.white : C.espressoM }}>%</button>
                      </div>
                      <input value={descItemInput} onChange={(e) => { setDescItemInput(e.target.value); setDescItemPrecisaAprovacao(false) }} inputMode="decimal" placeholder={descItemModo === 'pct' ? 'ex: 10' : 'ex: 10,00'} data-testid={`os-item-desconto-input-${i}`} style={{ ...inp, flex: 1, minWidth: 110 }} />
                      <AjudaCampo chave="os.item_desconto" rota="/dashboard/os" />
                      <button type="button" onClick={() => void aplicarDescontoItem(it, false)} disabled={descItemAplicando} data-testid={`os-item-desconto-aplicar-${i}`} style={{ ...btnSec, minHeight: 40, borderColor: C.gold, color: C.goldD }}>{descItemAplicando ? 'Aplicando…' : 'Aplicar'}</button>
                      {temDescItem && <button type="button" onClick={() => void aplicarDescontoItem(it, false, 0)} disabled={descItemAplicando} data-testid={`os-item-desconto-remover-${i}`} style={{ ...btnSec, minHeight: 40, color: C.red }}>Remover</button>}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input value={descItemMotivo} onChange={(e) => setDescItemMotivo(e.target.value)} placeholder="Motivo (opcional)" data-testid={`os-item-desconto-motivo-${i}`} style={{ ...inp, flex: 1, minWidth: 140 }} />
                      <AjudaCampo chave="os.item_desconto_motivo" rota="/dashboard/os" />
                    </div>
                    {descItemPrecisaAprovacao && (isMaster || isBpo) && (
                      <button type="button" onClick={() => void aplicarDescontoItem(it, true)} disabled={descItemAplicando} data-testid={`os-item-desconto-aprovar-${i}`} style={{ ...btnSec, minHeight: 38, borderColor: C.amber, color: C.goldD, background: C.amberBg }}>✓ Aplicar com aprovação (você tem alçada)</button>
                    )}
                    <span style={{ fontSize: 10, color: C.espressoL, fontStyle: 'italic' }}>Desconto só deste item · entrada em R$ ou % (sobre o valor cheio). Somado ao desconto da OS; acima do teto da empresa, exige aprovação de quem tem alçada.</span>
                  </div>
                )}
                {substItem === it.id && (
                  <div style={{ padding: '2px 0 8px 26px' }}>
                    <input value={substTermo} onChange={(e) => setSubstTermo(e.target.value)} placeholder="Buscar peça no estoque (nome/código)…" autoFocus
                      style={{ width: '100%', minHeight: 34, padding: '6px 8px', fontSize: 12, border: '1px solid rgba(61,35,20,0.2)', borderRadius: 6, boxSizing: 'border-box' }} />
                    {substResult.length > 0 && (
                      <div style={{ border: '1px solid rgba(61,35,20,0.12)', borderRadius: 6, marginTop: 4, maxHeight: 180, overflowY: 'auto', background: C.white }}>
                        {substResult.map((p) => (
                          <button key={p.id} type="button" disabled={substindo} onClick={() => void substituirPeca(it.id as string, p.id)}
                            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 9px', background: 'none', border: 'none', borderBottom: '1px solid rgba(61,35,20,0.06)', cursor: 'pointer', fontSize: 12 }}>
                            <span style={{ fontWeight: 600, color: C.espresso }}>{p.nome}</span>
                            <span style={{ color: C.espressoL, marginLeft: 6, fontSize: 11 }}>{p.codigo ? `${p.codigo} · ` : ''}estoque {p.estoque_atual ?? '—'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div style={{ fontSize: 10.5, color: C.espressoL, marginTop: 4 }} data-testid="os-substituir-ajuda">
                      {faturada
                        ? 'OS faturada: liga a peça ao produto e registra a saída dela do estoque agora · quantidade, preço, valor da OS e título não mudam.'
                        : 'Substitui só o vínculo de estoque · o preço não muda.'}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
          {itensDiag.some((it) => (it.subtotal ?? it.preco) == null && it.status_item !== 'recusado') && (
            <div style={{ fontSize: 11.5, color: C.amber, marginTop: 8 }}>
              ⚠️ Itens sem preço. Precifique no diagnóstico da OS para o total e o impresso saírem com valores.
            </div>
          )}
          {(() => {
            const total = itensDiag.filter((it) => it.status_item !== 'recusado').reduce((a, it) => a + Number(it.valor_liquido ?? it.subtotal ?? it.preco ?? 0), 0)
            return total > 0 ? (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(61,35,20,0.12)', fontSize: 13, fontWeight: 800, color: C.espresso }}>
                Total: {fmtBRL(total)}
              </div>
            ) : null
          })()}
        </div>
      )}

      {/* #135 item 6 · fotos da OS: várias de uma vez, com progresso, miniaturas, legenda opcional e exclusão */}
      <div style={{ marginTop: 4, padding: '12px 0 0', borderTop: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: C.espressoM, textTransform: 'uppercase', letterSpacing: 1 }}>Fotos</div>
        <FotosOS companyId={os.company_id} osId={os.id} etapa="servico" chaveEnviar="oficina.os.fotos_enviar" chaveLegenda="oficina.os.foto_legenda" rotaAjuda="/dashboard/os" />
      </div>

      {/* #108 · Desconto na OS (ponto único, antes de faturar) + consulta valor real × cobrado */}
      {os.total != null && (() => {
        const desc = Number(os.desconto_valor) || 0
        const aCobrar = Number(os.total) || 0
        const bruto = aCobrar + desc
        return (
          <div data-testid="os-desconto" style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 12, background: C.white, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.espressoM, textTransform: 'uppercase', letterSpacing: 1 }}>Desconto</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: C.espresso }}><span>Valor bruto</span><strong>{fmtBRL(bruto)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: desc > 0 ? C.red : C.espressoL }}>
              <span>Desconto{desc > 0 && os.desconto_percentual != null ? ` (${Number(os.desconto_percentual).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%)` : ''}</span>
              <strong>− {fmtBRL(desc)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 800, color: C.espresso, borderTop: `1px solid ${C.border}`, paddingTop: 6 }}>
              <span>A cobrar</span><strong style={{ color: C.gold }} data-testid="os-desconto-acobrar">{fmtBRL(aCobrar)}</strong>
            </div>
            {faturada ? (
              desc > 0 ? <span style={{ fontSize: 10.5, color: C.espressoL, fontStyle: 'italic' }}>🔒 OS faturada — desconto travado (alterar exige estorno){os.desconto_concedido_em ? ` · concedido em ${fmtQuando(os.desconto_concedido_em)}` : ''}.</span> : null
            ) : (
              <>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
                    <button type="button" onClick={() => setDescModo('valor')} style={{ padding: '8px 10px', border: 'none', fontSize: 12, cursor: 'pointer', fontWeight: 700, background: descModo === 'valor' ? C.gold : C.white, color: descModo === 'valor' ? C.white : C.espressoM }}>R$</button>
                    <button type="button" onClick={() => setDescModo('pct')} style={{ padding: '8px 10px', border: 'none', fontSize: 12, cursor: 'pointer', fontWeight: 700, background: descModo === 'pct' ? C.gold : C.white, color: descModo === 'pct' ? C.white : C.espressoM }}>%</button>
                  </div>
                  <input value={descInput} onChange={(e) => { setDescInput(e.target.value); setDescPrecisaAprovacao(false) }} inputMode="decimal" placeholder={descModo === 'pct' ? 'ex: 5' : 'ex: 50,00'} data-testid="os-desconto-input" style={{ ...inp, flex: 1, minWidth: 120 }} />
                  <button type="button" onClick={() => void aplicarDesconto(false)} disabled={aplicandoDesc} data-testid="os-desconto-aplicar" style={{ ...btnSec, minHeight: 44, borderColor: C.gold, color: C.goldD }}>{aplicandoDesc ? 'Aplicando…' : 'Aplicar desconto'}</button>
                  {desc > 0 && <button type="button" onClick={() => void aplicarDesconto(false, 0)} disabled={aplicandoDesc} style={{ ...btnSec, minHeight: 44, color: C.red }}>Remover</button>}
                </div>
                {descPrecisaAprovacao && (isMaster || isBpo) && (
                  <button type="button" onClick={() => void aplicarDesconto(true)} disabled={aplicandoDesc} data-testid="os-desconto-aprovar" style={{ ...btnSec, minHeight: 40, borderColor: C.amber, color: C.goldD, background: C.amberBg }}>✓ Aplicar com aprovação (você tem alçada)</button>
                )}
                <span style={{ fontSize: 10.5, color: C.espressoL, fontStyle: 'italic' }}>Entrada em R$ ou %; grava sempre em valor. Até o teto da empresa quem fatura concede; acima, exige aprovação de quem tem alçada.</span>
              </>
            )}
          </div>
        )
      })()}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
        {podeExcluir && (
          <button
            type="button"
            onClick={() => { setErroExcluir(null); setExcluirAberto(true) }}
            data-testid="os-excluir"
            style={{ ...btnSec, minHeight: 44, padding: '10px 14px', fontSize: 12, fontWeight: 700, color: C.red, borderColor: C.redBg, background: C.redBg }}
          >
            {(os.titulos_gerados || os.lancamento_id) ? '🚫 Cancelar OS' : '🗑️ Excluir OS'}
          </button>
        )}
        <span style={{ fontSize: 10, color: C.espressoL, marginRight: 'auto' }}>
          {os.data_abertura && <>Aberta em {fmtData(os.data_abertura)}</>}
          {os.data_execucao && <> · em execução desde {fmtData(os.data_execucao)}</>}
          {os.data_conclusao && <> · concluída {fmtData(os.data_conclusao)}</>}
        </span>
        <button
          type="button"
          onClick={() => void carregar()}
          style={btnSec}
        >
          Recarregar
        </button>
        {/* FEAT-OS-ONDA4-O44-IMPRESSAO-v1 */}
        <button
          type="button"
          onClick={() => window.open(`/dashboard/commerce/otc/imprimir/${os.id}`, '_blank', 'noopener,noreferrer')}
          data-testid="os-imprimir"
          title={entregue ? 'Reimprimir a OS (documento atualizado) para reenviar ao cliente/comprador' : undefined}
          style={btnSec}
        >
          🖨️ {entregue ? 'Reimprimir OS' : 'Imprimir OS'}
        </button>
        {/* #9726 item 3 · "Baixar estoque": só em empresa no modo 'baixar_estoque' e OS avulsa (não-pedido).
            OS via pedido baixa pelas parcelas do pedido (fn_faturar), não por este botão. */}
        {modoBaixaEstoque === 'baixar_estoque' && !os.pedido_id && os.status !== 'cancelada' && (
          os.estoque_baixado ? (
            <span
              title={`Estoque já baixado${os.estoque_baixado_em ? ' em ' + new Date(os.estoque_baixado_em).toLocaleString('pt-BR') : ''}${baixadoPorNome ? ' por ' + baixadoPorNome : ''}. Faturar a OS não baixa de novo.`}
              style={{ fontSize: 12, fontWeight: 700, color: C.green, background: C.greenBg, borderRadius: 8, padding: '10px 14px', minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <Package size={14} /> Estoque baixado
              {os.estoque_baixado_em ? ` · ${fmtData(String(os.estoque_baixado_em).slice(0, 10))}` : ''}
              {baixadoPorNome ? ` · ${baixadoPorNome}` : ''}
              <AjudaCampo chave="oficina.os.baixar_estoque" rota="/dashboard/os" />
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                onClick={() => void baixarEstoque()}
                disabled={baixandoEstoque}
                data-testid="os-baixar-estoque"
                title="Dá saída, do estoque, de todas as peças desta OS (quente e frio), pela mesma baixa do faturamento. Não baixa duas vezes."
                style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', gap: 4, opacity: baixandoEstoque ? 0.6 : 1 }}
              >
                <Package size={14} /> {baixandoEstoque ? 'Baixando…' : 'Baixar estoque'}
              </button>
              <AjudaCampo chave="oficina.os.baixar_estoque" rota="/dashboard/os" />
            </span>
          )
        )}
        {/* FINANCEIRO da OS: faturada → estado (GE); senão, Gerar Financeiro OU marcar "por fora". */}
        {faturada ? (
          // §2.5 · mostra o estado e LEVA à GE (alterar o título é ação da GE, não da OS — fronteira [→GE])
          <a href={os.numero ? `/dashboard/financeiro/receber?busca=${encodeURIComponent(os.numero)}` : '/dashboard/financeiro/receber'} data-testid="os-faturada" title="Ver ou alterar o título financeiro na Gestão Empresarial (Contas a Receber)"
            style={{ fontSize: 12, fontWeight: 700, color: C.green, background: C.greenBg, borderRadius: 8, padding: '10px 14px', minHeight: 44, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
            ✓ Faturada · ver na GE →
          </a>
        ) : podeFaturar ? (
          !os.pedido_id ? (
            // OS avulsa (oficina): "Gerar Financeiro" (lançamento completo) OU "Financeiro por fora da OS"
            // (adiantamento/recebimento avulso — tira do pendente e baixa estoque, sem criar título — pedido Jordana).
            <>
              <OSFinForaDaOS osId={os.id} companyId={os.company_id} onChange={setFinForaMarcado} />
              {!finForaMarcado && (
                <button
                  type="button"
                  onClick={() => setReceitaAberta(true)}
                  data-testid="os-faturar"
                  title="Abre o lançamento de receita (forma de pagamento, parcelas) já preenchido com o cliente e o valor da OS. Não emite NF."
                  style={{ ...btnPri, background: C.gold, color: '#3D2314' }}
                >
                  💰 Gerar Financeiro
                </button>
              )}
            </>
          ) : (
            // OS via pedido: o financeiro vem das parcelas do pedido (fn_os_faturar → fn_faturar)
            <button
              type="button"
              onClick={() => void faturar()}
              disabled={faturando}
              data-testid="os-faturar"
              title="Gera o título em Contas a Receber (GE) pelas parcelas do pedido. Não emite NF."
              style={{ ...btnPri, background: C.gold, color: '#3D2314', opacity: faturando ? 0.6 : 1 }}
            >
              {faturando ? 'Gravando…' : '💰 Gravar Financeiro'}
            </button>
          )
        ) : null}

        {/* NOTA FISCAL da OS — pedido Jordana: a emissão é liberada em OS pronta/entregue, SEM exigir financeiro
            gerado (as validações de cliente/itens/parâmetros fiscais seguem em fn_os_nf*e_preparar). OS via pedido
            emite pelo fluxo do pedido (DrawerPedido), não aqui. */}
        {!os.pedido_id && (faturada || podeFaturar) && (
          <>
            <OSNotasFiscaisSelo osId={os.id} companyId={os.company_id} />
            <OSNFForaDaOS osId={os.id} companyId={os.company_id} />
            <EmitirNFSeOSButton
              osId={os.id}
              companyId={os.company_id}
              buttonStyle={btnSec}
              onEmitida={() => onFlash?.('NFS-e enviada — o status atualiza sozinho em Notas Fiscais.')}
            />
            {/* #20 Fase 3 · NF-e de peça (produto). Só peça de catálogo com NCM entra; texto livre fica de fora. */}
            <EmitirNFeOSButton
              osId={os.id}
              companyId={os.company_id}
              buttonStyle={btnSec}
              onEmitida={() => onFlash?.('NF-e enviada — o status atualiza sozinho em Notas Fiscais.')}
            />
          </>
        )}
        <button
          type="button"
          onClick={salvar}
          disabled={salvando || bloqueadoEntrega}
          data-testid="os-salvar"
          title={bloqueadoEntrega ? tipEntrega : undefined}
          style={{ ...btnPri, opacity: (salvando || bloqueadoEntrega) ? 0.5 : 1, cursor: bloqueadoEntrega ? 'not-allowed' : 'pointer' }}
        >
          {salvando ? 'Salvando…' : 'Salvar OS'}
        </button>
      </div>

      {excluirAberto && (
        <ConfirmarExclusaoOS
          numero={os.numero}
          faturada={Boolean(os.titulos_gerados) || os.lancamento_id != null}
          busy={excluindo}
          erro={erroExcluir}
          onConfirm={(motivo) => void excluir(motivo)}
          onClose={() => { if (!excluindo) { setExcluirAberto(false); setErroExcluir(null) } }}
        />
      )}

      {/* #20 §2.4 · "Gerar financeiro": form de receita completo, pré-preenchido com cliente e valor da OS.
          Ao salvar, o receber é vinculado à OS (fn_os_vincular_financeiro) e a ficha recarrega. */}
      {os && (
        <NovaReceitaModal
          companyId={os.company_id}
          aberto={receitaAberta}
          onFechar={() => setReceitaAberta(false)}
          onSucesso={(receberId) => void vincularFinanceiro(receberId)}
          initial={{
            clienteId: os.cliente_id ?? undefined,
            clienteNome: os.cliente_nome ?? undefined,
            valor: os.total != null ? String(os.total) : undefined,
            descricao: `${os.numero} — ${os.defeito_relatado?.trim() || 'serviço'}`,
          }}
        />
      )}
    </div>
  )
}
