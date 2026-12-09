'use client'

// Onda 3.1/3.2 · Itens da NFe recebida com de-para + vinculo manual.
// Le fn_nfe_item_depara_sugerir e grava via fn_nfe_item_vincular.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Receipt, RotateCcw, Plus, Trash2, Check, AlertTriangle, Wallet, History, Package, Ban, CheckCircle2, PencilLine } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { parseNumBR } from '@/lib/num'
import AnexosCard from '@/components/crm/AnexosCard'
import { UNIDADES_ESTOQUE } from '@/lib/produtos/unidades'
import PrecoVendaEntradaNota from '@/components/precificacao/PrecoVendaEntradaNota'
import { custoProdutoDaNota } from '@/lib/precificacao/entradaNota'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Sugestao = {
  produto_id: string
  nome: string
  codigo?: string | null
  estoque_atual?: number | null
  criterio: 'depara' | 'ean' | 'codigo' | 'ncm_descricao' | 'descricao'
  confianca: 'exata' | 'alta' | 'media' | 'baixa'
  score?: number
}
type Alternativa = { produto_id: string; nome: string; codigo?: string | null; score?: number; mesmo_ncm?: boolean }
type Item = {
  item_id: string
  numero_item: number
  codigo_produto: string
  descricao: string
  ncm: string | null
  cfop: string | null
  quantidade: number
  valor_unitario: number
  codigo_barras?: string | null
  produto_id: string | null
  produto_nome: string | null
  vinculo_origem: string | null
  entra_estoque: boolean | null
  // COM-1 · casamento reforçado (sugestão que o humano confirma — nunca vincula sozinho)
  sugestao?: Sugestao | null
  auto_exato?: boolean
  alternativas?: Alternativa[]
}

// NFE-F0/F1/F2 · colunas derivadas/conferência do item
type ItemExtra = {
  cfop_entrada: string | null; categoria_codigo: string | null; custo_unitario_real: number | null
  quantidade_recebida: number | null; divergencia_motivo: string | null; gera_financeiro: boolean; unidade: string | null
}
const EXTRA0: ItemExtra = { cfop_entrada: null, categoria_codigo: null, custo_unitario_real: null, quantidade_recebida: null, divergencia_motivo: null, gera_financeiro: true, unidade: null }
const MOTIVOS = ['faltou', 'avaria', 'sobra', 'recusado']

// tela 437 · CFOP de ENTRADA de uso/consumo ou ativo imobilizado (final 406/407 c/ ST, 551–557): fica fora do estoque.
// Mesma régua do servidor (tg_nfe_item_cfop_entrada / fn_nfe_recebida_concluir) para a tela não divergir do banco.
const FORA_ESTOQUE_CFOP = ['406', '407', '551', '552', '553', '554', '555', '556', '557']
function cfopForaDoEstoque(cfopEntrada: string | null | undefined): boolean {
  if (!cfopEntrada) return false
  return FORA_ESTOQUE_CFOP.includes(String(cfopEntrada).replace(/\D/g, '').slice(-3))
}
// PADRÃO = movimenta estoque; sem decisão (null) o destino vem do CFOP de entrada (uso/consumo → fora do estoque).
function movimentaEstoqueDe(entra: boolean | null, cfopEntrada: string | null | undefined): boolean {
  if (entra === true) return true
  if (entra === false) return false
  return !cfopForaDoEstoque(cfopEntrada)
}

// linguagem humana (RD inviolável): nunca "de-para", "match", "trigram"
const CRITERIO_LABEL: Record<string, string> = {
  depara: 'já aprendido deste fornecedor',
  ean: 'código de barras',
  codigo: 'código do fornecedor',
  ncm_descricao: 'mesma categoria e descrição parecida',
  descricao: 'descrição parecida',
}

type Prod = {
  id: string
  nome: string
  codigo: string | null
  ncm: string | null
  estoque_atual: number | null
}

type OSLite = {
  id: string
  numero: string
  cliente_nome: string | null
  placa: string | null
  status: string
}

// Bloco A Path 1 · peça DIGITADA (texto-livre, sem produto) da OS que a NF pode "ensinar"
type DiagLite = { id: string; descricao: string; quantidade: number | null; saldo?: number | null }

interface SugerirResp {
  ok: boolean
  itens?: Item[]
  erro?: string
}

interface VincularResp {
  ok: boolean
  item_id?: string
  produto_id?: string
  entra_estoque?: boolean
  depara_fixado?: boolean
  erro?: string
}

interface Props {
  nfeId: string
  companyId: string
  onChange?: () => void
  // #1692 · a página tira a nota da fila "A concluir" e avisa
  onConcluida?: () => void
}

// #1692 · item resolvido = destino decidido: "não movimenta" (fora do estoque) OU "movimenta" já com produto.
// tela 437 · com o PADRÃO = movimenta, o item sem decisão também conta pelo CFOP de entrada.
function itemResolvido(it: { entra_estoque: boolean | null; produto_id: string | null }, cfopEntrada?: string | null): boolean {
  const mov = movimentaEstoqueDe(it.entra_estoque, cfopEntrada)
  return !mov || !!it.produto_id
}

export function ItensNfeRecebida({ nfeId, companyId, onChange, onConcluida }: Props) {
  const [itens, setItens] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [buscaItem, setBuscaItem] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [res, setRes] = useState<Prod[]>([])
  const [busy, setBusy] = useState(false)
  // RD-26 · vincular o item da NF a uma OS (baixa automática do estoque no faturamento da OS)
  const [buscaOS, setBuscaOS] = useState<string | null>(null)
  const [qOS, setQOS] = useState('')
  const [resOS, setResOS] = useState<OSLite[]>([])
  // Bloco A Path 1 · 2º passo: escolhida a OS, atribui a NF a uma peça DIGITADA da OS (grava produto_id no diag)
  const [osSel, setOsSel] = useState<{ itemId: string; os: OSLite } | null>(null)
  const [diagLivres, setDiagLivres] = useState<DiagLite[]>([])
  // #11b · ações da nota (entrada de estoque / enviar pro financeiro / concluir) + feedback
  const [acaoBusy, setAcaoBusy] = useState<'concluir' | 'estornar' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  // #5730 · "Estornar entrada": desfaz estoque + título a pagar + vínculos de uma entrada lançada por engano.
  // null = painel fechado; string = painel aberto com o motivo (obrigatório) em digitação.
  const [estornoMotivo, setEstornoMotivo] = useState<string | null>(null)
  // NFE-F0 · E0 · CFOP de entrada + categoria por item; E4 · navegação item a item
  // NFE-F1 · E5 · custo real; NFE-F2 · E1/E2/E6 · recebido, motivo, fator, gera_financeiro
  const [extras, setExtras] = useState<Record<string, ItemExtra>>({})
  const [memoria, setMemoria] = useState<Record<string, { natureza?: string; aviso?: string | null; memoria?: Record<string, unknown> } | null>>({})
  const [idxAtual, setIdxAtual] = useState(0)
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({})
  // NFE-F2 · dados da nota p/ conferência (fornecedor p/ o fator, transp) + parcelas
  const [notaInfo, setNotaInfo] = useState<{ emitente_cnpj: string | null; valor_total: number | null; lancado_pagar: boolean | null; estoque_status: string | null; data_emissao: string | null } | null>(null)
  const [parcelas, setParcelas] = useState<{ id: string; numero_dup: string | null; data_vencimento: string | null; valor: number | null; pagar_id: string | null; forma_pagamento: string | null; conta_bancaria_id: string | null; codigo_barras: string | null }[]>([])
  // #573 · unidade de estoque de cada produto vinculado + fator já aprendido deste fornecedor
  const [unidadeProd, setUnidadeProd] = useState<Record<string, string | null>>({})
  const [fatorSalvo, setFatorSalvo] = useState<Record<string, number>>({})
  // §5 · contas bancárias da empresa (para escolher a conta que paga a parcela)
  const [contas, setContas] = useState<{ id: string; nome: string }[]>([])
  // #1692 · itens recolhidos em uma linha (resolvidos já abrem recolhidos; o usuário abre/recolhe à vontade)
  const [recolhido, setRecolhido] = useState<Record<string, boolean>>({})
  // tela 437 · "recebido" é só leitura (= qtd da nota) e só abre para edição em "Registrar divergência"
  const [divAberta, setDivAberta] = useState<Record<string, boolean>>({})
  const jaCarregou = useRef(false)

  const carregar = useCallback(async () => {
    // #1692 · só a 1ª carga mostra "Carregando itens…"; as recargas depois de cada clique são silenciosas
    // (trocar a lista pelo aviso fazia a tela pular para o meio a cada seleção)
    if (!jaCarregou.current) setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_depara_sugerir', {
      p_nfe_recebida_id: nfeId,
    })
    setLoading(false)
    if (error) { setErro(error.message); return }
    const r = data as SugerirResp | null
    if (!r?.ok) { setErro(r?.erro ?? 'Erro ao sugerir'); setItens([]); return }
    // colunas do item (F0 cfop/categoria · F1 custo real · F2 recebido/motivo/fator/gera_financeiro)
    // AJUSTE #8254 · a DECISÃO salva de "movimenta/não movimenta" é a coluna entra_estoque do item, não um cálculo
    // do CFOP. A fn_nfe_item_depara_sugerir devolve entra_estoque calculado do CFOP de venda e IGNORA o override
    // salvo: por isso itens já marcados "não movimenta" voltavam como "movimenta" (contador "0 de N", botão
    // "Marcar N restantes" vivo), e cada recarga reescrevia o valor certo — o botão parecia morto. A coluna vence.
    const { data: ex } = await supabase.from('erp_nfe_recebidas_itens')
      .select('id, entra_estoque, cfop_entrada, categoria_codigo, custo_unitario_real, quantidade_recebida, divergencia_motivo, gera_financeiro, unidade').eq('nfe_recebida_id', nfeId)
    const m: Record<string, ItemExtra> = {}
    const entraSalvo: Record<string, boolean | null> = {}
    for (const row of (ex ?? []) as (ItemExtra & { id: string; entra_estoque: boolean | null })[]) {
      m[row.id] = { cfop_entrada: row.cfop_entrada, categoria_codigo: row.categoria_codigo, custo_unitario_real: row.custo_unitario_real, quantidade_recebida: row.quantidade_recebida, divergencia_motivo: row.divergencia_motivo, gera_financeiro: row.gera_financeiro ?? true, unidade: row.unidade }
      entraSalvo[row.id] = row.entra_estoque
    }
    // a coluna salva do item vence o entra_estoque calculado do CFOP pela RPC (item sem linha → mantém o da RPC)
    const itensBase = (r.itens ?? []).map((it) => (it.item_id in entraSalvo ? { ...it, entra_estoque: entraSalvo[it.item_id] } : it))
    setItens(itensBase)
    setExtras(m)
    // #1692 · resolvidos já abrem recolhidos (destino do CFOP de entrada entra na conta — tela 437)
    if (!jaCarregou.current) {
      jaCarregou.current = true
      setRecolhido(Object.fromEntries(itensBase.filter((x) => itemResolvido(x, m[x.item_id]?.cfop_entrada)).map((x) => [x.item_id, true])))
    }
    // NFE-F2 · nota (fornecedor p/ fator, valor p/ parcelas) + parcelas do XML
    const { data: n } = await supabase.from('erp_nfe_recebidas').select('emitente_cnpj, valor_total, lancado_pagar, estoque_status, transportadora, frete_modalidade, peso_bruto, data_emissao').eq('id', nfeId).maybeSingle()
    const nota = n as { emitente_cnpj: string | null; valor_total: number | null; lancado_pagar: boolean | null; estoque_status: string | null; data_emissao: string | null } | null
    setNotaInfo(nota ? { emitente_cnpj: nota.emitente_cnpj, valor_total: nota.valor_total, lancado_pagar: nota.lancado_pagar, estoque_status: nota.estoque_status, data_emissao: nota.data_emissao } : null)
    const { data: dups } = await supabase.from('erp_nfe_recebidas_duplicatas').select('id, numero_dup, data_vencimento, valor, pagar_id, forma_pagamento, conta_bancaria_id, codigo_barras').eq('nfe_recebida_id', nfeId).order('numero_dup')
    const listaDup = (dups ?? []) as typeof parcelas
    // À VISTA AUTOMÁTICA (tela 437 · parcelas premium): nota SEM duplicatas (o XML não trouxe cobrança) e ainda
    // não lançada → o front sugere 1 parcela à vista (venc = emissão, ou hoje) com o valor total da nota, para a
    // soma já bater. NÃO persiste nada: é um rascunho na tela; o operador confere conta/forma e clica "Salvar".
    // Quando o XML já trouxe parcelas, mantém exatamente o que veio.
    if (listaDup.length === 0 && !nota?.lancado_pagar && Number(nota?.valor_total ?? 0) > 0) {
      const hoje = new Date().toISOString().slice(0, 10)
      const venc = nota?.data_emissao ? String(nota.data_emissao).slice(0, 10) : hoje
      setParcelas([{ id: 'avista', numero_dup: '1', data_vencimento: venc, valor: Number(nota?.valor_total), pagar_id: null, forma_pagamento: null, conta_bancaria_id: null, codigo_barras: null }])
    } else {
      setParcelas(listaDup)
    }
    // #573 · unidade de estoque dos produtos vinculados + fator já salvo para este fornecedor (antes o campo
    // sempre mostrava 1, mesmo com o fator aprendido)
    const prodIds = Array.from(new Set((r.itens ?? []).map((i) => i.produto_id).filter((x): x is string => !!x)))
    if (prodIds.length) {
      const { data: ps } = await supabase.from('erp_produtos').select('id, unidade').in('id', prodIds)
      setUnidadeProd(Object.fromEntries(((ps ?? []) as { id: string; unidade: string | null }[]).map((x) => [x.id, x.unidade])))
      const cnpj = String((n as { emitente_cnpj: string | null } | null)?.emitente_cnpj ?? '').replace(/\D/g, '')
      if (cnpj) {
        const { data: dp } = await supabase.from('erp_produto_depara_fornecedor').select('produto_id, fator_conversao, fornecedor_cnpj')
          .eq('company_id', companyId).in('produto_id', prodIds)
        const fs: Record<string, number> = {}
        for (const d of (dp ?? []) as { produto_id: string; fator_conversao: number | null; fornecedor_cnpj: string | null }[]) {
          if (String(d.fornecedor_cnpj ?? '').replace(/\D/g, '') === cnpj && d.fator_conversao) fs[d.produto_id] = Number(d.fator_conversao)
        }
        setFatorSalvo(fs)
      }
    }
    // §5 · contas bancárias ativas da empresa (para o seletor de conta da parcela)
    const { data: cs } = await supabase.from('erp_banco_contas').select('id, nome').eq('company_id', companyId).eq('ativo', true).order('nome')
    setContas((cs ?? []) as { id: string; nome: string }[])
  }, [nfeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // F1 · E5 · calcula o custo real do item (server) e mostra a memória de cálculo
  async function verMemoria(itemId: string) {
    const { data } = await supabase.rpc('fn_nfe_item_custo_real', { p_item_id: itemId })
    const r = data as { ok?: boolean; natureza?: string; aviso?: string | null; custo_unitario_real?: number | null; memoria?: Record<string, unknown> } | null
    if (!r?.ok) { setMsg('Não consegui calcular o custo real deste item.'); return }
    setMemoria((mm) => ({ ...mm, [itemId]: { natureza: r.natureza, aviso: r.aviso, memoria: r.memoria } }))
    setExtras((ex) => ({ ...ex, [itemId]: { ...(ex[itemId] ?? EXTRA0), custo_unitario_real: r.custo_unitario_real ?? null } }))
  }

  // NFE-F2 · E1/E6 · conferir item (recebido + motivo + gera_financeiro)
  async function conferir(itemId: string, patch: { qtd?: number; motivo?: string | null; gera?: boolean }) {
    const { data } = await supabase.rpc('fn_nfe_item_conferir', { p_item_id: itemId, p_qtd_recebida: patch.qtd ?? null, p_motivo: patch.motivo ?? null, p_gera_financeiro: patch.gera ?? null })
    const r = data as { ok?: boolean; erro?: string; recebido?: number } | null
    if (!r?.ok) { setMsg(r?.erro === 'motivo_obrigatorio' ? 'Quantidade diferente da nota — escolha o motivo (faltou/avaria/sobra/recusado).' : 'Não consegui salvar a conferência.'); return }
    await carregar()
  }
  // NFE-F2 · E2 · fator de conversão (CX→UN) no de-para: lembra por fornecedor+item e volta nas próximas notas (editável).
  // Usa fn_nfe_depara_fator_set (leva o código do item do fornecedor — #573: sem ele o 1º fator era recusado).
  // A fn_nfe_item_set_conversao (item-based, mesma memória) existe para chamadas por item_id quando preciso.
  async function salvarFator(itemId: string, produtoId: string | null, unidadeFornecedor: string | null, fator: number) {
    if (!produtoId) { setMsg('Vincule o produto antes de definir o fator.'); return }
    const { data } = await supabase.rpc('fn_nfe_depara_fator_set', { p_company_id: companyId, p_fornecedor_cnpj: notaInfo?.emitente_cnpj ?? null, p_produto_id: produtoId,
      // #573 · código do item na nota do fornecedor: sem ele, o 1º fator deste produto/fornecedor era recusado (coluna obrigatória)
      p_codigo_fornecedor: itens.find((x) => x.item_id === itemId)?.codigo_produto ?? null, p_unidade_fornecedor: unidadeFornecedor, p_fator: fator })
    const r = data as { ok?: boolean } | null
    if (!r?.ok) { setMsg('Não consegui salvar o fator.'); return }
    setMsg(`Fator salvo: 1 ${unidadeFornecedor ?? 'emb.'} = ${fator} un. Fica lembrado para este item deste fornecedor e volta nas próximas notas (sempre editável).`)
    await carregar()
  }
  // #573 · unidade de estoque do produto (litro, metro, pacote…). Muda o cadastro do produto — pede confirmação.
  async function salvarUnidade(produtoId: string | null, produtoNome: string | null, unidade: string) {
    if (!produtoId) { setMsg('Vincule o produto antes de escolher a unidade.'); return }
    const atual = unidadeProd[produtoId] ?? '—'
    if (unidade === atual) return
    if (!window.confirm(`A unidade de estoque de "${produtoNome ?? 'produto'}" passa de ${atual} para ${unidade}. Vale para o estoque e para as vendas deste produto. Continuar?`)) { await carregar(); return }
    const { error } = await supabase.from('erp_produtos').update({ unidade }).eq('id', produtoId).eq('company_id', companyId)
    if (error) { setMsg('Não consegui salvar a unidade.'); return }
    setMsg(`Unidade de estoque salva: ${unidade}.`)
    setUnidadeProd((u) => ({ ...u, [produtoId]: unidade }))
  }
  // NFE-F2 · E3 · refazer parcelas (N × a partir de uma data)
  async function refazerParcelas(num: number, primeiroVenc: string) {
    const { data } = await supabase.rpc('fn_nfe_duplicatas_refazer', { p_nfe_id: nfeId, p_num_parcelas: num, p_primeiro_venc: primeiroVenc || null })
    const r = data as { ok?: boolean; erro?: string } | null
    if (!r?.ok) { setMsg(r?.erro === 'ja_lancado' ? 'Nota já lançada — edite na tela de Contas a Pagar.' : 'Não consegui refazer as parcelas.'); return }
    setMsg(`Parcelas refeitas em ${num}×.`); await carregar()
  }

  // E4 · navega até o item N e o destaca (nota com 40 itens fica viável)
  function irParaItem(idx: number) {
    if (itens.length === 0) return
    const i = Math.max(0, Math.min(idx, itens.length - 1))
    setIdxAtual(i)
    const el = itemRefs.current[itens[i].item_id]
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  // E1 · concluir a nota (itens resolvidos → estoque → financeiro, atômico) num clique
  async function concluir() {
    setAcaoBusy('concluir'); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_nfe_recebida_concluir', { p_nfe_id: nfeId })
    setAcaoBusy(null)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string; mensagem?: string;
      indecisos?: { item: number; descricao: string }[]; sem_produto?: { item: number; descricao: string }[];
      estoque?: { itens_movidos?: number }; financeiro?: { pagar_criadas?: number; valor_total?: number } } | null
    if (!r?.ok) {
      if (r?.erro === 'itens_nao_resolvidos') {
        const itens = [...(r.indecisos ?? []), ...(r.sem_produto ?? [])]
        const lista = itens.map((f) => `#${f.item} ${f.descricao}`).join(' · ')
        setErro(`${r.mensagem ?? 'Faltam itens para decidir se vão para o estoque.'}${lista ? ' — ' + lista : ''}`)
      } else setErro('Não consegui concluir: ' + (r?.erro ?? 'falhou'))
      return
    }
    setMsg(`✅ Nota concluída — ${r.estoque?.itens_movidos ?? 0} item(ns) no estoque · ${r.financeiro?.pagar_criadas ?? 0} conta(s) a pagar.`)
    await carregar(); onChange?.(); onConcluida?.()
  }

  // #5730 · estornar a entrada lançada por engano (desfaz estoque + título a pagar + vínculos). Motivo obrigatório.
  // O banco é conservador: recusa (sem alterar nada) se o título já foi pago/conciliado ou se os itens já saíram.
  const ESTORNO_MSG: Record<string, string> = {
    motivo_obrigatorio: 'Informe o motivo do estorno.',
    nada_a_estornar: 'Esta nota não tem entrada de estoque nem título a pagar para estornar.',
    titulo_pago_ou_conciliado: 'O título a pagar desta nota já foi pago ou conciliado. Desfaça o pagamento/conciliação antes de estornar.',
    itens_movimentados_apos_entrada: 'Houve outra movimentação de estoque após esta entrada — o estorno automático poderia deixar o custo médio errado. Faça o estorno manual com o suporte.',
    estoque_insuficiente: 'O saldo atual é menor que a quantidade da entrada (itens já consumidos). Faça o estorno manual com o suporte.',
    sem_permissao: 'Você não tem permissão para estornar esta entrada.',
    nota_nao_encontrada: 'Nota não encontrada.',
  }
  async function estornarEntrada() {
    const motivo = (estornoMotivo ?? '').trim()
    if (!motivo) { setMsg('Informe o motivo do estorno.'); return }
    setAcaoBusy('estornar'); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_nfe_recebida_estornar_entrada', { p_nfe_recebida_id: nfeId, p_motivo: motivo })
    setAcaoBusy(null)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string; titulos_cancelados?: number; movimentos_estornados?: number } | null
    if (!r?.ok) { setErro(ESTORNO_MSG[r?.erro ?? ''] ?? ('Não consegui estornar: ' + (r?.erro ?? 'falhou'))); return }
    setEstornoMotivo(null)
    setMsg(`↩️ Entrada estornada — ${r.movimentos_estornados ?? 0} movimento(s) de estoque revertido(s) · ${r.titulos_cancelados ?? 0} título(s) a pagar cancelado(s). A nota voltou para "a concluir".`)
    await carregar(); onChange?.()
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function buscarProduto(termo: string) {
    setQ(termo)
    if (termo.trim().length < 2) { setRes([]); return }
    const { data } = await supabase
      .from('erp_produtos')
      .select('id, nome, codigo, ncm, estoque_atual')
      .eq('company_id', companyId)
      .eq('ativo', true)
      .ilike('nome', `%${termo.trim()}%`)
      .limit(20)
    setRes((data as Prod[]) ?? [])
  }

  async function vincular(itemId: string, produtoId: string) {
    setBusy(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_vincular', {
      p_item_id: itemId,
      p_produto_id: produtoId,
      p_fixar_depara: true,
    })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as VincularResp | null
    if (!r?.ok) { setErro(r?.erro ?? 'Erro ao vincular'); return }
    setBuscaItem(null); setQ(''); setRes([])
    await carregar()
    onChange?.()
  }

  // COM-1 · um clique: item da nota vira produto no estoque (herda EAN/NCM/custo do XML), já vinculado.
  async function criarProduto(itemId: string) {
    setBusy(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_criar_produto', {
      p_item_id: itemId, p_dados: null,
    })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; produto_id?: string } | null
    if (!r?.ok) { setErro(r?.erro ?? 'Não consegui criar o produto'); return }
    await carregar(); onChange?.()
  }

  // #11b · override do flag "movimenta estoque" por item (fn_nfe_item_set_entra_estoque, gated).
  async function setEntra(itemId: string, entra: boolean) {
    setBusy(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_set_entra_estoque', {
      p_item_id: itemId, p_entra: entra,
    })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; entra_estoque?: boolean } | null
    if (!r?.ok) { setErro(r?.erro ?? 'Não consegui alterar o item'); return }
    setItens((prev) => prev.map((x) =>
      x.item_id === itemId ? { ...x, entra_estoque: r.entra_estoque ?? entra } : x))
    onChange?.()
  }

  // #5730 · corrigir o CFOP de ENTRADA do item (uso/consumo × comercialização). fn_nfe_item_set_cfop_entrada
  // valida (começa com 1/2) e recalcula a categoria; o trigger de CFOP não sobrescreve (só dispara em UPDATE OF cfop).
  async function setCfopEntrada(itemId: string, cfop: string) {
    const novo = cfop.trim()
    if (!novo || novo === (extras[itemId]?.cfop_entrada ?? '')) return
    setBusy(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_set_cfop_entrada', { p_item_id: itemId, p_cfop_entrada: novo })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok: boolean; erro?: string; detalhe?: string; cfop_entrada?: string; categoria_codigo?: string | null; memoria_fornecedor?: boolean } | null
    if (!r?.ok) { setErro(r?.detalhe ?? (r?.erro === 'cfop_invalido' ? 'CFOP de entrada inválido (começa com 1 ou 2, 4 dígitos).' : r?.erro) ?? 'Não consegui alterar o CFOP de entrada'); return }
    setExtras((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] ?? EXTRA0), cfop_entrada: r.cfop_entrada ?? novo, categoria_codigo: r.categoria_codigo ?? null } }))
    setMsg(r.memoria_fornecedor
      ? `CFOP de entrada alterado para ${r.cfop_entrada ?? novo} e lembrado para este fornecedor+item (volta nas próximas notas, sempre editável).`
      : `CFOP de entrada do item alterado para ${r.cfop_entrada ?? novo}.`)
    onChange?.()
  }

  // §2 · lote (tela 437): marca de uma vez os itens que AINDA iriam ao estoque sem produto vinculado
  // (os que travariam o "Concluir") como "não movimenta estoque". Reusa fn_nfe_item_set_entra_estoque por item.
  // Uma nota inteira de uso/consumo vira um toque. Atualiza a tela ao fim.
  async function marcarRestantesNaoMovimenta() {
    const restantes = itens.filter((x) => movimentaEstoqueDe(x.entra_estoque, extras[x.item_id]?.cfop_entrada) && !x.produto_id)
    if (restantes.length === 0) return
    setBusy(true); setErro(null); setMsg(null)
    let feitos = 0
    for (const it of restantes) {
      const { data, error } = await supabase.rpc('fn_nfe_item_set_entra_estoque', { p_item_id: it.item_id, p_entra: false })
      const r = data as { ok?: boolean } | null
      if (error || !r?.ok) { setBusy(false); setErro('Não consegui marcar todos — tente item a item.'); await carregar(); return }
      feitos++
    }
    setBusy(false)
    setMsg(`${feitos} ${feitos === 1 ? 'item marcado' : 'itens marcados'} como "não movimenta estoque".`)
    await carregar(); onChange?.()
  }

  // RD-26 · busca de OS (por número/cliente/placa) para vincular o item da NF
  async function buscarOS(termo: string) {
    setQOS(termo)
    if (termo.trim().length < 2) { setResOS([]); return }
    const t = `%${termo.trim()}%`
    const { data } = await supabase
      .from('erp_os')
      .select('id, numero, cliente_nome, placa, status')
      .eq('company_id', companyId)
      .not('status', 'in', '(cancelada,excluida)')
      .or(`numero.ilike.${t},cliente_nome.ilike.${t},placa.ilike.${t}`)
      .order('created_at', { ascending: false })
      .limit(20)
    setResOS((data as OSLite[]) ?? [])
  }

  // Bloco A Path 1 · escolhida a OS: se a NF tem produto E a OS tem peça digitada, oferece atribuir
  // a NF a uma dessas peças (grava produto_id no diag → habilita reserva/baixa). Senão, vincula direto.
  async function escolherOS(it: Item, o: OSLite) {
    if (!it.produto_id) { await vincularOS(it.item_id, o.id, null); return }
    const { data } = await supabase
      .from('erp_os_diagnostico_item')
      .select('id, descricao, quantidade, produto_id')
      .eq('os_id', o.id)
      .eq('company_id', companyId)
      .in('tipo', ['peca', 'peça'])
      .or(`produto_id.is.null,produto_id.eq.${it.produto_id}`)
      .order('descricao')
    const todos = (data as (DiagLite & { produto_id: string | null })[]) ?? []
    // #5933 · peça da OS com 2 un. comprada em 2 NF-e: a peça já ligada a ESTE produto continua na lista
    // enquanto a soma das notas vinculadas a ela for menor que a quantidade da OS (vínculo parcial).
    const jaLigados = todos.filter((d) => d.produto_id)
    const usado: Record<string, number> = {}
    if (jaLigados.length > 0) {
      const { data: vs } = await supabase.from('erp_nfe_recebidas_itens')
        .select('id, quantidade, vinculo_origem').like('vinculo_origem', `os:${o.id}:diag:%`)
      for (const v of (vs ?? []) as { id: string; quantidade: number | null; vinculo_origem: string | null }[]) {
        if (v.id === it.item_id) continue
        const did = String(v.vinculo_origem ?? '').split(':diag:')[1]
        if (did) usado[did] = (usado[did] ?? 0) + Number(v.quantidade ?? 0)
      }
    }
    const livres = todos
      .map((d) => d.produto_id ? { ...d, saldo: Number(d.quantidade ?? 0) - (usado[d.id] ?? 0) } : d)
      .filter((d) => !d.produto_id || (d.saldo ?? 0) > 0)
    // #5933 · mesmo sem peça livre, abre o painel: o operador pode ADICIONAR o produto da nota
    // como nova peça da OS (antes caía num vínculo genérico silencioso e o produto não entrava).
    setOsSel({ itemId: it.item_id, os: o }); setDiagLivres(livres)
  }

  // #5933 · cria o produto da NF como nova peça da OS (quando ela ainda não descreve esse item).
  async function adicionarPecaOS(itemId: string, osId: string) {
    setBusy(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_nfe_item_adicionar_peca_os', { p_item_id: itemId, p_os_id: osId })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string; os_numero?: string; descricao?: string; quantidade?: number } | null
    if (!r?.ok) {
      setErro(
        r?.erro === 'os_faturada' ? 'Esta OS já está faturada — não dá para adicionar peça nova por aqui (mudaria o valor do documento). Ajuste a peça direto na OS.'
        : r?.erro === 'vincule_produto_antes' ? 'Vincule o item da nota a um produto do estoque antes de adicioná-lo à OS.'
        : r?.erro === 'os_cancelada' ? 'OS cancelada — não é possível adicionar peça.'
        : r?.erro ?? 'Não consegui adicionar a peça à OS.')
      return
    }
    setMsg(`✅ Peça "${r.descricao ?? ''}" (${Number(r.quantidade ?? 0).toLocaleString('pt-BR')}×) adicionada à OS ${r.os_numero ?? ''} apontando para o produto do estoque.`)
    setBuscaOS(null); setQOS(''); setResOS([]); setOsSel(null); setDiagLivres([])
    await carregar()
    onChange?.()
  }

  async function vincularOS(itemId: string, osId: string, diagItemId: string | null) {
    setBusy(true)
    setErro(null)
    // p_diag_item_id: quando informado e a NF tem produto, a peça digitada da OS herda o produto (Path 1)
    const { data, error } = await supabase.rpc('fn_nfe_item_vincular_os', {
      p_item_id: itemId, p_os_id: osId, p_diag_item_id: diagItemId,
    })
    setBusy(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string; os_numero?: string; diag_vinculado?: boolean; aviso?: string | null; estoque_baixado?: boolean } | null
    if (!r?.ok) { setErro(r?.erro ?? 'Erro ao vincular à OS'); return }
    // #257: todo caso em que a peça da OS NÃO foi ligada volta com `aviso` (antes era pulado em silêncio)
    if (r.diag_vinculado && r.estoque_baixado) setMsg(`✅ Peça da OS ${r.os_numero ?? ''} ligada ao produto e saída de estoque registrada (OS já faturada — valor e título não mudam).`)
    else if (r.diag_vinculado) setMsg(r.aviso ? `✅ ${r.aviso}` : '✅ Peça digitada da OS agora aponta para o produto do estoque — pronta para reserva/baixa.')
    else if (r.aviso) setMsg(`⚠️ Nota vinculada à OS ${r.os_numero ?? ''}, mas a peça da OS não foi ligada: ${r.aviso}`)
    setBuscaOS(null); setQOS(''); setResOS([]); setOsSel(null); setDiagLivres([])
    await carregar()
    onChange?.()
  }

  function chipVinculo(it: Item) {
    if (it.produto_id) {
      const sufixo = it.vinculo_origem === 'sugerido'
        ? ' (sugestão)'
        : it.vinculo_origem === 'depara'
        ? ' (de-para)'
        : ''
      return (
        <span className="text-[10.5px] px-2 py-0.5 rounded-full font-medium bg-[#F3E9DD] text-[#3D2314]">
          ✓ {it.produto_nome ?? 'vinculado'}{sufixo}
        </span>
      )
    }
    return <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#FAEEDA] text-[#BA7517] font-medium">pendente de vínculo</span>
  }

  if (loading) {
    return <div className="text-[12px] text-[#3D2314]/55 py-2">Carregando itens…</div>
  }
  if (erro) {
    return <div className="text-[12px] text-[#A32D2D] py-2">Não consegui carregar itens: {erro}</div>
  }
  if (itens.length === 0) {
    return <div className="text-[12px] text-[#3D2314]/55 py-2 italic">Sem itens — nota ainda sem XML completo.</div>
  }

  // tela 437 · decisão de estoque: PADRÃO = movimenta; "não movimenta" é a exceção (uso/consumo). Acabou o "a decidir".
  const movDe = (it: Item) => movimentaEstoqueDe(it.entra_estoque, extras[it.item_id]?.cfop_entrada)
  const resolvidoDe = (it: Item) => itemResolvido(it, extras[it.item_id]?.cfop_entrada)
  const vaiEstoque = itens.filter((x) => movDe(x)).length
  const naoMovimenta = itens.filter((x) => !movDe(x)).length
  // os que ainda travam o "Concluir": vão ao estoque mas falta vincular o produto
  const faltaVincular = itens.filter((x) => movDe(x) && !x.produto_id)
  // #1692 · resolvidos × pendentes; parcelas só aparecem se algum item gera financeiro
  const resolvidos = itens.filter(resolvidoDe)
  const geraAlgumFinanceiro = itens.some((x) => (extras[x.item_id]?.gera_financeiro ?? true) !== false)

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[12px] font-medium text-[#3D2314]">
          Conferência de entrada — {itens.length} {itens.length === 1 ? 'item' : 'itens'}
        </div>
        {vaiEstoque > 0 && (
          <span className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full bg-[#E8F4DC] text-[#3F7012] font-medium"><Package size={12} strokeWidth={1.75} /> {vaiEstoque} no estoque</span>
        )}
        {naoMovimenta > 0 && (
          <span className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full bg-[#FCEBEB] text-[#A32D2D] font-medium"><Ban size={12} strokeWidth={1.75} /> {naoMovimenta} fora do estoque</span>
        )}
        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white text-[#3D2314]/75 font-medium border border-[#3D2314]/10" data-testid="nfe-itens-resolvidos">
          ✓ {resolvidos.length} de {itens.length} resolvido(s)
        </span>
        {resolvidos.some((x) => !recolhido[x.item_id]) && (
          <button type="button" data-testid="nfe-recolher-resolvidos"
            onClick={() => setRecolhido((m) => ({ ...m, ...Object.fromEntries(resolvidos.map((x) => [x.item_id, true])) }))}
            className="text-[10.5px] px-2 py-0.5 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-white">
            Recolher os resolvidos
          </button>
        )}
      </div>
      {/* §2 · lote: nota de uso/consumo vira um toque — exclui do estoque o que ainda falta vincular */}
      {faltaVincular.length > 0 && (
        <button type="button" disabled={busy} onClick={() => void marcarRestantesNaoMovimenta()}
          className="inline-flex items-center gap-1.5 text-[11px] px-3 py-1.5 rounded-md border border-[#A32D2D]/35 text-[#A32D2D] font-medium min-h-[36px] disabled:opacity-50 hover:bg-[#FCEBEB]">
          <Ban size={13} strokeWidth={2} /> Marcar {faltaVincular.length} {faltaVincular.length === 1 ? 'restante' : 'restantes'} como &quot;não movimenta estoque&quot;
        </button>
      )}
      {/* E4 · navegação item a item (viável com 40 itens) */}
      {itens.length > 1 && (
        <div className="flex items-center gap-2 text-[11px] text-[#3D2314]/70">
          <button type="button" onClick={() => irParaItem(idxAtual - 1)} disabled={idxAtual === 0}
            className="px-2 py-1 rounded-md border border-[#3D2314]/15 hover:bg-[#3D2314]/5 disabled:opacity-40">← anterior</button>
          <span className="tabular-nums font-medium">{idxAtual + 1} de {itens.length}</span>
          <button type="button" onClick={() => irParaItem(idxAtual + 1)} disabled={idxAtual >= itens.length - 1}
            className="px-2 py-1 rounded-md border border-[#3D2314]/15 hover:bg-[#3D2314]/5 disabled:opacity-40">próximo →</button>
        </div>
      )}
      {itens.map((it, i) => recolhido[it.item_id] ? (
        // #1692 · item recolhido: uma linha só, com a situação e o botão para abrir
        <div key={it.item_id} ref={(el) => { itemRefs.current[it.item_id] = el }} data-testid={`nfe-item-recolhido-${it.item_id}`}
          className="rounded-lg border border-[#3D2314]/10 bg-white/70 px-3 py-1.5 flex items-center gap-2 text-[11.5px]">
          <span className={'inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full font-medium ' + (resolvidoDe(it) ? 'bg-[#E8F4DC] text-[#3F7012]' : 'bg-[#FAEEDA] text-[#BA7517]')}>
            {resolvidoDe(it) ? <><Check size={11} strokeWidth={2.5} /> resolvido</> : 'pendente'}
          </span>
          <span className="truncate flex-1 min-w-0 text-[#3D2314]">#{it.numero_item} {it.descricao}</span>
          <span className="inline-flex items-center gap-1 text-[10.5px] text-[#3D2314]/55 truncate max-w-[40%]">
            {!movDe(it) ? <><Ban size={11} strokeWidth={1.75} /> não movimenta</> : it.produto_nome ? <><Package size={11} strokeWidth={1.75} /> {it.produto_nome}</> : ''}
          </span>
          <button type="button" onClick={() => setRecolhido((m) => ({ ...m, [it.item_id]: false }))}
            className="text-[10.5px] px-2 py-0.5 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-[#3D2314]/5">abrir</button>
        </div>
      ) : (
        <div key={it.item_id} ref={(el) => { itemRefs.current[it.item_id] = el }} data-testid={`nfe-item-${it.item_id}`}
          className={
            'rounded-lg border p-3 bg-white ' +
            (i === idxAtual && itens.length > 1 ? 'border-[#C8941A] ring-1 ring-[#C8941A]/40' : 'border-[#3D2314]/10')
          }>
          <div className="flex justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <div className="text-[12.5px] font-medium text-[#3D2314] truncate flex-1 min-w-0">
                  {it.descricao}
                </div>
                {resolvidoDe(it) && <span className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full font-medium bg-[#E8F4DC] text-[#3F7012]"><Check size={11} strokeWidth={2.5} /> resolvido</span>}
                <button type="button" title="Recolher este item em uma linha" data-testid={`nfe-recolher-${it.item_id}`}
                  onClick={() => setRecolhido((m) => ({ ...m, [it.item_id]: true }))}
                  className="text-[10.5px] px-2 py-0.5 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-[#3D2314]/5">recolher</button>
              </div>
              <div className="text-[10.5px] text-[#3D2314]/55 mt-0.5">
                cód {it.codigo_produto} · NCM {it.ncm ?? '—'} · CFOP {it.cfop ?? '—'}
                {extras[it.item_id]?.cfop_entrada ? <> <span className="text-[#3F7012] font-medium">→ entrada {extras[it.item_id]!.cfop_entrada}</span></> : null}
              </div>
              {/* dado da NOTA (informativo, não editável): o que o fornecedor emitiu, separado da decisão do operador */}
              <div className="mt-1 inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md bg-[#3D2314]/[0.04] px-2 py-1 text-[10.5px] text-[#3D2314]/70">
                <span className="font-semibold uppercase tracking-wide text-[9.5px] text-[#3D2314]/45">Nota</span>
                <span className="text-[#3D2314]">{Number(it.quantidade ?? 0).toLocaleString('pt-BR')} {extras[it.item_id]?.unidade || 'un'} × R$ {Number(it.valor_unitario ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                <span className="text-[#3D2314]/40">= R$ {(Number(it.quantidade ?? 0) * Number(it.valor_unitario ?? 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
              </div>
              {extras[it.item_id]?.categoria_codigo && (
                <div className="text-[10.5px] text-[#3D2314]/60 mt-0.5">
                  categoria sugerida <span className="font-medium text-[#3D2314]">{extras[it.item_id]!.categoria_codigo}</span>
                </div>
              )}
              {/* NFE-F1 · E5 · custo real (item + tributos + rateio) com memória — só quando o item movimenta estoque */}
              {movDe(it) && (<>
              <div className="text-[10.5px] text-[#3D2314]/60 mt-0.5 flex items-center gap-2 flex-wrap">
                {extras[it.item_id]?.custo_unitario_real != null && (
                  <span>custo real <span className="font-medium text-[#3D2314]">R$ {Number(extras[it.item_id]!.custo_unitario_real).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>/un</span>
                )}
                <button type="button" onClick={() => void verMemoria(it.item_id)} className="text-[#BA7517] font-medium hover:underline">
                  {extras[it.item_id]?.custo_unitario_real != null ? 'recalcular · ver memória' : 'calcular custo real'}
                </button>
              </div>
              {memoria[it.item_id] && (() => {
                const mm = memoria[it.item_id]!; const d = (mm.memoria ?? {}) as Record<string, unknown>
                return (
                  <div className="text-[10px] text-[#3D2314]/70 mt-1 bg-[#FBF6EA] border border-[#3D2314]/10 rounded-md px-2 py-1.5">
                    <div>natureza <strong>{mm.natureza}</strong>{mm.aviso ? <span className="text-[#BA7517]"> · {mm.aviso === 'usando_padrao' ? 'usando config padrão (empresa sem config própria)' : mm.aviso === 'sem_vprod_nao_rateia' ? 'sem valor de produtos — frete não rateado' : mm.aviso}</span> : null}</div>
                    <div>item R$ {Number(d.valor_item ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} + tributos R$ {Number(d.tributos_custo ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} + rateio R$ {Number(d.rateio ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} − desconto R$ {Number(d.desconto ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ÷ {Number(d.quantidade ?? 1).toLocaleString('pt-BR')}</div>
                  </div>
                )
              })()}
              </>)}
              {/* NFE-F2 · conferência (tela 437): recebido só-leitura + "Registrar divergência"; gera financeiro;
                  CFOP de entrada (sempre); conversão só quando o item movimenta estoque */}
              {(() => {
                const ex = extras[it.item_id] ?? EXTRA0
                const rec = ex.quantidade_recebida ?? it.quantidade
                const div = Number(rec) !== Number(it.quantidade)
                const mov = movDe(it)
                const aberto = div || !!divAberta[it.item_id]   // já com divergência abre sozinho
                return (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10.5px] text-[#3D2314]/70">
                    {!aberto ? (
                      <span className="flex items-center gap-1">recebido<AjudaCampo chave="compras.docs_recebidos.item_qtd_recebida" />
                        <span className="font-medium text-[#3D2314]">{Number(rec).toLocaleString('pt-BR')}</span>
                        <span className="text-[#3D2314]/40">(= nota)</span>
                        <button type="button" onClick={() => setDivAberta((m) => ({ ...m, [it.item_id]: true }))}
                          className="inline-flex items-center gap-1 text-[#BA7517] font-medium hover:underline"><PencilLine size={12} strokeWidth={1.75} /> Registrar divergência</button>
                        <AjudaCampo chave="compras.docs_recebidos.item_registrar_divergencia" />
                      </span>
                    ) : (
                      <>
                        <span className="flex items-center gap-1">recebido<AjudaCampo chave="compras.docs_recebidos.item_qtd_recebida" />
                          <input type="number" step="any" defaultValue={rec}
                            onBlur={(e) => { const q = Number(e.target.value); if (q !== Number(rec)) void conferir(it.item_id, { qtd: q, motivo: Number(q) !== Number(it.quantidade) ? ex.divergencia_motivo : null }) }}
                            className="w-16 border border-[#A32D2D]/30 rounded px-1 py-0.5 text-[11px] text-[#3D2314]" />
                          <span className="text-[#3D2314]/45">de {Number(it.quantidade).toLocaleString('pt-BR')}</span>
                        </span>
                        {div ? (
                          <span className="flex items-center gap-1 text-[#A32D2D] font-medium"><AlertTriangle size={12} strokeWidth={1.75} /> motivo<AjudaCampo chave="compras.docs_recebidos.item_divergencia_motivo" />
                            <select defaultValue={ex.divergencia_motivo ?? ''} onChange={(e) => void conferir(it.item_id, { qtd: rec, motivo: e.target.value })}
                              className="border border-[#A32D2D]/40 rounded px-1 py-0.5 text-[10.5px] text-[#3D2314]">
                              <option value="">motivo…</option>
                              {MOTIVOS.map((mo) => <option key={mo} value={mo}>{mo}</option>)}
                            </select>
                          </span>
                        ) : (
                          <button type="button" onClick={() => setDivAberta((m) => ({ ...m, [it.item_id]: false }))}
                            className="text-[#3D2314]/50 hover:underline">cancelar</button>
                        )}
                      </>
                    )}
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" checked={ex.gera_financeiro !== false} onChange={(e) => void conferir(it.item_id, { gera: e.target.checked })} /> gera financeiro<AjudaCampo chave="compras.docs_recebidos.item_gera_financeiro" />
                    </label>
                    {/* #5730 · CFOP de entrada editável — define uso/consumo × comercialização (sempre visível) */}
                    <span className="flex items-center gap-1" data-testid={`nfe-cfop-entrada-${it.item_id}`}>CFOP entrada<AjudaCampo chave="compras.docs_recebidos.item_cfop_entrada" />
                      <input key={`cfe-${it.item_id}-${ex.cfop_entrada ?? ''}`} type="text" inputMode="numeric" maxLength={4}
                        defaultValue={ex.cfop_entrada ?? ''} disabled={busy} placeholder={it.cfop ? `${it.cfop[0] === '5' ? '1' : '2'}${it.cfop.slice(1)}` : '1xxx'}
                        title="CFOP da sua entrada: começa com 1 (dentro do estado) ou 2 (de fora). Ex.: uso/consumo 1407; comercialização 1403."
                        onBlur={(e) => { const c = e.target.value.trim(); if (c && c !== (ex.cfop_entrada ?? '')) void setCfopEntrada(it.item_id, c) }}
                        className="w-16 border border-[#3D2314]/15 rounded px-1 py-0.5 text-[11px] text-[#3D2314] disabled:opacity-50" />
                    </span>
                    {/* conversão (fator CX→UN + unidade de estoque) — só quando o item MOVIMENTA estoque (tela 437) */}
                    {mov && (
                    <span className="flex items-center gap-1" data-testid={`nfe-conversao-${it.item_id}`}>1 {ex.unidade || 'emb.'} da nota =<AjudaCampo chave="compras.docs_recebidos.item_fator_conversao" />
                      <input key={`f-${it.produto_id}-${fatorSalvo[it.produto_id ?? ''] ?? 1}`} type="number" step="any" min="0.000001"
                        defaultValue={fatorSalvo[it.produto_id ?? ''] ?? 1} data-testid={`nfe-fator-${it.item_id}`}
                        title="Quantas unidades do seu produto vêm em 1 unidade da nota (ex.: 1 CX = 12 LT → 12)"
                        onBlur={(e) => { const f = Number(e.target.value); if (f > 0 && f !== (fatorSalvo[it.produto_id ?? ''] ?? 1)) void salvarFator(it.item_id, it.produto_id, ex.unidade, f) }}
                        className="w-14 border border-[#3D2314]/15 rounded px-1 py-0.5 text-[11px] text-[#3D2314]" />
                      {/* #573 · unidade de estoque do produto (litro, metro, pacote…) */}
                      <AjudaCampo chave="compras.docs_recebidos.item_unidade_estoque" />
                      <select key={`u-${it.produto_id}-${unidadeProd[it.produto_id ?? ''] ?? ''}`} defaultValue={unidadeProd[it.produto_id ?? ''] ?? ''}
                        disabled={!it.produto_id} data-testid={`nfe-unidade-${it.item_id}`} title={it.produto_id ? 'Unidade de estoque do produto' : 'Vincule o produto primeiro'}
                        onChange={(e) => void salvarUnidade(it.produto_id, it.produto_nome, e.target.value)}
                        className="border border-[#3D2314]/15 rounded px-1 py-0.5 text-[11px] text-[#3D2314] disabled:opacity-50">
                        {!(unidadeProd[it.produto_id ?? ''] ?? '') && <option value="">unidade…</option>}
                        {unidadeProd[it.produto_id ?? ''] && !UNIDADES_ESTOQUE.some((u) => u.v === unidadeProd[it.produto_id ?? '']) &&
                          <option value={unidadeProd[it.produto_id ?? ''] ?? ''}>{unidadeProd[it.produto_id ?? '']}</option>}
                        {UNIDADES_ESTOQUE.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}
                      </select>
                      {ex.custo_unitario_real != null && <span className="text-[#3D2314]/45">custo/un divide pelo fator</span>}
                    </span>
                    )}
                    {/* memória por fornecedor+item: CFOP/unidade/fator lembrados, sempre editáveis (nunca travam) */}
                    {mov && it.produto_id && (
                      <span className="basis-full flex items-center gap-1 text-[10px] text-[#3D2314]/45">
                        <History size={12} strokeWidth={1.5} className="text-[#C8941A] shrink-0" />
                        CFOP de entrada, unidade e fator ficam lembrados para este fornecedor + item e voltam nas próximas notas — troque quando precisar.
                      </span>
                    )}
                  </div>
                )
              })()}
              {/* #2710 · preço de venda sugerido pelo markup padrão do produto — só quando o item movimenta estoque */}
              {it.produto_id && movDe(it) && (
                <PrecoVendaEntradaNota companyId={companyId} produtoId={it.produto_id}
                  custo={custoProdutoDaNota(extras[it.item_id]?.custo_unitario_real, it.valor_unitario, fatorSalvo[it.produto_id])}
                  motivo="Entrada da nota de compra (markup padrão)" />
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {/* tela 437 · decisão de estoque: PADRÃO = movimenta; UM toggle "Não movimenta estoque" (vermelho quando ativo).
                Nada de limbo "a decidir": o item nasce movimenta, ou fora do estoque se o CFOP for de uso/consumo. */}
            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Decisão de estoque deste item">
              {movDe(it) ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#3F7012]"><Package size={14} strokeWidth={1.75} /> Movimenta estoque</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A32D2D]"><Ban size={14} strokeWidth={1.75} /> Fora do estoque (uso/consumo)</span>
              )}
              <button
                type="button" disabled={busy}
                onClick={() => void setEntra(it.item_id, !movDe(it))}
                aria-pressed={!movDe(it)}
                title={movDe(it) ? 'Marcar como uso/consumo — fica fora do estoque, sem precisar de produto' : 'Voltar a movimentar o estoque'}
                className={
                  'inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full font-medium min-h-[32px] disabled:opacity-50 ' +
                  (!movDe(it) ? 'bg-[#A32D2D] text-white' : 'border border-[#A32D2D]/35 text-[#A32D2D] hover:bg-[#FCEBEB]')
                }
              >{!movDe(it) ? <Check size={13} strokeWidth={2.5} /> : <Ban size={13} strokeWidth={2} />} Não movimenta estoque</button>
              <AjudaCampo chave="compras.docs_recebidos.item_nao_movimenta" />
            </div>
            {/* ações de ESTOQUE (vínculo de produto/OS) — só quando o item movimenta estoque */}
            {movDe(it) ? (
              <>
                {chipVinculo(it)}
                {it.vinculo_origem?.startsWith('os:') && (
                  <span className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full bg-[#E8EEF9] text-[#2F5AA8] font-medium"><Check size={11} strokeWidth={2.5} /> vinculado à OS</span>
                )}
                <button
                  type="button"
                  onClick={() => { setBuscaItem(it.item_id); setQ(''); setRes([]) }}
                  className="text-[10.5px] px-2.5 py-1 rounded-md bg-[#C8941A] text-white font-medium hover:bg-[#A87810]"
                >
                  {it.produto_id ? 'Trocar produto' : 'Vincular produto'}
                </button>
                <button
                  type="button"
                  onClick={() => { setBuscaOS(it.item_id); setQOS(''); setResOS([]) }}
                  className="text-[10.5px] px-2.5 py-1 rounded-md border border-[#2F5AA8] text-[#2F5AA8] font-medium hover:bg-[#E8EEF9]"
                  title="Vincular esta peça a uma OS — no faturamento da OS o estoque baixa automático"
                >
                  {it.vinculo_origem?.startsWith('os:') ? 'Trocar OS' : 'Vincular à OS'}
                </button>
              </>
            ) : (
              <span className="text-[10.5px] text-[#3D2314]/55">Uso/consumo ou serviço — não entra no estoque e não precisa de produto vinculado.</span>
            )}
          </div>

          {/* COM-1 · sugestão de produto (nunca vincula sozinho — o humano confirma); só p/ item que movimenta */}
          {movDe(it) && !it.produto_id && it.sugestao && (
            <div
              className={
                it.auto_exato
                  ? 'mt-2 rounded-md border border-[#3F7012]/30 bg-[#E8F4DC]/60 p-2'
                  : 'mt-2 rounded-md border border-[#C8941A]/30 bg-[#FAEEDA]/50 p-2'
              }
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="text-[10.5px] font-medium" style={{ color: it.auto_exato ? '#3F7012' : '#BA7517' }}>
                    {it.auto_exato ? '✅ casa por ' : '💡 sugestão · '}{CRITERIO_LABEL[it.sugestao.criterio] ?? 'parecido'}
                    {!it.auto_exato && it.sugestao.score ? ` (${Math.round(it.sugestao.score * 100)}%)` : ''}
                  </div>
                  <div className="text-[12px] text-[#3D2314] truncate">{it.sugestao.nome}</div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void vincular(it.item_id, it.sugestao!.produto_id)}
                  className={
                    it.auto_exato
                      ? 'text-[10.5px] px-2.5 py-1 rounded-md bg-[#3F7012] text-white font-medium hover:bg-[#2F5510] disabled:opacity-50'
                      : 'text-[10.5px] px-2.5 py-1 rounded-md bg-[#C8941A] text-white font-medium hover:bg-[#A87810] disabled:opacity-50'
                  }
                >
                  {it.auto_exato ? 'Confirmar' : 'Usar esta'}
                </button>
              </div>
              {(it.alternativas?.length ?? 0) > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {it.alternativas!.map((a) => (
                    <button
                      key={a.produto_id}
                      type="button"
                      disabled={busy}
                      onClick={() => void vincular(it.item_id, a.produto_id)}
                      title="Usar este produto no lugar da sugestão"
                      className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#3D2314]/12 text-[#3D2314]/80 hover:border-[#C8941A] disabled:opacity-50"
                    >
                      {a.nome.length > 34 ? a.nome.slice(0, 34) + '…' : a.nome}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {movDe(it) && !it.produto_id && !it.sugestao && (
            <div className="mt-2 flex items-center gap-2 text-[10.5px] text-[#3D2314]/60">
              <span>Nenhum parecido no seu estoque.</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void criarProduto(it.item_id)}
                className="px-2.5 py-1 rounded-md bg-[#3F7012] text-white font-medium hover:bg-[#2F5510] disabled:opacity-50"
              >
                + Criar produto novo
              </button>
            </div>
          )}
          {movDe(it) && !it.produto_id && it.sugestao && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void criarProduto(it.item_id)}
              className="mt-1 text-[10.5px] text-[#3F7012] hover:underline disabled:opacity-50"
            >
              + Nenhum serve — criar produto novo
            </button>
          )}

          {movDe(it) && buscaItem === it.item_id && (
            <div className="mt-2 rounded-md bg-white border border-[#3D2314]/10 p-2">
              <div className="flex items-center gap-1 text-[10.5px] text-[#3D2314]/55 mb-1">Buscar produto</div>
              <AjudaCampo chave="compras.docs_recebidos.item_buscar_produto" />
              <input
                autoFocus
                value={q}
                onChange={(e) => void buscarProduto(e.target.value)}
                placeholder="Buscar produto pelo nome…"
                className="w-full text-[12px] border border-[#3D2314]/15 rounded-md px-2 py-1 outline-none text-[#3D2314]"
              />
              <div className="max-h-48 overflow-auto mt-1">
                {res.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void vincular(it.item_id, p.id)}
                    className="w-full text-left text-[12px] px-2 py-1 hover:bg-[#3D2314]/5 rounded text-[#3D2314] disabled:opacity-50"
                  >
                    {p.nome}{' '}
                    <span className="text-[10.5px] text-[#3D2314]/50">
                      · estoque {Number(p.estoque_atual ?? 0).toLocaleString('pt-BR')}
                    </span>
                  </button>
                ))}
                {q.length >= 2 && res.length === 0 && (
                  <div className="text-[10.5px] text-[#3D2314]/50 px-2 py-1">
                    Nenhum produto encontrado.
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => { setBuscaItem(null); setQ(''); setRes([]) }}
                className="text-[10.5px] text-[#3D2314]/55 mt-1 hover:underline"
              >
                Cancelar
              </button>
            </div>
          )}

          {movDe(it) && buscaOS === it.item_id && (
            <div className="mt-2 rounded-md bg-white border border-[#2F5AA8]/30 p-2">
              <div className="flex items-center gap-1 text-[10.5px] text-[#3D2314]/55 mb-1">Buscar ordem de serviço</div>
              <AjudaCampo chave="compras.docs_recebidos.item_buscar_os" />
              <input
                autoFocus
                value={qOS}
                onChange={(e) => void buscarOS(e.target.value)}
                placeholder="Buscar OS por número, cliente ou placa…"
                className="w-full text-[12px] border border-[#3D2314]/15 rounded-md px-2 py-1 outline-none text-[#3D2314]"
              />
              <div className="max-h-48 overflow-auto mt-1">
                {resOS.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void escolherOS(it, o)}
                    className="w-full text-left text-[12px] px-2 py-1 hover:bg-[#2F5AA8]/5 rounded text-[#3D2314] disabled:opacity-50"
                  >
                    <span className="font-medium">{o.numero}</span>{' '}
                    <span className="text-[10.5px] text-[#3D2314]/55">
                      · {o.cliente_nome ?? 'sem cliente'}{o.placa ? ` · ${o.placa}` : ''} · {o.status}
                    </span>
                  </button>
                ))}
                {qOS.length >= 2 && resOS.length === 0 && (
                  <div className="text-[10.5px] text-[#3D2314]/50 px-2 py-1">Nenhuma OS encontrada.</div>
                )}
              </div>
              {/* Bloco A Path 1 · 2º passo: atribuir esta NF a uma peça DIGITADA da OS escolhida */}
              {osSel?.itemId === it.item_id && (
                <div className="mt-2 rounded-md bg-[#F3F6FC] border border-[#2F5AA8]/25 p-2">
                  <div className="text-[11px] text-[#2F5AA8] font-medium">
                    OS {osSel.os.numero} — qual peça digitada esta nota substitui?
                  </div>
                  <div className="text-[10px] text-[#3D2314]/55 mb-1.5">
                    a peça escolhida passa a apontar para <span className="font-medium">{it.produto_nome ?? 'o produto vinculado'}</span> do estoque · o preço não muda
                  </div>
                  <div className="max-h-40 overflow-auto space-y-0.5">
                    {diagLivres.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        disabled={busy}
                        onClick={() => void vincularOS(it.item_id, osSel.os.id, d.id)}
                        className="w-full text-left text-[12px] px-2 py-1 hover:bg-white rounded text-[#3D2314] disabled:opacity-50"
                      >
                        🔧 {d.descricao}
                        {d.quantidade ? <span className="text-[10.5px] text-[#3D2314]/50"> · {Number(d.quantidade).toLocaleString('pt-BR')}×</span> : null}
                        {d.saldo != null ? <span className="text-[10.5px] text-[#2F5AA8]"> · já ligada ao estoque · falta {Number(d.saldo).toLocaleString('pt-BR')}</span> : null}
                      </button>
                    ))}
                    {/* #5933 · estado vazio: a OS não descreve esse produto (comprado em NF diferente, etc.) */}
                    {diagLivres.length === 0 && (
                      <div className="text-[10.5px] text-[#3D2314]/55 px-1 py-0.5">
                        Esta OS ainda não tem uma peça para <span className="font-medium">{it.produto_nome ?? 'este produto'}</span>. Adicione como nova peça abaixo.
                      </div>
                    )}
                  </div>
                  {/* #5933 · adicionar o produto da nota como nova peça da OS (quando ela não o descreve) */}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void adicionarPecaOS(it.item_id, osSel.os.id)}
                    className="w-full text-left text-[12px] px-2 py-1 mt-1 rounded text-[#1F7A4D] bg-[#EAF6EF] hover:bg-[#DCF0E4] font-medium disabled:opacity-50"
                  >
                    ➕ Adicionar <span className="font-semibold">{it.produto_nome ?? 'o produto'}</span> como nova peça desta OS
                  </button>
                  <span className="inline-flex items-center"><AjudaCampo chave="nfe_recebida.os_adicionar_peca" /></span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void vincularOS(it.item_id, osSel.os.id, null)}
                    className="block text-[10.5px] text-[#3D2314]/60 mt-1 hover:underline disabled:opacity-50"
                  >
                    só vincular à OS (sem peça específica)
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => { setBuscaOS(null); setQOS(''); setResOS([]); setOsSel(null); setDiagLivres([]) }}
                className="text-[10.5px] text-[#3D2314]/55 mt-1 hover:underline"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      ))}

      {/* NFE-F2 · E3 · parcelas (duplicatas do XML) — editar/refazer antes de gerar; a soma tem que bater */}
      {!notaInfo?.lancado_pagar && geraAlgumFinanceiro && (
        <ParcelasBlock parcelas={parcelas} valorNota={notaInfo?.valor_total ?? null} contas={contas}
          onRefazer={(n, venc) => void refazerParcelas(n, venc)}
          onSalvar={async (lista) => {
            const soma = lista.reduce((s, p) => s + (Number(p.valor) || 0), 0)
            if (Math.abs(soma - (notaInfo?.valor_total ?? 0)) > 0.02) { setMsg(`As parcelas somam R$ ${soma.toLocaleString('pt-BR',{minimumFractionDigits:2})} — precisa bater com o valor da nota.`); return }
            const { data } = await supabase.rpc('fn_nfe_duplicatas_editar', { p_nfe_id: nfeId, p_parcelas: lista.map((p, i) => ({ numero: String(i + 1), vencimento: p.data_vencimento, valor: p.valor, forma_pagamento: p.forma_pagamento ?? null, conta_bancaria_id: p.conta_bancaria_id ?? null, codigo_barras: p.codigo_barras ?? null })) })
            const r = data as { ok?: boolean; erro?: string; avisos_codigo_barras?: { parcela: number; codigo_barras_digitos: number }[] } | null
            if (!r?.ok) { setMsg(r?.erro === 'soma_nao_bate' ? 'A soma das parcelas não bate com o valor da nota.' : 'Não consegui salvar as parcelas.'); return }
            const avisos = r.avisos_codigo_barras ?? []
            setMsg(avisos.length > 0
              ? `Parcelas salvas. ⚠️ ${avisos.length} código(s) de barras com dígitos fora de 44/47 — confira.`
              : 'Parcelas salvas.')
            await carregar()
          }} />
      )}

      {/* tela 437 · integração só na CONCLUSÃO: um caminho único (estoque + financeiro juntos, sem duplicar o a pagar).
          Acabaram os botões soltos "Dar entrada" e "Enviar pro financeiro" — e, com eles, o estado "lançada mas não concluída". */}
      {msg && (
        <div className="text-[11.5px] px-3 py-2 rounded-md bg-[#E8F4DC] text-[#1B3608] border border-[#3F7012]/20">
          {msg}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {/* NFE-F0 · E1 · caminho único: dá entrada no estoque E gera o contas a pagar de uma vez (sem duplicar título ativo) */}
        <span className="inline-flex items-center">
          <button
            type="button"
            disabled={acaoBusy !== null}
            onClick={() => void concluir()}
            title="Dá entrada no estoque dos itens que movimentam e gera o contas a pagar da nota, de uma vez."
            className="inline-flex items-center gap-1.5 text-[12px] px-4 py-2 rounded-md bg-[#3F7012] text-white font-semibold hover:bg-[#2F5510] disabled:opacity-50 min-h-[38px]"
          >
            <CheckCircle2 size={15} strokeWidth={2} /> {acaoBusy === 'concluir' ? 'Concluindo…' : 'Concluir nota'}
          </button>
          <AjudaCampo chave="compras.docs_recebidos.acao_concluir" />
        </span>
        {faltaVincular.length > 0 && (
          <span className="text-[10.5px] text-[#BA7517]">
            {faltaVincular.length} {faltaVincular.length === 1 ? 'item vai' : 'itens vão'} ao estoque sem produto — vincule ou marque &quot;não movimenta&quot; antes de concluir.
          </span>
        )}
        {/* #5730 · só aparece quando há algo a desfazer: estoque dado e/ou título lançado */}
        {(notaInfo?.lancado_pagar || ['completo', 'parcial'].includes(notaInfo?.estoque_status ?? '')) && (
          <span className="inline-flex items-center">
            <button
              type="button"
              disabled={acaoBusy !== null}
              onClick={() => setEstornoMotivo(estornoMotivo === null ? '' : null)}
              title="Desfaz a entrada lançada por engano: reverte o estoque, cancela o título a pagar e solta os vínculos."
              className="inline-flex items-center gap-1.5 text-[11.5px] px-3 py-1.5 rounded-md border border-[#A32D2D]/40 text-[#A32D2D] font-medium hover:bg-[#FCEBEB] disabled:opacity-50 min-h-[36px]"
            >
              ↩️ Estornar entrada
            </button>
            <AjudaCampo chave="fiscal.nfe_recebidas.estornar_entrada" rota="/dashboard/fiscal/nfe-recebidas" />
          </span>
        )}
      </div>

      {/* #5730 · painel do estorno: motivo obrigatório + confirmação clara (ação de risco) */}
      {estornoMotivo !== null && (
        <div className="rounded-md border border-[#A32D2D]/30 bg-[#FCEBEB]/60 p-3 space-y-2">
          <div className="text-[12px] font-medium text-[#791F1F]">Estornar a entrada desta nota</div>
          <div className="text-[11.5px] text-[#791F1F]/90">
            Vai reverter o estoque, cancelar o título a pagar e soltar os vínculos criados pela entrada. A nota volta para
            &quot;a concluir&quot;. Não é possível se o título já foi pago/conciliado ou os itens já saíram.
          </div>
          <textarea
            data-ajuda="fiscal.nfe_recebidas.estornar_entrada"
            value={estornoMotivo}
            onChange={(e) => setEstornoMotivo(e.target.value)}
            placeholder="Motivo do estorno (obrigatório) — ex.: entrada duplicada, XML com dados errados…"
            rows={2}
            className="w-full text-[12px] rounded-md border border-[#A32D2D]/30 bg-white px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#A32D2D]/40"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={acaoBusy !== null || !estornoMotivo.trim()}
              onClick={() => void estornarEntrada()}
              className="inline-flex items-center gap-1.5 text-[11.5px] px-3 py-1.5 rounded-md bg-[#A32D2D] text-white font-medium hover:bg-[#8A2525] disabled:opacity-50 min-h-[36px]"
            >
              {acaoBusy === 'estornar' ? 'Estornando…' : 'Confirmar estorno'}
            </button>
            <button
              type="button"
              disabled={acaoBusy !== null}
              onClick={() => setEstornoMotivo(null)}
              className="text-[11.5px] px-3 py-1.5 rounded-md border border-[#3D2314]/20 text-[#3D2314]/80 hover:bg-[#3D2314]/5 min-h-[36px]"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* NFE-F0 · E3 · anexos na nota (boleto, comprovante, foto) — reusa o <AnexosCard> (vínculo 'nfe') */}
      <AnexosCard companyId={companyId} vinculoTipo="nfe" vinculoId={nfeId} />
    </div>
  )
}

// NFE-F2 · E3 · bloco de parcelas (duplicatas): editar valor/vencimento, adicionar/remover, refazer N×.
// A soma tem que bater com o valor da nota — o botão salvar avisa/bloqueia se não bater.
type Parcela = { id?: string; numero_dup: string | null; data_vencimento: string | null; valor: number | null; pagar_id?: string | null; forma_pagamento?: string | null; conta_bancaria_id?: string | null; codigo_barras?: string | null; valorTexto?: string }
// #5660 · aceita vírgula pt-BR em valor monetário. Usa a fonte única parseNumBR (RD-52, src/lib/num.ts),
// que também trata milhar ("1.234,56" -> 1234.56) — antes o replace(',','.') simples quebrava nesses casos.
const numOrNull = (s: string): number | null => parseNumBR(s)
const FORMAS_PAGTO = ['boleto', 'pix', 'transferencia', 'cartao_credito', 'cartao_debito', 'dinheiro', 'cheque']
function ParcelasBlock({ parcelas, valorNota, contas, onRefazer, onSalvar }: {
  parcelas: Parcela[]; valorNota: number | null; contas: { id: string; nome: string }[]
  onRefazer: (num: number, primeiroVenc: string) => void
  onSalvar: (lista: Parcela[]) => void | Promise<void>
}) {
  const [lista, setLista] = useState<Parcela[]>(parcelas)
  const [num, setNum] = useState('1')
  const [primeiro, setPrimeiro] = useState('')
  const [salvando, setSalvando] = useState(false)
  useEffect(() => { setLista(parcelas) }, [parcelas]) // eslint-disable-line react-hooks/set-state-in-effect
  const soma = lista.reduce((s, p) => s + (Number(p.valor) || 0), 0)
  const nota = valorNota ?? 0
  const diff = Math.round((nota - soma) * 100) / 100
  const bate = Math.abs(diff) <= 0.02
  const brl = (n: number) => 'R$ ' + Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
  function patch(i: number, p: Partial<Parcela>) { setLista((a) => a.map((x, idx) => (idx === i ? { ...x, ...p } : x))) }
  async function salvar() {
    setSalvando(true)
    try { await onSalvar(lista.map((p) => { const { valorTexto: _vt, ...rest } = p; return rest })) }
    finally { setSalvando(false) }
  }
  const inputBase = 'rounded-lg border border-[#3D2314]/15 bg-white px-2.5 py-1.5 text-[12px] text-[#3D2314] transition-colors focus:border-[#C8941A] focus:ring-2 focus:ring-[#C8941A]/15 outline-none'
  return (
    <div className="mt-3 rounded-xl border border-[#3D2314]/12 bg-[#FCFBF8] p-4 shadow-[0_1px_2px_rgba(61,35,20,0.04)]">
      {/* Cabeçalho da seção */}
      <div className="flex items-start gap-2.5 mb-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#C8941A]/12 text-[#C8941A]"><Receipt size={17} strokeWidth={1.5} /></span>
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold text-[#3D2314] leading-tight">Parcelas do financeiro</div>
          <div className="text-[11px] text-[#3D2314]/55 leading-snug mt-0.5">Confira vencimento, conta e forma de pagamento. A soma precisa bater com o valor da nota antes de gerar o contas a pagar.</div>
        </div>
      </div>

      {/* Dividir em Nx — ferramenta compacta */}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 rounded-lg bg-[#C8941A]/[0.06] border border-[#C8941A]/15 px-3 py-2.5 mb-3">
        <label className="flex flex-col gap-1 text-[10.5px] font-medium text-[#3D2314]/65">
          <span className="flex items-center gap-0.5">Dividir em<AjudaCampo chave="compras.docs_recebidos.parcela_refazer_qtd" /></span>
          <span className="flex items-center gap-1">
            <input type="number" min="1" value={num} onChange={(e) => setNum(e.target.value)} className={inputBase + ' w-16 text-center'} />
            <span className="text-[12px] text-[#3D2314]/60">parcela(s)</span>
          </span>
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] font-medium text-[#3D2314]/65">
          <span className="flex items-center gap-0.5">1º vencimento<AjudaCampo chave="compras.docs_recebidos.parcela_primeiro_venc" /></span>
          <input type="date" value={primeiro} onChange={(e) => setPrimeiro(e.target.value)} className={inputBase} />
        </label>
        <button type="button" onClick={() => onRefazer(Math.max(1, Number(num) || 1), primeiro)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#C8941A] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#B07F14] min-h-[36px]">
          <RotateCcw size={14} strokeWidth={2} /> Refazer
        </button>
      </div>

      {lista.length === 0 ? (
        /* Estado vazio acolhedor — não é erro */
        <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-[#3D2314]/15 bg-white px-4 py-6 text-center">
          <Wallet size={22} strokeWidth={1.5} className="text-[#3D2314]/30" />
          <div className="text-[12px] font-medium text-[#3D2314]/70">Nenhuma parcela ainda</div>
          <div className="text-[11px] text-[#3D2314]/50 max-w-[22rem]">Use <span className="font-medium text-[#3D2314]/70">Dividir em</span> acima para gerar as parcelas, ou adicione uma manualmente.</div>
          <button type="button" onClick={() => setLista([{ numero_dup: '1', data_vencimento: null, valor: nota || null }])} className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[#3F7012]/25 bg-[#3F7012]/[0.06] px-3 py-1.5 text-[11.5px] font-semibold text-[#3F7012] hover:bg-[#3F7012]/10">
            <Plus size={14} strokeWidth={2} /> Adicionar parcela
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Legenda das colunas (RD-95 · "?" em cada campo editável) — some no celular, vira rótulo por campo */}
          <div className="hidden sm:grid grid-cols-[1.5rem_8.5rem_7rem_8rem_1fr_9rem_2rem] items-center gap-2 px-1 text-[10px] font-medium uppercase tracking-wide text-[#3D2314]/45">
            <span>#</span>
            <span className="flex items-center gap-0.5">Vencimento<AjudaCampo chave="compras.docs_recebidos.parcela_vencimento" /></span>
            <span className="flex items-center gap-0.5 justify-end">Valor<AjudaCampo chave="compras.docs_recebidos.parcela_valor" /></span>
            <span className="flex items-center gap-0.5">Forma<AjudaCampo chave="compras.docs_recebidos.parcela_forma" /></span>
            <span className="flex items-center gap-0.5">Conta<AjudaCampo chave="compras.docs_recebidos.parcela_conta" /></span>
            <span className="flex items-center gap-0.5">Cód. barras<AjudaCampo chave="compras.docs_recebidos.parcela_codigo_barras" /></span>
            <span></span>
          </div>
          {lista.map((p, i) => (
            <div key={p.id ?? i} data-ajuda="compras.docs_recebidos.parcela_vencimento" className="grid grid-cols-[1.5rem_1fr_1fr] sm:grid-cols-[1.5rem_8.5rem_7rem_8rem_1fr_9rem_2rem] items-center gap-2 rounded-lg border border-[#3D2314]/8 bg-white px-2 py-2 sm:border-transparent sm:bg-transparent sm:px-1 sm:py-0.5 sm:rounded-none">
              <span className="row-start-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#3D2314]/[0.06] text-[10px] font-semibold text-[#3D2314]/55">{i + 1}</span>
              <input type="date" aria-label="Vencimento da parcela" value={p.data_vencimento ?? ''} onChange={(e) => patch(i, { data_vencimento: e.target.value })} className={inputBase + ' w-full'} />
              <input type="text" inputMode="decimal" aria-label="Valor da parcela" value={p.valorTexto ?? (p.valor != null ? String(p.valor).replace('.', ',') : '')} onChange={(e) => patch(i, { valorTexto: e.target.value, valor: numOrNull(e.target.value) })} onBlur={() => patch(i, { valorTexto: undefined })} placeholder="0,00" className={inputBase + ' w-full text-right font-medium'} />
              {/* forma, conta e código de barras — opcionais; chegam completos no contas a pagar */}
              <select aria-label="Forma de pagamento" value={p.forma_pagamento ?? ''} onChange={(e) => patch(i, { forma_pagamento: e.target.value || null })} className={inputBase + ' w-full'}>
                <option value="">Forma…</option>
                {FORMAS_PAGTO.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select aria-label="Conta que paga esta parcela" value={p.conta_bancaria_id ?? ''} onChange={(e) => patch(i, { conta_bancaria_id: e.target.value || null })} className={inputBase + ' w-full'}>
                <option value="">Conta…</option>
                {contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
              <input type="text" inputMode="numeric" aria-label="Código de barras" value={p.codigo_barras ?? ''} onChange={(e) => patch(i, { codigo_barras: e.target.value })} placeholder="código de barras" title="Linha digitável (47) ou arrecadação (44) — avisa se não bater, não bloqueia" className={inputBase + ' w-full'} />
              <button type="button" aria-label={`Remover parcela ${i + 1}`} onClick={() => setLista((a) => a.filter((_, idx) => idx !== i))} className="justify-self-end flex h-8 w-8 items-center justify-center rounded-lg text-[#A32D2D]/70 hover:bg-[#A32D2D]/10 hover:text-[#A32D2D]">
                <Trash2 size={15} strokeWidth={1.75} />
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setLista((a) => [...a, { numero_dup: null, data_vencimento: null, valor: null }])} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#3F7012] hover:underline">
            <Plus size={14} strokeWidth={2} /> Adicionar parcela
          </button>
        </div>
      )}

      {/* Rodapé: soma destacada + salvar */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#3D2314]/8 pt-3">
        <span className={'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-semibold ' + (bate ? 'bg-[#E8F4DC] text-[#2F5510]' : 'bg-[#FBEBD4] text-[#8A5A0E]')}>
          {bate ? <Check size={14} strokeWidth={2.5} /> : <AlertTriangle size={14} strokeWidth={2} />}
          {bate
            ? <>Soma {brl(soma)} · confere com a nota</>
            : <>Soma {brl(soma)} · {diff > 0 ? `faltam ${brl(diff)}` : `passou ${brl(-diff)}`} (nota {brl(nota)})</>}
        </span>
        <button type="button" disabled={!bate || salvando} onClick={() => void salvar()} className="inline-flex items-center gap-1.5 rounded-lg bg-[#3F7012] px-4 py-2 text-[12px] font-semibold text-white hover:bg-[#2F5510] disabled:opacity-40 min-h-[38px]">
          <Check size={15} strokeWidth={2} /> {salvando ? 'Salvando…' : 'Salvar parcelas'}
        </button>
      </div>
    </div>
  )
}
