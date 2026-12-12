'use client'

// HB2 · Propostas dentro do Hub (RD-52: mesma fonte erp_orcamentos, sem 2ª lista). Antes redirecionava para
// /dashboard/orcamentos e o usuário "saía" do Hub. Agora a lista, o funil e a busca vivem aqui; criar/editar
// continua no editor completo (1 toque; "Abrir" leva o ?id= e o editor abre a proposta escolhida). Só leitura. 3 estados: erro / vazio (ensina) / dados.
// HB0 (auditor F15): funil honesto por situação (toque filtra), taxa de aprovação, propostas que vencem em 7 dias,
// emissão/validade/obra na lista; no celular a lista rola dentro do cartão; erro do banco nunca vai cru (erroAmigavel).
// HB0 (auditor F15 · itens reais): cada proposta mostra a composição — itens, quantos do catálogo, custo e margem dos
// itens (sem custo informado = "sem custo", nunca 100%). Regra única em composicaoProposta.
// HB0 (auditor F15 · origem): coluna "Origem" — oportunidade, visitas e plantas do take-off que levaram à proposta, pelos
// vínculos que já existem no banco (regra única em origemPorProposta); indicador "Origem rastreada". Sem vínculo = "avulsa".
// HB0 (auditor F15 · proposta → obra): coluna "Obra" com número, nome e situação da obra que nasceu da proposta
// (obra_id ou projetos_obras.orcamento_id, regra única em obraPorProposta); ganha sem obra fica em destaque; indicador
// "Ganhas com obra".
// HB0 (auditor F15 · BDI visível): coluna "BDI" com o BDI aplicado (médio ponderado pelo custo dos itens) contra o BDI
// padrão da empresa (projetos_modulo_config); abaixo do padrão em vermelho; indicador "BDI no padrão". Regra em situacaoBdi.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { fmtR } from '@/lib/psgc-tokens'
import { supabase } from '@/lib/supabase'
import { comPrazo, MSG_CARREGAMENTO_FALHOU } from '@/lib/comPrazo'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { GerarPedidoModal, VoltarOrcamentoModal, ROTA_AJUDA_PEDIDO, usePodeVoltar } from '@/components/orcamento/PedidoDoOrcamento'

// Pedido visto sem sair do Hub: alias /dashboard/projetos/pedidos (a mesma tela de pedidos, RD-52).
const ROTA_PEDIDOS_HUB = '/dashboard/projetos/pedidos'
import { composicaoPorProposta, diasParaVencer, ganhasComObra, situacaoBdi, obraPorProposta, origemPorProposta, resumoFunil, temOrigem, ABERTAS, type Composicao, type ObraVinculo, type SituacaoObra, type ItemProposta, type OportunidadeVinculo, type Origem, type PlantaVinculo, type VisitaVinculo } from '@/lib/hub/propostas'

const ESP = '#3D2314', BG = '#FAF7F2', GOLD = '#C8941A', LINE = '#E7DECF', MUT = 'rgba(61,35,20,0.55)'

const STATUS: Record<string, { cor: string; label: string }> = {
  rascunho: { cor: '#9C8E80', label: 'Rascunho' }, em_elaboracao: { cor: '#3B82F6', label: 'Em elaboração' }, enviado: { cor: '#3B82F6', label: 'Enviado' },
  visualizado: { cor: '#8B5CF6', label: 'Visualizado' }, aprovado: { cor: '#16A34A', label: 'Aprovado' },
  recusado: { cor: '#B91C1C', label: 'Recusado' }, expirado: { cor: '#F59E0B', label: 'Expirado' },
  convertido: { cor: GOLD, label: 'Virou pedido' },
}

type Proposta = { id: string; company_id: string; pedido_id?: string | null; numero: string | null; cliente_id: string | null; cliente_nome: string | null; status: string; total: number | null; data_emissao: string | null; data_validade: string | null; obra_id: string | null; eh_obra: boolean | null; versao: number | null; orcamento_origem_id: string | null; pdf_anexo_path: string | null; orcamentista_id: string | null; orcamentista_nome: string | null; updated_at: string | null }
// P0 FC Pisos (item 4) — obra do cliente para "Ligar a obra existente" na proposta aprovada sem obra.
type ObraCliente = { id: string; numero: string | null; nome: string | null; status: string | null; orcamento_id: string | null }
// Situação visível (#3271): rascunho com orçamentista atribuído entra em "Em elaboração"; sem orçamentista volta a rascunho.
// O status persistido segue 'rascunho' (sem risco na máquina de estados); a derivação vale na lista, no filtro e nos contadores.
const vstatus = (l: Pick<Proposta, 'status' | 'orcamentista_id'>) => (l.status === 'rascunho' && !!l.orcamentista_id ? 'em_elaboracao' : l.status)

const POR_PAGINA = 25, LIMITE = 100

const OBRA_STATUS: Record<string, string> = { em_andamento: 'em andamento', pausada: 'pausada', concluida: 'concluída', cancelada: 'cancelada' }

const pct = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`

const dataBR = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—')

export default function PropostasHubPage() {
  const { companyIds } = useCompanyIds()
  const [linhas, setLinhas] = useState<Proposta[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('todos')
  const [meuId, setMeuId] = useState<string | null>(null)
  const [meuNome, setMeuNome] = useState<string | null>(null)
  const [soMeus, setSoMeus] = useState(false)
  const [usuariosPorEmpresa, setUsuariosPorEmpresa] = useState<Record<string, { id: string; full_name: string | null; email: string | null; is_active?: boolean }[]>>({})
  // #3270 — última atribuição do orçamentista por proposta (quem atribuiu/trocou/removeu e quando)
  const [histOrc, setHistOrc] = useState<Record<string, { por: string | null; em: string; acao: string }>>({})
  const [comp, setComp] = useState<Record<string, Composicao>>({})
  const [compErro, setCompErro] = useState(false)
  const [orig, setOrig] = useState<Record<string, Origem>>({})
  const [origErro, setOrigErro] = useState(false)
  const [obras, setObras] = useState<Record<string, SituacaoObra>>({})
  const [obraErro, setObraErro] = useState(false)
  const [bdiPadrao, setBdiPadrao] = useState<Record<string, number | null>>({})
  const [excluir, setExcluir] = useState<Proposta | null>(null)
  const [motivo, setMotivo] = useState('')
  const [excluindo, setExcluindo] = useState(false)
  const [criandoObra, setCriandoObra] = useState<string | null>(null)
  // P0 FC Pisos (item 4) — "Ligar a obra existente": proposta escolhida, obras do cliente, seleção e confirmação.
  const [ligar, setLigar] = useState<Proposta | null>(null)
  const [obrasCli, setObrasCli] = useState<ObraCliente[]>([])
  const [obrasCliErro, setObrasCliErro] = useState('')
  const [carregObras, setCarregObras] = useState(false)
  const [obraSel, setObraSel] = useState('')
  const [ligando, setLigando] = useState(false)
  // Confirmação do banco (cliente diferente / troca de proposta): guarda a mensagem e o id da obra para reenviar com p_confirmar=true.
  const [confLigar, setConfLigar] = useState<{ obraId: string; mensagem: string } | null>(null)
  const [totalBanco, setTotalBanco] = useState(0)
  const [mostrar, setMostrar] = useState(POR_PAGINA)
  const [msg, setMsg] = useState('')
  const [msgErro, setMsgErro] = useState('')
  const [filtroNumero, setFiltroNumero] = useState('')
  const [buscaNum, setBuscaNum] = useState('')
  const [ordenar, setOrdenar] = useState('data_desc')

  // Entrada vinda de um indicador do Painel do Hub (§310 "todo indicador abre a lista FILTRADA"):
  // ?status=<situação> já abre esta lista na situação clicada. Aceita um status visível conhecido ou
  // os valores especiais 'pendente' (= rascunho OU enviado, conta do KPI "Propostas pendentes") e
  // 'parado' (= enviado há mais de 7 dias sem retorno, conta do card "Orçamentos sem retorno").
  // Lido uma vez, no cliente (sem useSearchParams → sem fronteira Suspense), seguindo o padrão da lista de Obras.
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('status') ?? ''
    if (s === 'pendente' || s === 'parado' || s in STATUS) setFiltro(s)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [editId, setEditId] = useState<string | null>(null)
  // Gerar pedido (linha Aprovada) · Voltar a orçamento (linha Virou pedido) — mesmas regras do editor.
  const [gerarDe, setGerarDe] = useState<string | null>(null)
  const [voltarDe, setVoltarDe] = useState<{ pedidoId: string; numero: string | null } | null>(null)
  const [porQue, setPorQue] = useState<string | null>(null) // pedido cujo motivo de "não pode voltar" está aberto na linha
  const [editNum, setEditNum] = useState('')
  const [salvandoNum, setSalvandoNum] = useState(false)

  // Origem: oportunidades e plantas ligadas às propostas; depois as visitas (diretas ou da oportunidade). Falha → coluna avisa.
  const carregarOrigem = useCallback(async (ids: string[]) => {
    const op = { ms: 8000, tentativas: 1 }
    try {
      const [o, p] = await Promise.all([
        comPrazo(async () => await supabase.from('erp_crm_oportunidade').select('id,titulo,orcamento_id').in('orcamento_id', ids).is('deleted_at', null), { ...op, label: 'propostas_hub_oport' }),
        comPrazo(async () => await supabase.from('erp_obra_planta').select('id,nome,orcamento_id').in('orcamento_id', ids), { ...op, label: 'propostas_hub_plantas' }),
      ])
      if (o.error || p.error) { setOrigErro(true); return }
      const ops = (o.data ?? []) as OportunidadeVinculo[]
      const filtroVis = [`gerou_orcamento_id.in.(${ids.join(',')})`, ...(ops.length ? [`oportunidade_id.in.(${ops.map(x => x.id).join(',')})`] : [])].join(',')
      const v = await comPrazo(async () => await supabase.from('erp_crm_visita').select('id,oportunidade_id,gerou_orcamento_id').or(filtroVis), { ...op, label: 'propostas_hub_visitas' })
      if (v.error) { setOrigErro(true); return }
      setOrig(origemPorProposta(ops, (v.data ?? []) as VisitaVinculo[], (p.data ?? []) as PlantaVinculo[]))
    } catch { setOrigErro(true) }
  }, [])

  const carregar = useCallback(async () => {
    if (!companyIds?.length) { setLoading(false); return }
    setLoading(true); setErro('')
    try {
      const { data, error, count } = await comPrazo(
        async () => {
          let q = supabase.from('erp_orcamentos').select('id,company_id,pedido_id,numero,cliente_id,cliente_nome,status,total,data_emissao,data_validade,obra_id,eh_obra,versao,orcamento_origem_id,pdf_anexo_path,orcamentista_id,orcamentista_nome,updated_at', { count: 'exact' })
            .in('company_id', companyIds).is('deleted_at', null)
          // Filtro por número: consulta o banco inteiro (acha além das 100 carregadas), não só a lista client-side.
          if (buscaNum) q = q.ilike('numero', `%${buscaNum}%`)
          return await q.order('data_emissao', { ascending: false }).order('created_at', { ascending: false }).limit(LIMITE)
        },
        { ms: 8000, tentativas: 1, label: 'propostas_hub' },
      )
      if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as propostas.')); return }
      const ls = (data ?? []) as Proposta[]
      setLinhas(ls); setTotalBanco(typeof count === 'number' ? count : ls.length); setMostrar(POR_PAGINA)
      // Composição: uma consulta só para os itens da lista. Se falhar, a lista segue e a coluna avisa (sem inventar número).
      setCompErro(false); setComp({})
      if (ls.length) {
        const it = await comPrazo(
          async () => await supabase.from('erp_orcamentos_itens').select('orcamento_id,quantidade,preco_custo,subtotal,servico_id,produto_id,bdi_percentual,tipo_item')
            .in('orcamento_id', ls.map(l => l.id)),
          { ms: 8000, tentativas: 1, label: 'propostas_hub_itens' },
        ).catch(() => ({ data: null, error: true }))
        if (it.error) setCompErro(true)
        else setComp(composicaoPorProposta((it.data ?? []) as ItemProposta[]))
        // BDI padrão da empresa (o mesmo que o editor aplica ao incluir item). Falha → só não compara (sem acusar).
        const cfg = await comPrazo(
          async () => await supabase.from('projetos_modulo_config').select('company_id,bdi_total_pct').in('company_id', companyIds),
          { ms: 8000, tentativas: 1, label: 'propostas_hub_bdi' },
        ).catch(() => ({ data: null, error: true }))
        const mapa: Record<string, number | null> = {}
        if (!cfg.error) for (const c of (cfg.data ?? []) as { company_id: string; bdi_total_pct: number | null }[]) mapa[c.company_id] = c.bdi_total_pct == null ? null : Number(c.bdi_total_pct)
        setBdiPadrao(mapa)
      }
      // Obra: pelos dois lados do vínculo (obra_id da proposta ou orcamento_id da obra). Falha → coluna avisa.
      setObraErro(false); setObras({})
      if (ls.length) {
        const ids = ls.map(l => l.id), obraIds = ls.map(l => l.obra_id).filter((x): x is string => !!x)
        const filtroObra = [`orcamento_id.in.(${ids.join(',')})`, ...(obraIds.length ? [`id.in.(${obraIds.join(',')})`] : [])].join(',')
        const ob = await comPrazo(
          async () => await supabase.from('projetos_obras').select('id,numero,nome,status,orcamento_id').in('company_id', companyIds).or(filtroObra),
          { ms: 8000, tentativas: 1, label: 'propostas_hub_obras' },
        ).catch(() => ({ data: null, error: true }))
        if (ob.error) setObraErro(true)
        else setObras(obraPorProposta(ls, (ob.data ?? []) as ObraVinculo[]))
      }
      setOrigErro(false); setOrig({})
      if (ls.length) await carregarOrigem(ls.map(l => l.id))
    } catch { setErro(MSG_CARREGAMENTO_FALHOU) } finally { setLoading(false) }
  }, [companyIds, carregarOrigem, buscaNum])
  // Debounce do filtro por número (server-side): acha orçamento além dos 100 carregados sem recarregar a cada tecla.
  useEffect(() => { const t = setTimeout(() => setBuscaNum(filtroNumero.trim()), 400); return () => clearTimeout(t) }, [filtroNumero])
  useEffect(() => { carregar() }, [carregar])
  const pedidosDaLista = useMemo(() => linhas.filter(l => l.status === 'convertido' && l.pedido_id).map(l => l.pedido_id as string), [linhas])
  const podeVoltar = usePodeVoltar(pedidosDaLista)
  // Quem está logado — para o filtro "meus orçamentos" (compara com orcamentista_id) e para o rastro da atribuição (#3270)
  useEffect(() => { let vivo = true; void supabase.auth.getUser().then(async ({ data }) => {
    if (!vivo) return
    const id = data.user?.id ?? null
    setMeuId(id)
    if (id) { const { data: u } = await supabase.from('users').select('full_name').eq('id', id).maybeSingle(); if (vivo) setMeuNome(((u as { full_name?: string | null } | null)?.full_name) ?? null) }
  }).catch(() => {}); return () => { vivo = false } }, [])
  // #3270 — carrega a última atribuição do orçamentista de cada proposta (RLS por empresa na tabela)
  useEffect(() => {
    const ids = linhas.map(l => l.id)
    if (!ids.length) { setHistOrc({}); return }
    let vivo = true
    void (async () => {
      const { data } = await supabase.from('erp_orcamento_orcamentista_hist')
        .select('orcamento_id,atribuido_por_nome,acao,criado_em')
        .in('orcamento_id', ids).order('criado_em', { ascending: false })
      if (!vivo) return
      const m: Record<string, { por: string | null; em: string; acao: string }> = {}
      for (const r of ((data || []) as { orcamento_id: string; atribuido_por_nome: string | null; acao: string; criado_em: string }[])) {
        if (!m[r.orcamento_id]) m[r.orcamento_id] = { por: r.atribuido_por_nome, em: r.criado_em, acao: r.acao }
      }
      setHistOrc(m)
    })()
    return () => { vivo = false }
  }, [linhas])
  // #3270/#3271 — orçamentistas da empresa, para ATRIBUIR na própria linha da lista do Hub (mesma fonte/update de /dashboard/orcamentos, sem sair do Hub)
  // P0 FC Pisos (item 2): fn_pessoas_do_cliente em vez de fn_usuarios_da_empresa — tira a equipe PS (system_role PS_*)
  // do seletor de pessoa do cliente, salvo quem tem papel ativo (user_scope) na própria empresa.
  useEffect(() => {
    if (!companyIds?.length) return
    let vivo = true
    Promise.all(companyIds.map(async cid => {
      const { data } = await supabase.rpc('fn_pessoas_do_cliente', { p_company_id: cid })
      return [cid, ((data || []) as { id: string; full_name: string | null; email: string | null; is_active?: boolean }[]).filter(u => u.is_active !== false)] as const
    })).then(r => { if (vivo) setUsuariosPorEmpresa(Object.fromEntries(r)) }).catch(() => {})
    return () => { vivo = false }
  }, [companyIds])
  // Atribuir/remover orçamentista direto na lista do Hub (muda rascunho → "Em elaboração"; remover volta a rascunho)
  async function atribuirOrcamentista(l: Proposta, uid: string) {
    const u = (usuariosPorEmpresa[l.company_id] || []).find(x => x.id === uid)
    const nome = u ? (u.full_name || u.email || null) : null
    const { error } = await supabase.from('erp_orcamentos').update({ orcamentista_id: uid || null, orcamentista_nome: uid ? nome : null }).eq('id', l.id)
    if (error) { setMsgErro(erroAmigavel(error, 'Não foi possível atribuir o orçamentista.')); return }
    setLinhas(ls => ls.map(x => x.id === l.id ? { ...x, orcamentista_id: uid || null, orcamentista_nome: uid ? nome : null } : x))
    // #3270 — registra quem atribuiu/trocou/removeu (rastro; não bloqueia a atribuição se o log falhar)
    const acao = uid ? (l.orcamentista_id && l.orcamentista_id !== uid ? 'trocado' : 'atribuido') : 'removido'
    setHistOrc(h => ({ ...h, [l.id]: { por: meuNome ?? 'você', em: new Date().toISOString(), acao } }))
    void supabase.rpc('fn_orcamento_orcamentista_log', { p_orcamento_id: l.id, p_orcamentista_id: uid || null, p_orcamentista_nome: uid ? nome : null, p_acao: acao }).then(() => {}, () => {})
    setMsg(uid ? `${nome ?? 'Orçamentista'} agora é o orçamentista de ${l.numero ?? 'proposta'}.` : `Orçamentista removido de ${l.numero ?? 'proposta'}.`); setMsgErro(''); setTimeout(() => setMsg(''), 3000)
  }

  // Pode tentar excluir toda proposta sem obra (inclui cancelada e a que virou pedido): o banco decide e, se o pedido
  // ligado ainda estiver aberto ou com nota/título, devolve a mensagem exata do que fazer (CEO 01/12: tudo pelo sistema).
  const podeExcluir = (l: Proposta) => !l.obra_id
  async function confirmarExclusao() {
    if (!excluir) return
    if (motivo.trim().length < 3) { setMsgErro('Informe o motivo da exclusão.'); return }
    setExcluindo(true); setMsgErro('')
    const { error } = await supabase.rpc('fn_proposta_excluir', { p_orcamento_id: excluir.id, p_motivo: motivo })
    setExcluindo(false)
    if (error) { setMsgErro(erroAmigavel(error, 'Não foi possível excluir a proposta.')); return }
    setMsg(`Proposta ${excluir.numero ?? ''} excluída (fica guardada na auditoria).`)
    setExcluir(null); setMotivo(''); void carregar()
  }

  // P0 FC Pisos (item 4) — proposta "aprovada sem obra": cria a obra a partir do orçamento.
  // fn_obra_criar_de_orcamento é idempotente (herda cliente, valor_previsto e os itens do escopo) e só roda com o clique.
  async function criarObra(l: Proposta) {
    if (criandoObra) return
    setCriandoObra(l.id); setMsgErro('')
    const { data, error } = await supabase.rpc('fn_obra_criar_de_orcamento', { p_orcamento_id: l.id })
    setCriandoObra(null)
    if (error) { setMsgErro(erroAmigavel(error, 'Não foi possível criar a obra desta proposta.')); return }
    const obra = data as { numero?: string | null } | null
    // A RPC devolve vazio (sem erro) quando a empresa não tem o módulo Hub de obras ativo: nesse caso a obra
    // NÃO foi criada. Antes mostrávamos "Obra criada" com número em branco (promessa que não se cumpria);
    // agora dizemos por quê e o que fazer, em vez de uma falsa confirmação.
    if (!obra || !obra.numero) {
      setMsgErro('A obra não foi criada: esta empresa ainda não tem o módulo Hub de obras ativo. Fale com o suporte para ativar o Hub de obras e depois tente de novo.')
      return
    }
    setMsg(`Obra ${obra.numero} criada a partir de ${l.numero ?? 'proposta'}.`.trim()); setTimeout(() => setMsg(''), 4000)
    void carregar()
  }

  // P0 FC Pisos (item 4) — abre o seletor de "Ligar a obra existente" e carrega as obras do MESMO cliente da proposta.
  async function abrirLigar(l: Proposta) {
    setLigar(l); setObraSel(''); setConfLigar(null); setObrasCli([]); setObrasCliErro(''); setMsgErro('')
    if (!l.cliente_id) { setObrasCliErro('Esta proposta não tem cliente definido; informe o cliente no orçamento para ligar a uma obra.'); return }
    setCarregObras(true)
    const { data, error } = await supabase.from('projetos_obras')
      .select('id,numero,nome,status,orcamento_id')
      .eq('company_id', l.company_id).eq('cliente_id', l.cliente_id).is('deleted_at', null)
      .order('created_at', { ascending: false }).limit(200)
    setCarregObras(false)
    if (error) { setObrasCliErro(erroAmigavel(error, 'Não foi possível carregar as obras do cliente.')); return }
    setObrasCli((data ?? []) as ObraCliente[])
  }

  // Liga a proposta à obra escolhida. Sem p_confirmar na 1ª chamada: se o banco pedir confirmação
  // (cliente diferente ou a obra já tem outra proposta), mostra a mensagem e reenvia com p_confirmar=true no clique.
  async function ligarObra(obraId: string, confirmar: boolean) {
    if (!ligar || ligando) return
    setLigando(true); setMsgErro('')
    const { data, error } = await supabase.rpc('fn_obra_ligar_orcamento', { p_obra_id: obraId, p_orcamento_id: ligar.id, p_confirmar: confirmar })
    setLigando(false)
    if (error) { setMsgErro(erroAmigavel(error, 'Não foi possível ligar a proposta a esta obra.')); return }
    const res = data as { ok?: boolean; requer_confirmacao?: boolean; mensagem?: string | null; ja_ligado?: boolean } | null
    if (res?.requer_confirmacao) { setConfLigar({ obraId, mensagem: res.mensagem ?? 'Confirmar a ligação?' }); return }
    const alvo = obrasCli.find(o => o.id === obraId)
    setLigar(null); setConfLigar(null)
    setMsg(`Proposta ${ligar.numero ?? ''} ligada à obra ${alvo?.numero ?? ''}.`.trim()); setTimeout(() => setMsg(''), 4000)
    void carregar()
  }

  // Editar o número do orçamento (auto-gerado no nascimento, editável depois) via RPC guardada com rastro.
  async function salvarNumero(l: Proposta) {
    const novo = editNum.trim()
    if (!novo) { setMsgErro('Informe o número do orçamento.'); return }
    setSalvandoNum(true); setMsgErro('')
    const { data, error } = await supabase.rpc('fn_orcamento_editar_numero', { p_orcamento_id: l.id, p_numero: novo })
    setSalvandoNum(false)
    const res = data as { ok?: boolean; erro?: string; numero?: string } | null
    if (error || !res?.ok) {
      const m = res?.erro === 'numero_em_uso' ? 'Esse número já está em uso nesta empresa.'
        : res?.erro === 'numero_vazio' ? 'Informe o número do orçamento.'
        : res?.erro === 'numero_longo' ? 'Número muito longo (máximo 40 caracteres).'
        : res?.erro === 'sem_acesso_empresa' ? 'Você não tem acesso a esta empresa.'
        : erroAmigavel(error, 'Não foi possível alterar o número.')
      setMsgErro(m); return
    }
    setLinhas(ls => ls.map(x => x.id === l.id ? { ...x, numero: res.numero ?? x.numero } : x))
    setEditId(null); setMsg(`Número alterado para ${res.numero}.`); setMsgErro(''); setTimeout(() => setMsg(''), 3000)
  }

  const vis = useMemo(() => {
    const b = busca.trim().toLowerCase()
    // Limite de "sem retorno" (card "Orçamentos sem retorno" do painel): enviado e sem toque há +7 dias.
    // Mesma régua do painel (updated_at < hoje−7d) para a lista mostrar exatamente o que o número conta.
    const seteDiasAtras = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const fs = linhas.filter(l => (filtro === 'todos'
        // 'pendente' = rascunho OU enviado (status cru), idêntico à conta do KPI "Propostas pendentes"
        // do painel do Hub; usa o status cru porque "Em elaboração" é só a visão de um rascunho atribuído.
        ? true
        : filtro === 'pendente' ? (l.status === 'rascunho' || l.status === 'enviado')
        : filtro === 'parado' ? (l.status === 'enviado' && !!l.updated_at && l.updated_at < seteDiasAtras)
        : vstatus(l) === filtro)
      && (!soMeus || (!!meuId && l.orcamentista_id === meuId))
      && (!b || (l.numero ?? '').toLowerCase().includes(b) || (l.cliente_nome ?? '').toLowerCase().includes(b) || (l.orcamentista_nome ?? '').toLowerCase().includes(b)))
    // Padrão (data_desc) mantém a ordem do servidor (data_emissao + created_at); as demais ordenam o conjunto carregado.
    if (ordenar === 'data_desc') return fs
    const asc = ordenar.endsWith('_asc') ? 1 : -1
    const campo = ordenar.replace(/_(asc|desc)$/, '')
    return [...fs].sort((a, z) => {
      if (campo === 'numero') return asc * (a.numero ?? '').localeCompare(z.numero ?? '', 'pt-BR', { numeric: true })
      if (campo === 'valor') return asc * (Number(a.total ?? 0) - Number(z.total ?? 0))
      return asc * (a.data_emissao ?? '').localeCompare(z.data_emissao ?? '')
    })
  }, [linhas, busca, filtro, soMeus, meuId, ordenar])
  const r = useMemo(() => resumoFunil(linhas), [linhas])
  // Contadores por situação visível (#3271): separa "Em elaboração" de "Rascunho", igual ao selo e ao filtro.
  const porStatusVisual = useMemo(() => {
    const m: Record<string, { n: number; valor: number }> = {}
    for (const l of linhas) { const s = (m[vstatus(l)] ??= { n: 0, valor: 0 }); s.n++; s.valor += Number(l.total ?? 0) }
    return m
  }, [linhas])
  const numeroPorId = useMemo(() => Object.fromEntries(linhas.map(l => [l.id, l.numero])) as Record<string, string | null>, [linhas])
  const comPdf = useMemo(() => linhas.filter(l => !!l.pdf_anexo_path).length, [linhas])
  const revisoes = useMemo(() => linhas.filter(l => (l.versao ?? 1) > 1 || !!l.orcamento_origem_id).length, [linhas])
  const comOrigem = useMemo(() => linhas.filter(l => temOrigem(orig[l.id])).length, [linhas, orig])
  const gObra = useMemo(() => ganhasComObra(obras, linhas), [obras, linhas])
  const bdiConta = useMemo(() => {
    let comparaveis = 0, noPadrao = 0
    for (const l of linhas) {
      const sit = situacaoBdi(comp[l.id]?.bdiPct ?? null, bdiPadrao[l.company_id])
      if (sit) { comparaveis++; if (sit !== 'abaixo') noPadrao++ }
    }
    return { comparaveis, noPadrao }
  }, [linhas, comp, bdiPadrao])
  const comCatalogo = useMemo(() => linhas.filter(l => { const c = comp[l.id]; return c && c.itens > 0 && c.doCatalogo === c.itens }).length, [linhas, comp])

  const card: React.CSSProperties = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, padding: '12px 16px', flex: '1 1 160px' }
  return (
    <div data-testid="hub-propostas" style={{ background: BG, color: ESP, padding: 20, minHeight: '100%' }}>
      {gerarDe && <GerarPedidoModal orcamentoId={gerarDe} rotaPedido={ROTA_PEDIDOS_HUB} onClose={() => { setGerarDe(null); void carregar() }} />}
      {voltarDe && <VoltarOrcamentoModal pedidoId={voltarDe.pedidoId} pedidoNumero={voltarDe.numero} onClose={() => { setVoltarDe(null); void carregar(); void podeVoltar.recarregar() }} />}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Propostas</h1>
          <div style={{ fontSize: 12, color: MUT }}>Propostas (orçamentos) enviadas aos clientes — do rascunho ao pedido.</div>
        </div>
        <Link href="/dashboard/projetos/orcamentos" style={{ background: GOLD, color: '#fff', padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>+ Nova proposta</Link>
      </div>

      {msg && <div role="status" style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12.5, background: '#EAF5EE', color: '#16A34A', border: `0.5px solid ${LINE}` }}>{msg}</div>}
      {excluir && (
        <div onClick={() => setExcluir(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', zIndex: 80, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '8vh 12px' }}>
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Excluir proposta" style={{ background: BG, borderRadius: 14, width: '100%', maxWidth: 460, padding: 18 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>Excluir proposta {excluir.numero}</div>
            <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>Sai da lista, mas não é apagada: ficam registrados quem excluiu, quando e o motivo.</div>
            <label style={{ display: 'block', marginTop: 10 }}>
              <span style={{ fontSize: 11, color: MUT, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 2, marginBottom: 3 }}>Motivo da exclusão<AjudaCampo chave="projetos.propostas.motivo_exclusao" /></span>
              <input data-testid="hub-proposta-excluir-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: era um teste · proposta em duplicidade" style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: `1px solid ${LINE}`, borderRadius: 8 }} />
            </label>
            {msgErro && <div role="alert" style={{ color: '#B91C1C', fontSize: 12.5, marginTop: 8 }}>{msgErro}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button onClick={() => setExcluir(null)} style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', fontSize: 12.5, cursor: 'pointer' }}>Cancelar</button>
              <button data-testid="hub-proposta-excluir-confirmar" onClick={() => void confirmarExclusao()} disabled={excluindo} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: '#B91C1C', color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', opacity: excluindo ? 0.6 : 1 }}>{excluindo ? 'Excluindo…' : 'Excluir proposta'}</button>
            </div>
          </div>
        </div>
      )}
      {ligar && (
        <div onClick={() => { if (!ligando) setLigar(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', zIndex: 80, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '8vh 12px' }}>
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ligar proposta a obra existente" style={{ background: BG, borderRadius: 14, width: '100%', maxWidth: 480, padding: 18 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>Ligar {ligar.numero ?? 'proposta'} a uma obra</div>
            <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5, color: MUT }}>A obra passa a herdar o valor e o escopo desta proposta{ligar.cliente_nome ? ` do cliente ${ligar.cliente_nome}` : ''}. Só obras deste cliente aparecem.</div>
            {carregObras ? (
              <div style={{ fontSize: 13, marginTop: 12, color: MUT }}>Carregando obras do cliente…</div>
            ) : obrasCliErro ? (
              <div role="alert" style={{ color: '#B91C1C', fontSize: 12.5, marginTop: 12 }}>{obrasCliErro}</div>
            ) : obrasCli.length === 0 ? (
              <div style={{ fontSize: 13, marginTop: 12, color: MUT }}>Este cliente ainda não tem obras. Use <strong>Criar obra</strong> para abrir uma a partir desta proposta.</div>
            ) : (
              <label style={{ display: 'block', marginTop: 12 }}>
                <span style={{ fontSize: 11, color: MUT, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 2, marginBottom: 3 }}>Obra do cliente<AjudaCampo chave="projetos.propostas.ligar_obra" /></span>
                <select data-testid="hub-proposta-ligar-obra-sel" value={obraSel} onChange={(e) => { setObraSel(e.target.value); setConfLigar(null) }} style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: `1px solid ${LINE}`, borderRadius: 8, background: '#fff', color: ESP }}>
                  <option value="">Escolha uma obra…</option>
                  {obrasCli.map(o => (
                    <option key={o.id} value={o.id}>{o.numero ?? '(sem número)'}{o.nome ? ` · ${o.nome}` : ''}{o.orcamento_id ? ' — já tem proposta' : ''}</option>
                  ))}
                </select>
              </label>
            )}
            {confLigar && <div data-testid="hub-proposta-ligar-obra-confirmacao" role="alert" style={{ marginTop: 12, padding: 10, border: `1px solid ${GOLD}`, borderRadius: 8, fontSize: 12.5, lineHeight: 1.5, color: ESP, background: '#FFFBF2' }}>{confLigar.mensagem}</div>}
            {msgErro && <div role="alert" style={{ color: '#B91C1C', fontSize: 12.5, marginTop: 8 }}>{msgErro}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button onClick={() => { if (!ligando) setLigar(null) }} style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', fontSize: 12.5, cursor: 'pointer', color: ESP }}>Cancelar</button>
              {confLigar ? (
                <button data-testid="hub-proposta-ligar-obra-confirmar" onClick={() => void ligarObra(confLigar.obraId, true)} disabled={ligando} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: GOLD, color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: ligando ? 'default' : 'pointer', opacity: ligando ? 0.6 : 1 }}>{ligando ? 'Ligando…' : 'Confirmar a ligação'}</button>
              ) : (
                <button data-testid="hub-proposta-ligar-obra-ligar" onClick={() => void ligarObra(obraSel, false)} disabled={ligando || !obraSel} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: ESP, color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: (ligando || !obraSel) ? 'default' : 'pointer', opacity: (ligando || !obraSel) ? 0.6 : 1 }}>{ligando ? 'Ligando…' : 'Ligar a esta obra'}</button>
              )}
            </div>
          </div>
        </div>
      )}
      {erro ? (
        <div role="alert" style={{ marginTop: 16, padding: 14, border: '1px solid #B91C1C', borderRadius: 10, color: '#B91C1C', fontSize: 13 }}>
          {erro} <button onClick={carregar} style={{ marginLeft: 8, textDecoration: 'underline', background: 'none', border: 0, color: 'inherit', cursor: 'pointer' }}>Tentar de novo</button>
        </div>
      ) : loading ? (
        <div style={{ marginTop: 16, color: MUT, fontSize: 13 }}>Carregando propostas…</div>
      ) : linhas.length === 0 ? (
        <div style={{ marginTop: 16, padding: 20, border: `1px dashed ${LINE}`, borderRadius: 12, fontSize: 13 }}>
          Nenhuma proposta ainda. Escolha serviços do catálogo, o preço sai do custo real e a proposta vai ao cliente por link.{' '}
          <Link href="/dashboard/projetos/orcamentos" style={{ color: GOLD, fontWeight: 600 }}>Criar a primeira proposta</Link>
        </div>
      ) : (
        <>
          <div data-testid="hub-propostas-indicadores" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Em aberto <AjudaCampo chave="projetos.propostas.em_aberto" /></div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{r.abertas}</div><div style={{ fontSize: 12, color: MUT }}>{fmtR(r.valorAberto)}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Aprovadas / viraram pedido <AjudaCampo chave="projetos.propostas.aprovadas" /></div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{r.ganhas}</div><div style={{ fontSize: 12, color: MUT }}>{fmtR(r.valorGanho)}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Taxa de aprovação <AjudaCampo chave="projetos.propostas.taxa_aprovacao" /></div>
              <div data-testid="hub-propostas-taxa" style={{ fontSize: 18, fontWeight: 700 }}>{r.taxaAprovacao === null ? '—' : `${r.taxaAprovacao}%`}</div>
              <div style={{ fontSize: 12, color: MUT }}>{r.taxaAprovacao === null ? 'nenhum cliente respondeu ainda' : `${r.ganhas} de ${r.decididas} respondida${r.decididas === 1 ? '' : 's'}`}</div>
            </div>
            <div style={{ ...card, borderColor: r.aVencer ? '#F59E0B' : LINE }}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Vencem em 7 dias <AjudaCampo chave="projetos.propostas.a_vencer" /></div>
              <div data-testid="hub-propostas-a-vencer" style={{ fontSize: 18, fontWeight: 700 }}>{r.aVencer}</div><div style={{ fontSize: 12, color: MUT }}>{fmtR(r.valorAVencer)}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Itens do catálogo <AjudaCampo chave="projetos.propostas.do_catalogo" /></div>
              <div data-testid="hub-propostas-do-catalogo" style={{ fontSize: 18, fontWeight: 700 }}>{compErro ? '—' : `${comCatalogo} de ${r.total}`}</div>
              <div style={{ fontSize: 12, color: MUT }}>{compErro ? 'itens indisponíveis agora' : 'propostas com todos os itens cadastrados'}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Origem rastreada <AjudaCampo chave="projetos.propostas.com_origem" /></div>
              <div data-testid="hub-propostas-com-origem" style={{ fontSize: 18, fontWeight: 700 }}>{origErro ? '—' : `${comOrigem} de ${r.total}`}</div>
              <div style={{ fontSize: 12, color: MUT }}>{origErro ? 'origem indisponível agora' : 'vieram de oportunidade, visita ou take-off'}</div>
            </div>
            <div style={{ ...card, borderColor: !obraErro && gObra.comObra < gObra.ganhas ? '#F59E0B' : LINE }}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Ganhas com obra <AjudaCampo chave="projetos.propostas.ganhas_com_obra" /></div>
              <div data-testid="hub-propostas-ganhas-com-obra" style={{ fontSize: 18, fontWeight: 700 }}>{obraErro ? '—' : `${gObra.comObra} de ${gObra.ganhas}`}</div>
              <div style={{ fontSize: 12, color: MUT }}>{obraErro ? 'obras indisponíveis agora' : gObra.comObra < gObra.ganhas ? `${gObra.ganhas - gObra.comObra} aprovada(s) ainda sem obra` : 'toda proposta ganha já é obra'}</div>
            </div>
            <div style={{ ...card, borderColor: !compErro && bdiConta.noPadrao < bdiConta.comparaveis ? '#F59E0B' : LINE }}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>BDI no padrão <AjudaCampo chave="projetos.propostas.bdi_no_padrao" /></div>
              <div data-testid="hub-propostas-bdi-no-padrao" style={{ fontSize: 18, fontWeight: 700 }}>{compErro || !bdiConta.comparaveis ? '—' : `${bdiConta.noPadrao} de ${bdiConta.comparaveis}`}</div>
              <div style={{ fontSize: 12, color: MUT }}>{compErro ? 'itens indisponíveis agora' : !bdiConta.comparaveis ? 'configure o BDI padrão em Configurações' : bdiConta.noPadrao < bdiConta.comparaveis ? `${bdiConta.comparaveis - bdiConta.noPadrao} abaixo do BDI padrão` : 'nenhuma abaixo do BDI padrão'}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Com PDF anexo <AjudaCampo chave="projetos.propostas.com_pdf" /></div>
              <div data-testid="hub-propostas-com-pdf" style={{ fontSize: 18, fontWeight: 700 }}>{comPdf} de {r.total}</div>
              <div style={{ fontSize: 12, color: MUT }}>propostas com o PDF guardado</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>Revisões <AjudaCampo chave="projetos.propostas.revisoes" /></div>
              <div data-testid="hub-propostas-revisoes" style={{ fontSize: 18, fontWeight: 700 }}>{revisoes}</div>
              <div style={{ fontSize: 12, color: MUT }}>propostas que são nova versão de outra</div>
            </div>
          </div>
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, color: MUT, display: 'flex', alignItems: 'center', gap: 4 }}>
              {r.total} proposta(s) · {r.abertas} em aberto — toque numa situação para filtrar <AjudaCampo chave="projetos.propostas.funil" />
            </div>
            <div data-testid="hub-propostas-funil" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {Object.entries(STATUS).filter(([k]) => porStatusVisual[k]).map(([k, v]) => {
                const ativo = filtro === k
                return (
                  <button key={k} type="button" data-testid="hub-propostas-funil-etapa" aria-pressed={ativo} onClick={() => { setFiltro(ativo ? 'todos' : k); setMostrar(POR_PAGINA) }}
                    style={{ border: `1px solid ${ativo ? v.cor : LINE}`, background: ativo ? `${v.cor}14` : '#fff', borderRadius: 999, padding: '6px 12px', fontSize: 12, color: ESP, cursor: 'pointer', minHeight: 36 }}>
                    <span style={{ color: v.cor, fontWeight: 700 }}>{v.label}</span> · {porStatusVisual[k].n} · {fmtR(porStatusVisual[k].valor)}
                  </button>
                )
              })}
            </div>
          </div>
          {totalBanco > linhas.length && <div role="status" data-testid="hub-propostas-truncado" style={{ marginTop: 12, fontSize: 12, color: '#B45309' }}>Mostrando as {linhas.length} mais recentes de {totalBanco} propostas — os indicadores valem para estas.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            <div style={{ flex: '1 1 220px', display: 'flex', alignItems: 'center', gap: 4 }}>
              <input value={busca} onChange={e => { setBusca(e.target.value); setMostrar(POR_PAGINA) }} placeholder="Buscar por número, cliente ou orçamentista"
                style={{ flex: 1, padding: '8px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13 }} />
              <AjudaCampo chave="projetos.propostas.busca" />
            </div>
            <div style={{ flex: '1 1 200px', display: 'flex', alignItems: 'center', gap: 4 }}>
              <input value={filtroNumero} onChange={e => { setFiltroNumero(e.target.value); setMostrar(POR_PAGINA) }} placeholder="Filtrar por número (busca no banco todo)" data-testid="hub-propostas-filtro-numero"
                style={{ flex: 1, padding: '8px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13 }} />
              <AjudaCampo chave="projetos.propostas.filtro_numero" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <select value={filtro} onChange={e => { setFiltro(e.target.value); setMostrar(POR_PAGINA) }} style={{ padding: '8px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13 }}>
                <option value="todos">Todos os status</option>
                <option value="pendente">Pendentes (rascunho ou enviado)</option>
                <option value="parado">Sem retorno (enviado há +7 dias)</option>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              <AjudaCampo chave="projetos.propostas.status" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <select value={ordenar} onChange={e => setOrdenar(e.target.value)} data-testid="hub-propostas-ordenar" aria-label="Ordenar por" style={{ padding: '8px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13 }}>
                <option value="data_desc">Mais recentes</option>
                <option value="data_asc">Mais antigas</option>
                <option value="numero_asc">Número (crescente)</option>
                <option value="numero_desc">Número (decrescente)</option>
                <option value="valor_desc">Maior valor</option>
                <option value="valor_asc">Menor valor</option>
              </select>
              <AjudaCampo chave="projetos.propostas.ordenar" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button" data-testid="hub-propostas-meus" aria-pressed={soMeus} onClick={() => { setSoMeus(v => !v); setMostrar(POR_PAGINA) }} disabled={!meuId}
                title={!meuId ? 'Entre para filtrar seus orçamentos' : undefined}
                style={{ border: `1px solid ${soMeus ? GOLD : LINE}`, background: soMeus ? `${GOLD}14` : '#fff', color: soMeus ? GOLD : ESP, borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600, cursor: meuId ? 'pointer' : 'not-allowed', opacity: meuId ? 1 : 0.5, minHeight: 36 }}>
                Meus orçamentos
              </button>
              <AjudaCampo chave="projetos.propostas.filtro_meus" />
            </div>
          </div>
          <div style={{ fontSize: 11.5, color: MUT, marginTop: 8 }}>O número do orçamento nasce automático; use &quot;editar&quot; na coluna Número para trocá-lo (fica registrado quem alterou).</div>
          <div style={{ overflowX: 'auto', marginTop: 12, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12 }}>
            <table style={{ width: '100%', minWidth: 1360, borderCollapse: 'collapse' }}>
              <thead><tr style={{ textAlign: 'left', fontSize: 12, color: MUT }}>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Número <AjudaCampo chave="projetos.propostas.col_numero" /></span></th><th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Versão <AjudaCampo chave="projetos.propostas.versao" /></span></th><th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Cliente <AjudaCampo chave="projetos.propostas.col_cliente" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Orçamentista <AjudaCampo chave="projetos.propostas.orcamentista" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Origem <AjudaCampo chave="projetos.propostas.origem" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Status <AjudaCampo chave="projetos.propostas.col_status" /></span></th><th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Emissão <AjudaCampo chave="projetos.propostas.col_emissao" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Validade <AjudaCampo chave="projetos.propostas.validade" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Itens <AjudaCampo chave="projetos.propostas.composicao" /></span></th>
                <th style={{ padding: '8px 12px', textAlign: 'right' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Margem <AjudaCampo chave="projetos.propostas.margem" /></span></th>
                <th style={{ padding: '8px 12px', textAlign: 'right' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>BDI <AjudaCampo chave="projetos.propostas.bdi" /></span></th>
                <th style={{ padding: '8px 12px', textAlign: 'right' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Total <AjudaCampo chave="projetos.propostas.col_total" /></span></th>
                <th style={{ padding: '8px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Obra <AjudaCampo chave="projetos.propostas.obra" /></span></th>
                <th style={{ padding: '8px 12px', position: 'sticky', right: 0, background: '#fff', boxShadow: `-1px 0 0 ${LINE}` }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Ações <AjudaCampo chave="projetos.propostas.acoes" /></span></th>
              </tr></thead>
              <tbody>
                {vis.slice(0, mostrar).map(l => {
                  const st = STATUS[vstatus(l)] ?? { cor: MUT, label: l.status }
                  const dias = ABERTAS.includes(l.status as typeof ABERTAS[number]) ? diasParaVencer(l.data_validade) : null
                  const corVal = dias === null ? ESP : dias < 0 ? '#B91C1C' : dias <= 7 ? '#B45309' : ESP
                  const c = comp[l.id]
                  const o = orig[l.id]
                  const so = obras[l.id]
                  return (
                    <tr key={l.id} style={{ borderTop: `1px solid ${LINE}`, fontSize: 13 }}>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: GOLD, fontWeight: 600 }}>
                        {editId === l.id ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <input autoFocus value={editNum} onChange={e => setEditNum(e.target.value)} maxLength={40} aria-label="Número do orçamento" data-testid="hub-proposta-numero-input"
                              onKeyDown={e => { if (e.key === 'Enter') void salvarNumero(l); if (e.key === 'Escape') setEditId(null) }}
                              style={{ width: 130, padding: '4px 6px', fontSize: 12, fontFamily: 'monospace', border: `1px solid ${LINE}`, borderRadius: 6 }} />
                            <button data-testid="hub-proposta-numero-salvar" onClick={() => void salvarNumero(l)} disabled={salvandoNum} style={{ border: 'none', background: GOLD, color: '#fff', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer', opacity: salvandoNum ? 0.6 : 1 }}>{salvandoNum ? '…' : 'Salvar'}</button>
                            <button onClick={() => setEditId(null)} style={{ border: `1px solid ${LINE}`, background: '#fff', borderRadius: 6, padding: '4px 8px', fontSize: 11, cursor: 'pointer', color: ESP }}>Cancelar</button>
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {l.numero ?? '—'}
                            <button data-testid="hub-proposta-numero-editar" onClick={() => { setEditId(l.id); setEditNum(l.numero ?? ''); setMsgErro('') }} title="Editar número" aria-label="Editar número"
                              style={{ border: 'none', background: 'none', color: ESP, fontSize: 11, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>editar</button>
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', fontSize: 12 }} data-testid="hub-proposta-versao">
                        <span style={{ fontWeight: 600 }}>v{l.versao ?? 1}</span>
                        {l.orcamento_origem_id && <span style={{ display: 'block', color: MUT }}>revisão de {numeroPorId[l.orcamento_origem_id] ?? 'proposta anterior'}</span>}
                        {l.pdf_anexo_path && <span data-testid="hub-proposta-pdf" style={{ display: 'block', color: '#16A34A' }}>PDF anexo</span>}
                      </td>
                      <td style={{ padding: '8px 12px' }}>{l.cliente_nome ?? '—'}</td>
                      <td style={{ padding: '8px 12px', fontSize: 12 }} data-testid="hub-proposta-orcamentista">
                        {(() => {
                          const users = usuariosPorEmpresa[l.company_id] || []
                          const falta = !!l.orcamentista_id && !users.some(u => u.id === l.orcamentista_id)
                          return (
                            <select aria-label="Orçamentista" data-testid="hub-proposta-orcamentista-select" value={l.orcamentista_id || ''} onChange={e => void atribuirOrcamentista(l, e.target.value)}
                              style={{ fontSize: 12, padding: '4px 6px', borderRadius: 6, border: `1px solid ${LINE}`, background: '#fff', color: l.orcamentista_id ? ESP : '#B45309', maxWidth: 160, cursor: 'pointer' }}>
                              <option value="">sem orçamentista</option>
                              {falta && <option value={l.orcamentista_id!}>{l.orcamentista_nome || 'orçamentista atual'}</option>}
                              {users.map(u => <option key={u.id} value={u.id}>{u.full_name || u.email || 'usuário'}</option>)}
                            </select>
                          )
                        })()}
                        {meuId && l.orcamentista_id === meuId && <span style={{ display: 'block', color: GOLD, fontWeight: 600, marginTop: 2 }}>você</span>}
                        {histOrc[l.id] && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginTop: 2, color: MUT, fontSize: 10.5 }} data-testid="hub-proposta-orcamentista-hist">
                            {histOrc[l.id].acao === 'removido' ? 'removido por' : 'por'} {histOrc[l.id].por || '—'} · {new Date(histOrc[l.id].em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                            <AjudaCampo chave="projetos.propostas.orcamentista_hist" />
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', fontSize: 12, maxWidth: 220 }} data-testid="hub-proposta-origem">
                        {origErro ? '—' : !temOrigem(o) ? <span style={{ color: MUT }}>avulsa</span> : (
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            {o!.oportunidade && <Link href={`/dashboard/projetos/oportunidades/${o!.oportunidade.id}`} data-testid="hub-proposta-origem-oportunidade" style={{ color: ESP }}>Oportunidade: {o!.oportunidade.titulo}</Link>}
                            {o!.visitas > 0 && <Link href="/dashboard/projetos/visitas" data-testid="hub-proposta-origem-visita" style={{ color: ESP }}>{o!.visitas} visita(s) técnica(s)</Link>}
                            {o!.plantas.map(pl => <Link key={pl.id} href={`/dashboard/projetos/takeoff?planta_id=${pl.id}`} data-testid="hub-proposta-origem-planta" style={{ color: ESP }}>Take-off: {pl.nome}</Link>)}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px' }}><span style={{ color: st.cor, fontWeight: 600 }}>{st.label}</span></td>
                      <td style={{ padding: '8px 12px' }}>{dataBR(l.data_emissao)}</td>
                      <td style={{ padding: '8px 12px', color: corVal }} data-testid="hub-proposta-validade">
                        {dataBR(l.data_validade)}{dias !== null && dias < 0 ? ' · vencida' : dias !== null && dias <= 7 ? ` · ${dias === 0 ? 'vence hoje' : `${dias} dia(s)`}` : ''}
                      </td>
                      <td style={{ padding: '8px 12px', fontSize: 12 }} data-testid="hub-proposta-itens">
                        {compErro ? '—' : !c ? <span style={{ color: '#B45309' }}>sem itens</span> : (
                          <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
                            <span>{c.itens} item(ns){c.doCatalogo < c.itens ? <span style={{ color: '#B45309' }}> · {c.itens - c.doCatalogo} fora do catálogo</span> : ' · do catálogo'}</span>
                            {/* Orçamento em 3 blocos (Diego/FC, 24/11): M.O. · Material · Omissos — subtotais somam o total da proposta. */}
                            <span data-testid="hub-proposta-blocos" style={{ fontSize: 11, color: MUT }}>
                              M.O. {fmtR(c.blocoServicos)} · Mat. {fmtR(c.blocoMateriais)}
                              {c.blocoDespesas > 0 && <span style={{ color: '#A57A15', fontWeight: 600 }}> · Omissos {fmtR(c.blocoDespesas)}</span>}
                            </span>
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right', fontSize: 12 }} data-testid="hub-proposta-margem">
                        {compErro || !c ? '—' : c.margemPct === null ? <span style={{ color: '#B45309' }}>sem custo</span>
                          : <span title={`Custo ${fmtR(c.custo)} de ${fmtR(c.preco)}`} style={{ color: c.margemPct < 0 ? '#B91C1C' : ESP, fontWeight: 600 }}>{pct(c.margemPct)}</span>}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }} data-testid="hub-proposta-bdi">
                        {compErro || !c ? '—' : c.bdiPct === null ? <span style={{ color: '#B45309' }}>sem BDI</span> : (() => {
                          const padrao = bdiPadrao[l.company_id], sit = situacaoBdi(c.bdiPct, padrao)
                          return (
                            <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                              <span style={{ fontWeight: 600, color: sit === 'abaixo' ? '#B91C1C' : ESP }}>{pct(c.bdiPct)}</span>
                              {sit === 'abaixo' && <span data-testid="hub-proposta-bdi-abaixo" style={{ color: '#B91C1C', fontSize: 11 }}>abaixo do padrão {pct(Number(padrao))}</span>}
                              {sit === 'acima' && <span style={{ color: MUT, fontSize: 11 }}>padrão {pct(Number(padrao))}</span>}
                              {c.semBdi > 0 && <span style={{ color: '#B45309', fontSize: 11 }}>{c.semBdi} item(ns) sem BDI</span>}
                            </span>
                          )
                        })()}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right' }}>{fmtR(Number(l.total ?? 0))}</td>
                      <td style={{ padding: '8px 12px', fontSize: 12, maxWidth: 200 }} data-testid="hub-proposta-obra-situacao">
                        {obraErro || !so ? '—' : so.tipo === 'obra' ? (
                          <Link href={`/dashboard/projetos/obras/${so.obra.id}`} data-testid="hub-proposta-obra" style={{ color: ESP, display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontWeight: 600 }}>{so.obra.numero}{so.obra.nome ? ` · ${so.obra.nome}` : ''}</span>
                            {so.obra.status && <span style={{ color: MUT }}>{OBRA_STATUS[so.obra.status] ?? so.obra.status}</span>}
                          </Link>
                        ) : so.tipo === 'sem_obra' ? (
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span data-testid="hub-proposta-sem-obra" style={{ color: '#B45309', fontWeight: 600 }}>aprovada sem obra</span>
                            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                              <button data-testid="hub-proposta-criar-obra" disabled={criandoObra === l.id} onClick={() => criarObra(l)} style={{ color: ESP, fontWeight: 600, fontSize: 12, background: 'none', border: 0, cursor: criandoObra === l.id ? 'default' : 'pointer', padding: 0, opacity: criandoObra === l.id ? 0.6 : 1 }}>{criandoObra === l.id ? 'Criando…' : 'Criar obra'}</button>
                              <AjudaCampo chave="projetos.propostas.criar_obra" />
                              <span style={{ color: MUT, margin: '0 6px' }}>·</span>
                              <button data-testid="hub-proposta-ligar-obra" onClick={() => void abrirLigar(l)} style={{ color: ESP, fontWeight: 600, fontSize: 12, background: 'none', border: 0, cursor: 'pointer', padding: 0 }}>Ligar a obra existente</button>
                              <AjudaCampo chave="projetos.propostas.ligar_obra" />
                            </span>
                          </span>
                        )
                          : so.tipo === 'nao_e_obra' ? <span style={{ color: MUT }}>não é obra</span>
                          : <span style={{ color: MUT }}>vira obra ao aprovar</span>}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap', position: 'sticky', right: 0, background: '#fff', boxShadow: `-1px 0 0 ${LINE}` }}>
                        <Link href={`/dashboard/projetos/orcamentos?id=${l.id}`} data-testid="hub-proposta-abrir" style={{ color: GOLD, fontWeight: 600, fontSize: 12 }}>Abrir</Link>
                        <AjudaCampo chave="projetos.propostas.editar" />
                        {l.status === 'aprovado' && !l.pedido_id && (
                          <>
                            <button type="button" data-testid="hub-proposta-gerar-pedido" onClick={() => { setGerarDe(l.id); setMsgErro('') }}
                              style={{ marginLeft: 10, padding: '6px 10px', minHeight: 32, borderRadius: 8, border: 'none', background: GOLD, color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Gerar pedido</button>
                            <AjudaCampo chave="projetos.pedido.gerar" rota={ROTA_AJUDA_PEDIDO} />
                          </>
                        )}
                        {l.status === 'convertido' && l.pedido_id && (() => {
                          const pv = podeVoltar.mapa[l.pedido_id]
                          return (
                            <>
                              <Link href={`${ROTA_PEDIDOS_HUB}?id=${l.pedido_id}`} data-testid="hub-proposta-ver-pedido" style={{ marginLeft: 10, color: ESP, fontWeight: 700, fontSize: 12 }}>Ver pedido{pv?.numero ? ` ${pv.numero}` : ''}</Link>
                              <button type="button" data-testid="hub-proposta-voltar-orcamento" aria-disabled={!pv?.pode}
                                title={pv && !pv.pode ? (pv.motivo ?? undefined) : 'Pedido em aberto e sem nota volta a orçamento'}
                                onClick={() => {
                                  if (pv?.pode) { setVoltarDe({ pedidoId: l.pedido_id as string, numero: pv.numero }); setPorQue(null) }
                                  else setPorQue(porQue === l.pedido_id ? null : (l.pedido_id as string))
                                }}
                                style={{ marginLeft: 10, padding: '6px 10px', minHeight: 32, borderRadius: 8, border: '1px solid #B91C1C55', background: '#fff', color: '#B91C1C', fontWeight: 700, fontSize: 12, cursor: pv?.pode ? 'pointer' : 'not-allowed', opacity: pv?.pode ? 1 : 0.55 }}>Voltar a orçamento</button>
                              <AjudaCampo chave="projetos.pedido.voltar" rota={ROTA_AJUDA_PEDIDO} />
                              {porQue === l.pedido_id && (
                                <div role="note" data-testid="hub-proposta-voltar-motivo" style={{ whiteSpace: 'normal', textAlign: 'left', maxWidth: 280, marginLeft: 'auto', marginTop: 6, fontSize: 12, color: '#B45309', fontWeight: 600 }}>
                                  {pv?.motivo ?? (podeVoltar.falhou ? 'Não foi possível conferir se o pedido pode voltar a orçamento. Atualize a tela.' : 'Conferindo o pedido… toque de novo em instantes.')}
                                </div>
                              )}
                            </>
                          )
                        })()}
                        <Link href="/dashboard/projetos/calculadora" data-testid="hub-proposta-calculadora" style={{ marginLeft: 10, color: ESP, fontWeight: 600, fontSize: 12 }}>Calculadora</Link>
                        <AjudaCampo chave="projetos.propostas.calculadora" />
                        {podeExcluir(l) && (
                          <>
                            <button data-testid="hub-proposta-excluir" onClick={() => { setExcluir(l); setMotivo(''); setMsgErro('') }} style={{ marginLeft: 10, color: '#B91C1C', fontWeight: 600, fontSize: 12, background: 'none', border: 0, cursor: 'pointer', padding: 0 }}>Excluir</button>
                            <AjudaCampo chave="projetos.propostas.excluir" />
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {vis.length === 0 && <tr><td colSpan={14} style={{ padding: 16, color: MUT, fontSize: 13 }}>Nenhuma proposta com esse filtro.</td></tr>}
              </tbody>
            </table>
          </div>
          {vis.length > mostrar && (
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <button type="button" data-testid="hub-propostas-mostrar-mais" onClick={() => setMostrar(m => m + POR_PAGINA)} style={{ padding: '8px 18px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', color: ESP }}>
                Mostrar mais ({vis.length - mostrar} restantes)
              </button>
              <AjudaCampo chave="projetos.propostas.mostrar_mais" />
            </div>
          )}
        </>
      )}
    </div>
  )
}
