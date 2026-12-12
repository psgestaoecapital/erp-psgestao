'use client'
// OFICINA · DIAGNÓSTICO TÉCNICO (laudo do mecânico). Mobile-first (o mecânico usa celular).
// Escolhe a OS do pátio → registra causa provável + itens (serviços do tempário + peças) + severidade.
// 🚫 SEM preço, SEM financeiro, SEM mudar status — só o laudo técnico (RD: financeiro é da GE).
// #135 · exceção: empresa em "atendimento centralizado" (sem tablet no box) — quem pode lançar valor já informa o
// preço unitário aqui, e a Aprovação do Cliente só registra a decisão.
import React, { useEffect, useState, useCallback, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { Stethoscope, ChevronLeft, Plus, Trash2, Search, Wrench, Package, Check, X, MessageCircle, Copy, ExternalLink, Pencil } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { PlacaInline } from '../_components/PlacaInline'
import SolicitarPecaModal from '@/components/oficina/SolicitarPecaModal'
import AnotarModal from '@/components/oficina/AnotarModal'
import FotosMultiplas, { type FotoSubida } from '@/components/oficina/FotosMultiplas'   // #135 item 6 · fotos em lote
import AnotacaoOverlay from '@/components/oficina/AnotacaoOverlay'
import { temAnotacao } from '@/components/oficina/anotacao'
import { useOficinaRamo } from '@/lib/oficina/ramo'
import { filtrarOS } from '@/lib/oficina/buscaOS'
import { parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { useOficinaModelo } from '@/lib/oficina/modelo'
import { decimalBanco } from '@/lib/decimalBanco'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'

const BUCKET = 'oficina-recepcao'   // RD-26 · mesmo bucket/mecanismo da recepção (#831)
type FotoDiag = { id: string; foto_path: string; descricao: string | null; criado_por_nome: string | null; diagnostico_item_id?: string | null; anotacao?: unknown; _url?: string | null }

const ESP = 'var(--ps-estrutura)'; const BG = 'var(--ps-fundo)'; const GOLD = 'var(--ps-destaque)'; const LINE = 'var(--ps-borda)'; const ESP60 = 'var(--ps-texto-suave)'
// RD-106: cores pelos tokens do kit. OK/RED/AMBER escurecidos (color-mix com o texto) p/ leitura AA; WHATS = verde do kit.
const OK = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-texto))'; const RED = 'color-mix(in srgb, var(--ps-vermelho) 55%, var(--ps-texto))'; const AMBER = 'color-mix(in srgb, var(--ps-destaque) 65%, var(--ps-texto))'; const WHATS = 'color-mix(in srgb, var(--ps-verde) 70%, var(--ps-texto))'   // DVI · enviar orçamento pelo WhatsApp
const SEVERIDADES = [
  { v: 'critico', l: 'Crítico', c: RED },
  { v: 'recomendado', l: 'Recomendado', c: AMBER },
  { v: 'futuro', l: 'Futuro', c: ESP60 },
]

type ItemLaudo = {
  id?: string | null    // RD-55 · id do item p/ UPSERT (preserva preco/aprovado no salvar)
  tipo: 'servico' | 'peca'; servico_id?: string | null; produto_id?: string | null; descricao: string
  quantidade?: string; tempo_estimado_h?: string; severidade: string; observacao?: string
  _estoque?: number | null; _codigo?: string | null    // só p/ exibição (peça do catálogo)
  // RD-41 · orçamento operacional (vem da RPC pós-aprovação; SEMPRE presente no dado)
  preco?: number | null; subtotal?: number | null; status_item?: string; aprovado?: boolean | null
  _preco?: string   // #135 · preço unitário digitado (só no atendimento centralizado)
}
type Resumo = { total_aprovado: number; total_geral: number; qtd_aprovados: number; qtd_pendentes: number; qtd_recusados: number }
const brl = (v: number | null | undefined) => v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// #40: quantidade digitada -> numero (aceita virgula). Vazio/invalido = 0.
const parseQtd = (q?: string | null) => { const n = parseNumBR(q ?? '1'); return n != null && n > 0 ? n : 0 } // aceita vírgula e milhar BR (#5660)
// #40: subtotal AO VIVO da linha = qtd x preco unitario. O subtotal/preco do servidor so
// atualiza no salvar; sem isto, mudar a qtd (ex.: 8 litros) mostrava o valor UNITARIO (it.preco).
const subCalc = (it: { preco?: number | null; quantidade?: string | null }): number | null =>
  it.preco != null ? parseQtd(it.quantidade) * it.preco : null
type OSLinha = { id: string; numero: string; cliente_nome: string | null; placa: string | null; marca: string | null; modelo: string | null; status: string; defeito_relatado: string | null; tem_laudo?: boolean }
type Tempario = { id: string; codigo: string | null; nome: string; tempo_padrao_h: number | null }
type Peca = { id: string; codigo: string | null; nome: string; marca: string | null; unidade: string | null; preco_venda: number | null; estoque_atual: number | null; status_estoque: string | null }

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => {
      if (typeof window === 'undefined') return null
      const v = localStorage.getItem('ps_empresa_sel')
      if (!v || v === 'consolidado' || v.startsWith('group_')) return null
      return v
    }
    setId(read())
    const t = setInterval(() => { const v = read(); setId((p) => (p === v ? p : v)) }, 800)
    return () => clearInterval(t)
  }, [])
  return id
}

export default function DiagnosticoPage() {
  const companyId = useCompanyId()
  const { config: ramo } = useOficinaRamo(companyId)   // RD-41 · texto coerente por ramo
  const { podePreco } = useOficinaModelo(companyId)     // #135 · atendimento centralizado: preço já no Diagnóstico
  const router = useRouter()
  const [lista, setLista] = useState<OSLinha[]>([])
  const [buscaOS, setBuscaOS] = useState('') // #2861 · busca igual à da tela de OS
  const [osSel, setOsSel] = useState<OSLinha | null>(null)
  const [diagnostico, setDiagnostico] = useState('')
  const [km, setKm] = useState('')
  const [itens, setItens] = useState<ItemLaudo[]>([])
  const [resumo, setResumo] = useState<Resumo | null>(null)   // RD-41 · total aprovado/geral da OS
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  // 3.2 · a tela escolhe SERVIÇO ou PEÇA (uma busca por vez — menos ruído p/ o mecânico)
  const [modoItem, setModoItem] = useState<'servico' | 'peca'>('servico')
  // busca no tempário
  const [buscaServ, setBuscaServ] = useState('')
  const [sugestoes, setSugestoes] = useState<Tempario[]>([])
  const [criandoServ, setCriandoServ] = useState(false)   // 3.2 · "cadastrar serviço na hora"
  // busca de peça no catálogo/estoque
  const [buscaPeca, setBuscaPeca] = useState('')
  const [sugestoesPeca, setSugestoesPeca] = useState<Peca[]>([])
  // RD-26 · gerar cotação de compra a partir do diagnóstico (ponte p/ Compras/GE)
  const [cotarAberto, setCotarAberto] = useState(false)
  const [cotarSel, setCotarSel] = useState<Set<string>>(new Set())
  const [gerandoCot, setGerandoCot] = useState(false)
  // Item 2 · após gerar a cotação, convidar fornecedores (dispatch [→GE]). 2ª fase do mesmo modal.
  const [cotacaoCriada, setCotacaoCriada] = useState<{ id: string; numero: string } | null>(null)
  const [fornecedores, setFornecedores] = useState<{ id: string; nome: string; local: string | null }[]>([])
  const [convidarSel, setConvidarSel] = useState<Set<string>>(new Set())
  const [buscaFornec, setBuscaFornec] = useState('')
  const [convidando, setConvidando] = useState(false)
  const [solicitarAberto, setSolicitarAberto] = useState(false)  // R5 · modal solicitar peça ao dono
  // RD-41 · fotos do diagnóstico (reusa erp_os_registro_foto, etapa='diagnostico')
  const [fotosDiag, setFotosDiag] = useState<FotoDiag[]>([])
  const [legDiag, setLegDiag] = useState<Record<string, string>>({})   // #135 item 6 · legenda editável na miniatura
  // DVI (Onda 2): a foto pendente pode estar ligada a um ITEM do diagnóstico (a foto do item converte +19%)
  const [fotoZoom, setFotoZoom] = useState<{ url: string; anotacao?: unknown } | null>(null)   // lightbox (com anotação por cima)
  const [anotarFoto, setAnotarFoto] = useState<FotoDiag | null>(null)   // DVI (Onda 2) · editor de anotação da foto
  const [fotoExcluir, setFotoExcluir] = useState<FotoDiag | null>(null)   // RD-106 · confirmação de exclusão em modal do produto (sem window.confirm)
  const [excluindoFoto, setExcluindoFoto] = useState(false)
  // DVI (Onda 2) · enviar orçamento ao cliente por link público (WhatsApp, RD-42 · custo zero)
  const [enviandoLink, setEnviandoLink] = useState(false)
  const [linkPub, setLinkPub] = useState<string | null>(null)

  const carregarFotos = useCallback(async (osId: string) => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_oficina_registro_listar', { p_company_id: companyId, p_os_id: osId, p_etapa: 'diagnostico' })
    const regs = (data as FotoDiag[]) ?? []
    const comUrl = await Promise.all(regs.map(async (r) => {
      const { data: s } = await supabase.storage.from(BUCKET).createSignedUrl(r.foto_path, 3600)
      return { ...r, _url: s?.signedUrl ?? null }
    }))
    setFotosDiag(comUrl)
    setLegDiag(Object.fromEntries(comUrl.map((r) => [r.id, r.descricao ?? ''])))
  }, [companyId])

  const carregarLista = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_oficina_os_fila', { p_company_id: companyId, p_etapa: 'diagnostico' })
    setLista((data as OSLinha[]) ?? [])
  }, [companyId])
  const setPlacaLocal = (osId: string, placa: string) => setLista((p) => p.map((o) => (o.id === osId ? { ...o, placa } : o)))

  useEffect(() => { void carregarLista() }, [carregarLista])

  const abrirOS = async (os: OSLinha) => {
    if (!companyId) return
    setOsSel(os); setFotosDiag([]); setLinkPub(null); void carregarFotos(os.id)
    const { data } = await supabase.rpc('fn_oficina_diagnostico_obter', { p_company_id: companyId, p_os_id: os.id })
    const d = data as { os?: { diagnostico?: string; km?: number }; itens?: (ItemLaudo & { preco?: number; subtotal?: number; status_item?: string })[]; resumo?: Resumo } | null
    setDiagnostico(d?.os?.diagnostico ?? '')
    setKm(d?.os?.km ? String(d.os.km) : '')
    setResumo(d?.resumo ?? null)
    setItens((d?.itens ?? []).map((i) => ({
      id: i.id ?? null,
      tipo: i.tipo === 'peca' ? 'peca' : 'servico', servico_id: i.servico_id ?? null, produto_id: i.produto_id ?? null,
      descricao: i.descricao ?? '', quantidade: i.quantidade != null ? String(i.quantidade) : '1',
      tempo_estimado_h: i.tempo_estimado_h != null ? String(i.tempo_estimado_h) : '',
      severidade: i.severidade ?? 'recomendado', observacao: i.observacao ?? '',
      preco: i.preco ?? null, subtotal: i.subtotal ?? null, status_item: i.status_item, aprovado: i.aprovado ?? null,
      _preco: i.preco != null ? String(i.preco).replace('.', ',') : '',
    })))
  }

  // busca no tempário (debounce simples)
  useEffect(() => {
    if (!companyId || buscaServ.trim().length < 2) { setSugestoes([]); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('erp_oficina_servicos')
        .select('id, codigo, nome, tempo_padrao_h')
        .eq('company_id', companyId).eq('ativo', true).eq('excluida', false)
        .ilike('nome', `%${buscaServ.trim()}%`).order('nome').limit(8)
      setSugestoes((data as Tempario[]) ?? [])
    }, 300)
    return () => clearTimeout(t)
  }, [buscaServ, companyId])

  const addServicoTempario = (s: Tempario) => {
    setItens((p) => [...p, { tipo: 'servico', servico_id: s.id, descricao: s.nome, quantidade: '1', tempo_estimado_h: s.tempo_padrao_h != null ? String(s.tempo_padrao_h) : '', severidade: 'recomendado' }])
    setBuscaServ(''); setSugestoes([])
  }

  // 3.2 · normaliza p/ comparar nome (mesma regra do dedup no banco: sem acento, minúsculo, espaço simples)
  const normNome = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

  // 3.2 · "cadastrar serviço na hora": só quando não está no catálogo. A RPC deduplica por nome
  // NORMALIZADO no banco — se já existe parecido, devolve o existente (ja_existia) e a gente usa esse
  // (o catálogo não nasce sujo). Não migra histórico (RD-30/RD-61) — o catálogo cresce do uso novo.
  const cadastrarServicoNaHora = async () => {
    const nome = buscaServ.trim()
    if (!companyId || nome.length < 2 || criandoServ) return
    setCriandoServ(true)
    const { data, error } = await supabase.rpc('fn_oficina_servico_criar', { p_company_id: companyId, p_nome: nome })
    setCriandoServ(false)
    const r = data as { ok?: boolean; erro?: string; ja_existia?: boolean; id?: string; nome?: string; tempo_padrao_h?: number | null } | null
    if (error || !r?.ok || !r.id) { setMsg('❌ ' + erroAmigavel(error, codigoAmigavel(r?.erro, 'Não deu para cadastrar o serviço.'))); return }
    addServicoTempario({ id: r.id, codigo: null, nome: r.nome ?? nome, tempo_padrao_h: r.tempo_padrao_h ?? null })
    setMsg(r.ja_existia
      ? `Já existia parecido no catálogo: “${r.nome}” — usei esse (não dupliquei).`
      : `➕ “${r.nome}” cadastrado no catálogo de serviços.`)
  }

  // busca de peça no catálogo/estoque (debounce)
  useEffect(() => {
    if (!companyId || buscaPeca.trim().length < 2) { setSugestoesPeca([]); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('fn_oficina_pecas_buscar', { p_company_id: companyId, p_termo: buscaPeca.trim() })
      setSugestoesPeca((data as Peca[]) ?? [])
    }, 300)
    return () => clearTimeout(t)
  }, [buscaPeca, companyId])

  const addPecaCatalogo = (p: Peca) => {
    setItens((prev) => [...prev, { tipo: 'peca', produto_id: p.id, descricao: p.nome, quantidade: '1', severidade: 'recomendado', _estoque: p.estoque_atual, _codigo: p.codigo,
      _preco: p.preco_venda != null ? String(p.preco_venda).replace('.', ',') : '' }])   // #135 · sugere o preço de venda do catálogo
    setBuscaPeca(''); setSugestoesPeca([])
  }
  const addLinha = (tipo: 'servico' | 'peca') => setItens((p) => [...p, { tipo, descricao: '', quantidade: '1', tempo_estimado_h: '', severidade: 'recomendado' }])
  const setItem = (i: number, patch: Partial<ItemLaudo>) => setItens((p) => p.map((it, idx) => (idx === i ? { ...it, ...patch } : it)))
  const delItem = (i: number) => setItens((p) => p.filter((_, idx) => idx !== i))

  // #135 item 6 · cada foto escolhida (uma ou várias) já é ligada à OS (etapa='diagnostico') — aparece na impressão (#843).
  // Vinda de "Foto do item", liga ao item do laudo (DVI). A legenda é opcional e se edita na miniatura.
  const ligarFotoDiag = (itemId: string | null) => async (foto: FotoSubida) => {
    if (!companyId || !osSel) throw new Error('OS não selecionada')
    const { data, error } = await supabase.rpc('fn_oficina_registro_salvar', {
      p_company_id: companyId, p_os_id: osSel.id, p_foto_path: foto.path, p_descricao: 'Foto do diagnóstico', p_etapa: 'diagnostico',
      p_diagnostico_item_id: itemId,   // DVI: liga a foto ao item quando veio de um item
    })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) throw new Error(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao salvar a foto.')))
    return foto
  }
  const fimFotosDiag = (_ok: unknown[], _falhas: unknown[], m: string) => { setMsg(m); if (osSel) void carregarFotos(osSel.id) }
  const salvarLegendaDiag = async (f: FotoDiag) => {
    const nova = (legDiag[f.id] ?? '').trim()
    if (nova === (f.descricao ?? '').trim()) return
    const { data, error } = await supabase.rpc('fn_oficina_registro_legenda', { p_id: f.id, p_descricao: nova || null })
    const r = data as { ok?: boolean; erro?: string; descricao?: string } | null
    if (error || !r?.ok) { setMsg('Legenda não salva: ' + erroAmigavel(error, codigoAmigavel(r?.erro, 'falha ao salvar a legenda.'))); return }
    setFotosDiag((p) => p.map((x) => (x.id === f.id ? { ...x, descricao: r.descricao ?? nova } : x)))
    setLegDiag((p) => ({ ...p, [f.id]: r.descricao ?? nova }))
  }
  // exclui a foto (pedido Gean) — RPC com guard de company; a foto some do histórico/impressão, então confirma.
  // A RPC apaga a linha e devolve foto_path; o arquivo do storage é removido no mesmo bucket do upload.
  const excluirFoto = async () => {
    const f = fotoExcluir
    if (!companyId || !osSel || !f) return
    setExcluindoFoto(true)
    const { data, error } = await supabase.rpc('fn_os_foto_excluir', { p_id: f.id })
    const r = data as { sucesso?: boolean; erro?: string; foto_path?: string } | null
    if (error || !r?.sucesso) {
      const m = r?.erro === 'sem_acesso' ? 'Sem permissão para excluir esta foto.'
        : r?.erro === 'foto_inexistente' ? 'Foto já removida.'
        : erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao excluir a foto.'))
      setMsg('❌ ' + m); setExcluindoFoto(false); setFotoExcluir(null); return
    }
    setFotosDiag((prev) => prev.filter((x) => x.id !== f.id)) // some da tela na hora
    if (r.foto_path) { await supabase.storage.from(BUCKET).remove([r.foto_path]) } // remove o arquivo (a RPC só apaga a linha)
    setExcluindoFoto(false); setFotoExcluir(null)
    setMsg('🗑 Foto excluída')
  }

  // DVI (Onda 2) · gera (ou reusa) o link público da OS e abre o WhatsApp com a mensagem pronta.
  // wa.me sem número → o mecânico escolhe a conversa do cliente. Custo zero (RD-42). O link é a foto
  // virando dinheiro: o cliente vê o diagnóstico com fotos e aprova item a item; a aprovação volta pra cá.
  const enviarOrcamento = async () => {
    if (!companyId || !osSel || enviandoLink) return
    setEnviandoLink(true)
    const { data, error } = await supabase.rpc('fn_os_link_publico_gerar', { p_company_id: companyId, p_os_id: osSel.id })
    setEnviandoLink(false)
    const r = data as { ok?: boolean; erro?: string; token?: string; reusado?: boolean } | null
    if (error || !r?.ok || !r.token) { setMsg('❌ ' + erroAmigavel(error, codigoAmigavel(r?.erro, 'Não deu para gerar o link do cliente.'))); return }
    const url = `${window.location.origin}/os/${r.token}`
    setLinkPub(url)
    const veic = [osSel.placa, [osSel.marca, osSel.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
    const ola = osSel.cliente_nome ? `Olá, ${osSel.cliente_nome.split(' ')[0]}!` : 'Olá!'
    const texto = `${ola} Terminamos a inspeção do seu ${veic || 'veículo'}.\n\nDá uma olhada no diagnóstico com fotos e aprove o que quiser por aqui:\n${url}\n\nQualquer dúvida é só chamar. 🔧`
    if (typeof window !== 'undefined') window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener,noreferrer')
    setMsg(r.reusado ? 'Link do orçamento reaberto (mesma página do cliente).' : 'Link do orçamento gerado — escolha a conversa do cliente.')
  }
  const copiarLink = async () => {
    if (!linkPub) return
    try { await navigator.clipboard.writeText(linkPub); setMsg('Link copiado.') }
    catch { setMsg('Copie o link exibido abaixo.') }
  }

  const salvar = async () => {
    if (!companyId || !osSel) return
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_oficina_diagnostico_salvar', {
      p_company_id: companyId, p_os_id: osSel.id,
      p_dados: { diagnostico, km, itens: itens.filter((i) => i.descricao.trim().length > 0).map((i) => ({
        id: i.id ?? null,    // RD-55 · item existente atualiza SÓ o laudo (preco/aprovado intocados); sem id = novo
        tipo: i.tipo, servico_id: i.servico_id ?? null, produto_id: i.produto_id ?? null,
        // #102: "1,5" (vírgula, como o brasileiro digita) quebrava o ::numeric do banco e a tela parecia só aceitar inteiro.
        descricao: i.descricao, quantidade: decimalBanco(i.quantidade), tempo_estimado_h: decimalBanco(i.tempo_estimado_h),
        severidade: i.severidade, observacao: i.observacao ?? null,
        // #135 · só no atendimento centralizado; o banco ignora para quem não pode e não mexe em item já aprovado
        ...(podePreco ? { preco: decimalBanco(i._preco) } : {}),
      })) },
    })
    setSalvando(false)
    const j = data as { ok?: boolean; erro?: string; itens?: number; nao_removidos?: number } | null
    if (error || j?.ok === false) { setMsg('❌ ' + erroAmigavel(error, codigoAmigavel(j?.erro, 'Não foi possível salvar o diagnóstico.'))); return }
    const bloq = j?.nao_removidos ?? 0
    setMsg(bloq > 0
      ? `✅ Laudo salvo — ${j?.itens ?? 0} item(ns). ⚠️ ${bloq} item(ns) não removido(s): já estão em cotação/apontamento.`
      : `✅ Laudo salvo — ${j?.itens ?? 0} item(ns). Próximo: aprovação do cliente.`)
    await carregarLista()
    setTimeout(() => setOsSel(null), 1400)
  }

  // ── RD-26 · Gerar cotação de compra a partir do diagnóstico (ponte p/ Compras/GE [→GE]) ──
  // Só PEÇAS salvas (com id). Pré-marca o que precisa comprar: item livre (sem produto_id) ou catálogo sem saldo.
  // Serviço/mão de obra nunca entra. A cotação cai na tela de comparação de fornecedores que já existe.
  const pecasCotaveis = () => itens.filter((i) => i.tipo === 'peca' && !!i.id && i.descricao.trim().length > 0)
  const abrirCotar = () => {
    const pecas = pecasCotaveis()
    if (pecas.length === 0) { setMsg('Salve o laudo e adicione peças antes de gerar a cotação.'); return }
    const pre = new Set(pecas.filter((p) => !p.produto_id || (p._estoque ?? 0) <= 0).map((p) => p.id as string))
    setCotarSel(pre); setCotarAberto(true)
  }
  const gerarCotacao = async () => {
    if (!osSel) return
    const ids = Array.from(cotarSel)
    if (ids.length === 0) { setMsg('Marque ao menos uma peça para cotar.'); return }
    setGerandoCot(true)
    const { data, error } = await supabase.rpc('fn_os_diagnostico_gerar_cotacao', { p_os_id: osSel.id, p_itens_ids: ids })
    setGerandoCot(false)
    const j = data as { sucesso?: boolean; erro?: string; msg?: string; cotacao_id?: string; numero?: string; itens?: number } | null
    if (error || j?.sucesso === false || !j?.cotacao_id) { setMsg('❌ ' + erroAmigavel(error, codigoAmigavel(j?.msg || j?.erro, 'Falha ao gerar a cotação.'))); return }
    // Fica no modal e passa à 2ª fase: convidar fornecedores para esta cotação (dispatch [→GE]).
    setCotacaoCriada({ id: j.cotacao_id, numero: j.numero ?? '' })
    setConvidarSel(new Set()); setBuscaFornec('')
    setMsg(`✅ Cotação ${j?.numero ?? ''} criada (${j?.itens ?? 0} peça(s)). Convide fornecedores ou vá para Compras.`)
    void carregarFornecedores()
  }

  // Fornecedores ativos da empresa (multiselect do convite). Nome = nome_fantasia || razao_social.
  const carregarFornecedores = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase
      .from('erp_fornecedores').select('id, nome_fantasia, razao_social, cidade_estado')
      .eq('company_id', companyId).eq('ativo', true)
      .order('nome_fantasia', { ascending: true, nullsFirst: false }).limit(500)
    setFornecedores((data ?? []).map((f) => ({
      id: f.id as string,
      nome: (f.nome_fantasia || f.razao_social || '(sem nome)') as string,
      local: (f.cidade_estado ?? null) as string | null,
    })))
  }, [companyId])

  const convidarFornecedores = async () => {
    if (!cotacaoCriada) return
    const ids = Array.from(convidarSel)
    if (ids.length === 0) { setMsg('Marque ao menos um fornecedor para convidar.'); return }
    setConvidando(true)
    const { data, error } = await supabase.rpc('fn_cotacao_convidar_fornecedores', { p_cotacao_id: cotacaoCriada.id, p_fornecedor_ids: ids })
    setConvidando(false)
    const j = data as { ok?: boolean; erro?: string; convidados?: number } | null
    if (error || j?.ok === false) { setMsg('❌ ' + erroAmigavel(error, codigoAmigavel(j?.erro, 'Falha ao convidar.'))); return }
    fecharCotar()
    setMsg(`✅ ${j?.convidados ?? ids.length} fornecedor(es) convidado(s) para a cotação ${cotacaoCriada.numero}. Compare as propostas em Compras › Cotações.`)
    setTimeout(() => router.push('/dashboard/commerce/compras'), 1000)
  }

  const fecharCotar = () => { setCotarAberto(false); setCotacaoCriada(null); setFornecedores([]); setConvidarSel(new Set()); setBuscaFornec('') }

  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t) }, [msg])

  if (!companyId) return <div style={{ padding: 24, color: ESP60, background: BG, minHeight: '100vh' }}>Selecione uma empresa específica no topo para abrir o Diagnóstico.</div>

  // LISTA de OS (escolher qual diagnosticar)
  if (!osSel) return (
    <div style={{ background: BG, minHeight: '100vh', color: ESP }}>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '16px 14px 40px' }}>
        <button onClick={() => router.push('/dashboard/oficina/patio')} style={linkBtn}><ChevronLeft size={16} /> Pátio</button>
        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700, marginTop: 6 }}>🔧 Oficina · Diagnóstico</div>
        <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, margin: '2px 0 12px', display: 'flex', alignItems: 'center', gap: 8 }}><Stethoscope size={22} /> Qual {ramo.objetoLabelCurto} diagnosticar?<AjudaCampo chave="oficina.diagnostico.selecao" rota="/dashboard/oficina/diagnostico" /></h1>
        {lista.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: 'block' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: ESP60, marginBottom: 4 }}>Buscar<AjudaCampo chave="oficina.diagnostico.busca" rota="/dashboard/oficina/diagnostico" /></span>
              <input data-testid="oficina-busca-os" value={buscaOS} onChange={(e) => setBuscaOS(e.target.value)} placeholder="Buscar por placa, número, cliente ou veículo…" style={inp} />
            </label>
          </div>
        )}
        {lista.length === 0 && <div style={{ color: ESP60, fontSize: 'var(--ps-fs-sm)', padding: '20px 0' }}>{ramo.automotivo ? 'Nenhum veículo ativo no pátio.' : 'Nada ativo no pátio.'} Faça a recepção primeiro.</div>}
        {lista.length > 0 && buscaOS.trim() && filtrarOS(lista, buscaOS).length === 0 && <div style={{ color: ESP60, fontSize: 'var(--ps-fs-sm)', padding: '12px 0' }}>Nenhuma OS encontrada para “{buscaOS.trim()}”.</div>}
        {lista.length > 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 4 }}>Toque num card para abrir o diagnóstico — cada um mostra placa, {ramo.objetoLabelCurto}, cliente e a queixa.<AjudaCampo chave="oficina.diagnostico.lista" rota="/dashboard/oficina/diagnostico" /></div>}
        {filtrarOS(lista, buscaOS).map((os) => (
          <div key={os.id} onClick={() => void abrirOS(os)} style={{ width: '100%', textAlign: 'left', background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 12, padding: 14, marginBottom: 10, cursor: 'pointer' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <PlacaInline companyId={companyId} osId={os.id} placa={os.placa} onSaved={(p) => setPlacaLocal(os.id, p)} />
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>{os.numero}</span>
            </div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, marginTop: 3 }}>{[os.marca, os.modelo].filter(Boolean).join(' ') || ramo.objetoLabel}{os.cliente_nome ? ` · ${os.cliente_nome}` : ''}</div>
            {os.defeito_relatado && <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 4 }}>“{os.defeito_relatado}”</div>}
            {os.tem_laudo && <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: OK, marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={13} /> já tem laudo — toque p/ editar<AjudaCampo chave="oficina.diagnostico.selo_laudo" rota="/dashboard/oficina/diagnostico" /></div>}
          </div>
        ))}
      </div>
      {msg && <Toast>{msg}</Toast>}
    </div>
  )

  // FORMULÁRIO do laudo
  return (
    <div style={{ background: BG, minHeight: '100vh', color: ESP }}>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '16px 14px 96px' }}>
        <button onClick={() => setOsSel(null)} style={linkBtn}><ChevronLeft size={16} /> Trocar {ramo.objetoLabelCurto}</button>
        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700, marginTop: 6 }}>🔧 Oficina · Diagnóstico · {osSel.numero}</div>
        <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, margin: '2px 0 4px' }}>{osSel.placa} · {osSel.marca} {osSel.modelo}</h1>
        {osSel.defeito_relatado && <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP60, marginBottom: 12 }}>Queixa do cliente: “{osSel.defeito_relatado}”</div>}

        <Sec ajuda="oficina.diagnostico.causa" titulo={ramo.automotivo ? 'Causa provável (o que o carro tem)' : 'Causa provável (o que foi constatado)'}>
          <textarea value={diagnostico} onChange={(e) => setDiagnostico(e.target.value)} rows={3} placeholder="Ex.: barulho ao frear — pastilha dianteira gasta e disco com sulco." style={{ ...inp, resize: 'vertical' }} />
          <Campo l="KM confirmado" ajuda="oficina.diagnostico.km"><input value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} inputMode="numeric" style={inp} /></Campo>
        </Sec>

        <Sec ajuda="oficina.diagnostico.servico_peca" titulo="Serviços & peças necessárias">
          {/* 3.2 · a tela escolhe SERVIÇO ou PEÇA — uma busca por vez. Toque grande (44px), sem ruído. */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            {([['servico', 'Serviço', Wrench], ['peca', 'Peça', Package]] as const).map(([m, l, Icon]) => (
              <button key={m} onClick={() => setModoItem(m)}
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44,
                  borderRadius: 10, border: `1px solid ${modoItem === m ? (m === 'peca' ? GOLD : ESP) : LINE}`,
                  background: modoItem === m ? (m === 'peca' ? GOLD : ESP) : 'var(--ps-superficie)',
                  color: modoItem === m ? 'var(--ps-superficie)' : ESP60, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer' }}>
                <Icon size={16} /> {l}
              </button>
            ))}
          </div>

          {/* SERVIÇO · busca no tempário + cadastrar na hora */}
          {modoItem === 'servico' && (
          <div style={{ position: 'relative', marginBottom: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 10, padding: '0 10px', background: 'var(--ps-superficie)' }}>
              <Search size={16} color={ESP60} />
              <input value={buscaServ} onChange={(e) => setBuscaServ(e.target.value)} placeholder="Buscar serviço no tempário…" style={{ ...inp, border: 'none', padding: '10px 0' }} />
            </div>
            {sugestoes.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 10, marginTop: 4, boxShadow: 'var(--ps-sombra)' }}>
                {sugestoes.map((s) => (
                  <button key={s.id} onClick={() => addServicoTempario(s)} style={{ width: '100%', textAlign: 'left', padding: '10px 12px', background: 'none', border: 'none', borderBottom: `1px solid ${LINE}`, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 'var(--ps-fs-sm)' }}>{s.nome}</span>
                    {s.tempo_padrao_h != null && <span style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, fontWeight: 700 }}>{s.tempo_padrao_h}h</span>}
                  </button>
                ))}
              </div>
            )}
            {/* 3.2 · não achou no catálogo? cadastra na hora (a RPC deduplica por nome normalizado) */}
            {buscaServ.trim().length >= 2 && !sugestoes.some((s) => normNome(s.nome) === normNome(buscaServ)) && (
              <button onClick={cadastrarServicoNaHora} disabled={criandoServ}
                style={{ marginTop: 6, width: '100%', minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  borderRadius: 10, border: `1px dashed ${ESP}`, background: 'color-mix(in srgb, var(--ps-texto) 6%, var(--ps-superficie))', color: ESP, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: criandoServ ? 'wait' : 'pointer' }}>
                <Plus size={15} /> {criandoServ ? 'Cadastrando…' : `Cadastrar “${buscaServ.trim()}” no catálogo`}
              </button>
            )}
          </div>
          )}

          {/* PEÇA · busca no catálogo/estoque (GE) + solicitar ao dono */}
          {modoItem === 'peca' && (<>
          <div style={{ position: 'relative', marginBottom: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 10, padding: '0 10px', background: 'var(--ps-superficie)' }}>
              <Package size={16} color={ESP60} />
              <input value={buscaPeca} onChange={(e) => setBuscaPeca(e.target.value)} placeholder="Buscar peça no estoque (código/nome)…" style={{ ...inp, border: 'none', padding: '10px 0' }} />
            </div>
            {sugestoesPeca.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 10, marginTop: 4, boxShadow: 'var(--ps-sombra)', maxHeight: 260, overflowY: 'auto' }}>
                {sugestoesPeca.map((p) => (
                  <button key={p.id} onClick={() => addPecaCatalogo(p)} style={{ width: '100%', textAlign: 'left', padding: '10px 12px', background: 'none', border: 'none', borderBottom: `1px solid ${LINE}`, cursor: 'pointer' }}>
                    {/* 🚫 SEM preço na tela do mecânico (R4) — R$ fica só na Aprovação/Orçamento. Aqui: nome + estoque. */}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <span style={{ fontSize: 'var(--ps-fs-sm)' }}>{p.nome}</span>
                    </div>
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 2 }}>
                      {p.codigo ? `${p.codigo} · ` : ''}{p.estoque_atual != null ? `estoque ${Number(p.estoque_atual)} ${p.unidade ?? ''}` : 'estoque não informado'}
                      {p.status_estoque && p.status_estoque !== 'ok' ? ` · ${p.status_estoque}` : ''}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* R5 · mecânico solicita peça ao dono (foto + qtd, sem preço) → alerta pro dono decidir */}
          <button onClick={() => setSolicitarAberto(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 10, border: `1px dashed ${GOLD}`, background: 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))', color: ESP, cursor: 'pointer', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, marginBottom: 12 }}>
            <Package size={16} color={GOLD} /> Solicitar peça ao dono
          </button>
          </>)}

          {itens.map((it, i) => (
            <div key={i} style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: 12, marginBottom: 10, background: 'var(--ps-superficie)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: it.tipo === 'peca' ? GOLD : ESP, display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  {it.tipo === 'peca' ? <><Package size={14} /> Peça</> : <><Wrench size={14} /> Serviço</>}
                  {it.tipo === 'peca' && it.produto_id && (
                    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: OK, background: 'color-mix(in srgb, var(--ps-verde) 10%, var(--ps-superficie))', borderRadius: 6, padding: '2px 6px' }}>
                      catálogo{it._estoque != null ? ` · estoque ${Number(it._estoque)}` : ''}
                    </span>
                  )}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {/* RD-41 · valor SEMPRE à vista pós-aprovação. recusado = sem valor (só indicação). */}
                  {it.status_item === 'recusado' ? (
                    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESP60 }}>recusado</span>
                  ) : it.preco != null ? (
                    <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 800, color: it.status_item === 'aprovado' ? OK : GOLD, whiteSpace: 'nowrap' }}>
                      {brl(subCalc(it) ?? it.subtotal ?? it.preco)}{it.status_item === 'aprovado' ? ' ✓' : it.status_item === 'pendente' ? ' · aguardando' : ''}
                    </span>
                  ) : null}
                  <button onClick={() => delItem(i)} style={{ background: 'none', border: 'none', color: RED, cursor: 'pointer', padding: 4 }}><Trash2 size={16} /></button>
                </div>
              </div>
              <Campo l={it.tipo === 'peca' ? 'Qual peça?' : 'Qual serviço?'} ajuda="oficina.diagnostico.item_descricao"><input value={it.descricao} onChange={(e) => setItem(i, { descricao: e.target.value })} placeholder={it.tipo === 'peca' ? 'Qual peça?' : 'Qual serviço?'} style={{ ...inp, marginBottom: 8 }} /></Campo>
              <div style={{ display: 'grid', gridTemplateColumns: it.tipo === 'peca' ? '1fr' : '1fr 1fr', gap: 8, marginBottom: 8 }}>
                {it.tipo === 'peca'
                  ? <Campo l="Qtd" ajuda="oficina.diagnostico.quantidade"><input value={it.quantidade} onChange={(e) => setItem(i, { quantidade: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" data-testid="diag-item-qtd" style={inp} /></Campo>
                  : <Campo l="Tempo estimado (h)" ajuda="oficina.diagnostico.tempo_estimado"><input value={it.tempo_estimado_h} onChange={(e) => setItem(i, { tempo_estimado_h: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" style={inp} /></Campo>}
                {it.tipo === 'servico' && <Campo l="Qtd" ajuda="oficina.diagnostico.quantidade"><input value={it.quantidade} onChange={(e) => setItem(i, { quantidade: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" data-testid="diag-item-qtd" style={inp} /></Campo>}
              </div>
              {/* #135 · atendimento centralizado: preço unitário já no Diagnóstico (item aprovado/recusado não muda aqui) */}
              {podePreco && it.status_item !== 'aprovado' && it.status_item !== 'recusado' && (
                <div style={{ marginBottom: 8 }}>
                  <Campo l="Preço unitário (R$)" ajuda="oficina.diagnostico.preco_unitario">
                    <input value={it._preco ?? ''} onChange={(e) => setItem(i, { _preco: e.target.value.replace(/[^\d.,]/g, '') })}
                      inputMode="decimal" placeholder="0,00" data-testid="diag-item-preco" style={inp} />
                  </Campo>
                </div>
              )}
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>Severidade <AjudaCampo chave="oficina.diagnostico.severidade" /></div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {SEVERIDADES.map((s) => (
                  <button key={s.v} onClick={() => setItem(i, { severidade: s.v })} style={{ ...chip, borderColor: it.severidade === s.v ? s.c : LINE, background: it.severidade === s.v ? s.c : 'var(--ps-superficie)', color: it.severidade === s.v ? 'var(--ps-superficie)' : s.c }}>{s.l}</button>
                ))}
              </div>
              {/* DVI · foto DO item (a que converte). Só em item salvo (a foto liga pelo id). */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                {(() => { const nf = it.id ? fotosDiag.filter((f) => f.diagnostico_item_id === it.id).length : 0
                  return <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: nf > 0 ? ESP : ESP60 }}>📷 {nf} foto(s) deste item</span> })()}
                {it.id ? (
                  <FotosMultiplas compacto companyId={companyId} pasta={`diagnostico/${osSel?.id ?? 'sem-os'}`} rotulo="Foto do item"
                    chaveAjuda="oficina.diagnostico.fotos_enviar" testId="diag-item-fotos"
                    aoSubir={ligarFotoDiag(it.id ?? null)} aoTerminar={fimFotosDiag} />
                ) : (
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>salve o laudo p/ anexar foto a este item</span>
                )}
              </div>
            </div>
          ))}

          {/* A2 · o catálogo (busca/toggle acima) é o caminho padrão. Digitar livre continua possível,
              mas é a exceção — não liga a estoque/tempário/custo — por isso fica secundário (RD-58). */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>Não achou no catálogo?</span>
            <button onClick={() => addLinha(modoItem)} style={{ ...btnLineGhost, flex: 1 }}>
              <Plus size={13} /> Digitar {modoItem === 'peca' ? 'peça' : 'serviço'} livre
            </button>
          </div>

          {/* RD-51 · avisar, não bloquear: item livre não puxa custo/estoque nem tempo padrão do catálogo */}
          {itens.some((i) => i.descricao.trim() && !i.produto_id && !i.servico_id) && (
            <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 10px', borderRadius: 10, border: `1px solid ${AMBER}`, background: 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))' }}>
              <span style={{ fontSize: 'var(--ps-fs-sm)', lineHeight: '18px' }}>⚠️</span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: AMBER, fontWeight: 600 }}>
                Há item digitado à mão. Item livre não puxa custo/estoque (peça) nem tempo padrão (serviço) — quando existir no catálogo, prefira buscar acima.
              </span>
            </div>
          )}

          {/* RD-41 · total do orçamento (operacional; faturamento continua [→GE]) */}
          {resumo && (resumo.qtd_aprovados > 0 || resumo.qtd_pendentes > 0 || resumo.qtd_recusados > 0) && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${LINE}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>
                {resumo.qtd_aprovados} aprovado(s){resumo.qtd_pendentes ? ` · ${resumo.qtd_pendentes} aguardando` : ''}{resumo.qtd_recusados ? ` · ${resumo.qtd_recusados} recusado(s)` : ''}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: OK }}>Total aprovado {brl(resumo.total_aprovado)}</span>
            </div>
          )}
        </Sec>

        {/* RD-41 · Fotos do diagnóstico (tablet do mecânico) — entram no histórico fotográfico da impressão (#843) */}
        <Sec titulo={ramo.automotivo ? 'Fotos do diagnóstico' : `Fotos da ${ramo.objetoLabelCurto}`}>
          <FotosMultiplas companyId={companyId} pasta={`diagnostico/${osSel?.id ?? 'sem-os'}`} rotulo="Fotos"
            chaveAjuda="oficina.diagnostico.fotos_enviar" testId="diag-fotos" aoSubir={ligarFotoDiag(null)} aoTerminar={fimFotosDiag} />
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 6 }}>Ex.: peça com defeito, vazamento, desgaste. Aparecem na impressão da OS (histórico fotográfico).</div>
          {/* DVI · contador + referência do setor (sem chantagem, só o número) */}
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: fotosDiag.length >= 20 ? OK : GOLD, fontWeight: 700, marginTop: 8 }}>
            📷 {fotosDiag.length} foto(s) nesta OS
            <span style={{ fontWeight: 400, color: ESP60 }}> · inspeções com 20+ fotos aprovam ~30% mais</span>
          </div>

          {fotosDiag.length > 0 && (
            <div data-ajuda="oficina.diagnostico.foto_legenda" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 10, marginTop: 12 }}>
              {fotosDiag.map((f) => (
                <div key={f.id} style={{ position: 'relative', border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden', background: 'var(--ps-superficie)' }}>
                  <button
                    onClick={() => setFotoExcluir(f)}
                    title="Excluir foto" aria-label="Excluir foto"
                    style={{ position: 'absolute', top: 4, right: 4, zIndex: 2, width: 22, height: 22, borderRadius: 999, border: 'none', background: 'color-mix(in srgb, var(--ps-texto) 62%, transparent)', color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                  >
                    <X size={13} />
                  </button>
                  {/* DVI · marca de foto anotada (o cliente vê a anotação no orçamento) */}
                  {temAnotacao(f.anotacao) && (
                    <span title="Foto anotada" style={{ position: 'absolute', top: 4, left: 4, zIndex: 2, background: 'color-mix(in srgb, var(--ps-vermelho) 85%, var(--ps-texto))', color: 'var(--ps-superficie)', borderRadius: 999, fontSize: 'var(--ps-fs-xs)', fontWeight: 800, padding: '2px 6px', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Pencil size={10} /> anotada</span>
                  )}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {f._url ? <img src={f._url} alt={f.descricao ?? 'foto'} onClick={() => f._url && setFotoZoom({ url: f._url, anotacao: f.anotacao })} title="Clique para ampliar" style={{ width: '100%', height: 72, objectFit: 'cover', display: 'block', cursor: 'zoom-in' }} />
                    : <div style={{ width: '100%', height: 72, background: 'color-mix(in srgb, var(--ps-borda) 45%, var(--ps-superficie))' }} />}
                  <input value={legDiag[f.id] ?? ''} onChange={(e) => setLegDiag((p) => ({ ...p, [f.id]: e.target.value }))} onBlur={() => void salvarLegendaDiag(f)}
                    placeholder="Legenda (opcional)" aria-label="Legenda da foto" maxLength={200} title={f.criado_por_nome ? `por ${f.criado_por_nome}` : undefined}
                    style={{ width: '100%', boxSizing: 'border-box', border: 'none', borderTop: `1px solid ${LINE}`, padding: '5px 7px', fontSize: 'var(--ps-fs-xs)', color: ESP, background: 'var(--ps-superficie)' }} />
                  {f._url && (
                    <button onClick={() => setAnotarFoto(f)} title="Anotar na foto"
                      style={{ width: '100%', borderTop: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, border: 'none', padding: '6px 0', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                      <Pencil size={12} /> {temAnotacao(f.anotacao) ? 'Editar anotação' : 'Anotar'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {fotosDiag.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 6 }}>
              Legenda: toque na linha abaixo da foto <AjudaCampo chave="oficina.diagnostico.foto_legenda" />
            </div>
          )}
        </Sec>

        {/* DVI (Onda 2) · Enviar orçamento ao cliente — a foto vira dinheiro. Só com item salvo (o link
            mostra os itens do laudo). O aprovado × orçado desta OS aparece no total acima (resumo). */}
        <Sec titulo="Enviar orçamento ao cliente">
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 10 }}>
            O cliente abre um link pelo WhatsApp, vê as fotos e o preço de cada item, e aprova o que quiser. A aprovação volta pra cá na hora.
          </div>
          {itens.some((i) => i.id) ? (
            <button onClick={() => void enviarOrcamento()} disabled={enviandoLink}
              style={{ ...btnGold, background: WHATS, color: 'var(--ps-superficie)', width: '100%', minHeight: 48, fontSize: 'var(--ps-fs-sm)', gap: 8, cursor: enviandoLink ? 'wait' : 'pointer' }}>
              <MessageCircle size={18} /> {enviandoLink ? 'Gerando link…' : 'Enviar orçamento pelo WhatsApp'}
            </button>
          ) : (
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>Salve o laudo com ao menos um item para gerar o link do cliente.</div>
          )}
          {linkPub && (
            <div style={{ marginTop: 12, border: `1px solid ${LINE}`, borderRadius: 10, padding: 12, background: 'color-mix(in srgb, var(--ps-verde) 8%, var(--ps-superficie))' }}>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 4 }}>Link do cliente (vale 7 dias) — se o WhatsApp não abriu, copie e envie:</div>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP, wordBreak: 'break-all', fontWeight: 600, marginBottom: 8 }}>{linkPub}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => void copiarLink()} style={{ ...btnLine, flex: 1 }}><Copy size={14} /> Copiar link</button>
                <a href={linkPub} target="_blank" rel="noopener noreferrer" style={{ ...btnLine, flex: 1, textDecoration: 'none' }}><ExternalLink size={14} /> Abrir prévia</a>
              </div>
            </div>
          )}
        </Sec>
      </div>

      <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: 'var(--ps-superficie)', borderTop: `1px solid ${LINE}`, padding: '10px 14px', display: 'flex', justifyContent: 'center' }}>
        <div style={{ display: 'flex', gap: 8, maxWidth: 560, width: '100%' }}>
          <button onClick={salvar} disabled={salvando} style={{ ...btnGold, flex: 1, fontSize: 'var(--ps-fs-sm)', minHeight: 48 }}>
            {salvando ? 'Salvando…' : 'Salvar laudo'}
          </button>
          <button onClick={abrirCotar} disabled={salvando} title="Gerar cotação de compra das peças (comparar fornecedores)"
            style={{ ...btnLine, flex: 1, fontSize: 'var(--ps-fs-sm)', minHeight: 48, justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Package size={16} /> Gerar cotação
          </button>
        </div>
      </div>
      {/* RD-26 · seleção de peças p/ cotação (serviço não entra; estoque vem desmarcado) */}
      {cotarAberto && osSel && (
        <div onClick={fecharCotar} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', zIndex: 60, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: '16px 16px 0 0', width: '100%', maxWidth: 560, maxHeight: '82vh', overflowY: 'auto', padding: 16 }}>
            {!cotacaoCriada ? (
              // ── Fase 1 · escolher peças e gerar a cotação ──
              <>
                <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: ESP, marginBottom: 4 }}>Gerar cotação de compra</div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 12 }}>Marque as peças que precisam cotar. Serviços não entram; itens em estoque vêm desmarcados.</div>
                {pecasCotaveis().length === 0 ? (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP60, padding: '16px 0' }}>Nenhuma peça salva para cotar. Salve o laudo primeiro.</div>
                ) : pecasCotaveis().map((p) => {
                  const on = cotarSel.has(p.id as string)
                  return (
                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 4px', borderBottom: `1px solid ${LINE}`, cursor: 'pointer' }}>
                      <input type="checkbox" checked={on} onChange={() => setCotarSel((s) => { const n = new Set(s); if (n.has(p.id as string)) n.delete(p.id as string); else n.add(p.id as string); return n })} style={{ width: 18, height: 18, flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESP, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.descricao || 'Peça'}</div>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>Qtd {p.quantidade || '1'}{p.produto_id ? (p._estoque != null ? ` · estoque ${Number(p._estoque)}` : ' · catálogo') : ' · item livre'}</div>
                      </div>
                    </label>
                  )
                })}
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button onClick={fecharCotar} style={{ ...btnLine, flex: 1 }}>Cancelar</button>
                  <button onClick={() => void gerarCotacao()} disabled={gerandoCot || cotarSel.size === 0} style={{ ...btnGold, flex: 1 }}>
                    {gerandoCot ? 'Gerando…' : `Gerar cotação (${cotarSel.size})`}
                  </button>
                </div>
              </>
            ) : (
              // ── Fase 2 · convidar fornecedores para a cotação recém-criada ([→GE]) ──
              <>
                <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: ESP, marginBottom: 4 }}>Convidar fornecedores · Cotação {cotacaoCriada.numero}</div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 12 }}>Selecione quem receberá o pedido de cotação. A comparação das propostas é feita em Compras.</div>
                <div style={{ position: 'relative', marginBottom: 10 }}>
                  <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: ESP60 }} />
                  <input value={buscaFornec} onChange={(e) => setBuscaFornec(e.target.value)} placeholder="Buscar fornecedor…"
                    style={{ width: '100%', padding: '9px 10px 9px 30px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 'var(--ps-fs-sm)', color: ESP, boxSizing: 'border-box' }} />
                </div>
                <div style={{ maxHeight: '42vh', overflowY: 'auto' }}>
                  {(() => {
                    const t = buscaFornec.trim().toLowerCase()
                    const lista = t ? fornecedores.filter((f) => f.nome.toLowerCase().includes(t) || (f.local ?? '').toLowerCase().includes(t)) : fornecedores
                    if (fornecedores.length === 0) return <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP60, padding: '16px 0' }}>Nenhum fornecedor ativo cadastrado.</div>
                    if (lista.length === 0) return <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP60, padding: '16px 0' }}>Nenhum fornecedor encontrado.</div>
                    return lista.map((f) => {
                      const on = convidarSel.has(f.id)
                      return (
                        <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 4px', borderBottom: `1px solid ${LINE}`, cursor: 'pointer' }}>
                          <input type="checkbox" checked={on} onChange={() => setConvidarSel((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n })} style={{ width: 18, height: 18, flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESP, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.nome}</div>
                            {f.local && <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>{f.local}</div>}
                          </div>
                        </label>
                      )
                    })
                  })()}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button onClick={() => { fecharCotar(); setTimeout(() => router.push('/dashboard/commerce/compras'), 100) }} style={{ ...btnLine, flex: 1 }}>Pular · ir para Compras</button>
                  <button onClick={() => void convidarFornecedores()} disabled={convidando || convidarSel.size === 0} style={{ ...btnGold, flex: 1 }}>
                    {convidando ? 'Convidando…' : `Convidar (${convidarSel.size})`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {msg && <Toast>{msg}</Toast>}
      {osSel && companyId && (
        <SolicitarPecaModal companyId={companyId} osId={osSel.id} aberto={solicitarAberto}
          onFechar={() => setSolicitarAberto(false)}
          onEnviada={() => setMsg('Solicitação enviada ao responsável.')} />
      )}
      {/* Lightbox: foto em tamanho grande (clique na miniatura). Toque/clique fora fecha. */}
      {fotoZoom && (
        <div onClick={() => setFotoZoom(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'color-mix(in srgb, var(--ps-texto) 85%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          {/* wrapper shrink-wrap: a anotação (0..1) casa exatamente com a imagem em contain */}
          <div style={{ position: 'relative', display: 'inline-block', lineHeight: 0, maxWidth: '100%', maxHeight: '100%' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fotoZoom.url} alt="foto do diagnóstico" style={{ display: 'block', maxWidth: '100%', maxHeight: '90vh', objectFit: 'contain', borderRadius: 8 }} />
            <AnotacaoOverlay anotacao={fotoZoom.anotacao} strokeWidth={3} />
          </div>
          <button type="button" aria-label="Fechar" onClick={() => setFotoZoom(null)}
            style={{ position: 'fixed', top: 14, right: 14, width: 40, height: 40, borderRadius: 999, border: 'none', background: 'color-mix(in srgb, var(--ps-superficie) 90%, transparent)', color: 'var(--ps-estrutura)', fontSize: 'var(--ps-fs-lg)', fontWeight: 700, cursor: 'pointer' }}>×</button>
        </div>
      )}
      {/* DVI (Onda 2) · editor de anotação da foto */}
      {anotarFoto && (
        <AnotarModal fotoId={anotarFoto.id} url={anotarFoto._url ?? null} anotacaoInicial={anotarFoto.anotacao}
          onFechar={() => setAnotarFoto(null)}
          onSalvo={() => { setMsg('✏️ Anotação salva'); if (osSel) void carregarFotos(osSel.id) }} />
      )}
      {/* RD-106 · confirmação de exclusão de foto em modal do produto (substitui window.confirm) */}
      {fotoExcluir && (
        <div onClick={() => { if (!excluindoFoto) setFotoExcluir(null) }}
          style={{ position: 'fixed', inset: 0, zIndex: 65, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 14, padding: 18, width: '100%', maxWidth: 400 }}>
            <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESP, marginBottom: 6 }}>Excluir esta foto?</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP60, marginBottom: 16 }}>Ela sai do histórico fotográfico da OS — some também da impressão. Não dá para desfazer.</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setFotoExcluir(null)} disabled={excluindoFoto} style={btnLine}>Cancelar</button>
              <button type="button" onClick={() => void excluirFoto()} disabled={excluindoFoto}
                style={{ ...btnGold, background: RED, color: 'var(--ps-superficie)', opacity: excluindoFoto ? 0.6 : 1 }}>{excluindoFoto ? 'Excluindo…' : 'Excluir foto'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Sec({ titulo, children, ajuda }: { titulo: string; children: React.ReactNode; ajuda?: string }) {
  return (
    <div style={{ background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 14, padding: 14, marginBottom: 12 }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: ESP60, fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 4 }}>{titulo}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      {children}
    </div>
  )
}
function Campo({ l, children, ajuda }: { l: string; children: React.ReactNode; ajuda?: string }) {
  return <div><div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>{l}{ajuda && <AjudaCampo chave={ajuda} />}</div>{children}</div>
}
function Toast({ children }: { children: React.ReactNode }) {
  return <div style={{ position: 'fixed', bottom: 74, left: '50%', transform: 'translateX(-50%)', background: ESP, color: 'var(--ps-superficie)', padding: '10px 16px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 70, maxWidth: '92%', textAlign: 'center' }}>{children}</div>
}
const inp: CSSProperties = { width: '100%', padding: '11px 12px', border: `1px solid ${LINE}`, borderRadius: 10, fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: ESP, outline: 'none', fontFamily: 'inherit' }
const btnGold: CSSProperties = { background: GOLD, color: 'var(--ps-estrutura)', border: 'none', borderRadius: 10, padding: '11px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }
const btnLine: CSSProperties = { background: 'var(--ps-superficie)', color: ESP, border: `1px solid ${LINE}`, borderRadius: 10, padding: '11px 12px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }
// A2 · botão secundário (digitar livre = exceção ao catálogo): menor, sem preenchimento, discreto.
const btnLineGhost: CSSProperties = { background: 'transparent', color: ESP60, border: `1px dashed ${LINE}`, borderRadius: 10, padding: '8px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }
const chip: CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 999, padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer' }
const linkBtn: CSSProperties = { background: 'none', border: 'none', color: ESP60, fontSize: 'var(--ps-fs-sm)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', padding: 0 }
