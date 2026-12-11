'use client'

// Chamado #20 · Fase 3 · Emitir NF-e de PRODUTO (peças) a partir da OS.
//
// fn_os_nfe_preparar resolve, no banco (RD-38): as peças EMITÍVEIS (com produto de catálogo + NCM),
// as BLOQUEADAS por texto-livre (§2.2 — viram produto só depois de entrar a NF de compra), as
// bloqueadas por produto sem NCM, o destinatário (cliente da OS) e o valor ESPERADO (total das peças).
//
// Locks do CEO:
//   §2.1  o operador escolhe quais peças emitíveis vão na nota (checkbox).
//   §2.2  texto-livre não entra e a tela diz por quê.
//   §2.3/§8.1  justificativa obrigatória SÓ quando o total da NF diverge do esperado (rito vazio ensina
//         a burlar). Mostra a diferença em número. Mínimo de caracteres — "ok"/"." não passam.
//   zero item selecionado = BLOQUEIO (não existe nota sem item), não justificativa.
//
// Emite pelo modo `manual` do /api/fiscal/nfe/emitir (o caminho que já emitiu as NF-e de produto),
// passando osId + a justificativa, que ficam no registro da nota (recuperável depois).
// Pedido Jordana 20/10 (item 5): antes de emitir, mostra o texto FINAL das Informações Complementares (Observações para
// o cliente da OS + textos legais do Simples e da Lei 12.741), editável, com o contador do limite do campo.

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { FileText, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { carregarProducaoDisponivel } from '@/lib/fiscal/producaoDisponivel'
import { NotaDaOSStatus, notaJaEmitida, useNotaDaOS } from '@/components/comum/NotaFiscalDaOS'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { baixarEspelhoNFePdf, type EspelhoNota } from '@/lib/fiscal/espelhoPdf'

type ItemEmitivel = {
  item_id: string; produto_id: string; descricao: string; quantidade: number
  preco_unitario: number; subtotal: number; ncm: string; cfop: string; unidade: string
  desconto_rateado?: number // #7031 · parcela do desconto geral da OS rateada neste item
  // #9726 · troca de item de faturamento (só modo baixar_estoque): item usado (origem) × item que vai na NF-e (faturamento)
  produto_origem_id?: string; produto_faturamento_id?: string; faturado_como?: string | null
  tipo_item_sped?: string; faturamento_bloqueado?: boolean
}
type Bloqueada = { descricao: string; subtotal?: number }
type Dest = {
  nome: string | null; documento: string; tipo: 'cpf' | 'cnpj' | 'indefinido'; email: string | null
  logradouro: string | null; numero: string | null; bairro: string | null
  cidade: string | null; uf: string | null; cep: string | null; codigo_municipio: string | null
  ok: boolean; faltando: string[]
}
type Prep = {
  ok: boolean; motivo?: string; erro?: string; os_numero?: string | null
  valor_esperado?: number; valor_emitivel?: number; qtd_pecas?: number
  desconto_os?: number; desconto_emitivel?: number // #7031 · desconto geral da OS e a parcela que a NF-e carrega
  itens_emitiveis?: ItemEmitivel[]; itens_texto_livre?: Bloqueada[]; itens_sem_fiscal?: Bloqueada[]
  destinatario?: Dest
  // #9726 · só modo baixar_estoque permite trocar o item de faturamento e bloqueia o '99'
  modo_baixa_estoque?: string; permite_troca?: boolean; bloqueios_sped?: number
}

const MIN_JUST = 10
const C = { espresso: '#3D2314', espressoM: '#6B5D4F', gold: '#C8941A', line: '#E7DECF',
  green: '#166534', greenBg: '#EAF3DE', amber: '#B45309', amberBg: '#FAEEDA', red: '#A32D2D', redBg: '#FCEBEB' }
const brl = (v: number | null | undefined) =>
  v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export default function EmitirNFeOSButton({
  osId, companyId, buttonStyle, onEmitida,
}: { osId: string; companyId: string; buttonStyle?: CSSProperties; onEmitida?: () => void }) {
  const [prep, setPrep] = useState<Prep | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [aberto, setAberto] = useState(false)
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [justificativa, setJustificativa] = useState('')
  const [producao, setProducao] = useState(false)
  const [fase, setFase] = useState<'form' | 'enviando' | 'resultado'>('form')
  const [resultado, setResultado] = useState<{ ok?: boolean; status?: string; numero?: string | null; mensagem?: string; motivoRejeicao?: string } | null>(null)
  // Informações Complementares: prévia (texto composto pelo servidor para as peças marcadas) + texto editado na tela
  // #11424 (revisão) · avisoCreditoSN: faixa amarela visível quando a empresa optou pelo crédito de ICMS do Simples
  // e o mês da nota não está lançado (sai com o último valor conhecido). Não bloqueia.
  const [previa, setPrevia] = useState<{ original: string; limite: number; avisoCreditoSN?: string | null; avisoStRet?: string | null } | null>(null)
  const [textoInfCpl, setTextoInfCpl] = useState('')
  const editouInfCpl = useRef(false)
  const [previaErro, setPreviaErro] = useState<string | null>(null)
  // #9724 (decisão B) · nota MONTADA (previa.nota) para gerar o espelho em PDF (não transmite, não numera)
  const [notaMontada, setNotaMontada] = useState<EspelhoNota | null>(null)
  const [espelhoErro, setEspelhoErro] = useState<string | null>(null)
  // #2167 · nota já emitida para a OS → botão verde que abre o DANFE
  const { nota, recarregar } = useNotaDaOS('nfe', osId, companyId)
  const notaEmitida = notaJaEmitida(nota)
  // #9726 · troca de item de faturamento (só modo baixar_estoque)
  const [trocando, setTrocando] = useState<string | null>(null)
  const [buscaProd, setBuscaProd] = useState('')
  const [resultadosProd, setResultadosProd] = useState<{ id: string; nome: string; ncm: string | null; saldo: number }[]>([])
  const [buscandoProd, setBuscandoProd] = useState(false)

  async function preparar() {
    setErro(null); setCarregando(true)
    try {
      const [rpc, prod] = await Promise.all([
        supabase.rpc('fn_os_nfe_preparar', { p_os_id: osId }),
        carregarProducaoDisponivel(companyId),
      ])
      if (rpc.error) { setErro(rpc.error.message); return }
      const p = rpc.data as Prep | null
      if (!p?.ok) { setErro(p?.erro ?? 'Não foi possível preparar a NF-e.'); return }
      const s: Record<string, boolean> = {}
      ;(p.itens_emitiveis ?? []).forEach((it) => { s[it.item_id] = true })
      setPrep(p); setProducao(prod); setSel(s); setJustificativa(''); setFase('form'); setResultado(null); setAberto(true)
      setPrevia(null); setTextoInfCpl(''); editouInfCpl.current = false; setPreviaErro(null)
      setNotaMontada(null); setEspelhoErro(null)
      setTrocando(null); setBuscaProd(''); setResultadosProd([])
    } finally { setCarregando(false) }
  }

  // #9726 · busca produtos de estoque REAL (tipo 00) com NCM, para trocar o item de faturamento.
  async function buscarProdutos00(term: string) {
    setBuscaProd(term)
    const t = term.replace(/[,()*%]/g, ' ').trim()
    if (t.length < 2) { setResultadosProd([]); return }
    setBuscandoProd(true)
    try {
      const { data } = await supabase.from('erp_produtos')
        .select('id, nome, descricao, ncm, estoque_atual')
        .eq('company_id', companyId).eq('tipo_item_sped', '00')
        .or(`nome.ilike.%${t}%,descricao.ilike.%${t}%`).limit(8)
      const rows = ((data ?? []) as { id: string; nome: string | null; descricao: string | null; ncm: string | null; estoque_atual: number | null }[])
        .filter((p) => (p.ncm ?? '').replace(/\D/g, '').length === 8)
        .map((p) => ({ id: p.id, nome: p.descricao || p.nome || p.id, ncm: p.ncm, saldo: Number(p.estoque_atual ?? 0) }))
      setResultadosProd(rows)
    } finally { setBuscandoProd(false) }
  }
  // Define/limpa a troca no banco e recarrega a preparação (a baixa/estoque e o item da OS NÃO mudam).
  async function trocarItem(itemId: string, produtoFaturamentoId: string | null) {
    const { data, error } = await supabase.rpc('fn_os_nfe_item_faturamento_definir',
      { p_os_id: osId, p_item_os_id: itemId, p_produto_faturamento_id: produtoFaturamentoId })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(error?.message ?? r?.erro ?? 'Não foi possível trocar o item de faturamento.'); return }
    setTrocando(null); setBuscaProd(''); setResultadosProd([])
    await preparar()
  }

  const emitiveis = prep?.itens_emitiveis ?? []
  const textoLivre = prep?.itens_texto_livre ?? []
  const semFiscal = prep?.itens_sem_fiscal ?? []
  const dest = prep?.destinatario
  const selecionados = emitiveis.filter((it) => sel[it.item_id])
  const totalNF = selecionados.reduce((a, it) => a + Number(it.subtotal), 0)
  const esperado = Number(prep?.valor_esperado ?? 0)
  const diff = Number((esperado - totalNF).toFixed(2))
  const diverge = Math.abs(diff) >= 0.01
  // #7031 · desconto da OS (rateado) que a NF-e vai carregar = Σ das parcelas dos itens SELECIONADOS.
  // Escala com a (des)seleção de itens; a trava de valor acima segue comparando o BRUTO (não muda).
  const descontoSel = Number(selecionados.reduce((a, it) => a + Number(it.desconto_rateado ?? 0), 0).toFixed(2))
  const totalNFLiquido = Number((totalNF - descontoSel).toFixed(2))
  const justOk = !diverge || justificativa.trim().length >= MIN_JUST
  const destOk = !!dest?.ok
  // #9726 · no modo baixar_estoque, item de faturamento '99 - Outras' bloqueia a emissão até a troca.
  const permiteTroca = !!prep?.permite_troca
  const bloqueioSelecionado = permiteTroca && selecionados.some((it) => it.faturamento_bloqueado)
  const podeEmitir = selecionados.length > 0 && justOk && destOk && !bloqueioSelecionado && fase === 'form' && !(!!previa && textoInfCpl.trim().length > previa.limite)

  // Corpo da emissão (o mesmo vai na prévia, com apenasPrevia) — o texto da prévia é o da nota que sairia.
  function montarBody(): Record<string, unknown> | null {
    if (!dest || selecionados.length === 0) return null
    return {
      companyId,
      ...(producao ? {} : { ambiente: 'homologacao' }),
      manual: {
        destinatario: {
          razaoSocial: dest.nome ?? '',
          ...(dest.tipo === 'cnpj' ? { cnpj: dest.documento } : dest.tipo === 'cpf' ? { cpf: dest.documento } : {}),
          email: dest.email ?? undefined,
          endereco: {
            logradouro: dest.logradouro ?? '', numero: dest.numero ?? undefined, bairro: dest.bairro ?? '',
            cidade: dest.cidade ?? '', uf: dest.uf ?? '', cep: (dest.cep ?? '').replace(/\D/g, ''),
            codigoMunicipio: dest.codigo_municipio ?? undefined,
          },
        },
        itens: selecionados.map((it) => ({ produtoId: it.produto_id, quantidade: Number(it.quantidade), valorUnitarioOverride: Number(it.preco_unitario) })),
        // #7031 · desconto geral da OS (rateado) vai no TOTAL da nota (vDesc) — mesmo campo note-level que a devolução usa.
        ...(descontoSel > 0 ? { totais: { desconto: descontoSel } } : {}),
      },
      osId,
      ...(diverge ? { justificativaDivergencia: justificativa.trim(), valorEsperadoOs: esperado } : {}),
    }
  }

  // A prévia muda com as peças marcadas (valor aproximado dos tributos); o texto editado pela pessoa não é trocado.
  const chaveSel = selecionados.map((it) => it.item_id).join(',')
  useEffect(() => {
    if (!aberto || !destOk || !chaveSel || fase !== 'form') return
    const corpo = montarBody()
    if (!corpo) return
    let vivo = true
    setPreviaErro(null)
    void (async () => {
      try {
        const res = await authFetch('/api/fiscal/nfe/emitir', { method: 'POST', body: JSON.stringify({ ...corpo, apenasPrevia: true }) })
        const json = await res.json()
        if (!vivo) return
        if (!res.ok || json?.ok === false || !json?.previa) { setPreviaErro(json?.mensagem ?? json?.message ?? `HTTP ${res.status}`); setNotaMontada(null); return }
        const texto = String(json.previa.informacoesComplementares ?? '')
        setPrevia({ original: texto, limite: Number(json.previa.limite) || 5000, avisoCreditoSN: json.previa.avisoCreditoSN ?? null, avisoStRet: json.previa.avisoStRet ?? null })
        setTextoInfCpl((atual) => (editouInfCpl.current ? atual : texto))
        setNotaMontada((json.previa.nota ?? null) as EspelhoNota | null)
      } catch (e) {
        if (vivo) { setPreviaErro(e instanceof Error ? e.message : 'Falha ao montar o texto da nota'); setNotaMontada(null) }
      }
    })()
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, destOk, chaveSel])

  const excedeInfCpl = !!previa && textoInfCpl.trim().length > previa.limite

  async function emitir() {
    if (!prep || !dest || selecionados.length === 0 || excedeInfCpl) return
    if (producao) {
      const ok = window.confirm('Esta NF-e tem VALOR FISCAL REAL e será transmitida à SEFAZ em nome da empresa.\n\nConfirmar emissão?')
      if (!ok) return
    }
    setFase('enviando')
    const body = montarBody()
    if (!body) return
    // só manda o texto quando a prévia carregou: sem prévia, o servidor compõe como sempre
    if (previa) body.informacoesComplementares = textoInfCpl
    try {
      const res = await authFetch('/api/fiscal/nfe/emitir', { method: 'POST', body: JSON.stringify(body) })
      const json = await res.json()
      setResultado({ ok: json?.ok, status: json?.status, numero: json?.numero, mensagem: json?.mensagem, motivoRejeicao: json?.motivoRejeicao })
    } catch (e) {
      setResultado({ ok: false, mensagem: e instanceof Error ? e.message : 'Falha na emissão' })
    } finally {
      setFase('resultado'); onEmitida?.(); void recarregar()
    }
  }

  const defBtn: CSSProperties = { fontSize: 12, fontWeight: 600, color: C.espresso, background: '#FFFFFF',
    border: `1px solid ${C.line}`, borderRadius: 8, padding: '10px 14px', minHeight: 44, cursor: 'pointer' }
  const box = (bg: string, cor: string): CSSProperties => ({ background: bg, color: cor, borderRadius: 8, padding: '10px 12px', fontSize: 12 })

  return (
    <>
      {notaEmitida ? (
        <NotaDaOSStatus tipo="nfe" nota={nota} companyId={companyId}
          onAtualizar={() => void recarregar()} onEmitirOutra={() => void preparar()} />
      ) : (
        <button type="button" onClick={() => void preparar()} disabled={carregando}
          data-testid="os-nfe-emitir"
          title={nota?.status === 'rejeitada'
            ? `A última NF-e desta OS foi rejeitada${nota.motivo_rejeicao ? `: ${nota.motivo_rejeicao}` : ''}. Corrija e emita de novo.`
            : 'Emite a NF-e de produto (peças) da OS. Só peças com produto de catálogo e NCM entram — texto livre fica de fora.'}
          style={{ ...defBtn, ...buttonStyle, opacity: carregando ? 0.6 : 1 }}>
          {carregando ? 'Preparando…' : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileText size={14} aria-hidden />{nota?.status === 'rejeitada' ? 'Reenviar NF-e (peças)' : 'Emitir NF-e (peças)'}</span>}
        </button>
      )}

      {erro && !aberto && (
        <div role="alert" style={{ flexBasis: '100%', marginTop: 8, ...box(C.redBg, '#791F1F'), borderLeft: `4px solid ${C.red}` }}>
          {erro}
          <button type="button" onClick={() => setErro(null)} style={{ marginLeft: 8, textDecoration: 'underline', background: 'none', border: 'none', color: '#791F1F', cursor: 'pointer' }}>ok</button>
        </div>
      )}

      {aberto && prep && (
        <div role="dialog" aria-modal="true"
          onClick={(e) => { if (e.target === e.currentTarget && fase !== 'enviando') setAberto(false) }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 16px', overflowY: 'auto' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#FFFFFF', borderRadius: 12, maxWidth: 520, width: '100%', padding: 20, maxHeight: 'calc(100vh - 64px)', overflowY: 'auto' }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: C.espresso }}>Emitir NF-e de peças · OS {prep.os_numero}</h3>
            <p style={{ margin: '4px 0 14px', fontSize: 12, color: C.espressoM }}>
              {producao ? 'Produção — nota fiscal real.' : 'Homologação — teste, não vale como nota.'}
            </p>

            {fase === 'resultado' && resultado ? (
              <div style={{ ...box(resultado.status === 'autorizada' ? C.greenBg : resultado.status === 'processando' ? C.amberBg : C.redBg,
                resultado.status === 'autorizada' ? C.green : resultado.status === 'processando' ? C.amber : '#791F1F'), fontSize: 13 }}>
                {resultado.status === 'autorizada' && <><b>✅ NF-e autorizada</b>{resultado.numero ? ` · nº ${resultado.numero}` : ''}</>}
                {resultado.status === 'processando' && <><b>⏳ Processando na SEFAZ</b><div style={{ marginTop: 4 }}>O número/chave saem quando a SEFAZ autorizar — acompanhe em Notas Fiscais.</div></>}
                {resultado.status !== 'autorizada' && resultado.status !== 'processando' && <><b>❌ Não emitida</b><div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{resultado.motivoRejeicao || resultado.mensagem || 'Falha na emissão.'}</div></>}
                <div style={{ marginTop: 12, textAlign: 'right' }}>
                  <button type="button" onClick={() => setAberto(false)} style={{ ...defBtn, minHeight: 38 }}>Fechar</button>
                </div>
              </div>
            ) : (
              <>
                {!destOk && (
                  <div style={{ ...box(C.redBg, '#791F1F'), borderLeft: `4px solid ${C.red}`, marginBottom: 12 }}>
                    Complete o cadastro do cliente antes de emitir: <b>{(dest?.faltando ?? []).join(', ')}</b>. Edite em Clientes e emita de novo.
                  </div>
                )}

                <div style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 6 }}>Peças na nota</div>
                {emitiveis.length === 0 ? (
                  <div style={{ ...box(C.amberBg, C.amber), marginBottom: 12 }}>Nenhuma peça emitível — todas ainda são texto livre ou sem produto de catálogo.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                    {emitiveis.map((it) => (
                      <label key={it.item_id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: C.espresso }}>
                        <input type="checkbox" checked={!!sel[it.item_id]} onChange={(e) => setSel((p) => ({ ...p, [it.item_id]: e.target.checked }))} />
                        <span style={{ flex: 1 }}>{it.descricao} <span style={{ color: C.espressoM }}>· {it.quantidade}× {brl(it.preco_unitario)}</span></span>
                        {Number(it.desconto_rateado ?? 0) > 0
                          ? <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, whiteSpace: 'nowrap' }}>
                              <s style={{ color: C.espressoM, fontSize: 11 }}>{brl(it.subtotal)}</s>
                              <span style={{ color: '#791F1F', fontSize: 10.5 }}>− {brl(Number(it.desconto_rateado))}</span>
                              <b>{brl(Number((it.subtotal - Number(it.desconto_rateado ?? 0)).toFixed(2)))}</b>
                            </span>
                          : <b>{brl(it.subtotal)}</b>}
                      </label>
                    ))}
                  </div>
                )}

                {/* #9726 · troca do item de faturamento (SÓ modo baixar_estoque): item '99 - Outras' não pode ser
                    faturado; o operador troca por um produto de estoque real (tipo 00). A troca vale só para a NF-e —
                    o item da OS, a baixa de estoque e o histórico do veículo continuam com o item usado. */}
                {permiteTroca && emitiveis.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 6 }}>Itens de faturamento (NF-e)</div>
                    {bloqueioSelecionado && (
                      <div style={{ ...box(C.redBg, '#791F1F'), marginBottom: 8 }}>
                        Há item <b>99 - Outras</b> marcado — troque o item de faturamento para emitir.
                      </div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {emitiveis.map((it) => {
                        const bloq = !!it.faturamento_bloqueado
                        const trocado = !!it.faturado_como
                        return (
                          <div key={it.item_id} style={{ border: `1px solid ${bloq ? C.red : C.line}`, borderRadius: 8, padding: 8, background: bloq ? C.redBg : '#FFFFFF' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                              <span style={{ flex: 1, minWidth: 160 }}>
                                {bloq
                                  ? <span style={{ color: '#791F1F', fontWeight: 600 }}>{it.descricao} — Item 99 - Outras não pode ser faturado; troque o item de faturamento.</span>
                                  : trocado
                                    ? <span style={{ color: C.espresso }}>usado: <b>{it.descricao}</b> · faturado como: <b style={{ color: C.green }}>{it.faturado_como}</b></span>
                                    : <span style={{ color: C.espresso }}>{it.descricao}<span style={{ color: C.espressoM }}>{it.tipo_item_sped ? ` · tipo ${it.tipo_item_sped}` : ''}</span></span>}
                              </span>
                              <button type="button" onClick={() => { setTrocando(trocando === it.item_id ? null : it.item_id); setBuscaProd(''); setResultadosProd([]) }}
                                style={{ fontSize: 11, padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.line}`, background: 'transparent', color: C.espresso, cursor: 'pointer' }}>
                                {trocando === it.item_id ? 'Fechar' : 'Trocar item de faturamento'}
                              </button>
                              {trocado && (
                                <button type="button" onClick={() => void trocarItem(it.item_id, null)}
                                  style={{ fontSize: 11, padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.line}`, background: 'transparent', color: C.espressoM, cursor: 'pointer' }}>
                                  Voltar ao original
                                </button>
                              )}
                            </div>
                            {trocando === it.item_id && (
                              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: C.espressoM }}>
                                  Buscar produto de estoque (tipo 00, com NCM) para faturar no lugar
                                  <AjudaCampo chave="oficina.os.nfe_trocar_item_faturamento" rota="/dashboard/os" />
                                </span>
                                <input type="text" value={buscaProd} onChange={(e) => void buscarProdutos00(e.target.value)} autoFocus
                                  placeholder="Nome ou descrição do produto…"
                                  style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${C.line}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, color: C.espresso }} />
                                {buscandoProd && <span style={{ fontSize: 11, color: C.espressoM }}>Buscando…</span>}
                                {resultadosProd.map((p) => (
                                  <button type="button" key={p.id} onClick={() => void trocarItem(it.item_id, p.id)}
                                    style={{ textAlign: 'left', border: `1px solid ${C.line}`, borderRadius: 6, padding: '6px 10px', background: '#FFFFFF', cursor: 'pointer', fontSize: 12, color: C.espresso }}>
                                    {p.nome} <span style={{ color: C.espressoM }}>· NCM {p.ncm} · saldo {p.saldo}</span>
                                  </button>
                                ))}
                                {!buscandoProd && buscaProd.trim().length >= 2 && resultadosProd.length === 0 && (
                                  <span style={{ fontSize: 11, color: C.espressoM }}>Nenhum produto tipo 00 com NCM encontrado.</span>
                                )}
                              </label>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    <div style={{ fontSize: 10.5, color: C.espressoM, marginTop: 6 }}>
                      O saldo é informativo — a emissão NÃO baixa estoque (a baixa é pelo botão “Baixar estoque”). A troca vale só para a nota; na OS e no histórico do veículo fica o item usado.
                    </div>
                  </div>
                )}

                {textoLivre.length > 0 && (
                  <div style={{ ...box(C.amberBg, C.amber), marginBottom: 8 }}>
                    <b>{textoLivre.length} peça(s) fora da nota — ainda texto livre.</b> Entre a NF de compra e vincule à OS pra virarem produto:
                    <div style={{ marginTop: 4 }}>{textoLivre.map((t) => t.descricao).join(' · ')}</div>
                  </div>
                )}
                {semFiscal.length > 0 && (
                  <div style={{ ...box(C.amberBg, C.amber), marginBottom: 8 }}>
                    <b>{semFiscal.length} peça(s) com produto sem NCM.</b> Cadastre o NCM em Produtos: {semFiscal.map((t) => t.descricao).join(' · ')}
                  </div>
                )}

                {/* trava de valor (§2.3/§8.1) — mostra a diferença em número */}
                <div style={{ ...box('#F7F3EC', C.espresso), marginBottom: diverge ? 8 : 12 }}>
                  NF <b>{brl(totalNF)}</b> · OS <b>{brl(esperado)}</b>
                  {descontoSel > 0 && <> · desconto (itens + OS) <b style={{ color: C.espresso }}>−{brl(descontoSel)}</b> · NF líquida <b>{brl(totalNFLiquido)}</b></>}
                  {diverge && <> · diferença <b style={{ color: C.amber }}>{brl(Math.abs(diff))}</b></>}
                </div>

                {/* #9929 (Gean · crítica) · Impostos (informativo): mostra os tributos que a NF-e vai carregar,
                    lidos da prévia já montada pelo servidor (notaMontada) — sem cálculo paralelo (RD-26/RD-38). */}
                {notaMontada && notaMontada.itens.length > 0 && (() => {
                  const itensImp = notaMontada.itens
                  const totalIcms = itensImp.reduce((a, it) => a + Number(it.icmsValor ?? 0), 0)
                  const totCbs = Number(notaMontada.totais?.ibsCbs?.cbs ?? itensImp.reduce((a, it) => a + Number(it.ibsCbs?.cbs ?? 0), 0))
                  const totIbs = Number(notaMontada.totais?.ibsCbs?.ibs ?? itensImp.reduce((a, it) => a + Number(it.ibsCbs?.ibs ?? 0), 0))
                  const temIbsCbs = itensImp.some((it) => it.ibsCbs) || !!notaMontada.totais?.ibsCbs
                  return (
                    <div data-testid="os-nfe-impostos" style={{ ...box('#F7F3EC', C.espresso), marginBottom: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3, color: C.espressoM, marginBottom: 6 }}>
                        Impostos (informativo)
                        <AjudaCampo chave="oficina.os.nfe_impostos_informativo" rota="/dashboard/os" />
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {itensImp.map((it, i) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {it.descricao}{it.cst ? ` · CST/CSOSN ${it.cst}` : ''}
                            </span>
                            <span style={{ color: C.espressoM, whiteSpace: 'nowrap' }}>
                              base {brl(it.icmsBase)} · ICMS {brl(it.icmsValor)}{it.ibsCbs ? ` · IBS ${brl(it.ibsCbs.ibs)} · CBS ${brl(it.ibsCbs.cbs)}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700 }}>
                        <span>Total de impostos</span>
                        <span>ICMS {brl(totalIcms)}{temIbsCbs ? ` · IBS ${brl(totIbs)} · CBS ${brl(totCbs)}` : ''}</span>
                      </div>
                      <div style={{ fontSize: 10.5, color: C.espressoM, marginTop: 6 }}>
                        Valores da prévia da nota (sem valor fiscal até a emissão). Vêm da tributação de cada produto; ST, quando o produto tem, já entra embutida no CST/CSOSN.
                      </div>
                    </div>
                  )
                })()}

                {diverge && (
                  <label style={{ display: 'block', marginBottom: 12 }}>
                    <span style={{ display: 'block', fontSize: 12, color: C.espresso, marginBottom: 4 }}>
                      A NF sai diferente do total de peças da OS. <b>Justifique</b> (fica no registro da nota):
                    </span>
                    <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} rows={2}
                      placeholder="Ex.: peça X ainda é texto livre; cliente levou só parte das peças…"
                      style={{ width: '100%', border: `1px solid ${justOk ? C.line : C.red}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, color: C.espresso }} />
                    {!justOk && <span style={{ fontSize: 11, color: C.red }}>Escreva uma justificativa de verdade (mín. {MIN_JUST} caracteres).</span>}
                  </label>
                )}

                {destOk && selecionados.length > 0 && (
                  <div data-testid="os-nfe-infcpl" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: C.espresso }}>
                        Informações complementares da nota
                        <AjudaCampo chave="oficina.os.nfe_informacoes_complementares" rota="/dashboard/os" />
                      </span>
                      <textarea data-testid="os-nfe-infcpl-texto" value={textoInfCpl}
                        onChange={(e) => { setTextoInfCpl(e.target.value); editouInfCpl.current = true }}
                        disabled={!previa || fase === 'enviando'} rows={4}
                        placeholder={!previa && !previaErro ? 'Montando o texto da nota…' : 'Sem informações complementares'}
                        style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${excedeInfCpl ? C.red : C.line}`, borderRadius: 6, padding: '8px 10px', fontSize: 12, lineHeight: 1.5, color: C.espresso, resize: 'vertical' }} />
                    </label>
                    {previa?.avisoCreditoSN && (
                      <div data-testid="os-nfe-aviso-credito-sn"
                        style={{ fontSize: 12, color: '#8A5A08', background: '#FDF6E3', border: '1px solid rgba(200,148,26,0.4)', padding: '8px 10px', borderRadius: 6 }}>
                        ⚠️ {previa.avisoCreditoSN}
                      </div>
                    )}
                    {/* ST retido a consumidor final (NT 2018.005): aviso suave, não bloqueia. A nota sai sem os
                        campos de ST retido do produto; se a UF rejeitar, preenche no cadastro. */}
                    {previa?.avisoStRet && (
                      <div data-testid="os-nfe-aviso-st-retido"
                        style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: '#8A5A08', background: '#FDF6E3', border: '1px solid rgba(200,148,26,0.4)', padding: '8px 10px', borderRadius: 6 }}>
                        <AlertTriangle size={14} strokeWidth={1.5} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden />
                        <span style={{ flex: 1 }}>{previa.avisoStRet}</span>
                        <AjudaCampo chave="oficina.os.nfe_st_retido_consumidor_final" rota="/dashboard/os" />
                      </div>
                    )}
                    {previa && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span data-testid="os-nfe-infcpl-contador" style={{ fontSize: 11, fontWeight: excedeInfCpl ? 700 : 400, color: excedeInfCpl ? C.red : C.espressoM }}>
                          {textoInfCpl.trim().length} / {previa.limite} caracteres{excedeInfCpl ? ' — acima do limite da NF-e, encurte para emitir' : ''}
                        </span>
                        {textoInfCpl !== previa.original && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <button type="button" data-testid="os-nfe-infcpl-restaurar"
                              onClick={() => { setTextoInfCpl(previa.original); editouInfCpl.current = false }}
                              style={{ fontSize: 11, padding: '4px 10px', borderRadius: 6, border: `1px solid ${C.line}`, background: 'transparent', color: C.espressoM, cursor: 'pointer' }}>
                              Voltar ao texto automático
                            </button>
                            <AjudaCampo chave="oficina.os.nfe_informacoes_complementares_restaurar" rota="/dashboard/os" />
                          </span>
                        )}
                      </div>
                    )}
                    {previaErro && (
                      <span style={{ fontSize: 11, color: C.espressoM }}>
                        Não foi possível montar o texto agora ({previaErro}). A nota sai com o texto automático.
                      </span>
                    )}
                  </div>
                )}

                {selecionados.length === 0 && (
                  <div style={{ ...box(C.redBg, '#791F1F'), marginBottom: 12 }}>Selecione ao menos uma peça — não existe nota sem item.</div>
                )}

                {espelhoErro && (
                  <div style={{ ...box(C.redBg, '#791F1F'), marginBottom: 10 }}>{espelhoErro}</div>
                )}

                <div style={{ display: 'flex', gap: 10 }}>
                  <button type="button" onClick={() => setAberto(false)} disabled={fase === 'enviando'}
                    style={{ ...defBtn, flex: 1, opacity: fase === 'enviando' ? 0.5 : 1 }}>Cancelar</button>
                  {/* #9724 (decisão B) · Espelho em PDF da nota MONTADA (não transmite, não numera) — conferir/imprimir antes de emitir. */}
                  <button type="button" disabled={!notaMontada || fase === 'enviando'}
                    data-testid="os-nfe-espelho"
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
                    title={notaMontada ? 'Baixa um PDF da nota montada marcado como PRÉVIA — SEM VALOR FISCAL. Não transmite nem numera.' : 'Selecione as peças para montar a prévia da nota.'}
                    style={{ ...defBtn, flex: 1, opacity: (!notaMontada || fase === 'enviando') ? 0.5 : 1 }}>
                    Baixar espelho (PDF)
                  </button>
                  <button type="button" onClick={() => void emitir()} disabled={!podeEmitir}
                    data-testid="os-nfe-confirmar"
                    style={{ flex: 1, padding: '10px 14px', borderRadius: 8, border: 'none', background: C.gold, color: C.espresso, fontWeight: 600, fontSize: 13, cursor: podeEmitir ? 'pointer' : 'not-allowed', opacity: podeEmitir ? 1 : 0.5 }}>
                    {fase === 'enviando' ? 'Emitindo…' : '📄 Emitir NF-e'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
