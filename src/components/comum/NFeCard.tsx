'use client'

// FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1
// Card "NF-E DO PRODUTO" no pedido · espelha o card NFS-e (#287).
// 4 estados (sem nota · processando · autorizada · rejeitada) ·
// emissao via POST /api/fiscal/nfe/emitir com ambiente='homologacao' ·
// vincula pedido<->NF-e via fn_pedido_nfe_marcar_emitida apos sucesso.
// Pedido Jordana 20/10 (FCR): antes de emitir, mostra o texto FINAL das Informações Complementares (observação do
// pedido + textos legais), editável, com o contador do limite do campo (a nota não sai acima do limite).

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { conferirAntecipacaoNota, chavesAntecipacaoUnicas } from '@/lib/fiscal/rtcAntecipacao'   // RD-107 · grupo VD
import { PRE_REQUISITOS_ANTECIPACAO, chavesAntecipacaoDoPedido, pendenciasEmissaoAntecipacao, type NotaEmitidaResumo } from '@/lib/fiscal/rtcNotaDebitoAntecipacao'
import { baixarEspelhoNFePdf, type EspelhoNota } from '@/lib/fiscal/espelhoPdf'
import ProdutoForm, { type Produto as ProdutoCad } from '@/components/cadastros/ProdutoForm'
import { OperacaoFornecimentoNFe, OPERACAO_FORNECIMENTO_VAZIA, type ValorOperacaoFornecimento } from '@/components/fiscal/OperacaoFornecimentoNFe'
import { conferirOperacaoFornecimento } from '@/lib/fiscal/rtcIndOp'

// CEO 01/12 (ajuste #7254) · item avulso do pedido p/ cadastrar e vincular direto do card de emissão.
type AvulsoItem = { id: string; produto_nome: string | null; unidade: string | null; preco_unitario: number | null }

interface Props {
  companyId: string
  pedidoId: string
  // FEAT-NFE-PRODUTO-3-PRODUCAO-v1
  // forcarHomologacao=true mantem comportamento NFe-2 (banner amarelo + override)
  // por default = false → usa ambiente da config (producao em KGF) com confirmacao explicita
  forcarHomologacao?: boolean
}

interface NFeDados {
  tem_produto?: boolean
  valor_produtos?: number
  ja_emitida?: boolean
  nfe_existente?: { id: string; numero: string | null; status: string; danfe_url: string | null } | null
  // CEO 01/12 · itens do pedido (fn_pedido_nfe_dados já os devolve): o item AVULSO vem com produto_id null e ncm vazio.
  itens?: Array<{ produto_id?: string | null; descricao?: string | null; ncm?: string | null }>
  erro?: string
}

interface NFeUltima {
  id: string
  numero: string | null
  status: string
  danfe_url: string | null
  xml_url: string | null
  motivo_rejeicao: string | null
  provider_reference: string | null
}

interface PreviaInfCpl {
  original: string
  limite: number
  // #11424 (revisão) · alerta visível quando a empresa optou pelo crédito de ICMS do Simples e o mês da nota não
  // está lançado (a nota sai com o último valor conhecido). Faixa amarela, não bloqueia.
  avisoCreditoSN?: string | null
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
  amber: '#C88A1A',
  amberBg: '#FFF8E1',
  red: '#EF4444',
  redBg: '#FEE2E2',
}

const fmtBRL = (v: number | null | undefined) =>
  v == null ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function NFeCard({ companyId, pedidoId, forcarHomologacao = false }: Props) {
  const [dados, setDados] = useState<NFeDados | null>(null)
  const [ultima, setUltima] = useState<NFeUltima | null>(null)
  const [emitindo, setEmitindo] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // Informações Complementares: prévia (texto composto pelo servidor) + texto editado na tela
  const [previa, setPrevia] = useState<PreviaInfCpl | null>(null)
  // #9724 (decisão B) · nota MONTADA (previa.nota) p/ o espelho em PDF (não transmite, não numera)
  const [notaMontada, setNotaMontada] = useState<EspelhoNota | null>(null)
  const [espelhoErro, setEspelhoErro] = useState<string | null>(null)
  const [textoInfCpl, setTextoInfCpl] = useState('')
  const [previaErro, setPreviaErro] = useState<string | null>(null)
  // RD-107 · NT 2025.002 v1.60 B25d/F01: código 010104/010105 + local de retirada, só por escolha manual.
  const [operacaoForn, setOperacaoForn] = useState<ValorOperacaoFornecimento>(OPERACAO_FORNECIMENTO_VAZIA)
  const previaPedida = useRef(false)
  // itens avulsos (produto sem cadastro) do pedido — para o "Cadastrar e vincular"; e o item em cadastro agora.
  const [avulsoItens, setAvulsoItens] = useState<AvulsoItem[]>([])
  const [cadastrarItem, setCadastrarItem] = useState<AvulsoItem | null>(null)
  // RD-107 · NT 2025.002 v1.60 grupo VD: chaves das NF-e de antecipação de pagamento (adiantamento) deste pedido,
  // para abater as parcelas já faturadas (art. 10 § 4º). Uma por linha; vazio = a nota sai sem o grupo, como hoje.
  const [textoAntecipacao, setTextoAntecipacao] = useState('')
  // RD-107 · notas de adiantamento (débito 06) AUTORIZADAS deste pedido: a nota de entrega cita sozinha (o servidor também
  // junta, não depende da tela). Sem a coluna tipo_nota_debito ainda (migration pendente) a lista fica vazia.
  const [chavesAutomaticas, setChavesAutomaticas] = useState<string[]>([])
  const pendenciasAdiantamento = pendenciasEmissaoAntecipacao(PRE_REQUISITOS_ANTECIPACAO)
  const chavesAntecipacao = chavesAntecipacaoUnicas(textoAntecipacao.split(/[\n,;]+/))
  const falhasAntecipacao = conferirAntecipacaoNota({ modelo: 55, chaves: textoAntecipacao.split(/[\n,;]+/) })

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro(null)
    const [dadosRes, ultRes, avRes, debRes] = await Promise.all([
      supabase.rpc('fn_pedido_nfe_dados', { p_pedido_id: pedidoId }),
      supabase
        .from('erp_nfe_emitidas')
        .select('id,numero,status,danfe_url,xml_url,motivo_rejeicao,provider_reference')
        .eq('pedido_id', pedidoId)
        .neq('finalidade', 'debito')   // RD-107 · a nota de adiantamento do pedido não é a "última nota" da entrega
        .order('criado_em', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('erp_pedidos_itens')
        .select('id,produto_nome,unidade,preco_unitario')
        .eq('pedido_id', pedidoId).eq('tipo_item', 'produto').eq('avulso', true).is('produto_id', null)
        .order('ordem', { ascending: true }),
      supabase
        .from('erp_nfe_emitidas')
        .select('chave,status,finalidade,tipo_nota_debito,modelo')
        .eq('pedido_id', pedidoId).eq('finalidade', 'debito').eq('tipo_nota_debito', '06').eq('status', 'autorizada'),
    ])
    setChavesAutomaticas(debRes.error ? [] : chavesAntecipacaoDoPedido((debRes.data ?? []) as NotaEmitidaResumo[]))
    setDados(dadosRes.data as NFeDados | null)
    setUltima(ultRes.data as NFeUltima | null)
    setAvulsoItens((avRes.data as AvulsoItem[] | null) ?? [])
    setCarregando(false)
  }, [pedidoId])

  // CEO 01/12 (ajuste #7254) · liga o item avulso ao produto recém-cadastrado e recarrega (o NCM passa a vir do cadastro).
  async function vincularItem(itemId: string, produtoId: string) {
    const { data, error } = await supabase.rpc('fn_pedido_item_vincular_cadastro', { p_item_id: itemId, p_produto_id: produtoId, p_servico_id: null })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r || r.ok === false) { setErro(error?.message ?? r?.erro ?? 'Não foi possível vincular o item ao cadastro.'); return }
    setCadastrarItem(null)
    await carregar()
  }

  useEffect(() => { void carregar() }, [carregar])

  // FIX-NFE-CONSULTAR-STATUS-v1 · botao "Atualizar status" agora consulta a SEFAZ
  // via /api/fiscal/nfe/consultar/[id] (rota que ja atualiza o banco) ·
  // depois relê o banco. Sem id ainda, so relê o banco.
  const atualizarStatus = useCallback(async () => {
    if (!ultima?.id) { await carregar(); return }
    setCarregando(true)
    try {
      await authFetch(`/api/fiscal/nfe/consultar/${ultima.id}`, { method: 'GET' })
    } catch { /* segue · carregar() rele do banco */ }
    await carregar()
  }, [ultima?.id, carregar])

  const carregarPrevia = useCallback(async () => {
    try {
      const res = await authFetch('/api/fiscal/nfe/emitir', {
        method: 'POST',
        body: JSON.stringify({ companyId, pedidoId, apenasPrevia: true }),
      })
      const json = await res.json()
      if (!res.ok || json?.ok === false || !json?.previa) {
        setPreviaErro(json?.mensagem ?? json?.message ?? `HTTP ${res.status}`)
        setNotaMontada(null)
      } else {
        const texto = String(json.previa.informacoesComplementares ?? '')
        setPrevia({ original: texto, limite: Number(json.previa.limite) || 5000, avisoCreditoSN: json.previa.avisoCreditoSN ?? null })
        setTextoInfCpl(texto)
        setNotaMontada((json.previa.nota ?? null) as EspelhoNota | null)
      }
    } catch (e) {
      setPreviaErro(e instanceof Error ? e.message : 'Falha ao montar o texto da nota')
      setNotaMontada(null)
    }
  }, [companyId, pedidoId])

  const podeEmitir = !!dados?.tem_produto && (!ultima || ['rejeitada', 'erro', 'cancelada', 'denegada'].includes(ultima.status))
  useEffect(() => {
    if (!podeEmitir || previaPedida.current) return
    previaPedida.current = true
    void carregarPrevia()
  }, [podeEmitir, carregarPrevia])
  const carregandoPrevia = podeEmitir && !previa && !previaErro

  const excedeInfCpl = !!previa && textoInfCpl.trim().length > previa.limite
  const falhasOperacaoForn = conferirOperacaoFornecimento({ modelo: 55, codigo: operacaoForn.codigo, retirada: operacaoForn.retirada }).map((f) => f.mensagem)

  async function emitir() {
    if (falhasOperacaoForn.length) {
      setErro(falhasOperacaoForn.join(' '))
      return
    }
    if (excedeInfCpl) {
      setErro(`As informações complementares passam do limite de ${previa?.limite} caracteres. Encurte o texto antes de emitir.`)
      return
    }
    // CEO 01/12 · item avulso (sem cadastro) não tem NCM: a SEFAZ rejeita. Pede o cadastro ANTES de transmitir —
    // não bloqueia o pedido, só a emissão da nota. O caminho é "Salvar no catálogo" no orçamento (NCM + CFOP).
    const semNcm = (dados?.itens ?? []).filter((i) => !i.produto_id && !String(i.ncm ?? '').trim())
    if (semNcm.length > 0) {
      setErro(`Item avulso sem NCM: ${semNcm.map((i) => i.descricao || 'item').join(', ')}. Cadastre-o pelo botão "Salvar no catálogo" no orçamento, informando o NCM e o CFOP, e emita a NF-e depois.`)
      return
    }
    // FEAT-NFE-PRODUTO-3-PRODUCAO-v1
    // Trava de confirmacao (Pilar 1) quando NAO e homologacao · evita
    // emissao acidental com valor fiscal real
    if (!forcarHomologacao) {
      const ok = window.confirm(
        'Esta NF-e tem VALOR FISCAL REAL e será enviada à SEFAZ em nome da empresa.\n\n' +
        'Confirmar emissão?'
      )
      if (!ok) return
    }
    setEmitindo(true)
    setErro(null)
    try {
      // body so envia ambiente quando forcarHomologacao=true · NF-3 default:
      // sem campo ambiente → motor usa config (producao em KGF)
      const payload: { companyId: string; pedidoId: string; ambiente?: 'homologacao'; informacoesComplementares?: string; operacaoFornecimento?: ValorOperacaoFornecimento; chavesAntecipacao?: string[] } = {
        companyId, pedidoId,
      }
      if (operacaoForn.codigo) payload.operacaoFornecimento = operacaoForn
      if (chavesAntecipacao.length) payload.chavesAntecipacao = chavesAntecipacao
      if (forcarHomologacao) payload.ambiente = 'homologacao'
      // só manda o texto quando a prévia carregou: sem prévia, o servidor compõe como sempre
      if (previa) payload.informacoesComplementares = textoInfCpl
      const res = await authFetch('/api/fiscal/nfe/emitir', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      // FIX-NFE-CONSULTAR-STATUS-v1 · 'processando' = autorizacao assincrona da Focus
      // nao e erro · estado neutro · re-fetcha dados e libera UI
      if (json?.status === 'processando') {
        setErro(null)
        await carregar()
        setEmitindo(false)
        return
      }
      if (!res.ok || json?.ok === false) {
        const msg = json?.mensagem ?? json?.message ?? json?.error ?? `HTTP ${res.status}`
        const det = json?.details?.body ?? json?.details ?? null
        setErro(det ? `${msg}\n\n${JSON.stringify(det, null, 2)}` : msg)
        setEmitindo(false)
        return
      }
      if (json?.providerReference) {
        await supabase.rpc('fn_pedido_nfe_marcar_emitida', {
          p_pedido_id: pedidoId,
          p_provider_reference: json.providerReference,
        })
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na emissao')
      setEmitindo(false)
      return
    }
    setEmitindo(false)
    await carregar()
  }

  if (!dados || !dados.tem_produto) return null

  // CEO 01/12 · itens avulsos (sem cadastro) sem NCM — a NF-e pede o NCM/CFOP antes de emitir.
  const avulsoSemFiscal = (dados.itens ?? []).filter((i) => !i.produto_id && !String(i.ncm ?? '').trim())

  const status = ultima?.status
  const eAutorizada = status === 'autorizada'
  const eProcessando = status === 'processando'
  const eRejeitada = status === 'rejeitada' || status === 'erro' || status === 'cancelada' || status === 'denegada'
  const semNota = !ultima
  const eTeste = forcarHomologacao

  const btnAtualizar = (
    <button
      type="button"
      onClick={() => void atualizarStatus()}
      disabled={carregando}
      data-testid="nfe-pedido-atualizar"
      style={{
        fontSize: 11, padding: '4px 10px', borderRadius: 6,
        border: `1px solid ${C.border}`, background: 'transparent',
        color: C.espressoM, cursor: carregando ? 'not-allowed' : 'pointer',
        alignSelf: 'flex-start',
      }}
    >
      {carregando ? 'Atualizando…' : '↻ Atualizar status'}
    </button>
  )

  // #9724 (decisão B) · baixa o PDF da nota MONTADA marcado "PRÉVIA — SEM VALOR FISCAL" (não transmite, não numera)
  const btnEspelho = (
    <button
      type="button"
      disabled={!notaMontada || emitindo}
      data-testid="nfe-pedido-espelho"
      onClick={async () => {
        if (!notaMontada) return
        try {
          setEspelhoErro(null)
          await baixarEspelhoNFePdf(notaMontada, {
            empresa: null,
            emitidoEmISO: new Date().toISOString(),
            modelo: 'nfe55',
            informacoesComplementares: previa ? textoInfCpl : null,
          })
        } catch {
          setEspelhoErro('Não foi possível gerar o espelho em PDF. Tente novamente.')
        }
      }}
      title={notaMontada ? 'Baixa um PDF da nota montada marcado como PRÉVIA — SEM VALOR FISCAL. Não transmite nem numera.' : 'Montando a prévia da nota…'}
      style={{
        fontSize: 11, padding: '4px 10px', borderRadius: 6,
        border: `1px solid ${C.border}`, background: 'transparent',
        color: C.espressoM, cursor: (!notaMontada || emitindo) ? 'not-allowed' : 'pointer',
        alignSelf: 'flex-start', opacity: (!notaMontada || emitindo) ? 0.5 : 1,
      }}
    >
      Baixar espelho (PDF)
    </button>
  )

  const secaoOperacaoForn = (
    <OperacaoFornecimentoNFe valor={operacaoForn} onChange={setOperacaoForn} desabilitado={emitindo} falhas={operacaoForn.codigo ? falhasOperacaoForn : []} />
  )

  // RD-107 · grupo VD (NT 2025.002 v1.60): notas de adiantamento que esta nota de entrega abate.
  const secaoAntecipacao = (
    <div data-testid="nfe-pedido-antecipacao" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: C.espresso }}>
          Notas de adiantamento deste pedido (opcional)
          <AjudaCampo chave="otc.nfe.notas_antecipacao" rota="/dashboard/commerce/otc" />
        </span>
        <textarea
          data-testid="nfe-pedido-antecipacao-chaves"
          value={textoAntecipacao}
          onChange={(e) => setTextoAntecipacao(e.target.value)}
          disabled={emitindo}
          rows={2}
          placeholder="Cole a chave de acesso (44 posições) de cada nota de adiantamento já autorizada, uma por linha"
          style={{ width: '100%', fontSize: 12, padding: 8, borderRadius: 6, border: `1px solid ${C.border}`, fontFamily: 'monospace', resize: 'vertical' }}
        />
      </label>
      {chavesAutomaticas.length > 0 && (
        <p data-testid="nfe-pedido-antecipacao-automaticas" style={{ fontSize: 11, color: C.espressoM, margin: 0, fontFamily: 'monospace', wordBreak: 'break-all' }}>
          Já citadas sozinhas (notas de adiantamento autorizadas deste pedido): {chavesAutomaticas.join(', ')}
        </p>
      )}
      <div data-testid="nfe-pedido-nota-adiantamento" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 8, borderRadius: 8, border: `1px dashed ${C.border}` }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: C.espresso }}>
          Nota de adiantamento
          <AjudaCampo chave="otc.nfe.nota_adiantamento" rota="/dashboard/commerce/otc" />
        </span>
        <button
          type="button"
          disabled={pendenciasAdiantamento.length > 0}
          data-testid="nfe-pedido-emitir-adiantamento"
          title={pendenciasAdiantamento.join(' ')}
          style={{ fontSize: 12, padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.border}`, background: 'transparent', color: C.espressoM, cursor: 'not-allowed', alignSelf: 'flex-start', opacity: 0.6 }}
        >
          Emitir nota de adiantamento
        </button>
        {pendenciasAdiantamento.length > 0 && (
          <ul data-testid="nfe-pedido-adiantamento-pendencias" style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: C.espressoM }}>
            {pendenciasAdiantamento.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
      </div>
      {falhasAntecipacao.length > 0 && (
        <p data-testid="nfe-pedido-antecipacao-erro" style={{ fontSize: 11, color: C.red, margin: 0 }}>
          {falhasAntecipacao.map((f) => f.mensagem).join(' ')}
        </p>
      )}
    </div>
  )

  const secaoInfCpl = (
    <div data-testid="nfe-pedido-infcpl" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: C.espresso }}>
          Informações complementares da nota
          <AjudaCampo chave="otc.nfe.informacoes_complementares" rota="/dashboard/commerce/otc" />
        </span>
        <textarea
          data-testid="nfe-pedido-infcpl-texto"
          value={textoInfCpl}
          onChange={(e) => setTextoInfCpl(e.target.value)}
          disabled={!previa || emitindo}
          rows={4}
          placeholder={carregandoPrevia ? 'Montando o texto da nota…' : 'Sem informações complementares'}
          style={{
            width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, fontSize: 12, lineHeight: 1.5,
            border: `1px solid ${excedeInfCpl ? C.red : C.border}`, color: C.espresso, background: C.white, resize: 'vertical',
          }}
        />
      </label>
      {previa?.avisoCreditoSN && (
        <div
          data-testid="nfe-pedido-aviso-credito-sn"
          style={{ fontSize: 12, color: '#8A5A08', background: '#FDF6E3', border: '1px solid rgba(200,148,26,0.4)', padding: '8px 10px', borderRadius: 8 }}
        >
          ⚠️ {previa.avisoCreditoSN}
        </div>
      )}
      {previa && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span data-testid="nfe-pedido-infcpl-contador" style={{ fontSize: 11, fontWeight: excedeInfCpl ? 700 : 400, color: excedeInfCpl ? C.red : C.espressoM }}>
            {textoInfCpl.trim().length} / {previa.limite} caracteres{excedeInfCpl ? ' — acima do limite da NF-e, encurte para emitir' : ''}
          </span>
          {textoInfCpl !== previa.original && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                onClick={() => setTextoInfCpl(previa.original)}
                data-testid="nfe-pedido-infcpl-restaurar"
                style={{ fontSize: 11, padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.border}`, background: 'transparent', color: C.espressoM, cursor: 'pointer' }}
              >
                Voltar ao texto automático
              </button>
              <AjudaCampo chave="otc.nfe.informacoes_complementares_restaurar" rota="/dashboard/commerce/otc" />
            </span>
          )}
        </div>
      )}
      {previaErro && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: C.espressoM }}>
          Não foi possível montar o texto agora ({previaErro}). A nota sai com o texto automático.
          <button
            type="button"
            onClick={() => { setPreviaErro(null); void carregarPrevia() }}
            data-testid="nfe-pedido-infcpl-tentar"
            style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, border: `1px solid ${C.border}`, background: 'transparent', color: C.espressoM, cursor: 'pointer' }}
          >
            Tentar de novo
          </button>
          <AjudaCampo chave="otc.nfe.informacoes_complementares_tentar" rota="/dashboard/commerce/otc" />
        </span>
      )}
    </div>
  )

  // CEO 01/12 · aviso + "?" quando há item avulso sem NCM (pede o cadastro via "Salvar no catálogo"; não bloqueia o pedido).
  const avisoAvulso = avulsoSemFiscal.length > 0 ? (
    <div data-testid="nfe-pedido-avulso-sem-ncm" style={{ padding: '8px 10px', borderRadius: 6, background: C.goldBg, color: C.goldD, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
        <span>Item avulso sem NCM: <strong>{avulsoSemFiscal.map((i) => i.descricao || 'item').join(', ')}</strong>. Cadastre o produto (com NCM e CFOP) para emitir a NF-e — aqui mesmo (botão abaixo) ou pelo “Salvar no catálogo” no orçamento. O pedido não é bloqueado.</span>
        <AjudaCampo chave="otc.nfe.produto_avulso" rota="/dashboard/commerce/otc" />
      </div>
      {avulsoItens.length > 0 && (
        <button type="button" data-testid="nfe-pedido-cadastrar-vincular" onClick={() => setCadastrarItem(avulsoItens[0])}
          style={{ alignSelf: 'flex-start', fontSize: 11, padding: '5px 12px', borderRadius: 6, border: `1px solid ${C.gold}`, background: '#fff', color: C.goldD, fontWeight: 600, cursor: 'pointer' }}>
          Cadastrar e vincular{avulsoItens[0]?.produto_nome ? ` “${avulsoItens[0].produto_nome}”` : ''}
        </button>
      )}
    </div>
  ) : null

  const linkArq = (href: string, rotulo: string, tid: string) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={tid}
      style={{
        padding: '8px 14px', borderRadius: 8,
        border: `1px solid ${C.gold}`, background: C.goldBg, color: C.goldD,
        fontSize: 12, fontWeight: 600, textDecoration: 'none',
      }}
    >
      {rotulo}
    </a>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {eTeste ? (
        <div style={{
          padding: '8px 10px', borderRadius: 6, background: C.amberBg,
          color: C.amber, fontSize: 11, fontWeight: 600, display: 'flex', gap: 6,
        }}>
          ⚠️ Ambiente de TESTE (homologação) — sem valor fiscal
        </div>
      ) : semNota && (
        <div style={{
          padding: '8px 10px', borderRadius: 6, background: C.goldBg,
          color: C.goldD, fontSize: 11, fontWeight: 600, display: 'flex', gap: 6,
        }}>
          🧾 NF-e com <strong>valor fiscal</strong> — será transmitida à SEFAZ.
        </div>
      )}

      {erro && (
        <div style={{
          padding: 10, borderRadius: 6, background: C.redBg, color: C.red,
          fontSize: 12, whiteSpace: 'pre-wrap',
        }}>
          ❌ {erro}
        </div>
      )}

      {eAutorizada && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p style={{ fontSize: 12, color: C.green, fontWeight: 600, margin: 0 }}>
            ✅ NF-e nº {ultima?.numero ?? '—'} autorizada
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ultima?.xml_url && linkArq(ultima.xml_url, 'Baixar XML', 'nfe-pedido-baixar-xml')}
            {ultima?.danfe_url && linkArq(ultima.danfe_url, 'Baixar DANFE (PDF)', 'nfe-pedido-ver-danfe')}
          </div>
          {(!ultima?.xml_url || !ultima?.danfe_url) && (
            <p data-testid="nfe-arquivo-gerando" style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>
              {!ultima?.xml_url && !ultima?.danfe_url ? 'XML e DANFE' : !ultima?.xml_url ? 'XML' : 'DANFE'} ainda sendo gerado — toque em “Atualizar status”.
            </p>
          )}
          {btnAtualizar}
        </div>
      )}

      {eProcessando && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p style={{ fontSize: 12, color: C.amber, fontWeight: 600, margin: 0 }}>
            ⏳ NF-e processando na SEFAZ
          </p>
          <p style={{ fontSize: 11, color: C.espressoM, margin: 0 }}>
            O número/chave saem assim que a SEFAZ autorizar.
          </p>
          {btnAtualizar}
        </div>
      )}

      {eRejeitada && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ fontSize: 12, color: C.red, fontWeight: 600, margin: 0 }}>
            ❌ NF-e rejeitada
          </p>
          {ultima?.motivo_rejeicao && (
            <p style={{ fontSize: 11, color: C.espressoM, margin: 0, padding: 8, background: C.redBg, borderRadius: 6 }}>
              {ultima.motivo_rejeicao}
            </p>
          )}
          {avisoAvulso}
          {secaoOperacaoForn}
          {secaoAntecipacao}
          {secaoInfCpl}
          <button
            type="button"
            onClick={emitir}
            disabled={emitindo || excedeInfCpl || avulsoSemFiscal.length > 0 || falhasOperacaoForn.length > 0 || falhasAntecipacao.length > 0}
            data-testid="nfe-pedido-reemitir"
            style={{
              minHeight: 44, padding: '10px 16px', borderRadius: 8,
              border: 'none', background: C.gold, color: '#fff',
              fontSize: 13, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
            }}
          >
            {emitindo ? 'Emitindo…' : '📄 Reemitir NF-e'}
          </button>
          {btnEspelho}
          {espelhoErro && <p style={{ fontSize: 11, color: C.red, margin: 0 }}>{espelhoErro}</p>}
          {btnAtualizar}
        </div>
      )}

      {semNota && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ fontSize: 12, color: C.espressoM, margin: 0 }}>
            Valor: <strong style={{ color: C.gold }}>{fmtBRL(dados.valor_produtos)}</strong>
          </p>
          {avisoAvulso}
          {secaoOperacaoForn}
          {secaoAntecipacao}
          {secaoInfCpl}
          <button
            type="button"
            onClick={emitir}
            disabled={emitindo || excedeInfCpl || avulsoSemFiscal.length > 0 || falhasOperacaoForn.length > 0 || falhasAntecipacao.length > 0}
            data-testid="nfe-pedido-emitir"
            style={{
              minHeight: 44, padding: '10px 16px', borderRadius: 8,
              border: 'none', background: C.gold, color: '#fff',
              fontSize: 13, fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
            }}
          >
            {emitindo ? 'Emitindo…' : '📄 Emitir NF-e'}
          </button>
          {btnEspelho}
          {espelhoErro && <p style={{ fontSize: 11, color: C.red, margin: 0 }}>{espelhoErro}</p>}
        </div>
      )}

      {/* CEO 01/12 (ajuste #7254) · "Cadastrar e vincular": abre o ProdutoForm pré-preenchido (NCM/CFOP ficam por conta
          do usuário); ao salvar, liga o item avulso ao produto via fn_pedido_item_vincular_cadastro e recarrega. */}
      {cadastrarItem && (
        <ProdutoForm
          companyId={companyId}
          produto={null}
          clonarDe={{ nome: cadastrarItem.produto_nome ?? '', unidade: cadastrarItem.unidade ?? 'UN', preco_venda: cadastrarItem.preco_unitario ?? 0 } as unknown as ProdutoCad}
          onClose={() => setCadastrarItem(null)}
          onSalvo={(_outro, novoId) => { if (novoId) void vincularItem(cadastrarItem.id, novoId) }}
        />
      )}
    </div>
  )
}
