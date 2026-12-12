'use client'
// OFICINA · RECEPÇÃO DE VEÍCULO (check-in). Mobile-first (o recepcionista/mecânico usa celular).
// Busca por placa → prefill do histórico → cliente/veículo/km/queixa + checklist + FOTOS → cria OS (pátio).
import React, { useEffect, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { Search, Car, Package, ChevronLeft, Check, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import AssinaturaModal from '@/components/oficina/AssinaturaModal'
import FotosMultiplas from '@/components/oficina/FotosMultiplas'   // #135 item 6 · fotos em lote
import Modal from '@/components/ui/Modal'
import { useOficinaRamo } from '@/lib/oficina/ramo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'

// RD-106: cores pelos tokens do kit (ui_padrao_tela), sem hex/rgba cravado. ESP = cor estrutural; OK/RED escurecidos
// (color-mix com o texto) para leitura AA sobre superfície clara, mantendo a semântica verde/vermelho.
const ESP = 'var(--ps-estrutura)'; const BG = 'var(--ps-fundo)'; const GOLD = 'var(--ps-destaque)'; const LINE = 'var(--ps-borda)'; const ESP60 = 'var(--ps-texto-suave)'
const OK = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-texto))'; const RED = 'color-mix(in srgb, var(--ps-vermelho) 55%, var(--ps-texto))'
const CHECK_ITENS = ['Pneus', 'Estepe', 'Faróis / lanternas', 'Retrovisores', 'Vidros', 'Documentos', 'Tapetes / objetos']
const COMBUSTIVEL = [{ v: 'vazio', l: 'Vazio' }, { v: '1_4', l: '1/4' }, { v: 'meio', l: '1/2' }, { v: '3_4', l: '3/4' }, { v: 'cheio', l: 'Cheio' }]

type Foto = { path: string; legenda: string; url?: string }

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

export default function RecepcaoPage() {
  const companyId = useCompanyId()
  const router = useRouter()
  // RD-41 · ramo dirige a recepção: automotiva = check-in de carro; retífica/usinagem/elétrica = recebimento da peça.
  const { config: ramo } = useOficinaRamo(companyId)
  // OFIC-A (#10) · quando vem do Pátio ("Apontar chegada"), a URL traz o agendamento + prefill.
  // Ao criar a OS (fim do check-in), vinculamos o agendamento (fn_agendamento_vincular_os).
  const [agendamentoId, setAgendamentoId] = useState<string | null>(null)
  const [placa, setPlaca] = useState(''); const [buscando, setBuscando] = useState(false); const [historico, setHistorico] = useState<string | null>(null)
  const [clienteNome, setClienteNome] = useState(''); const [clienteCnpj, setClienteCnpj] = useState(''); const [clienteId, setClienteId] = useState('')
  // Onda 10 · A — canal (WhatsApp/telefone) + consentimento LGPD. Prefill do cadastro; opt-in de pós-venda explícito.
  const [whatsapp, setWhatsapp] = useState(''); const [aceitaPosVenda, setAceitaPosVenda] = useState(false); const [naoQuisTelefone, setNaoQuisTelefone] = useState(false)
  // RD-41 · busca de cliente por documento (CPF/CNPJ) na base do tenant + cadastro inline (sem sair da recepção).
  const [buscandoDoc, setBuscandoDoc] = useState(false)
  type DocStatus = { tipo: 'cliente' | 'fornecedor' | 'nao_encontrado' | 'sem_plano' | 'erro'; razao?: string; fornecedorId?: string }
  const [docStatus, setDocStatus] = useState<DocStatus | null>(null)
  const [cadAberto, setCadAberto] = useState(false)
  const [cadNome, setCadNome] = useState(''); const [cadTelefone, setCadTelefone] = useState('')
  const [cadEndereco, setCadEndereco] = useState<Record<string, string> | null>(null) // enriquecimento CNPJ (persistido via RPC)
  const [cadEnriq, setCadEnriq] = useState(false); const [cadSalvando, setCadSalvando] = useState(false); const [cadMsg, setCadMsg] = useState<string | null>(null)
  const [cadOk, setCadOk] = useState(false) // RD-106: sucesso/erro da mensagem do cadastro por estado, não por emoji no texto
  // KGF/Kleiton · busca de cliente por NOME (homônimos → lista pra escolher). Reusa fn_cliente_buscar (Pilar 2).
  type CliOpt = { cliente_id: string; nome: string; cnpj_cpf: string | null; cidade: string | null }
  const [cliNomeOpts, setCliNomeOpts] = useState<CliOpt[]>([])
  const [buscandoNome, setBuscandoNome] = useState(false)
  const [nomeBuscou, setNomeBuscou] = useState(false)
  const nomeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const [marca, setMarca] = useState(''); const [modelo, setModelo] = useState(''); const [ano, setAno] = useState(''); const [km, setKm] = useState('')
  const [kmIndisponivel, setKmIndisponivel] = useState(false)   // Onda 6: "KM não disponível" explícito (separa de "esqueceu")
  const [chassi, setChassi] = useState(''); const [queixa, setQueixa] = useState(''); const [combustivel, setCombustivel] = useState('meio')
  // não-automotiva: descrição da peça/trabalho + material + medidas/specs + quantidade (colunas nullable estruturadas).
  const [itemDesc, setItemDesc] = useState(''); const [medidas, setMedidas] = useState(''); const [material, setMaterial] = useState(''); const [quantidade, setQuantidade] = useState('')
  const [origemAberta, setOrigemAberta] = useState(false)   // "motor/veículo de origem" colapsado
  const [mecanico, setMecanico] = useState(''); const [mecLimpos, setMecLimpos] = useState<string[]>([])  // responsável no check-in (opcional)
  // designação por id: mecânicos cadastrados (com user id) + o escolhido no seletor
  const [mecCadastrados, setMecCadastrados] = useState<{ id: string; nome: string; papel: string }[]>([])
  const [mecSelId, setMecSelId] = useState<string | null>(null)
  const [check, setCheck] = useState<Record<string, 'ok' | 'avaria'>>({}); const [avarias, setAvarias] = useState(''); const [objetos, setObjetos] = useState('')
  const [fotos, setFotos] = useState<Foto[]>([])
  const [salvando, setSalvando] = useState(false); const [msg, setMsg] = useState<string | null>(null)
  const [assinarOsId, setAssinarOsId] = useState<string | null>(null)  // RD-41 · assinatura "ciente do checklist"
  // OFIC-B (#11) · "Somente orçamento": cria um orçamento (sem OS/pátio) e leva pro editor.
  const [somenteOrcamento, setSomenteOrcamento] = useState(false)
  // OFIC-B (#12) · orçamentos ABERTOS achados pela placa (chegada → converter em OS).
  type OrcAberto = { id: string; numero: string | null; cliente_nome: string | null; placa: string | null; veiculo_modelo: string | null; total: number | null; status: string }
  const [orcamentosPlaca, setOrcamentosPlaca] = useState<OrcAberto[]>([])
  const [convertendoOrc, setConvertendoOrc] = useState<string | null>(null)

  const buscarPlaca = async () => {
    if (!companyId || placa.trim().length < 5) return
    setBuscando(true); setHistorico(null)
    const [{ data }, { data: orcs }] = await Promise.all([
      supabase.rpc('fn_oficina_buscar_placa', { p_company_id: companyId, p_placa: placa }),
      supabase.rpc('fn_oficina_buscar_por_placa', { p_company_id: companyId, p_placa: placa }),
    ])
    setBuscando(false)
    setOrcamentosPlaca((orcs as OrcAberto[]) ?? [])   // OFIC-B (#12): orçamentos abertos desta placa
    const d = data as { cliente_id?: string; cliente_nome?: string; cliente_cnpj?: string; marca?: string; modelo?: string; ano?: number; ultimo_km?: number; os_anteriores?: number } | null
    if (d) {
      setClienteId(d.cliente_id ?? ''); setClienteNome(d.cliente_nome ?? ''); setClienteCnpj(d.cliente_cnpj ?? '')
      setMarca(d.marca ?? ''); setModelo(d.modelo ?? ''); setAno(d.ano ? String(d.ano) : '')
      setHistorico(`Veículo já esteve aqui ${d.os_anteriores ?? 1}× · último km ${d.ultimo_km ?? '—'}`)
    } else {
      setHistorico('Veículo novo — cadastrando na hora.')
    }
  }

  // OFIC-B (#12) · converte um orçamento aberto (achado por placa) em OS. Idempotente no backend.
  async function converterOrcamentoEmOS(orcId: string) {
    if (!companyId) return
    setConvertendoOrc(orcId); setMsg(null)
    const { data, error } = await supabase.rpc('fn_oficina_orcamento_para_os', { p_orcamento_id: orcId })
    setConvertendoOrc(null)
    const r = data as { ok?: boolean; erro?: string; os_id?: string; numero?: string; ja_existia?: boolean } | null
    if (error || !r?.ok) { setMsg(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao converter em OS.'))); return }
    setMsg(`OS ${r.numero ?? ''} ${r.ja_existia ? 'já existia (aberta)' : 'CRIOU'} — do orçamento. Abrindo o pátio…`)
    setTimeout(() => router.push('/dashboard/oficina/patio'), 1200)
  }

  // Detecta CPF (11) x CNPJ (14) pela quantidade de dígitos. A busca só dispara com documento válido.
  const docDigits = clienteCnpj.replace(/\D/g, '')
  const isCnpj = docDigits.length === 14
  const isCpf = docDigits.length === 11
  const docValido = isCpf || isCnpj

  // FIX 1 · busca interna por documento (reusa fn_pessoa_existe_por_cnpj — genérica p/ CPF e CNPJ, RD-26).
  const buscarDocumento = async () => {
    if (!companyId || !docValido) return
    setBuscandoDoc(true); setDocStatus(null); setClienteId('')
    const { data } = await supabase.rpc('fn_pessoa_existe_por_cnpj', { p_company_id: companyId, p_cnpj: docDigits })
    setBuscandoDoc(false)
    const r = data as { sem_plano?: boolean; existe_como_cliente?: boolean; cliente_id?: string; cliente_razao?: string; existe_como_fornecedor?: boolean; fornecedor_id?: string; fornecedor_razao?: string } | null
    if (!r) { setDocStatus({ tipo: 'erro' }); return }
    if (r.sem_plano) { setDocStatus({ tipo: 'sem_plano' }); return }
    if (r.existe_como_cliente && r.cliente_id) {
      setClienteId(r.cliente_id)
      if (r.cliente_razao) setClienteNome(r.cliente_razao)
      setDocStatus({ tipo: 'cliente', razao: r.cliente_razao ?? '' }); return
    }
    if (r.existe_como_fornecedor && r.fornecedor_id) {
      setDocStatus({ tipo: 'fornecedor', razao: r.fornecedor_razao ?? '', fornecedorId: r.fornecedor_id }); return
    }
    setDocStatus({ tipo: 'nao_encontrado' })
  }

  // Existe só como fornecedor → cria o vínculo de cliente com a mesma razão/doc (fronteira GE via RPC).
  const usarFornecedorComoCliente = async () => {
    if (!companyId) return
    const nome = (docStatus?.razao || clienteNome || '').trim()
    setBuscandoDoc(true)
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', { p_company_id: companyId, p_nome: nome || 'Cliente', p_cpf_cnpj: docDigits })
    setBuscandoDoc(false)
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível vincular o cliente. Tente de novo.')); return }
    setClienteId(data as string); if (nome) setClienteNome(nome)
    setDocStatus({ tipo: 'cliente', razao: nome }); setMsg('Cliente vinculado.')
  }

  // Busca por NOME → lista (documento é único, nome não: homônimos aparecem, desambiguados por cidade/doc).
  const buscarNome = async () => {
    const termo = clienteNome.trim()
    if (!companyId || termo.length < 2) { setCliNomeOpts([]); return }
    setBuscandoNome(true); setNomeBuscou(false)
    const { data } = await supabase.rpc('fn_cliente_buscar', { p_company_id: companyId, p_termo: termo, p_limit: 10 })
    setBuscandoNome(false); setNomeBuscou(true)
    const r = data as { ok?: boolean; resultados?: CliOpt[] } | null
    setCliNomeOpts(r?.ok ? (r.resultados ?? []) : [])
  }
  const onClienteNomeChange = (v: string) => {
    setClienteNome(v); setClienteId(''); setDocStatus(null); setNomeBuscou(false)
    if (nomeTimer.current) clearTimeout(nomeTimer.current)
    if (v.trim().length < 2) { setCliNomeOpts([]); return }
    nomeTimer.current = setTimeout(() => { void buscarNome() }, 350)
  }
  const escolherClienteNome = (o: CliOpt) => {
    setClienteId(o.cliente_id); setClienteNome(o.nome); setClienteCnpj(o.cnpj_cpf ?? '')
    setCliNomeOpts([]); setNomeBuscou(false); setDocStatus({ tipo: 'cliente', razao: o.nome })
  }

  const abrirCadastro = () => { setCadNome(clienteNome || ''); setCadTelefone(''); setCadEndereco(null); setCadMsg(null); setCadAberto(true) }

  // FIX 2 · só CNPJ enriquece (BrasilAPI/ReceitaWS — mesma lupa da GE, RD-26). CPF: nome manual (LGPD).
  const enriquecerCnpj = async () => {
    if (!isCnpj) return
    setCadEnriq(true); setCadMsg(null); setCadOk(false)
    try {
      const res = await fetch(`/api/cnpj-lookup?cnpj=${docDigits}`)
      const d = await res.json()
      if (!res.ok || d.error) { setCadMsg(d.error || 'Não encontrei dados públicos.'); return }
      if (d.razao_social) setCadNome(d.razao_social)
      if (d.telefone) setCadTelefone(d.telefone)
      setCadEndereco({ logradouro: d.logradouro || '', numero: d.numero || '', bairro: d.bairro || '', cidade: d.cidade || '', uf: d.uf || '', cep: d.cep || '', ibge: d.ibge || '', email: d.email || '' })
      setCadMsg('Dados públicos preenchidos.'); setCadOk(true)
    } catch { setCadMsg('Falha ao consultar dados públicos.') }
    finally { setCadEnriq(false) }
  }

  const salvarCadastro = async () => {
    if (!companyId) return
    if (!cadNome.trim()) { setCadMsg('Informe o nome / razão social.'); setCadOk(false); return }
    setCadSalvando(true)
    const extra: Record<string, string> = { ...(cadEndereco || {}) }
    if (cadTelefone.trim()) extra.telefone = cadTelefone.trim()
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', {
      p_company_id: companyId, p_nome: cadNome.trim(), p_cpf_cnpj: docDigits,
      p_extra: Object.keys(extra).length ? extra : null,
    })
    setCadSalvando(false)
    if (error) { setCadMsg(erroAmigavel(error, 'Não foi possível cadastrar o cliente. Tente de novo.')); setCadOk(false); return }
    setClienteId(data as string); setClienteNome(cadNome.trim())
    setDocStatus({ tipo: 'cliente', razao: cadNome.trim() })
    setCadAberto(false); setMsg('Cliente cadastrado e vinculado.')
  }

  const setLegenda = (i: number, v: string) => setFotos((p) => p.map((f, idx) => (idx === i ? { ...f, legenda: v } : f)))
  const removerFoto = (i: number) => setFotos((p) => p.filter((_, idx) => idx !== i))

  // Onda 10 · A — grava o contato do cliente (propaga telefone se vazio no cadastro + opt-in de pós-venda).
  // Só quando há cliente vinculado e algo a gravar. Opt-in só quando explícito (true); nunca grava recusa aqui.
  const salvarContatoCliente = async () => {
    if (!companyId || !clienteId) return
    if (!whatsapp.trim() && !aceitaPosVenda) return
    await supabase.rpc('fn_oficina_cliente_contato_upsert', {
      p_company_id: companyId, p_cliente_id: clienteId,
      p_whatsapp: whatsapp.trim() || null, p_aceita_pos_venda: aceitaPosVenda ? true : null,
    })
  }

  const salvar = async () => {
    if (!companyId) return
    // OFIC-B (#11) · "Somente orçamento": não cria OS/pátio; cria um orçamento e vai pro editor.
    if (somenteOrcamento) {
      if (!clienteNome.trim() && placa.trim().length < 2 && !itemDesc.trim()) {
        setMsg('Informe o cliente, a placa ou a peça para o orçamento.'); return
      }
      setSalvando(true); setMsg(null)
      const veic = [marca, modelo].filter(Boolean).join(' ') || itemDesc.trim() || null
      const { data, error } = await supabase.rpc('fn_oficina_orcamento_avulso', {
        p_company_id: companyId, p_cliente_id: clienteId || null, p_cliente_nome: clienteNome || null,
        p_placa: placa || null, p_veiculo: veic, p_queixa: queixa.trim() || itemDesc.trim() || null, p_itens: [],
      })
      setSalvando(false)
      const r = data as { ok?: boolean; erro?: string; orcamento_id?: string } | null
      if (error || !r?.ok) { setMsg(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao criar orçamento.'))); return }
      await salvarContatoCliente()
      setMsg('Orçamento CRIOU — abra para adicionar itens e enviar o link ao cliente. Abrindo…')
      setTimeout(() => router.push('/dashboard/orcamentos'), 1200)
      return
    }
    if (ramo.automotivo) {
      if (placa.trim().length < 5) { setMsg('Informe a placa.'); return }
    } else if (!itemDesc.trim() && !queixa.trim()) {
      setMsg(`Descreva a ${ramo.objetoLabelCurto} ou o serviço solicitado.`); return
    }
    setSalvando(true)
    // automotiva → check-in de carro; demais ramos → recebimento da peça (dados nullable, sem placa/combustível/km).
    const p_dados = ramo.automotivo
      ? {
          cliente_id: clienteId || null, cliente_nome: clienteNome || null, cliente_cnpj: clienteCnpj || null,
          placa, marca, modelo, ano, km, km_indisponivel: kmIndisponivel, chassi, queixa, combustivel,
          checklist: check, avarias, objetos,
          fotos: fotos.map((f) => ({ path: f.path, legenda: f.legenda })),
        }
      : {
          cliente_id: clienteId || null, cliente_nome: clienteNome || null, cliente_cnpj: clienteCnpj || null,
          placa: null, marca: marca || null, modelo: itemDesc.trim() || null,   // objeto = peça/trabalho → erp_os.modelo (aparece nos cards)
          ano: null, km: null, chassi: null,
          queixa: queixa.trim() || itemDesc.trim(),                             // "o que fazer" → erp_os.descricao_servico
          combustivel: null, checklist: {}, avarias: null, objetos: null,
          // snapshot estruturado da peça (colunas aditivas em erp_os_recepcao)
          peca_descricao: itemDesc.trim() || null, peca_material: material.trim() || null,
          peca_medidas: medidas.trim() || null, peca_quantidade: quantidade.trim() || null,
          fotos: fotos.map((f) => ({ path: f.path, legenda: f.legenda })),
        }
    const { data, error } = await supabase.rpc('fn_oficina_recepcao_criar', {
      p_company_id: companyId,
      p_dados,
    })
    const j = data as { ok?: boolean; erro?: string; numero?: string; os_id?: string } | null
    if (error || j?.ok === false) { setSalvando(false); setMsg(erroAmigavel(error, codigoAmigavel(j?.erro, 'Falha ao registrar a recepção.'))); return }
    // mecânico responsável opcional no check-in → reusa fn_os_designar_responsavel (trilha)
    if (j?.os_id && mecanico.trim()) {
      await supabase.rpc('fn_os_designar_responsavel', { p_os_id: j.os_id, p_nome: mecanico.trim(), p_mecanico_id: mecSelId })
    }
    // SPEC (Jordana) · cliente digitado na recepção sem escolher um cadastro → nasce no Cadastro geral e liga à OS.
    // Com documento reaproveita por documento; sem documento e nome já existente NÃO liga sozinho (resolve-se na ficha).
    if (j?.os_id && clienteNome.trim() && !clienteId) {
      const { data: ci } = await supabase.rpc('fn_os_cliente_inline', {
        p_company_id: companyId, p_os_id: j.os_id,
        p_nome: clienteNome.trim(), p_cpf_cnpj: clienteCnpj.trim() || null, p_extra: {}, p_forcar_novo: false,
      })
      if ((ci as { erro?: string } | null)?.erro === 'nome_existe') {
        setMsg('Já existe cliente com esse nome. Abra a OS e escolha usar o existente ou cadastrar como novo.')
      }
    }
    // OFIC-A (#10) · veio de um agendamento do Pátio → vincula a OS (os_id + status em_atendimento).
    // Idempotente no backend; o agendamento sai dos "Programados" (fn_agenda_patio_hoje filtra os_id).
    if (j?.os_id && agendamentoId) {
      await supabase.rpc('fn_agendamento_vincular_os', { p_agendamento_id: agendamentoId, p_os_id: j.os_id })
    }
    await salvarContatoCliente()
    setSalvando(false)
    setMsg(`Recepção registrada — ${j?.numero}.`)
    // RD-41 · colher a assinatura "ciente do checklist" do cliente (pode pular).
    if (j?.os_id) setAssinarOsId(j.os_id)
    else setTimeout(() => router.push('/dashboard/oficina/patio'), 1200)
  }

  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t) }, [msg])
  useEffect(() => {
    if (!companyId) return
    void supabase.rpc('fn_oficina_mecanicos', { p_company_id: companyId }).then(({ data }) => {
      setMecLimpos(Array.isArray(data) ? data.map((r: { nome: string }) => r.nome) : [])
    })
    void supabase.rpc('fn_oficina_mecanicos_cadastrados', { p_company_id: companyId }).then(({ data }) => {
      setMecCadastrados((data as { id: string; nome: string; papel: string }[]) ?? [])
    })
  }, [companyId])
  // Onda 10 · A — prefill do contato quando um cliente já existe (não sobrescreve o que o atendente está digitando).
  useEffect(() => {
    if (!companyId || !clienteId) return
    let cancel = false
    void supabase.rpc('fn_oficina_cliente_contato_obter', { p_company_id: companyId, p_cliente_id: clienteId }).then(({ data }) => {
      if (cancel) return
      const r = data as { ok?: boolean; whatsapp?: string | null; aceita_pos_venda?: boolean | null } | null
      if (!r?.ok) return
      if (r.whatsapp) setWhatsapp((cur) => (cur.trim() ? cur : (r.whatsapp ?? '')))
      if (r.aceita_pos_venda === true) setAceitaPosVenda(true)
    })
    return () => { cancel = true }
  }, [companyId, clienteId])
  // OFIC-A (#10) · prefill vindo do Pátio (?ag=&placa=&cliente_id=&cliente_nome=). Só no mount (client).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const q = new URLSearchParams(window.location.search)
    const ag = q.get('ag'); if (ag) setAgendamentoId(ag)
    const pl = q.get('placa'); if (pl) setPlaca(pl)
    const cid = q.get('cliente_id'); if (cid) setClienteId(cid)
    const cnome = q.get('cliente_nome'); if (cnome) setClienteNome(cnome)
  }, [])

  if (!companyId) return <div style={{ padding: 24, color: ESP60, background: BG, minHeight: '100vh' }}>Selecione uma empresa específica no topo para abrir a Recepção.</div>

  const toggleCheck = (item: string) => setCheck((c) => ({ ...c, [item]: c[item] === 'ok' ? 'avaria' : 'ok' }))

  return (
    <div style={{ background: BG, minHeight: '100vh', color: ESP }}>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '16px 14px 96px' }}>
        <button onClick={() => router.push('/dashboard/oficina')} style={{ background: 'none', border: 'none', color: ESP60, fontSize: 'var(--ps-fs-sm)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', padding: 0 }}><ChevronLeft size={16} /> Oficina</button>
        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700, marginTop: 6 }}>Oficina · Recepção</div>
        <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, margin: '2px 0 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
          {ramo.automotivo ? <Car size={22} /> : <Package size={22} />} {ramo.recepcaoTitulo}
        </h1>

        {/* OFIC-B (#11) · modo "Somente orçamento" — cria um orçamento (sem OS/pátio) e vai pro editor. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: somenteOrcamento ? 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))' : 'var(--ps-superficie)', border: `1px solid ${somenteOrcamento ? GOLD : LINE}`, borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
          <input id="somente-orcamento" type="checkbox" checked={somenteOrcamento} onChange={(e) => setSomenteOrcamento(e.target.checked)} style={{ width: 20, height: 20, accentColor: GOLD }} />
          <label htmlFor="somente-orcamento" style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, cursor: 'pointer' }} className="inline-flex items-center">
            Somente orçamento <span style={{ fontWeight: 400, color: ESP60 }}>· sem carro no pátio — não cria OS</span>
          </label>
          <AjudaCampo chave="oficina.recepcao.somente_orcamento" />
        </div>

        {/* PLACA + busca — só na automotiva (a peça/trabalho não tem placa) */}
        {ramo.pedeVeiculo && (
          <Sec titulo="Placa" ajuda="oficina.recepcao.placa">
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={placa} onChange={(e) => setPlaca(e.target.value.toUpperCase())} onBlur={buscarPlaca}
                placeholder="ABC1D23" inputMode="text" autoCapitalize="characters"
                style={{ ...inp, fontSize: 'var(--ps-fs-lg)', fontWeight: 700, letterSpacing: 2, textAlign: 'center' }} />
              <button onClick={buscarPlaca} disabled={buscando} style={{ ...btnGold, minWidth: 52 }}><Search size={18} /></button>
            </div>
            {historico && <div style={{ fontSize: 'var(--ps-fs-xs)', color: historico.startsWith('Veículo novo') ? GOLD : OK, marginTop: 6, fontWeight: 600 }}>{historico}</div>}
            {/* OFIC-B (#12) · orçamentos ABERTOS desta placa → converter em OS (chegada). */}
            {orcamentosPlaca.length > 0 && (
              <div style={{ marginTop: 10, background: 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))', border: `1px solid ${GOLD}`, borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: GOLD, fontWeight: 700, marginBottom: 6 }}>Orçamento em aberto p/ esta placa</div>
                {orcamentosPlaca.map((o) => (
                  <div key={o.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderTop: `1px solid ${LINE}` }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESP }}>{o.numero || 'orçamento'} · {(o.total ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>{o.cliente_nome || '—'} · {o.status}{o.veiculo_modelo ? ` · ${o.veiculo_modelo}` : ''}</div>
                    </div>
                    <button type="button" onClick={() => void converterOrcamentoEmOS(o.id)} disabled={convertendoOrc === o.id}
                      style={{ ...btnGold, minHeight: 40, padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', whiteSpace: 'nowrap', opacity: convertendoOrc === o.id ? 0.6 : 1 }}>
                      {convertendoOrc === o.id ? 'Convertendo…' : '→ Converter em OS'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Sec>
        )}

        {/* CLIENTE + OBJETO (veículo OU peça/trabalho) */}
        <Sec titulo={ramo.automotivo ? 'Cliente & veículo' : `Cliente & ${ramo.objetoLabelCurto}`} ajuda="oficina.recepcao.cliente_veiculo">
          <Campo l="Cliente" ajuda="oficina.recepcao.cliente">
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={clienteNome} onChange={(e) => onClienteNomeChange(e.target.value)}
                placeholder="Nome do cliente — digite pra buscar" style={inp} />
              <button type="button" onClick={() => void buscarNome()} disabled={buscandoNome || clienteNome.trim().length < 2}
                title="Buscar cliente pelo nome" style={{ ...btnGold, minWidth: 52, opacity: (buscandoNome || clienteNome.trim().length < 2) ? 0.5 : 1 }}>
                <Search size={18} />
              </button>
            </div>
            {buscandoNome && <div style={selMut}>buscando…</div>}
            {cliNomeOpts.length > 0 && (
              <div style={{ marginTop: 4, border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden', background: 'var(--ps-superficie)' }}>
                {cliNomeOpts.map((o) => (
                  <button key={o.cliente_id} type="button" onClick={() => escolherClienteNome(o)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', borderBottom: `1px solid ${LINE}`, background: 'var(--ps-superficie)', padding: '10px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
                    <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: ESP }}>{o.nome}</div>
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>{[o.cnpj_cpf, o.cidade].filter(Boolean).join(' · ') || 'sem documento/cidade'}</div>
                  </button>
                ))}
              </div>
            )}
            {nomeBuscou && !buscandoNome && cliNomeOpts.length === 0 && clienteNome.trim().length >= 2 && docStatus?.tipo !== 'cliente' && (
              <div style={selWarn}>
                <span>Nenhum cliente com esse nome.</span>
                <button type="button" onClick={abrirCadastro} style={miniBtn}>Cadastrar novo</button>
              </div>
            )}
            {!buscandoNome && cliNomeOpts.length === 0 && clienteId && docStatus?.tipo === 'cliente' && (
              <div style={selOk}>Cliente selecionado: {clienteNome}</div>
            )}
          </Campo>
          <Campo l="CPF/CNPJ (opcional)" ajuda="oficina.recepcao.documento">
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={clienteCnpj}
                onChange={(e) => { setClienteCnpj(e.target.value); setDocStatus(null); setClienteId('') }}
                onBlur={() => { if (docValido) void buscarDocumento() }}
                inputMode="numeric" placeholder="Só números · CPF ou CNPJ" style={inp} />
              <button type="button" onClick={() => void buscarDocumento()} disabled={!docValido || buscandoDoc}
                title="Buscar cliente pelo documento" style={{ ...btnGold, minWidth: 52, opacity: (!docValido || buscandoDoc) ? 0.5 : 1 }}>
                <Search size={18} />
              </button>
            </div>
            {buscandoDoc && <div style={selMut}>buscando…</div>}
            {!buscandoDoc && docStatus?.tipo === 'cliente' && (
              <div style={selOk}>Cliente encontrado{docStatus.razao ? `: ${docStatus.razao}` : ''}</div>
            )}
            {!buscandoDoc && docStatus?.tipo === 'fornecedor' && (
              <div style={selWarn}>
                <span>Esse documento está cadastrado como fornecedor. Usar como cliente também?</span>
                <button type="button" onClick={() => void usarFornecedorComoCliente()} style={miniBtn}>Usar como cliente</button>
              </div>
            )}
            {!buscandoDoc && docStatus?.tipo === 'nao_encontrado' && (
              <div style={selWarn}>
                <span>Não encontrei cadastro com esse documento.</span>
                <button type="button" onClick={abrirCadastro} style={miniBtn}>Cadastrar agora</button>
              </div>
            )}
            {!buscandoDoc && docStatus?.tipo === 'sem_plano' && <div style={selMut}>Busca de cadastro indisponível para esta empresa.</div>}
            {!buscandoDoc && docStatus?.tipo === 'erro' && <div style={selMut}>Não consegui buscar agora — pode digitar o nome manualmente.</div>}
          </Campo>
          {/* Onda 10 · A — WhatsApp/telefone + consentimento (LGPD). Exige de leve (RD-51): avisa, não trava. */}
          <Campo l="WhatsApp / telefone" ajuda="oficina.recepcao.whatsapp">
            <input value={whatsapp} disabled={naoQuisTelefone}
              onChange={(e) => setWhatsapp(e.target.value)}
              onFocus={() => { if (naoQuisTelefone) setNaoQuisTelefone(false) }}
              inputMode="tel" placeholder="(66) 99999-0000"
              style={{ ...inp, opacity: naoQuisTelefone ? 0.5 : 1 }} />
            {!whatsapp.trim() && !naoQuisTelefone && (clienteId || clienteNome.trim().length >= 2) && (
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, marginTop: 6 }}>
                Sem o WhatsApp não dá pra avisar quando o carro ficar pronto nem mandar o orçamento.
              </div>
            )}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 'var(--ps-fs-sm)', color: ESP, cursor: 'pointer' }}>
              <input type="checkbox" checked={naoQuisTelefone}
                onChange={(e) => { setNaoQuisTelefone(e.target.checked); if (e.target.checked) { setWhatsapp(''); setAceitaPosVenda(false) } }} />
              Cliente não quis informar
              <AjudaCampo chave="oficina.recepcao.nao_quis_telefone" />
            </label>
            {whatsapp.trim() && !naoQuisTelefone && (
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8, fontSize: 'var(--ps-fs-xs)', color: ESP, cursor: 'pointer', lineHeight: 1.35 }}>
                <input type="checkbox" checked={aceitaPosVenda} onChange={(e) => setAceitaPosVenda(e.target.checked)} style={{ marginTop: 2 }} />
                <span>Aceita receber contato sobre o veículo (lembrete de revisão, retorno).{' '}
                  <span style={{ color: ESP60 }}>Opcional — sem isso, o WhatsApp serve só para avisar sobre este serviço.</span>
                  <AjudaCampo chave="oficina.recepcao.aceita_posvenda" /></span>
              </label>
            )}
          </Campo>
          {ramo.automotivo ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                <Campo l="Marca" ajuda="oficina.recepcao.marca"><input value={marca} onChange={(e) => setMarca(e.target.value)} style={inp} /></Campo>
                <Campo l="Modelo" ajuda="oficina.recepcao.modelo"><input value={modelo} onChange={(e) => setModelo(e.target.value)} style={inp} /></Campo>
                <Campo l="Ano" ajuda="oficina.recepcao.ano"><input value={ano} onChange={(e) => setAno(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={4} style={inp} /></Campo>
              </div>
              {/* Onda 6 · KM em destaque. Exigir de leve (RD-51): avisa quando tem placa e sem km, mas não trava.
                  "KM não disponível" é explícito → separa "esqueceu" (NULL) de "não deu pra ler o painel" (flag). */}
              <div style={{ marginTop: 8, padding: 10, border: `1px solid ${kmIndisponivel ? LINE : (placa.trim() && !km ? GOLD : LINE)}`, borderRadius: 10, background: 'var(--ps-superficie)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESP60, minWidth: 64 }} className="inline-flex items-center">KM atual<AjudaCampo chave="oficina.recepcao.km" /></span>
                  <input value={km} disabled={kmIndisponivel}
                    onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} inputMode="numeric"
                    placeholder={kmIndisponivel ? '— não disponível —' : 'Hodômetro'}
                    style={{ ...inp, flex: 1, opacity: kmIndisponivel ? 0.5 : 1 }} />
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 'var(--ps-fs-sm)', color: ESP, cursor: 'pointer' }}>
                  <input type="checkbox" checked={kmIndisponivel}
                    onChange={(e) => { setKmIndisponivel(e.target.checked); if (e.target.checked) setKm('') }} />
                  KM não disponível (painel não liga / hodômetro sem leitura)
                  <AjudaCampo chave="oficina.recepcao.km_indisponivel" />
                </label>
                {placa.trim() && !km && !kmIndisponivel && (
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, marginTop: 6 }}>
                    Sem o KM não dá pra avisar a próxima revisão nem ver o histórico deste carro. Se não deu pra ler, marque acima.
                  </div>
                )}
              </div>
              <Campo l="Chassi (opcional)" ajuda="oficina.recepcao.chassi"><input value={chassi} onChange={(e) => setChassi(e.target.value.toUpperCase())} style={inp} /></Campo>
            </>
          ) : (
            <>
              <Campo l={ramo.objetoLabel} ajuda="oficina.recepcao.objeto">
                <input value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} placeholder={ramo.identPlaceholder} style={inp} />
                {!itemDesc.trim() && (
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, marginTop: 6 }}>
                    Sem descrever a {ramo.objetoLabelCurto}, não dá pra abrir a OS nem orçar o serviço.
                  </div>
                )}
              </Campo>
              <Campo l="Material (opcional)" ajuda="oficina.recepcao.material"><input value={material} onChange={(e) => setMaterial(e.target.value)} placeholder="Ex.: alumínio / ferro fundido" style={inp} /></Campo>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
                <Campo l="Medidas / specs (opcional)" ajuda="oficina.recepcao.medidas"><input value={medidas} onChange={(e) => setMedidas(e.target.value)} placeholder="Ex.: Ø 82,00mm" style={inp} /></Campo>
                <Campo l="Quantidade (opcional)" ajuda="oficina.recepcao.quantidade"><input value={quantidade} onChange={(e) => setQuantidade(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder="1" style={inp} /></Campo>
              </div>
              {/* Motor/veículo de origem — colapsado (rastreio opcional de qual carro veio a peça) */}
              {origemAberta ? (
                <Campo l="Motor / veículo de origem (opcional)" ajuda="oficina.recepcao.motor_origem"><input value={marca} onChange={(e) => setMarca(e.target.value)} placeholder="Ex.: motor AP 1.8 / Gol G4" style={inp} autoFocus /></Campo>
              ) : (
                <button onClick={() => setOrigemAberta(true)} style={{ background: 'none', border: 'none', color: GOLD, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer', padding: '2px 0', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  + Motor / veículo de origem
                </button>
              )}
            </>
          )}
        </Sec>

        {/* SERVIÇO / O QUE FAZER */}
        <Sec titulo={ramo.servicoLabel} ajuda="oficina.recepcao.servico">
          <textarea value={queixa} onChange={(e) => setQueixa(e.target.value)} rows={3}
            placeholder={ramo.automotivo ? 'Ex.: barulho na frente ao frear, luz do motor acesa…' : 'Ex.: retífica de cabeçote, plaina, brunimento…'}
            style={{ ...inp, resize: 'vertical' }} />
        </Sec>

        {/* MECÂNICO RESPONSÁVEL (opcional no check-in; pode designar depois no Pátio) */}
        <Sec titulo="Mecânico responsável (opcional)" ajuda="oficina.recepcao.mecanico">
          {/* seletor de 1 toque: cadastrados (com id → designação grava mecanico_id, enche a fila do 3.3) */}
          {mecCadastrados.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {mecCadastrados.map((m) => (
                <button key={m.id} type="button" onClick={() => { setMecanico(m.nome); setMecSelId(m.id) }}
                  style={{ minHeight: 40, padding: '0 12px', borderRadius: 999, cursor: 'pointer', fontSize: 'var(--ps-fs-sm)', fontWeight: 700,
                    border: `1px solid ${mecSelId === m.id ? ESP : LINE}`,
                    background: mecSelId === m.id ? ESP : 'var(--ps-superficie)', color: mecSelId === m.id ? 'var(--ps-superficie)' : ESP }}>
                  {m.nome}{m.papel === 'OFICINA_DONO' ? ' · dono' : ''}
                </button>
              ))}
            </div>
          )}
          <input list="mec-recepcao" value={mecanico} onChange={(e) => { setMecanico(e.target.value); setMecSelId(null) }}
            placeholder="Nome do mecânico" style={inp} />
          <datalist id="mec-recepcao">{mecLimpos.map((m) => <option key={m} value={m} />)}</datalist>
          {mecanico.trim() && !mecSelId && (
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, marginTop: 4 }}>Nome livre — sem cadastro ligado. Prefira escolher acima pra a fila do mecânico reconhecer.</div>
          )}
        </Sec>

        {/* CHECKLIST DE ENTRADA — só automotiva (combustível/retrovisores/pneus não fazem sentido p/ peça) */}
        {ramo.pedeCheckinAutomotivo && (
          <Sec titulo="Como o carro chegou (checklist)" ajuda="oficina.recepcao.checklist">
            <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>Combustível:</span>
              {COMBUSTIVEL.map((c) => (
                <button key={c.v} onClick={() => setCombustivel(c.v)} style={{ ...chip, background: combustivel === c.v ? ESP : 'var(--ps-superficie)', color: combustivel === c.v ? 'var(--ps-superficie)' : ESP }}>{c.l}</button>
              ))}
            </div>
            {CHECK_ITENS.map((item) => {
              const st = check[item]
              return (
                <button key={item} onClick={() => toggleCheck(item)} style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '11px 12px', marginBottom: 6, borderRadius: 10, cursor: 'pointer', minHeight: 46,
                  border: `1px solid ${st === 'avaria' ? RED : st === 'ok' ? OK : LINE}`,
                  background: st === 'avaria' ? 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))' : st === 'ok' ? 'color-mix(in srgb, var(--ps-verde) 10%, var(--ps-superficie))' : 'var(--ps-superficie)' }}>
                  <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: st ? 600 : 400 }}>{item}</span>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4, color: st === 'avaria' ? RED : st === 'ok' ? OK : ESP60 }}>
                    {st === 'avaria' ? <><X size={14} /> Avaria</> : st === 'ok' ? <><Check size={14} /> OK</> : 'toque p/ marcar'}
                  </span>
                </button>
              )
            })}
            <Campo l="Avarias na entrada (riscos, amassados…)" ajuda="oficina.recepcao.avarias"><textarea value={avarias} onChange={(e) => setAvarias(e.target.value)} rows={2} placeholder="Ex.: risco na porta esquerda" style={{ ...inp, resize: 'vertical' }} /></Campo>
            <Campo l="Objetos deixados no veículo" ajuda="oficina.recepcao.objetos"><input value={objetos} onChange={(e) => setObjetos(e.target.value)} placeholder="Ex.: documento no porta-luvas" style={inp} /></Campo>
          </Sec>
        )}

        {/* FOTOS */}
        <Sec titulo={ramo.automotivo ? 'Fotos de como o carro chegou' : `Fotos da ${ramo.objetoLabelCurto}`}>
          {/* #135 item 6 · várias fotos de uma vez (galeria), em paralelo, com progresso e aviso de qual não subiu */}
          <FotosMultiplas companyId={companyId} pasta="recepcao" rotulo="Fotos" chaveAjuda="oficina.recepcao.fotos_enviar" testId="recepcao-fotos"
            aoTerminar={(ok) => setFotos((p) => [...p, ...ok.map((f) => ({ path: f.path, legenda: '', url: f.url ?? undefined }))])} />
          {fotos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 10, marginTop: 12 }}>
              {fotos.map((f, i) => (
                <div key={f.path} style={{ border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden', background: 'var(--ps-superficie)' }}>
                  {f.url
                    ? <img src={f.url} alt={f.legenda || 'foto'} style={{ width: '100%', height: 72, objectFit: 'cover', display: 'block' }} />
                    : <div style={{ width: '100%', height: 72, background: 'color-mix(in srgb, var(--ps-borda) 45%, var(--ps-superficie))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--ps-fs-xs)', color: ESP60 }}>enviando…</div>}
                  <div style={{ display: 'flex', alignItems: 'center', borderTop: `1px solid ${LINE}` }}>
                    <input value={f.legenda} onChange={(e) => setLegenda(i, e.target.value)} placeholder="Legenda…"
                      style={{ flex: 1, minWidth: 0, border: 'none', padding: '6px 8px', fontSize: 'var(--ps-fs-xs)', color: ESP, outline: 'none', fontFamily: 'inherit' }} />
                    <AjudaCampo chave="oficina.recepcao.foto_legenda" testid={`foto-legenda-${i}`} />
                  </div>
                  <button onClick={() => removerFoto(i)} style={{ width: '100%', border: 'none', borderTop: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: RED, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 0', cursor: 'pointer' }}>remover</button>
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 8 }}>Várias fotos (risco na porta, para-choque, farol…) · comprimidas p/ subir rápido · legenda em cada uma.</div>
        </Sec>
      </div>

      {/* barra fixa de salvar (mobile) */}
      <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: 'var(--ps-superficie)', borderTop: `1px solid ${LINE}`, padding: '10px 14px', display: 'flex', justifyContent: 'center' }}>
        <button onClick={salvar} disabled={salvando} style={{ ...btnGold, maxWidth: 560, width: '100%', fontSize: 'var(--ps-fs-sm)', minHeight: 48 }}>
          {salvando ? (somenteOrcamento ? 'Criando…' : 'Registrando…') : (somenteOrcamento ? 'Criar orçamento' : 'Registrar recepção → Pátio')}
        </button>
      </div>
      {msg && <div style={{ position: 'fixed', bottom: 74, left: '50%', transform: 'translateX(-50%)', background: ESP, color: 'var(--ps-superficie)', padding: '10px 16px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 70, maxWidth: '92%', textAlign: 'center' }}>{msg}</div>}

      {/* RD-41 · assinatura "ciente do checklist" (entrada). Pode pular ("Agora não"). */}
      {assinarOsId && (
        <AssinaturaModal
          osId={assinarOsId}
          tipo="checklist_ciente"
          titulo={ramo.automotivo ? 'Cliente ciente do checklist' : `Cliente ciente do recebimento da ${ramo.objetoLabelCurto}`}
          subtitulo={ramo.automotivo
            ? 'Confirmo que estou ciente do estado/checklist do veículo. (Não é aprovação de orçamento.)'
            : `Confirmo a entrega da ${ramo.objetoLabelCurto} para o serviço solicitado. (Não é aprovação de orçamento.)`}
          aberto
          onFechar={() => { setAssinarOsId(null); router.push('/dashboard/oficina/patio') }}
          onAssinado={() => setMsg('Checklist assinado pelo cliente.')}
        />
      )}

      {/* FIX 2 · cadastro inline do cliente — overlay, NÃO navega pra fora da recepção. */}
      <Modal
        open={cadAberto}
        onClose={() => setCadAberto(false)}
        title="Cadastrar cliente"
        subtitle="Cadastre o cliente sem sair da recepção"
        footer={<>
          <button type="button" onClick={() => setCadAberto(false)} style={btnGhost}>Cancelar</button>
          <button type="button" onClick={() => void salvarCadastro()} disabled={cadSalvando} style={{ ...btnGold, opacity: cadSalvando ? 0.6 : 1 }}>
            {cadSalvando ? 'Salvando…' : 'Salvar e vincular'}
          </button>
        </>}
      >
        <Campo l="Nome / Razão social *" ajuda="oficina.recepcao.cad_nome"><input value={cadNome} onChange={(e) => setCadNome(e.target.value)} style={inp} autoFocus /></Campo>
        <Campo l="Documento" ajuda="oficina.recepcao.cad_documento"><input value={clienteCnpj} readOnly style={{ ...inp, background: 'color-mix(in srgb, var(--ps-borda) 45%, var(--ps-superficie))', color: ESP60 }} /></Campo>
        <Campo l="Telefone (opcional)" ajuda="oficina.recepcao.cad_telefone"><input value={cadTelefone} onChange={(e) => setCadTelefone(e.target.value)} inputMode="tel" style={inp} /></Campo>
        {isCnpj && (
          <button type="button" onClick={() => void enriquecerCnpj()} disabled={cadEnriq} style={{ ...btnGold, width: 'auto', opacity: cadEnriq ? 0.6 : 1 }}>
            <Search size={16} /> {cadEnriq ? 'Buscando…' : 'Buscar dados públicos'}
          </button>
        )}
        {isCpf && <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 4 }}>CPF: sem consulta pública (LGPD) — informe o nome manualmente.</div>}
        {cadEndereco?.cidade && (
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: OK, marginTop: 8 }}>{[cadEndereco.logradouro, cadEndereco.numero, cadEndereco.bairro, cadEndereco.cidade, cadEndereco.uf].filter(Boolean).join(', ')}</div>
        )}
        {cadMsg && <div style={{ fontSize: 'var(--ps-fs-xs)', color: cadOk ? OK : RED, marginTop: 8 }}>{cadMsg}</div>}
      </Modal>
    </div>
  )
}

function Sec({ titulo, children, ajuda }: { titulo: string; children: React.ReactNode; ajuda?: string }) {
  return (
    <div style={{ background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 14, padding: 14, marginBottom: 12 }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: ESP60, fontWeight: 700, marginBottom: 10 }} className="inline-flex items-center">{titulo}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      {children}
    </div>
  )
}
function Campo({ l, children, ajuda }: { l: string; children: React.ReactNode; ajuda?: string }) {
  return <div style={{ marginBottom: 10 }}><div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP60, marginBottom: 4 }} className="inline-flex items-center">{l}{ajuda && <AjudaCampo chave={ajuda} />}</div>{children}</div>
}
const inp: CSSProperties = { width: '100%', padding: '11px 12px', border: `1px solid ${LINE}`, borderRadius: 10, fontSize: 'var(--ps-fs-sm)', background: 'var(--ps-superficie)', color: ESP, outline: 'none', fontFamily: 'inherit' }
const btnGold: CSSProperties = { background: GOLD, color: 'var(--ps-estrutura)', border: 'none', borderRadius: 10, padding: '11px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }
const chip: CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 999, padding: '5px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }
const selOk: CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: OK, marginTop: 6, fontWeight: 600 }
const selWarn: CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: 'color-mix(in srgb, var(--ps-destaque) 60%, var(--ps-texto))', marginTop: 6, fontWeight: 600, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }
const selMut: CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: ESP60, marginTop: 6 }
const miniBtn: CSSProperties = { background: ESP, color: 'var(--ps-superficie)', border: 'none', borderRadius: 8, padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer' }
const btnGhost: CSSProperties = { background: 'var(--ps-superficie)', color: ESP, border: `1px solid ${LINE}`, borderRadius: 10, padding: '9px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer' }
