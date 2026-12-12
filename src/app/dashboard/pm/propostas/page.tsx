'use client'
// PROPOSTAS / ORÇAMENTOS (P&M). Sobre agency_propostas, escopado por company_id (RD-45).
// Criação via fn_agency_proposta_criar (valida acesso + soma itens no servidor).
// Aprovar → status 'aprovada' + gera contrato (fn_agency_proposta_aprovar). Tema Espresso claro.
// Cliente unificado em erp_clientes (base mestre, regra-mãe b9333675): o picker busca erp_clientes e
// envia erp_cliente_id; o backend resolve/cria o agency_cliente (fn_agency_cliente_resolver) e grava os
// dois, coerentes — assim Lead → Proposta → Contrato casam pelo mesmo cliente.
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AnexosCard, { type AnexosCardHandle } from '@/components/crm/AnexosCard'
import ClientePickerInline from '@/components/ge/ClientePickerInline'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { StatusBadgePm } from '@/components/pm/StatusBadgePm'
import { statusPm } from '@/lib/pmStatus'
import Modal from '@/components/ui/Modal'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { rotuloTempoPadrao, type TempoPadrao } from '@/lib/pm/painel'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { Receipt, Clock, ArrowRight, ArrowLeft, Check, X, Link2, FileDown } from 'lucide-react'
import { exportarPDF, type Coluna } from '@/lib/export/relatorioLista'

// RD-106 (CEO 28/11): paleta do chrome vinda do Padrão de Tela PS no banco (tokens --ps-*, publicados pelo
// ThemeApplier a partir de fn_ui_padrao_vigente). Fundo branco é o padrão; semáforo (verde/vermelho) é FIXO.
const ESPRESSO = 'var(--ps-estrutura)'
const OFFWHITE = 'var(--ps-fundo)'
const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'
const TEXTM = 'var(--ps-texto-suave)'
const GREEN = 'var(--ps-verde)'
const RED = 'var(--ps-vermelho)'
const AMBER = 'var(--ps-amarelo)'
// Tintas suaves de acento (RD-106): token sobre a superfície — sem hex cravado.
const DEST_SOFT  = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))' // destaque de cartão / chip "obrigatórios"
const GOLD_PANEL = 'color-mix(in srgb, var(--ps-destaque) 6%, var(--ps-superficie))'  // painéis dourado claro
const GOLD_FAINT = 'color-mix(in srgb, var(--ps-destaque) 3%, var(--ps-superficie))'  // cartão de item (bem claro)
const AMBER_SOFT = 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))'  // chip "parado"
const AMBER_BD   = 'color-mix(in srgb, var(--ps-amarelo) 40%, var(--ps-superficie))'  // borda do chip "parado"
const GOLD_CHIP  = 'color-mix(in srgb, var(--ps-amarelo) 12%, var(--ps-superficie))'  // chip avulso / preço ajustado
const VERDE_SOFT = 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))'    // chip "do catálogo"
const ERRO_SOFT  = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))' // caixa de erro
const ERRO_BD    = 'color-mix(in srgb, var(--ps-vermelho) 30%, var(--ps-superficie))' // borda da caixa de erro

// SPEC Master §3 (Júlia) · obrigatórios do comercial quando a aprovação faz NASCER um contrato de fee (fee>0).
// Mesma régua da porta manual (fn_contrato_solicitar / SolicitarContratoModal da GE) + CNPJ + contato. Projeto
// avulso (fee 0, sem faturamento recorrente) não exige nada — só a comissão é gerada. Usado pelo guard de
// submit E para desabilitar o botão "Aprovar" (bloqueio + "falta X"); o banco é fail-closed em paralelo.
type AprForm = { fee: string; dia: string; nParcelas: string; dataFim: string; primeiroVenc: string; clienteEmail: string; clienteTelefone: string; clienteCnpj: string }
function aprovarObrigatoriosFaltando(f: AprForm): string[] {
  if ((moedaParaNumero(f.fee) ?? 0) <= 0) return []
  const hoje = new Date().toISOString().slice(0, 10)
  const falta: string[] = []
  const diaN = Number(f.dia)
  if (!f.dia.trim() || !Number.isInteger(diaN) || diaN < 1 || diaN > 28) falta.push('dia do vencimento (1 a 28)')
  if (!f.nParcelas.trim() || !Number.isInteger(Number(f.nParcelas)) || Number(f.nParcelas) < 1) falta.push('nº de parcelas (1 ou mais)')
  if (!f.dataFim.trim()) falta.push('fim da vigência')
  else if (f.dataFim < hoje) falta.push('fim da vigência válido (não antes de hoje)')
  if (!f.primeiroVenc.trim()) falta.push('1º vencimento')
  if (!f.clienteCnpj.trim()) falta.push('CNPJ/CPF do cliente (no cadastro)')
  if (!f.clienteEmail.trim() && !f.clienteTelefone.trim()) falta.push('contato do cliente (e-mail ou telefone)')
  return falta
}
// Default do 1º vencimento: primeira data >= hoje cujo dia bate com o dia de vencimento (editável).
function proximoVenc(dia: number): string {
  const d = Math.min(Math.max(Number.isFinite(dia) ? dia : 10, 1), 28)
  const h = new Date(); let y = h.getFullYear(); let m = h.getMonth()
  if (h.getDate() > d) { m += 1; if (m > 11) { m = 0; y += 1 } }
  return new Date(y, m, d).toISOString().slice(0, 10)
}
// Rede de segurança: tradução dos códigos que o banco (fail-closed) pode devolver, caso a aprovação chegue por fora do front.
const APROVAR_ERRO: Record<string, string> = {
  servico: 'Adicione ao menos 1 serviço/item à proposta antes de aprovar.',
  titulo_obrigatorio: 'Falta o título do contrato.',
  vigencia_inicio_obrigatoria: 'Falta o início da vigência.',
  vigencia_fim_obrigatoria: 'Falta o fim da vigência.',
  vigencia_invalida: 'O fim da vigência não pode ser antes do início.',
  numero_parcelas_obrigatorio: 'Falta o nº de parcelas.',
  numero_parcelas_invalido: 'Nº de parcelas precisa ser 1 ou mais.',
  dia_vencimento_obrigatorio: 'Falta o dia do vencimento (1 a 28).',
  dia_vencimento_invalido: 'Dia do vencimento: de 1 a 28.',
  primeiro_vencimento_obrigatorio: 'Falta o 1º vencimento.',
  cnpj_cliente_obrigatorio: 'Falta o CNPJ/CPF do cliente — complete o cadastro do cliente antes de aprovar.',
  contato_obrigatorio: 'Falta o contato do cliente (e-mail ou telefone) — sem ele o financeiro não envia a cobrança.',
}

const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

// Situação da proposta (req 4b99c6da · vocabulário único da P&M): o selo e o rótulo saem SEMPRE de
// statusPm()/StatusBadgePm (espelho 1:1 de fn_pm_status_canonico), para falar o mesmo idioma de Briefings,
// Jobs e Pauta. 'enviada' → "Aguardando aprovação", 'aprovada' → "Aprovado", 'recusada' → "Recusado".
// etapa do PEDIDO de contrato (erp_contratos.status) para o botão "Ver pedido de contrato"
const ETAPA_CONTRATO: Record<string, string> = {
  solicitado: 'solicitado', em_elaboracao: 'em elaboração', aguardando_info: 'aguardando info',
  em_revisao: 'em revisão', aguardando_aprovacao: 'aguardando aprovação', ativo: 'ativo',
}
const etapaContrato = (s: string | null) => (s ? ETAPA_CONTRATO[s] ?? s : 'pedido')

// PM-1 PR-D · id = linha estável em agency_proposta_itens (a fonte); preco_catalogo p/ o selo "preço ajustado"
type Item = { id?: string | null; tipo_servico: string; descricao: string; quantidade: number; unidade: string; valor_unitario: number; valor_total: number; servico_id?: string | null; entregaveis?: string[]; periodicidade?: string | null; horas_estimadas?: number | null; preco_catalogo?: number | null }
type ServicoOpt = { id: string; nome: string; tipo: string; modelo_preco: string | null; area: string | null; valor_base: number | null; unidade: string | null; periodicidade: string | null; horas_estimadas: number | null; entregaveis: string[] | null }
type Proposta = {
  id: string; company_id: string; cliente_id: string | null; briefing_id: string | null; numero: string | null
  titulo: string; descricao: string | null; itens: Item[] | null; valor_total: number | null
  desconto: number | null; valor_final: number | null; condicao_pagamento: string | null; status: string
  data_envio: string | null; data_aprovacao: string | null; contrato_id: string | null; created_at: string
  validade_proposta: string | null   // tela 4 · req b12a82b1 · usado no PDF da proposta (select '*' já traz)
  erp_cliente_id: string | null; observacoes: string | null   // PM-QW #15 · usados na edição (select '*' já traz)
  lead_id: string | null   // PM-2 · proposta criada a partir do lead (CRM)
  // Tela 4 · aceite formal do cliente por link (#7286; select '*' já traz). Quem/quando/IP têm valor legal.
  aceite_token: string | null; aceite_por: string | null; aceite_em: string | null; aceite_ip: string | null
}
type ClienteOpt = { id: string; nome: string; nome_fantasia: string | null; telefone: string | null }
// tela 4 · req ff96f033 (quote-to-cash) · MODELOS DE ORÇAMENTO — templates reutilizáveis de itens + condição +
// observações, por empresa. Fonte: fn_pm_proposta_modelo_listar/salvar/excluir (#7313, já em produção). Aplicar um
// modelo só preenche o formulário da proposta nova (o usuário ainda edita antes de criar).
type ModeloOrc = { id: string; nome: string; descricao: string | null; itens: Item[] | null; condicao_pagamento: string | null; observacoes: string | null; validade_dias: number | null; atualizado_em: string | null }

const itemVazio = (): Item => ({ tipo_servico: '', descricao: '', quantidade: 1, unidade: 'un', valor_unitario: 0, valor_total: 0, servico_id: null })

export default function PropostasPage() {
  const router = useRouter()
  const { selInfo, companyIds, companies } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [gerandoPdf, setGerandoPdf] = useState(false)

  const [propostas, setPropostas] = useState<Proposta[]>([])
  const [clientes, setClientes] = useState<ClienteOpt[]>([])
  const [catalogo, setCatalogo] = useState<ServicoOpt[]>([])   // serviços do catálogo p/ irrigar os itens
  // Relógio automático 05/07 (sugestão de horas por item): tempo padrão por serviço = mediana + faixa P25–P75 das
  // horas confirmadas das últimas 4 semanas (fn_pm_tempo_padrao_entrega, #6623). Só leitura; abaixo de 5 entregas, sem padrão.
  const [tempos, setTempos] = useState<Map<string, TempoPadrao>>(new Map())
  // PM-1 · regras da proposta (Configurações → Proposta): exigir catálogo + desconto máximo
  const [propCfg, setPropCfg] = useState<{ exigir_item_catalogo: boolean; condicao_padrao: string | null; desconto_max_pct: number | null } | null>(null)
  // PM-1 PR-D · seletor múltiplo do catálogo (checkbox)
  const [catOpen, setCatOpen] = useState(false)
  const [catSel, setCatSel] = useState<Set<string>>(new Set())
  const [catBusca, setCatBusca] = useState('')
  const [loading, setLoading] = useState(true)
  const [novo, setNovo] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)   // PM-QW #15 · id em edição (modal reusada)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [linkAceite, setLinkAceite] = useState<string | null>(null)   // tela 4 · link de aceite gerado (p/ copiar)
  const [gerandoLink, setGerandoLink] = useState(false)
  // tela 4 · req ff96f033 (quote-to-cash) · ORÇADO × REALIZADO: realizado dos jobs ligados à proposta
  // (agency_jobs.proposta_id → fn_pm_job_custos). Só leitura; carregado ao abrir a proposta em edição.
  const [realizado, setRealizado] = useState<{ nJobs: number; horas: number; custo: number; nSemCusto: number } | null>(null)
  // RD-106: exclusão por MODAL com motivo (sem window.confirm/prompt).
  const [excluirAlvo, setExcluirAlvo] = useState<Proposta | null>(null)
  const [motivoExcl, setMotivoExcl] = useState('')
  const prefill = useRef<{ cliente_id?: string; briefing_id?: string; titulo?: string }>({})
  // Hand-off de "Preço sugerido" (ia-preco): abre a proposta já com 1 item do serviço e o valor sugerido (?preco&?servico_id)
  const precoPrefill = useRef<{ preco: number; servico_id?: string } | null>(null)
  // tela 124 · req 2f0014b0 · id do Modelo pronto (catálogo) a aplicar na proposta nova vinda da Cobrança.
  const modeloProntoPrefill = useRef<string | null>(null)
  const anexosRef = useRef<AnexosCardHandle>(null)   // ANEXO-2 · confirmar/limpar o staging da proposta nova

  // formulário da nova proposta (com editor de itens)
  const [fCliente, setFCliente] = useState('')       // erp_cliente_id (base mestre)
  // #2915 Pdois: lead sem cliente da GE vinculado → a proposta nasce sem cliente. Mostra o nome do lead no campo
  // Cliente, com busca e cadastro em 1 toque (antes o campo vinha vazio, como se o cliente não existisse).
  const [fLeadNome, setFLeadNome] = useState('')
  const [fTitulo, setFTitulo] = useState('')
  const [fCondicao, setFCondicao] = useState('Mensal')
  const [fDesconto, setFDesconto] = useState('')
  const [fObs, setFObs] = useState('')
  const [itens, setItens] = useState<Item[]>([itemVazio()])
  // tela 4 · req ff96f033 · modelos de orçamento (templates). Carregados por empresa; aplicar preenche o form.
  const [modelos, setModelos] = useState<ModeloOrc[]>([])
  const [salvarModeloAberto, setSalvarModeloAberto] = useState(false)
  const [nomeModelo, setNomeModelo] = useState('')
  const [salvandoModelo, setSalvandoModelo] = useState(false)

  // destaque de uma proposta vinda do card do lead (?proposta=<id>)
  const [destaque, setDestaque] = useState<string | null>(null)
  // CEO 14/10 (Pdois) · pedido de contrato por proposta (criado na aprovação). O botão vira "Ver pedido de contrato".
  const [feeMap, setFeeMap] = useState<Record<string, { id: string; numero: string | null; status: string | null; paradoDias: number | null }>>({})
  // req 3b85b6cb · follow-up da proposta (fatia 2b): estado honesto de "enviada e ainda não aceita" parada
  // há mais de N dias, lido de fn_pm_proposta_lembrete_followup (só leitura; não envia nada — RD-42).
  const [followupMap, setFollowupMap] = useState<Record<string, { diasParada: number; precisaFollowup: boolean; validadeVencida: boolean }>>({})
  // req 3b85b6cb · follow-up (fatia 2b · UI): "lembrar agora" registra que o gestor cobrou a resposta (sem
  // envio pago — RD-42) e o HISTÓRICO desses registros, lidos/gravados por fn_pm_proposta_lembrete_*.
  const [lembretes, setLembretes] = useState<{ id: string; criado_em: string; canal: string; observacao: string | null }[]>([])
  const [regLembrete, setRegLembrete] = useState(false)
  // PM-2 · veio do CRM (?from=leads): abre a proposta DIRETO no editor e, ao salvar, volta ao kanban
  const [voltarCrm, setVoltarCrm] = useState(false)
  const abriuDestaque = useRef(false)
  // aprovação → contrato recorrente na GE + comissão
  const [apr, setApr] = useState<Proposta | null>(null)
  const [aprForm, setAprForm] = useState({ fee: '', dia: '10', periodicidade: 'mensal', comPct: '', comBase: 'fee', comTipo: 'unica', nParcelas: '', dataFim: '', primeiroVenc: '', clienteEmail: '', clienteTelefone: '', clienteCnpj: '' })
  // GO-LIVE agência piloto (CEO 25/11, item 11): % padrão de comissão do comercial (Configurações › Comissões).
  // Pré-preenche o campo de comissão na aprovação — sem isso toda comissão prevista nascia com 0%.
  const [comPadrao, setComPadrao] = useState('')
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    if (!empresa) { setComPadrao(''); return }
    void supabase.rpc('fn_agency_comissao_config_listar', { p_company_id: empresa }).then(({ data }) => {
      const pct = ((data ?? []) as { papel: string; percentual: number | null }[]).find((p) => p.papel === 'comercial')?.percentual
      setComPadrao(pct ? String(pct) : '')
    })
  }, [empresa])

  const carregar = async () => {
    if (!empresa) { setPropostas([]); setLoading(false); return }
    setLoading(true)
    const [p, c, cat, tp, md] = await Promise.all([
      supabase.from('agency_propostas').select('*').eq('company_id', empresa).is('deleted_at', null).order('created_at', { ascending: false }),
      supabase.from('agency_clientes').select('id, nome, nome_fantasia, telefone').eq('company_id', empresa).order('nome'),
      supabase.rpc('fn_agency_servico_listar_proposta', { p_company_id: empresa }),
      supabase.rpc('fn_pm_tempo_padrao_entrega', { p_company_id: empresa }),
      supabase.rpc('fn_pm_proposta_modelo_listar', { p_company_id: empresa }),
    ])
    const mdj = md.data as { ok?: boolean; modelos?: ModeloOrc[] } | null
    setModelos(mdj?.ok ? (mdj.modelos ?? []) : [])
    const propRows = (p.data ?? []) as Proposta[]
    setPropostas(propRows)
    // #59 PDOIS · contrato de fee ligado à proposta (erp_contratos.proposta_id). Se existe, o botão vira
    // "Ver contrato" (abre a aba Fee no contrato). Mapa por proposta_id (1º = mais recente).
    const pIds = propRows.map((x) => x.id)
    const fm: Record<string, { id: string; numero: string | null; status: string | null; paradoDias: number | null }> = {}
    if (pIds.length) {
      const { data: cts } = await supabase.from('erp_contratos')
        .select('id, numero, status, proposta_id, created_at, updated_at')
        .eq('company_id', empresa).in('proposta_id', pIds)
        .in('status', ['solicitado', 'em_elaboracao', 'aguardando_info', 'em_revisao', 'aguardando_aprovacao', 'ativo'])
        .order('created_at', { ascending: false })
      // "dias parado" (CEO 25/11, go-live item 5): pedido de contrato ainda não ativo, medido desde a última
      // mudança (updated_at, ou created_at se faltar). Só pending — contrato 'ativo' não fica "parado".
      const hoje = Date.now()
      for (const ct of (cts ?? []) as { id: string; numero: string | null; proposta_id: string | null; status: string | null; created_at: string | null; updated_at: string | null }[]) {
        if (ct.proposta_id && !fm[ct.proposta_id]) {
          const ref = ct.updated_at ?? ct.created_at
          const paradoDias = ct.status !== 'ativo' && ref ? Math.max(0, Math.floor((hoje - new Date(ref).getTime()) / 86400000)) : null
          fm[ct.proposta_id] = { id: ct.id, numero: ct.numero, status: ct.status, paradoDias }
        }
      }
    }
    setFeeMap(fm)
    // req 3b85b6cb (a) · follow-up AUTOMÁTICO: ao abrir a tela, a rotina grava (idempotente, 1 por ciclo de envio)
    // um lembrete canal='automatico' para toda proposta enviada e ainda sem aceite parada além de N dias (padrão 5).
    // Sem envio pago (RD-42) — é só o rastro honesto; aparece no mesmo histórico de follow-ups.
    await supabase.rpc('fn_pm_proposta_lembrete_followup_registrar', { p_company_id: empresa })
    // req 3b85b6cb · follow-up: propostas enviadas e ainda não aceitas, paradas há mais de N dias (padrão 5).
    const { data: fu } = await supabase.rpc('fn_pm_proposta_lembrete_followup', { p_company_id: empresa })
    const fuj = fu as { ok?: boolean; propostas?: { proposta_id: string; dias_parada: number; precisa_followup: boolean; validade_vencida: boolean }[] } | null
    const fmap: Record<string, { diasParada: number; precisaFollowup: boolean; validadeVencida: boolean }> = {}
    if (fuj?.ok) for (const r of (fuj.propostas ?? [])) fmap[r.proposta_id] = { diasParada: r.dias_parada, precisaFollowup: r.precisa_followup, validadeVencida: r.validade_vencida }
    setFollowupMap(fmap)
    setClientes((c.data ?? []) as ClienteOpt[])
    setCatalogo(((cat.data as { servicos?: ServicoOpt[] } | null)?.servicos ?? []) as ServicoOpt[])
    setTempos(new Map(((tp.data ?? []) as TempoPadrao[]).filter((t) => t.servico_id && t.suficiente).map((t) => [t.servico_id as string, t])))
    const { data: cfg } = await supabase.from('agency_proposta_config')
      .select('exigir_item_catalogo, condicao_padrao, desconto_max_pct').eq('company_id', empresa).maybeSingle()
    setPropCfg((cfg as { exigir_item_catalogo: boolean; condicao_padrao: string | null; desconto_max_pct: number | null } | null) ?? null)
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  // tela 4 · req ff96f033 · REALIZADO dos jobs ligados à proposta: horas apontadas e custo real.
  // Jobs por proposta_id (RLS por empresa) × fn_pm_job_custos (custo/horas reais por job da empresa).
  // Só leitura/comparativo; a P&M não grava financeiro — o custo vem do apontamento do próprio job.
  async function carregarRealizado(propostaId: string) {
    setRealizado(null)
    if (!empresa) return
    const [jr, cr] = await Promise.all([
      supabase.from('agency_jobs').select('id').eq('company_id', empresa).eq('proposta_id', propostaId),
      supabase.rpc('fn_pm_job_custos', { p_company_id: empresa }),
    ])
    const jobIds = new Set(((jr.data ?? []) as { id: string }[]).map((j) => j.id))
    const custos = (cr.data ?? []) as { job_id: string; horas: number; tem_custo: boolean; custo_total: number }[]
    let horas = 0, custo = 0, nSemCusto = 0
    for (const c of custos) {
      if (!jobIds.has(c.job_id)) continue
      horas += num(c.horas)
      if (c.tem_custo) custo += num(c.custo_total)
      else nSemCusto++
    }
    setRealizado({ nJobs: jobIds.size, horas, custo, nSemCusto })
  }

  // req 3b85b6cb · follow-up (fatia 2b): histórico dos follow-ups manuais feitos nesta proposta (só leitura).
  async function carregarLembretes(propostaId: string) {
    setLembretes([])
    if (!empresa) return
    const { data } = await supabase.rpc('fn_pm_proposta_lembrete_historico', { p_company_id: empresa, p_proposta_id: propostaId })
    const j = data as { ok?: boolean; lembretes?: { id: string; criado_em: string; canal: string; observacao: string | null }[] } | null
    if (j?.ok) setLembretes(j.lembretes ?? [])
  }

  // "Lembrar agora": registra que o gestor cobrou a resposta do cliente. Sem envio automático (RD-42).
  // Em erro, o aviso diz POR QUE não registrou (CEO 01/12) — nunca "erro" cru.
  async function registrarLembrete(prop: Proposta) {
    if (!empresa || regLembrete) return
    setRegLembrete(true)
    const { data, error } = await supabase.rpc('fn_pm_proposta_lembrete_registrar', { p_company_id: empresa, p_proposta_id: prop.id })
    setRegLembrete(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) {
      const motivos: Record<string, string> = {
        proposta_invalida_ou_nao_pendente: 'Só dá para registrar follow-up de proposta enviada e ainda sem resposta do cliente.',
        parametros_obrigatorios: 'Faltam dados da proposta para registrar o follow-up.',
      }
      setToast(error ? erroAmigavel(error, 'Não foi possível registrar o follow-up.') : (motivos[j?.erro ?? ''] ?? codigoAmigavel(j?.erro, 'Não foi possível registrar o follow-up.')))
      return
    }
    setToast('Follow-up registrado.')
    void carregarLembretes(prop.id)
    void carregar()
  }

  function abrirNovo(cliId?: string, tit?: string) {
    setEditId(null)
    setRealizado(null)   // proposta nova ainda não tem job ligado
    setFCliente(cliId ?? '')
    setFLeadNome('')
    setFTitulo(tit ?? '')
    setFCondicao(propCfg?.condicao_padrao || 'Mensal'); setFDesconto(''); setFObs('')  // PM-1 · condição padrão da config
    setItens([itemVazio()])
    setNovo(true)
  }

  // PM-QW #15 · abrir a MESMA modal em modo edição (pré-preenchida). A modal é o "detalhe" da proposta.
  async function abrirEditar(p: Proposta) {
    setEditId(p.id)
    setFCliente(p.erp_cliente_id ?? p.cliente_id ?? '')
    setFLeadNome('')
    if (!(p.erp_cliente_id ?? p.cliente_id) && p.lead_id) {
      void supabase.from('agency_leads').select('empresa, nome').eq('id', p.lead_id).maybeSingle().then(({ data }) => {
        const l = (data ?? {}) as { empresa?: string | null; nome?: string | null }
        setFLeadNome((l.empresa ?? '').trim() || (l.nome ?? '').trim())
      })
    }
    setFTitulo(p.titulo ?? '')
    setFCondicao(p.condicao_pagamento ?? 'Mensal')
    setFDesconto(p.desconto ? String(p.desconto) : '')
    setFObs(p.observacoes ?? '')
    setNovo(true)
    void carregarRealizado(p.id)
    // follow-up (fatia 2b): carrega o histórico só para proposta enviada e ainda sem aceite (onde o botão aparece)
    if (p.status === 'enviada' && !p.aceite_em) void carregarLembretes(p.id); else setLembretes([])
    // PM-1 PR-D · itens vêm da TABELA (a fonte), com id estável — é o que permite editar/soft-delete
    const { data: its } = await supabase.from('agency_proposta_itens')
      .select('id, servico_id, descricao, tipo_servico, unidade, periodicidade, quantidade, valor_unitario, valor_total, horas_estimadas, entregaveis')
      .eq('proposta_id', p.id).is('excluido_em', null).order('ordem')
    const rows = (its ?? []) as Record<string, unknown>[]
    setItens(rows.length ? rows.map((r) => ({
      id: r.id as string, servico_id: (r.servico_id as string | null) ?? null,
      tipo_servico: (r.tipo_servico as string | null) ?? '', descricao: (r.descricao as string | null) ?? '',
      unidade: (r.unidade as string | null) ?? 'un', periodicidade: (r.periodicidade as string | null) ?? null,
      horas_estimadas: r.horas_estimadas != null ? num(r.horas_estimadas) : null,
      quantidade: num(r.quantidade), valor_unitario: num(r.valor_unitario), valor_total: num(r.valor_total),
      entregaveis: Array.isArray(r.entregaveis) ? (r.entregaveis as string[]) : undefined,
      preco_catalogo: r.servico_id ? (catalogo.find((s) => s.id === r.servico_id)?.valor_base ?? null) : null,
    })) : [itemVazio()])
  }

  // PM-2 · proposta vinda do CRM (?proposta=<id>): abre DIRETO no editor quando a lista carrega.
  // Fallback (proposta não está na lista, ex.: outra empresa): rola/destaca a linha.
  useEffect(() => {
    if (!destaque || loading || abriuDestaque.current) return
    const p = propostas.find((x) => x.id === destaque)
    if (p) {
      abriuDestaque.current = true
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void abrirEditar(p)
      return
    }
    const el = document.getElementById(`prop-${destaque}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [destaque, loading, propostas]) // eslint-disable-line react-hooks/exhaustive-deps

  async function salvarEdicao() {
    if (!editId) return
    if (!fTitulo.trim()) { setToast('Informe o título da proposta.'); return }
    setBusy(true)
    const itensLimpos = itens
      .filter((it) => it.tipo_servico.trim() || it.descricao.trim() || num(it.valor_total) > 0)
      .map((it) => ({ ...it, quantidade: num(it.quantidade), valor_unitario: num(it.valor_unitario), valor_total: num(it.valor_total) }))
    // PM-1 · nunca salvar proposta com valor e sem item (o vazamento dos R$ 3.000)
    if (itensLimpos.length === 0) { setBusy(false); setToast('Adicione ao menos um item à proposta.'); return }
    // §4 · total sempre recalculado dos itens, sem proposta R$ 0: bloqueia item só com descrição (qtd/valor zerados)
    if (somaItens <= 0) { setBusy(false); setToast('A proposta precisa ter valor maior que zero. Informe quantidade e valor unitário dos itens.'); return }
    if (propCfg?.exigir_item_catalogo && itensLimpos.some((it) => !it.servico_id)) { setBusy(false); setToast('Esta empresa exige itens do catálogo. Vincule ou remova os itens avulsos.'); return }
    if (propCfg?.desconto_max_pct != null && somaItens > 0 && (descNum / somaItens) * 100 > propCfg.desconto_max_pct) { setBusy(false); setToast(`Desconto acima do máximo permitido (${propCfg.desconto_max_pct}%).`); return }
    const { data, error } = await supabase.rpc('fn_agency_proposta_editar', {
      p_id: editId,
      p_patch: {
        titulo: fTitulo.trim(), itens: itensLimpos, valor_total: somaItens,
        desconto: descNum, condicao_pagamento: fCondicao, observacoes: fObs.trim() || null,
      },
    })
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setBusy(false); setToast(error ? erroAmigavel(error, 'Não foi possível salvar a proposta.') : codigoAmigavel(j?.erro, 'Não foi possível salvar a proposta.')); return }
    // PM-1 PR-D · a TABELA é a fonte: concilia (upsert + soft-delete dos removidos). O espelho reescreve o jsonb.
    await supabase.rpc('fn_agency_proposta_itens_sync', { p_proposta_id: editId, p_itens: itensLimpos })
    setBusy(false)
    setNovo(false); setEditId(null)
    if (voltarCrm) { router.push('/dashboard/pm/leads'); return }   // PM-2 · voltar ao kanban de onde veio
    setToast('Proposta ALTERADA.'); void carregar()
  }

  // RD-106: abre o MODAL de confirmação (sem window.confirm/prompt); a exclusão real é confirmarExcluir().
  function excluir(p: Proposta) { setMotivoExcl(''); setExcluirAlvo(p) }
  async function confirmarExcluir() {
    const p = excluirAlvo
    if (!p) return
    setBusy(true)
    try {
      // RD-98 p4 · exclusão rastreável: o motivo (opcional) fica no histórico de auditoria junto de quem/quando excluiu.
      const { data, error } = await supabase.rpc('fn_agency_proposta_excluir', { p_id: p.id, p_motivo: motivoExcl.trim() || null })
      const j = data as { ok?: boolean; erro?: string } | null
      if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível excluir a proposta.') : codigoAmigavel(j?.erro, 'Não foi possível excluir a proposta.')); return }
      setExcluirAlvo(null); setToast('Proposta EXCLUÍDA.'); void carregar()
    } finally { setBusy(false) }
  }

  // pré-preenchimento vindo de Lead/Briefing (?erp_cliente_id / ?briefing_id / ?titulo) — abre já o modal.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const q = new URLSearchParams(window.location.search)
    const prop = q.get('proposta') || undefined
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (prop) { setDestaque(prop); if (q.get('from') === 'leads') setVoltarCrm(true); return } // PM-2 · abre no editor
    const cli = q.get('erp_cliente_id') || q.get('cliente_id') || undefined
    const brf = q.get('briefing_id') || undefined
    const tit = q.get('titulo') || undefined
    // Hand-off do Preço sugerido: ?preco=<valor>&servico_id=<id> → abre a proposta já com o item preenchido
    const pre = num(q.get('preco'))
    const sid = q.get('servico_id') || undefined
    if (pre > 0) precoPrefill.current = { preco: pre, servico_id: sid }
    // tela 124 · req 2f0014b0 · Modelo pronto do catálogo → abre a proposta nova já pré-preenchida (o dado carrega).
    const mp = q.get('modelo_pronto') || undefined
    if (mp) modeloProntoPrefill.current = mp
    if (!(cli || brf || tit || pre > 0 || mp)) return
    prefill.current = { cliente_id: cli, briefing_id: brf, titulo: tit }
    const t = setTimeout(() => abrirNovo(cli, tit), 0) // fora do ciclo do effect (evita setState síncrono)
    return () => clearTimeout(t)
  }, [])

  // Aplica o Modelo pronto (catálogo do sistema) assim que o modal da proposta nova estiver aberto e os dados carregados.
  // Mapeia conteudo.itens → linhas da proposta; secoes/clausulas (escopo/contrato) viram um esboço nas observações.
  useEffect(() => {
    if (!novo || loading || !modeloProntoPrefill.current) return
    const id = modeloProntoPrefill.current
    modeloProntoPrefill.current = null
    let cancelado = false
    void (async () => {
      const { data } = await supabase.rpc('fn_pm_modelo_pronto_listar', {})
      const j = (data ?? {}) as { ok?: boolean; modelos?: Array<{ id: string; tipo: string; nome: string; conteudo?: Record<string, unknown> }> }
      const m = (j.modelos ?? []).find((x) => x.id === id)
      if (!m || cancelado) return
      const c = (m.conteudo ?? {}) as Record<string, unknown>
      setFTitulo((t) => t || m.nome)
      const its = Array.isArray((c as { itens?: unknown }).itens) ? (c as { itens: Array<Record<string, unknown>> }).itens : null
      if (its && its.length) {
        setItens(its.map((it) => {
          const qtd = num(it.quantidade) || 1
          const vu = num(it.valor_unitario)
          return {
            ...itemVazio(),
            tipo_servico: String(it.tipo_servico ?? ''),
            descricao: String(it.descricao ?? ''),
            unidade: String(it.unidade ?? 'un'),
            quantidade: qtd,
            valor_unitario: vu,
            valor_total: num(it.valor_total) || qtd * vu,
          }
        }))
      } else {
        const secoes = Array.isArray((c as { secoes?: unknown }).secoes) ? (c as { secoes: Array<{ titulo?: string }> }).secoes : null
        const clausulas = Array.isArray((c as { clausulas?: unknown }).clausulas) ? (c as { clausulas: Array<{ titulo?: string }> }).clausulas : null
        const linhas = (secoes ?? clausulas ?? []).map((s) => String(s?.titulo ?? '').trim()).filter(Boolean)
        if (linhas.length) setFObs((o) => o || linhas.map((l) => `• ${l}`).join('\n'))
      }
      setToast(`Modelo "${m.nome}" aplicado. Ajuste o que precisar antes de criar.`)
    })()
    return () => { cancelado = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novo, loading])

  // Aplica o item do Preço sugerido assim que o catálogo terminar de carregar (resolve serviço → item; senão, item avulso)
  useEffect(() => {
    if (!novo || loading || !precoPrefill.current) return
    const { preco, servico_id } = precoPrefill.current
    precoPrefill.current = null
    const s = servico_id ? catalogo.find((x) => x.id === servico_id) : undefined
    const item: Item = s
      ? { servico_id: s.id, tipo_servico: s.nome, descricao: s.nome, unidade: s.unidade ?? 'un',
          periodicidade: s.periodicidade, quantidade: 1, valor_unitario: preco, valor_total: preco,
          entregaveis: s.entregaveis ?? undefined, preco_catalogo: s.valor_base ?? null }
      : { ...itemVazio(), valor_unitario: preco, valor_total: preco }
    setItens([item])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novo, loading, catalogo])

  const nomeCliente = (id: string | null) => { const c = clientes.find((x) => x.id === id); return c ? (c.nome_fantasia ?? c.nome) : '—' }
  const kpis = useMemo(() => {
    const mesAtual = new Date().toISOString().slice(0, 7) // AAAA-MM
    const aprovadas = propostas.filter((p) => p.status === 'aprovada').length
    const recusadas = propostas.filter((p) => p.status === 'recusada').length
    const decididas = aprovadas + recusadas
    return {
      total: propostas.length,
      // Em aberto = ainda em negociação (rascunho ou enviada, sem decisão).
      emAberto: propostas.filter((p) => ['rascunho', 'enviada'].includes(p.status)).length,
      aprovadas,
      // Aceitas no mês = aprovadas cuja data de aprovação cai no mês atual.
      aceitasMes: propostas.filter((p) => p.status === 'aprovada' && (p.data_aprovacao ?? '').slice(0, 7) === mesAtual).length,
      valorAprovado: propostas.filter((p) => p.status === 'aprovada').reduce((s, p) => s + num(p.valor_final ?? 0), 0),
      // Taxa de aceite = aprovadas / (aprovadas + recusadas), inteiro %. Sem decisões, 0% (nunca divide por zero).
      taxaAceite: decididas > 0 ? Math.round((aprovadas / decididas) * 100) : 0,
    }
  }, [propostas])

  // totais ao vivo
  const somaItens = useMemo(() => itens.reduce((s, it) => s + num(it.valor_total), 0), [itens])
  const descNum = moedaParaNumero(fDesconto) ?? 0
  const valorFinal = Math.max(somaItens - descNum, 0)
  // tela 4 · req ff96f033 (quote-to-cash) · matriz de estimativa: horas estimadas × valor por item → R$/hora implícito.
  // Só leitura, derivada dos itens em edição (horas_estimadas já persistidas por fn_agency_proposta_itens_sync); sem banco novo.
  const matriz = useMemo(() => {
    const linhas = itens
      .map((it) => {
        const horas = num(it.horas_estimadas)
        const valor = num(it.valor_total)
        return { nome: (it.tipo_servico || it.descricao || 'Item').trim(), horas, valor, rhora: horas > 0 ? valor / horas : null }
      })
      .filter((l) => l.horas > 0)
    const totalHoras = linhas.reduce((s, l) => s + l.horas, 0)
    const totalValor = linhas.reduce((s, l) => s + l.valor, 0)
    return { linhas, totalHoras, totalValor, rhoraMedia: totalHoras > 0 ? totalValor / totalHoras : null }
  }, [itens])
  const propEdit = editId ? (propostas.find((x) => x.id === editId) ?? null) : null   // PM-QW #15 · proposta em edição

  function setItem(i: number, patch: Partial<Item>) {
    setItens((arr) => arr.map((it, idx) => {
      if (idx !== i) return it
      const next = { ...it, ...patch }
      next.valor_total = num(next.quantidade) * num(next.valor_unitario)
      return next
    }))
  }
  const addItem = () => setItens((a) => [...a, itemVazio()])
  const rmItem = (i: number) => setItens((a) => (a.length === 1 ? a : a.filter((_, idx) => idx !== i)))

  // PM-1 PR-D · adiciona os serviços marcados no catálogo, cada um numa linha (herda valor/unidade/etc.)
  function confirmarCatalogo() {
    const jaIds = new Set(itens.map((it) => it.servico_id).filter(Boolean) as string[])
    const novos: Item[] = catalogo.filter((s) => catSel.has(s.id) && !jaIds.has(s.id)).map((s) => ({
      servico_id: s.id, tipo_servico: s.nome, descricao: s.nome, unidade: s.unidade ?? 'un',
      periodicidade: s.periodicidade, quantidade: 1, valor_unitario: s.valor_base ?? 0,
      valor_total: s.valor_base ?? 0, entregaveis: s.entregaveis ?? undefined, preco_catalogo: s.valor_base ?? null,
    }))
    setItens((arr) => {
      const soVazio = arr.length === 1 && !arr[0].servico_id && !arr[0].descricao.trim() && !arr[0].tipo_servico.trim()
      return [...(soVazio ? [] : arr), ...novos]
    })
    setCatOpen(false); setCatSel(new Set()); setCatBusca('')
  }
  const GRUPOS_CAT = [
    { id: 'fee_mensal', label: 'Serviços mensais (fee)' },
    { id: 'fixo', label: 'Avulsos / pontuais' },
    { id: 'outros', label: 'Outros' },
  ]

  // tela 4 · req ff96f033 · modelos de orçamento ───────────────────────────────────────────────
  async function recarregarModelos() {
    if (!empresa) return
    const { data } = await supabase.rpc('fn_pm_proposta_modelo_listar', { p_company_id: empresa })
    const j = data as { ok?: boolean; modelos?: ModeloOrc[] } | null
    setModelos(j?.ok ? (j.modelos ?? []) : [])
  }
  // Aplicar: preenche itens + condição + observações do modelo no formulário (o usuário ainda edita antes de criar).
  function aplicarModelo(id: string) {
    const m = modelos.find((x) => x.id === id)
    if (!m) return
    const its = Array.isArray(m.itens) ? m.itens : []
    const linhas: Item[] = its.map((it) => ({
      ...itemVazio(), ...it,
      valor_total: num(it.valor_total) || num(it.quantidade) * num(it.valor_unitario),
    }))
    setItens(linhas.length ? linhas : [itemVazio()])
    if (m.condicao_pagamento) setFCondicao(m.condicao_pagamento)
    if (m.observacoes != null) setFObs(m.observacoes)
    setToast(`Modelo "${m.nome}" aplicado. Ajuste o que precisar antes de criar.`)
  }
  async function salvarModelo() {
    if (!empresa) return
    const nome = nomeModelo.trim()
    if (!nome) { setToast('Dê um nome ao modelo para salvar.'); return }
    const itensLimpos = itens.filter((it) => it.descricao.trim() || it.tipo_servico.trim() || it.servico_id)
    if (itensLimpos.length === 0) { setToast('Adicione ao menos um item antes de salvar como modelo.'); return }
    setSalvandoModelo(true)
    try {
      const { data, error } = await supabase.rpc('fn_pm_proposta_modelo_salvar', {
        p_company_id: empresa, p_nome: nome, p_itens: itensLimpos,
        p_condicao_pagamento: fCondicao || null, p_observacoes: fObs.trim() || null,
      })
      const j = data as { ok?: boolean; erro?: string } | null
      if (error) { setToast(erroAmigavel(error)); return }
      if (!j?.ok) { setToast(j?.erro ?? 'Não foi possível salvar o modelo.'); return }
      setSalvarModeloAberto(false); setNomeModelo('')
      await recarregarModelos()
      setToast(`Modelo "${nome}" salvo. Use-o em uma próxima proposta.`)
    } finally { setSalvandoModelo(false) }
  }
  async function excluirModelo(id: string) {
    if (!empresa) return
    const m = modelos.find((x) => x.id === id)
    const { data, error } = await supabase.rpc('fn_pm_proposta_modelo_excluir', { p_company_id: empresa, p_modelo_id: id })
    const j = data as { ok?: boolean; erro?: string } | null
    if (error) { setToast(erroAmigavel(error)); return }
    if (!j?.ok) { setToast(j?.erro ?? 'Não foi possível excluir o modelo.'); return }
    await recarregarModelos()
    setToast(`Modelo "${m?.nome ?? ''}" excluído.`)
  }

  async function criar() {
    if (!empresa) return
    if (!fTitulo.trim()) { setToast('Informe o título da proposta.'); return }
    setBusy(true)
    const itensLimpos = itens
      .filter((it) => it.tipo_servico.trim() || it.descricao.trim() || num(it.valor_total) > 0)
      .map((it) => ({ ...it, quantidade: num(it.quantidade), valor_unitario: num(it.valor_unitario), valor_total: num(it.valor_total) }))
    // PM-1 · nunca criar proposta com valor e sem item (o vazamento dos R$ 3.000)
    if (itensLimpos.length === 0) { setBusy(false); setToast('Adicione ao menos um item à proposta.'); return }
    // §4 · total sempre recalculado dos itens, sem proposta R$ 0: bloqueia item só com descrição (qtd/valor zerados)
    if (somaItens <= 0) { setBusy(false); setToast('A proposta precisa ter valor maior que zero. Informe quantidade e valor unitário dos itens.'); return }
    if (propCfg?.exigir_item_catalogo && itensLimpos.some((it) => !it.servico_id)) { setBusy(false); setToast('Esta empresa exige itens do catálogo. Vincule ou remova os itens avulsos.'); return }
    if (propCfg?.desconto_max_pct != null && somaItens > 0 && (descNum / somaItens) * 100 > propCfg.desconto_max_pct) { setBusy(false); setToast(`Desconto acima do máximo permitido (${propCfg.desconto_max_pct}%).`); return }
    const { data, error } = await supabase.rpc('fn_agency_proposta_criar', {
      p_campos: {
        company_id: empresa,
        erp_cliente_id: fCliente || null,   // base mestre; o backend resolve/cria o agency_cliente
        briefing_id: prefill.current.briefing_id || null,
        titulo: fTitulo.trim(),
        itens: itensLimpos,
        valor_total: somaItens,
        desconto: descNum,
        condicao_pagamento: fCondicao,
        observacoes: fObs.trim() || null,
      },
    })
    const j = data as { ok?: boolean; erro?: string; id?: string } | null
    if (error || !j?.ok) { setBusy(false); setToast(error ? erroAmigavel(error, 'Não foi possível criar a proposta.') : codigoAmigavel(j?.erro, 'Não foi possível criar a proposta.')); return }
    // PM-1 PR-D · popula a TABELA (a fonte) com os itens da nova proposta; o espelho reescreve o jsonb.
    if (j.id) await supabase.rpc('fn_agency_proposta_itens_sync', { p_proposta_id: j.id, p_itens: itensLimpos })
    // ANEXO-2 · persiste os anexos em espera (move tmp → proposta/{id}/). Um anexo que falhe não perde a proposta.
    let avisoAnexo = ''
    if (j.id && anexosRef.current?.temPendentes()) {
      const r = await anexosRef.current.confirmar(j.id)
      if (r.erros.length > 0) avisoAnexo = ` (${r.erros.length} anexo${r.erros.length === 1 ? '' : 's'} não subiu — tente anexar de novo na proposta)`
    }
    setBusy(false)
    prefill.current = {}
    setNovo(false)
    setToast('Proposta CRIADA.' + avisoAnexo); void carregar()
  }

  async function mudarStatus(p: Proposta, status: string) {
    // CEO 25/11 (go-live P&M, tela 4): cliente obrigatório para ENVIAR — a proposta vira contrato e precisa do cliente.
    if (status === 'enviada' && !(p.cliente_id || p.erp_cliente_id)) { setToast('Selecione o cliente da proposta antes de enviar.'); return }
    const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
    if (status === 'enviada') patch.data_envio = new Date().toISOString()
    await supabase.from('agency_propostas').update(patch).eq('id', p.id)
    setToast(`Proposta ALTERADA para ${statusPm(status).rotulo}.`); void carregar()
  }

  function compartilhar(p: Proposta) {
    const c = clientes.find((x) => x.id === p.cliente_id)
    const tel = (c?.telefone ?? '').replace(/\D/g, '')
    const txt = encodeURIComponent(`*${p.titulo}*\nProposta ${nomeCliente(p.cliente_id)}\nValor: ${brl(num(p.valor_final ?? p.valor_total))}\nCondição: ${p.condicao_pagamento ?? '—'}`)
    const url = tel ? `https://wa.me/55${tel}?text=${txt}` : `https://wa.me/?text=${txt}`
    window.open(url, '_blank', 'noopener')
  }

  // Tela 4 · gera (ou reaproveita) o link de aceite do cliente (#7286, idempotente por proposta) e copia.
  // O cliente aceita pelo link em /p/proposta/[token], sem login; quem/quando/IP ficam registrados.
  async function gerarLinkAceite(p: Proposta) {
    if (gerandoLink) return
    setGerandoLink(true); setLinkAceite(null)
    const { data, error } = await supabase.rpc('fn_pm_proposta_gerar_link_aceite', { p_proposta_id: p.id })
    const j = data as { ok?: boolean; erro?: string; token?: string } | null
    setGerandoLink(false)
    if (error || !j?.ok || !j.token) { setToast(error ? erroAmigavel(error, 'Não foi possível gerar o link de aceite.') : codigoAmigavel(j?.erro, 'Não foi possível gerar o link de aceite.')); return }
    const url = `${window.location.origin}/p/proposta/${j.token}`
    setLinkAceite(url)
    try { await navigator.clipboard.writeText(url); setToast('Link de aceite copiado — envie ao cliente por WhatsApp ou e-mail.') }
    catch { setToast('Link de aceite gerado — copie abaixo e envie ao cliente.') }
  }

  // Tela 4 · req b12a82b1 (enviar ao cliente: PDF): gera o PDF da proposta (itens + condição/validade) para enviar
  // ou arquivar — arquivo pdf-lib (reusa exportarPDF), nunca window.print (que trava a aba). Só leitura: busca os
  // itens na fonte (agency_proposta_itens, guarda por empresa) e não grava nada.
  async function baixarPdfProposta(p: Proposta) {
    if (gerandoPdf || !empresa) return
    setGerandoPdf(true)
    try {
      const { data, error } = await supabase.from('agency_proposta_itens')
        .select('descricao, tipo_servico, unidade, quantidade, valor_unitario, valor_total')
        .eq('proposta_id', p.id).eq('company_id', empresa).order('ordem', { ascending: true })
      if (error) { setToast(erroAmigavel(error, 'Não foi possível gerar o PDF agora. Tente de novo.')); return }
      const itens = (data as Item[] | null) ?? (p.itens ?? [])
      const emp = (companies as { id: string; nome_fantasia?: string | null; razao_social?: string | null; nome?: string | null }[]).find((x) => x.id === empresa)
      const cols: Coluna<Item>[] = [
        { header: 'Serviço / descrição', get: (i) => i.descricao || i.tipo_servico || '—' },
        { header: 'Qtd.', get: (i) => num(i.quantidade), tipo: 'numero', align: 'right' },
        { header: 'Unid.', get: (i) => i.unidade || '—' },
        { header: 'Valor unit.', get: (i) => num(i.valor_unitario), tipo: 'moeda', align: 'right' },
        { header: 'Valor total', get: (i) => num(i.valor_total), tipo: 'moeda', align: 'right' },
      ]
      const val = (d: string | null) => { const s = (d ?? '').slice(0, 10); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—' }
      const resumo = [
        `Cliente: ${nomeCliente(p.cliente_id)}`,
        `Valor: ${brl(num(p.valor_total))}`,
        p.desconto ? `Desconto: ${brl(num(p.desconto))}` : null,
        `Total: ${brl(num(p.valor_final ?? p.valor_total))}`,
        p.condicao_pagamento ? `Condição: ${p.condicao_pagamento}` : null,
        `Validade: ${val(p.validade_proposta)}`,
      ].filter(Boolean).join(' · ')
      await exportarPDF({
        titulo: `Proposta ${p.numero || ''} — ${p.titulo}`.trim(),
        empresa: emp?.nome_fantasia || emp?.razao_social || emp?.nome || 'Empresa',
        filtros: resumo,
        emitidoEmISO: new Date().toISOString(),
      }, cols, itens)
    } catch { setToast('Não foi possível gerar o PDF agora. Tente de novo.') }
    finally { setGerandoPdf(false) }
  }

  function abrirAprovar(p: Proposta) {
    setAprForm({ fee: numeroParaMoeda(p.valor_final ?? p.valor_total), dia: '10', periodicidade: 'mensal', comPct: comPadrao, comBase: 'fee', comTipo: 'unica', nParcelas: '', dataFim: '', primeiroVenc: proximoVenc(10), clienteEmail: '', clienteTelefone: '', clienteCnpj: '' })
    setApr(p)
    // SPEC 4.1 + §3: puxa contato E CNPJ do cadastro do cliente para o bloco "Dados para o financeiro".
    // O CNPJ é obrigatório quando nasce contrato (fail-closed no banco) — se faltar, o comercial corrige o cadastro.
    void (async () => {
      const { data: pp } = await supabase.from('agency_propostas').select('erp_cliente_id').eq('id', p.id).maybeSingle()
      const ecId = (pp as { erp_cliente_id?: string | null } | null)?.erp_cliente_id
      if (!ecId) return
      const { data: ec } = await supabase.from('erp_clientes').select('email, celular, whatsapp, telefone, cnpj_cpf').eq('id', ecId).maybeSingle()
      if (!ec) return
      const e = ec as Record<string, string | null>
      setAprForm((f) => ({ ...f, clienteEmail: f.clienteEmail || e.email || '', clienteTelefone: f.clienteTelefone || e.celular || e.whatsapp || e.telefone || '', clienteCnpj: (e.cnpj_cpf || '').trim() }))
    })()
  }

  async function confirmarAprovar() {
    if (!apr) return
    // CEO 25/11 (go-live P&M, tela 4): nunca aprovar sem cliente nem com valor final R$ 0 (a aprovação gera contrato).
    if (!(apr.cliente_id || apr.erp_cliente_id)) { setToast('Selecione o cliente da proposta antes de aprovar — a proposta vira contrato e precisa de um cliente.'); return }
    if (num(apr.valor_final ?? apr.valor_total) <= 0) { setToast('Não dá para aprovar uma proposta de valor R$ 0. Informe os itens e o valor antes de aprovar.'); return }
    // SPEC Master §3 (Júlia) · obrigatórios do comercial amarrados NOS DOIS LADOS. O front bloqueia antes
    // (lista "falta X" + impacto); o banco (fn_agency_proposta_aprovar) é fail-closed e recusa de verdade.
    const falta = aprovarObrigatoriosFaltando(aprForm)
    if (falta.length > 0) { setToast(`Falta ${falta.join(' · ')} — sem isso o financeiro não consegue faturar/emitir NF. Preencha para aprovar.`); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_proposta_aprovar', {
      p_proposta_id: apr.id,
      p_fee_mensal: moedaParaNumero(aprForm.fee),
      p_dia_vencimento: Number(aprForm.dia) || 10,
      p_periodicidade: aprForm.periodicidade,
      p_data_inicio: new Date().toISOString().slice(0, 10),
      p_comissao_percentual: aprForm.comPct ? (parseNumBR(aprForm.comPct) ?? 0) : 0, // #5620: % aceita vírgula
      p_comissao_tipo: aprForm.comTipo,
      p_comissao_base: aprForm.comBase,
      // SPEC gaps + §3: nº de parcelas, fim da vigência, 1º vencimento e contato viajam na aprovação (a Julia recebe completo).
      p_numero_parcelas: aprForm.nParcelas ? Number(aprForm.nParcelas) : null,
      p_data_fim: aprForm.dataFim || null,
      p_cliente_email: aprForm.clienteEmail.trim() || null,
      p_cliente_telefone: aprForm.clienteTelefone.trim() || null,
      p_data_primeiro_vencimento: aprForm.primeiroVenc || null,
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string; contrato_numero?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível aprovar a proposta.') : (APROVAR_ERRO[j?.erro ?? ''] ?? codigoAmigavel(j?.erro, 'Não foi possível aprovar a proposta.'))); return }
    setApr(null)
    setToast(j.contrato_numero ? `APROVADA · pedido de contrato ${j.contrato_numero} criado — o financeiro vai elaborar.` : 'Proposta APROVADA.')
    void carregar()
  }

  if (!empresa) return <div style={{ padding: 32, color: TEXTM, background: OFFWHITE, minHeight: '100vh' }}>Selecione uma empresa no topo.</div>

  return (
    <>
      <PaginaPremium
        titulo="Propostas · Orçamentos"
        subtitulo="Itens → totais ao vivo → envio → aprovação vira contrato. Escopo por empresa."
        acaoPrincipal={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            <button onClick={() => abrirNovo()} style={btnPri}>+ Nova proposta</button>
            <AjudaCampo chave="pm.propostas.nova" />
          </span>
        }
      >

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Em aberto', valor: String(kpis.emAberto), ajudaChave: 'pm.propostas.kpi_pendentes' },
            { rotulo: 'Aceitas no mês', valor: String(kpis.aceitasMes), ajudaChave: 'pm.propostas.kpi_aceitas_mes' },
            { rotulo: 'Valor aprovado', valor: brl(kpis.valorAprovado), ajudaChave: 'pm.propostas.kpi_valor_aprovado' },
            { rotulo: 'Taxa de aceite', valor: `${kpis.taxaAceite}%`, ajudaChave: 'pm.propostas.kpi_taxa_aceite' },
          ]}
        />

        {/* tela 101 · req 0a84bf80 — a proposta não mistura produção e faturamento: aqui é o orçamento
            de produção da P&M; o que vira dinheiro (contrato, faturamento, comissão e repasse) dispara
            evento para a GE na aprovação. Só texto — nenhuma regra nova, nenhum movimento de dinheiro. */}
        <div style={{ margin: '0 0 12px', border: `1px solid ${BORDA}`, borderLeft: `3px solid ${DOURADO}`, borderRadius: 10, background: GOLD_PANEL, padding: '8px 12px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESPRESSO }}>
            A proposta é o orçamento de produção<AjudaCampo chave="pm.propostas.fronteira_ge" />
          </div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
            Monte aqui o <strong>orçamento dos jobs</strong> (produção da P&M). Na <strong>aprovação</strong>, o que vira dinheiro segue para a GE: <strong>contrato, faturamento, comissão e repasse</strong> ficam lá.
          </div>
        </div>

        {loading ? <div style={{ padding: 40, textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : propostas.length === 0 ? (
            // req 4968ba7f (tela 4 · auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d):
            // diz o que fazer E traz o botão para fazer, em vez do texto sem ação.
            <EstadoVazio
              icone={<Receipt size={28} strokeWidth={1.5} aria-hidden />}
              titulo="Nenhuma proposta ainda"
              descricao="A proposta é o orçamento de produção do job. Monte a primeira agora — ou gere a partir de um lead ganho no funil comercial."
              acao={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button onClick={() => abrirNovo()} style={btnPri}>+ Criar primeira proposta</button>
                  <a href="/dashboard/pm/leads" style={{ ...btnSec, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <ArrowRight size={14} strokeWidth={1.75} aria-hidden />Ir para o funil
                  </a>
                </span>
              }
            />
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 4, padding: '0 2px' }}>
                {propostas.length} {propostas.length === 1 ? 'proposta' : 'propostas'}
                <AjudaCampo chave="pm.propostas.lista" />
              </div>
              {propostas.map((p) => {
                const nItens = Array.isArray(p.itens) ? p.itens.length : 0
                return (
                  <div key={p.id} id={`prop-${p.id}`} style={{ background: p.id === destaque ? DEST_SOFT : 'var(--ps-superficie)', border: `${p.id === destaque ? 2 : 1}px solid ${p.id === destaque ? DOURADO : BORDA}`, borderRadius: 12, padding: '12px 14px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <div style={{ fontWeight: 700 }}>{p.titulo}{p.numero ? <span style={{ color: TEXTM, fontWeight: 400 }}> · {p.numero}</span> : null}</div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                        {nomeCliente(p.cliente_id)} · {brl(num(p.valor_final ?? p.valor_total ?? 0))} · {p.condicao_pagamento ?? '—'}
                        {nItens > 0 ? ` · ${nItens} ${nItens === 1 ? 'item' : 'itens'}` : ''}
                        {num(p.desconto) > 0 ? ` · desc. ${brl(num(p.desconto))}` : ''}
                      </div>
                    </div>
                    <StatusBadgePm status={p.status} />
                    {p.aceite_em && (
                      <span title={`Aceita pelo cliente${p.aceite_por ? ` por ${p.aceite_por}` : ''} em ${new Date(p.aceite_em).toLocaleString('pt-BR')}${p.aceite_ip ? ` · IP ${p.aceite_ip}` : ''}`}
                        style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: GREEN, background: 'color-mix(in srgb, var(--ps-verde) 12%, var(--ps-superficie))', padding: '3px 10px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Check size={13} strokeWidth={2} aria-hidden />aceita pelo cliente
                      </span>
                    )}
                    {/* req 3b85b6cb · follow-up: proposta enviada e ainda não aceita, parada há mais de N dias.
                        Estado honesto de leitura (sem envio automático pago — RD-42); o gestor cobra a resposta. */}
                    {p.status === 'enviada' && !p.aceite_em && followupMap[p.id]?.precisaFollowup && (
                      <span style={{ alignSelf: 'center', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span title="Proposta enviada e ainda sem resposta do cliente — faça o follow-up (cobre uma decisão)."
                          style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: AMBER, background: AMBER_SOFT, border: `1px solid ${AMBER_BD}`, borderRadius: 999, padding: '3px 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Clock size={13} strokeWidth={1.75} aria-hidden />aguardando o cliente há {followupMap[p.id]!.diasParada} dias
                          {followupMap[p.id]!.validadeVencida ? ' · validade vencida' : ''}
                        </span>
                        <AjudaCampo chave="pm.propostas.lembrete_followup" />
                      </span>
                    )}
                    {/* PM-QW #15 · pedido do Luzardo: card só com Editar + Excluir. As demais ações
                        (Enviar/WhatsApp/Aprovar/Recusar) ficam no detalhe = a modal de edição. */}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button onClick={() => abrirEditar(p)} style={btnSec}>Editar</button>
                      <button onClick={() => void excluir(p)} style={{ ...btnSec, borderColor: RED, color: RED }}>Excluir</button>
                      {/* CEO 14/10 (Pdois) · UM caminho só: a aprovação cria o PEDIDO de contrato. Se já existe,
                          o botão mostra "Ver pedido de contrato" com a etapa atual. Não há mais "Solicitar contrato" aqui. */}
                      {feeMap[p.id] && (
                        <button onClick={() => router.push(`/dashboard/contratos?tab=fee&c=${feeMap[p.id]!.id}`)} style={btnGanhar}><Receipt size={14} strokeWidth={1.5} style={{ verticalAlign: 'middle', marginRight: 4 }} />Ver pedido de contrato · {etapaContrato(feeMap[p.id]!.status)}</button>
                      )}
                      {feeMap[p.id] && (feeMap[p.id]!.paradoDias ?? 0) >= 2 && (
                        <span title="Pedido de contrato sem movimento há vários dias — cobre o financeiro." style={{ alignSelf: 'center', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: AMBER, background: AMBER_SOFT, border: `1px solid ${AMBER_BD}`, borderRadius: 999, padding: '3px 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={13} strokeWidth={1.75} aria-hidden />parado há {feeMap[p.id]!.paradoDias} dias</span>
                      )}
                      {p.status === 'aprovada' && p.contrato_id && (
                        <a href="/dashboard/pm/contratos" style={{ ...btnSec, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}><ArrowRight size={14} strokeWidth={1.75} aria-hidden />Contrato recorrente</a>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
      </PaginaPremium>

      {novo && (
        <div style={overlay} onClick={() => { if (!editId) void anexosRef.current?.limpar(); setNovo(false) }}>
          <div style={{ ...modal, maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            {/* PM-2 · veio do CRM → breadcrumb de volta ao kanban (não deixa o usuário perdido na lista) */}
            {voltarCrm && (
              <button onClick={() => router.push('/dashboard/pm/leads')}
                style={{ background: 'none', border: 'none', color: DOURADO, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer', padding: 0, marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />Voltar ao CRM
              </button>
            )}
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px' }}>{editId ? 'Editar proposta' : 'Nova proposta'}</h2>

            {/* PM-QW #15 · "detalhe": ações de status ficam aqui (fora do card). Só na edição. */}
            {propEdit && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '8px 10px', marginBottom: 12 }}>
                <StatusBadgePm status={propEdit.status} />
                {propEdit.status === 'rascunho' && <button onClick={() => { void mudarStatus(propEdit, 'enviada'); setNovo(false) }} style={btnSec}>Enviar</button>}
                {['rascunho', 'enviada'].includes(propEdit.status) && <button onClick={() => compartilhar(propEdit)} style={btnSec}>WhatsApp</button>}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <button disabled={gerandoPdf} onClick={() => void baixarPdfProposta(propEdit)} style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', gap: 4 }}><FileDown size={14} strokeWidth={1.75} aria-hidden />{gerandoPdf ? 'Gerando…' : 'PDF'}</button>
                  <AjudaCampo chave="pm.propostas.acao_pdf" />
                </span>
                {propEdit.status === 'enviada' && !propEdit.aceite_em && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button disabled={gerandoLink} onClick={() => void gerarLinkAceite(propEdit)} style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Link2 size={14} strokeWidth={1.75} aria-hidden />{gerandoLink ? 'Gerando…' : 'Link de aceite do cliente'}</button>
                    <AjudaCampo chave="pm.propostas.link_aceite_cliente" />
                  </span>
                )}
                {/* req 3b85b6cb · follow-up (fatia 2b): registra que o gestor cobrou a resposta (sem envio pago — RD-42). */}
                {propEdit.status === 'enviada' && !propEdit.aceite_em && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button disabled={regLembrete} onClick={() => void registrarLembrete(propEdit)} style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={14} strokeWidth={1.75} aria-hidden />{regLembrete ? 'Registrando…' : 'Lembrar agora'}</button>
                    <AjudaCampo chave="pm.propostas.lembrar_agora" />
                  </span>
                )}
                {['rascunho', 'enviada'].includes(propEdit.status) && <button disabled={busy} onClick={() => { setNovo(false); abrirAprovar(propEdit) }} style={{ ...btnGanhar, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={14} strokeWidth={2} aria-hidden />Aprovar</button>}
                {['rascunho', 'enviada'].includes(propEdit.status) && <button onClick={() => { void mudarStatus(propEdit, 'recusada'); setNovo(false) }} style={{ ...btnPerder, display: 'inline-flex', alignItems: 'center', gap: 4 }}><X size={14} strokeWidth={2} aria-hidden />Recusar</button>}
                {propEdit.status === 'aprovada' && propEdit.contrato_id && <a href="/dashboard/pm/contratos" style={{ ...btnGanhar, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}><ArrowRight size={14} strokeWidth={1.75} aria-hidden />Ver pedido de contrato</a>}
              </div>
            )}

            {/* req 3b85b6cb · follow-up (fatia 2b): histórico dos follow-ups manuais já feitos nesta proposta. */}
            {propEdit && propEdit.status === 'enviada' && !propEdit.aceite_em && lembretes.length > 0 && (
              <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '8px 10px', marginBottom: 12, fontSize: 'var(--ps-fs-xs)' }}>
                <div style={{ fontWeight: 700, color: ESPRESSO, marginBottom: 4, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Clock size={13} strokeWidth={1.75} aria-hidden />Follow-ups feitos ({lembretes.length})
                  <AjudaCampo chave="pm.propostas.lembrete_automatico" />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {lembretes.slice(0, 8).map((l) => (
                    <div key={l.id} style={{ color: TEXTM }}>
                      {new Date(l.criado_em).toLocaleString('pt-BR')} · {l.canal === 'automatico' ? 'automático' : 'manual'}{l.observacao ? ` · ${l.observacao}` : ''}
                    </div>
                  ))}
                  {lembretes.length > 8 && <div style={{ color: TEXTM }}>… e mais {lembretes.length - 8}</div>}
                </div>
              </div>
            )}

            {/* Tela 4 · aceite formal: quando o cliente já aceitou pelo link, mostra QUEM, QUANDO e o IP (valor legal). */}
            {propEdit?.aceite_em && (
              <div style={{ background: 'color-mix(in srgb, var(--ps-verde) 8%, var(--ps-superficie))', border: `1px solid ${BORDA}`, borderRadius: 10, padding: '8px 10px', marginBottom: 12, fontSize: 'var(--ps-fs-xs)', color: ESPRESSO, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Check size={14} strokeWidth={2} color={GREEN} aria-hidden />
                <span>Aceita pelo cliente{propEdit.aceite_por ? ` por ${propEdit.aceite_por}` : ''} em {new Date(propEdit.aceite_em).toLocaleString('pt-BR')}{propEdit.aceite_ip ? ` · IP ${propEdit.aceite_ip}` : ''}.</span>
              </div>
            )}

            {/* Link de aceite recém-gerado: mostra para copiar e enviar (quando o navegador bloqueia a cópia automática). */}
            {linkAceite && propEdit && !propEdit.aceite_em && (
              <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '8px 10px', marginBottom: 12, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <code style={{ flex: 1, minWidth: 180, border: `1px solid ${BORDA}`, borderRadius: 8, padding: '6px 8px', fontSize: 'var(--ps-fs-xs)', color: ESPRESSO, background: 'var(--ps-superficie)', wordBreak: 'break-all', fontFamily: 'ui-monospace, monospace' }}>{linkAceite}</code>
                <button onClick={() => { void navigator.clipboard?.writeText(linkAceite)?.then(() => setToast('Link copiado.')) }} style={{ ...btnSec, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Link2 size={14} strokeWidth={1.75} aria-hidden />Copiar link</button>
              </div>
            )}

            {/* Pdois Frente 4: reusa o ClientePickerInline compartilhado (RD-26) — herda o fix do race e o CNPJ
                correto (doc, não no nome). O box "Cliente do lead" (#2915) vira hint externo. */}
            <div style={{ position: 'relative' }}>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Cliente (cadastro GE)<AjudaCampo chave="pm.propostas.cliente" /></span></label>
              {!fCliente && fLeadNome && (
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 6, padding: '6px 8px', marginBottom: 4 }}>
                  Cliente do lead: <b>{fLeadNome}</b> — ainda sem cadastro na GE. Busque ou cadastre abaixo.
                </div>
              )}
              <ClientePickerInline companyId={empresa} value={fCliente} onChange={(id) => setFCliente(id)} onToast={setToast} onErro={setToast}
                placeholder={fLeadNome ? `Buscar ou cadastrar "${fLeadNome}"…` : undefined} />
            </div>

            <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Título *<AjudaCampo chave="pm.propostas.titulo" /></span><input style={inp} value={fTitulo} onChange={(e) => setFTitulo(e.target.value)} placeholder="Ex.: Gestão de redes + tráfego" /></label>

            {/* tela 4 · req ff96f033 (quote-to-cash) · MODELOS DE ORÇAMENTO — aplicar um template salvo preenche itens +
                condição + observações; "Salvar como modelo" guarda o orçamento atual para reusar. RPCs #7313 (banco já em
                produção). Só na proposta NOVA (modelos não se aplicam a uma proposta em edição). */}
            {!editId && (
              <div style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', marginTop: 12, background: GOLD_FAINT }}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Modelos de orçamento<AjudaCampo chave="pm.propostas.modelos" /></span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <label style={{ ...lbl, marginTop: 0, flex: 1, minWidth: 180 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Usar modelo<AjudaCampo chave="pm.propostas.usar_modelo" /></span>
                    <select style={inp} value="" disabled={modelos.length === 0} onChange={(e) => { if (e.target.value) aplicarModelo(e.target.value) }}>
                      <option value="">{modelos.length ? 'Escolha um modelo salvo…' : 'Nenhum modelo salvo ainda'}</option>
                      {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}{Array.isArray(m.itens) ? ` · ${m.itens.length} ${m.itens.length === 1 ? 'item' : 'itens'}` : ''}</option>)}
                    </select>
                  </label>
                  <button type="button" onClick={() => { setSalvarModeloAberto((v) => !v); setNomeModelo(fTitulo.trim()) }} style={btnSec}>Salvar como modelo</button>
                </div>
                {salvarModeloAberto && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 8, flexWrap: 'wrap' }}>
                    <label style={{ ...lbl, marginTop: 0, flex: 1, minWidth: 180 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Nome do modelo<AjudaCampo chave="pm.propostas.modelo_nome" /></span>
                      <input style={inp} value={nomeModelo} onChange={(e) => setNomeModelo(e.target.value)} placeholder="Ex.: Pacote social completo" />
                    </label>
                    <button type="button" disabled={salvandoModelo} onClick={() => void salvarModelo()} style={btnGanhar}>{salvandoModelo ? 'Salvando…' : 'Salvar modelo'}</button>
                    <button type="button" onClick={() => { setSalvarModeloAberto(false); setNomeModelo('') }} style={btnGhost}>Cancelar</button>
                  </div>
                )}
                {modelos.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {modelos.map((m) => (
                      <span key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: ESPRESSO, background: 'var(--ps-superficie)', border: `1px solid ${BORDA}`, borderRadius: 999, padding: '2px 4px 2px 10px' }}>
                        {m.nome}
                        <button type="button" onClick={() => void excluirModelo(m.id)} title={`Excluir modelo ${m.nome}`} aria-label={`Excluir modelo ${m.nome}`} style={{ border: 'none', background: 'transparent', color: RED, padding: 2, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={13} strokeWidth={2} aria-hidden /></button>
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>Aplicar um modelo preenche os itens, a condição e as observações — você ainda edita tudo antes de criar a proposta.</div>
              </div>
            )}

            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, margin: '14px 0 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Itens do orçamento<AjudaCampo chave="pm.propostas.itens" /></span>
              <div style={{ display: 'flex', gap: 6 }}>
                {catalogo.length > 0 && <button onClick={() => { setCatSel(new Set()); setCatBusca(''); setCatOpen(true) }} style={btnGanhar}>+ Do catálogo</button>}
                <button onClick={addItem} style={btnSec}>+ Item avulso</button>
              </div>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {/* RD-95: o "?" de "Itens do orçamento" (pm.propostas.itens, acima) cobre os campos do item
                  (serviço do catálogo, tipo, descrição, unidade); o data-ajuda marca o grupo para a régua. */}
              {itens.map((it, i) => (
                <div key={i} data-ajuda="pm.propostas.itens" style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 10, background: GOLD_FAINT }}>
                  {/* PM-1 · origem do item: catálogo (verde) × avulso/digitado à mão (âmbar) */}
                  {(it.servico_id || it.descricao.trim() || it.tipo_servico.trim()) && (
                    <div style={{ marginBottom: 6 }}>
                      {!it.servico_id
                        ? <span title="Item digitado à mão — não veio do catálogo" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: AMBER, background: GOLD_CHIP, borderRadius: 999, padding: '1px 8px' }}>avulso</span>
                        : (it.preco_catalogo != null && Math.abs(num(it.valor_unitario) - num(it.preco_catalogo)) > 0.009)
                          ? <span title={`Preço de catálogo: ${brl(it.preco_catalogo)} — foi ajustado na negociação`} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: AMBER, background: GOLD_CHIP, borderRadius: 999, padding: '1px 8px' }}>preço ajustado</span>
                          : <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: GREEN, background: VERDE_SOFT, borderRadius: 999, padding: '1px 8px', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Check size={12} strokeWidth={2} aria-hidden />do catálogo</span>}
                    </div>
                  )}
                  {catalogo.length > 0 && (
                    <select
                      style={{ ...inp, marginBottom: 8 }}
                      value={it.servico_id ?? ''}
                      onChange={(e) => {
                        const s = catalogo.find((x) => x.id === e.target.value)
                        if (!s) { setItem(i, { servico_id: null, preco_catalogo: null }); return }
                        setItem(i, { servico_id: s.id, tipo_servico: s.nome, descricao: it.descricao || (s.area ?? ''), unidade: s.unidade ?? it.unidade, valor_unitario: s.valor_base ?? 0, entregaveis: s.entregaveis ?? [], preco_catalogo: s.valor_base ?? null, periodicidade: s.periodicidade, horas_estimadas: s.horas_estimadas })
                      }}
                    >
                      <option value="">Do catálogo… (ou digite abaixo)</option>
                      {catalogo.map((s) => <option key={s.id} value={s.id}>{s.nome}{s.valor_base != null ? ` — ${brl(s.valor_base)}${s.unidade ? '/' + s.unidade : ''}` : ''}</option>)}
                    </select>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <input style={inp} value={it.tipo_servico} onChange={(e) => setItem(i, { tipo_servico: e.target.value, servico_id: null })} placeholder="Tipo (ex.: Social)" />
                    <input style={inp} value={it.descricao} onChange={(e) => setItem(i, { descricao: e.target.value })} placeholder="Descrição" />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 0.7fr 1fr 1fr auto', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    <CampoDecimal style={inp} min={0} value={it.quantidade} onChange={(n) => setItem(i, { quantidade: n ?? 0 })} placeholder="Qtd" />
                    <input style={inp} value={it.unidade} onChange={(e) => setItem(i, { unidade: e.target.value })} placeholder="un" />
                    {/* #6874 — valor unitário do item com máscara R$ ao digitar (igual a Desconto/Fee desta tela); valor_total recalcula em setItem */}
                    <CampoMoeda style={inp} value={numeroParaMoeda(it.valor_unitario)} onChange={(v) => setItem(i, { valor_unitario: moedaParaNumero(v) ?? 0 })} placeholder="Valor unit." />
                    <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, textAlign: 'right', color: ESPRESSO }}>{brl(it.valor_total)}</div>
                    <button onClick={() => rmItem(i)} disabled={itens.length === 1} title="Remover" aria-label="Remover item" style={{ ...btnSec, borderColor: RED, color: RED, opacity: itens.length === 1 ? 0.4 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2} aria-hidden /></button>
                  </div>
                  {/* P&M tela 4 (go-live) · periodicidade e horas estimadas por item — base para margem/preço (P6/P7). Persistidos por fn_agency_proposta_itens_sync. */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                    <label style={lbl}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Periodicidade<AjudaCampo chave="pm.servico.periodicidade" /></span>
                      <select style={inp} value={it.periodicidade ?? ''} onChange={(e) => setItem(i, { periodicidade: e.target.value || null })}>
                        <option value="">Pontual / avulso</option>
                        <option value="mensal">Mensal</option>
                        <option value="trimestral">Trimestral</option>
                        <option value="semestral">Semestral</option>
                        <option value="anual">Anual</option>
                      </select>
                    </label>
                    <label style={lbl}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Horas estimadas<AjudaCampo chave="pm.servico.horas" /></span>
                      <CampoDecimal style={inp} min={0} value={it.horas_estimadas ?? undefined} onChange={(n) => setItem(i, { horas_estimadas: n ?? null })} placeholder="h" />
                      {it.servico_id && tempos.get(it.servico_id)
                        ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>Tempo padrão deste serviço: {rotuloTempoPadrao(tempos.get(it.servico_id))} <span style={{ opacity: 0.8 }}>· mediana das últimas 4 semanas</span></span>
                        : null}
                    </label>
                  </div>
                </div>
              ))}
            </div>

            {/* tela 4 · req ff96f033 (quote-to-cash) · MATRIZ DE ESTIMATIVA — horas estimadas × R$/hora por item.
                Só leitura, derivada dos itens acima; aparece quando pelo menos 1 item tem horas estimadas. */}
            {matriz.linhas.length > 0 && (
              <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', marginTop: 12 }}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Matriz de estimativa<AjudaCampo chave="pm.servico.horas" /></span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: '2px 12px', alignItems: 'center' }}>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Item</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textAlign: 'right' }}>Horas</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textAlign: 'right' }}>Valor</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textAlign: 'right' }}>R$/hora</div>
                  {matriz.linhas.map((l, i) => (
                    <Fragment key={i}>
                      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.nome}</div>
                      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{l.horas.toLocaleString('pt-BR')} h</div>
                      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{brl(l.valor)}</div>
                      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{l.rhora != null ? brl(l.rhora) : '—'}</div>
                    </Fragment>
                  ))}
                  <div style={{ gridColumn: '1 / -1', height: 1, background: BORDA, margin: '4px 0' }} />
                  <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESPRESSO }}>Total estimado</div>
                  <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESPRESSO, textAlign: 'right' }}>{matriz.totalHoras.toLocaleString('pt-BR')} h</div>
                  <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESPRESSO, textAlign: 'right' }}>{brl(matriz.totalValor)}</div>
                  <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: GREEN, textAlign: 'right' }}>{matriz.rhoraMedia != null ? brl(matriz.rhoraMedia) : '—'}</div>
                </div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>R$/hora = valor do item ÷ horas estimadas. Itens sem horas não entram na média.</div>
              </div>
            )}

            {/* tela 4 · req ff96f033 (quote-to-cash) · ORÇADO × REALIZADO — só leitura.
                Orçado = valor final e horas estimadas da proposta; Realizado = horas apontadas e custo real
                dos jobs ligados a esta proposta (agency_jobs.proposta_id → fn_pm_job_custos). */}
            {editId && realizado && (() => {
              const margem = valorFinal - realizado.custo
              const margemPct = valorFinal > 0 ? Math.round((margem / valorFinal) * 100) : null
              return (
                <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', marginTop: 12 }}>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Orçado × Realizado<AjudaCampo chave="pm.propostas.orcado_realizado" /></span>
                  </div>
                  {realizado.nJobs === 0 ? (
                    <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>
                      Orçado: <strong style={{ color: ESPRESSO }}>{brl(valorFinal)}</strong>
                      {matriz.totalHoras > 0 && <> · <strong style={{ color: ESPRESSO }}>{matriz.totalHoras.toLocaleString('pt-BR')} h</strong> estimadas</>}.
                      <div style={{ marginTop: 4 }}>Nenhum job ligado a esta proposta ainda — o realizado aparece quando um job herdar desta proposta.</div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '2px 12px', alignItems: 'center' }}>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }} />
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textAlign: 'right' }}>Orçado</div>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textAlign: 'right' }}>Realizado</div>

                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO }}>Valor / custo</div>
                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{brl(valorFinal)}</div>
                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{brl(realizado.custo)}</div>

                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO }}>Horas</div>
                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{matriz.totalHoras > 0 ? `${matriz.totalHoras.toLocaleString('pt-BR')} h` : '—'}</div>
                        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESPRESSO, textAlign: 'right' }}>{realizado.horas.toLocaleString('pt-BR')} h</div>

                        <div style={{ gridColumn: '1 / -1', height: 1, background: BORDA, margin: '4px 0' }} />
                        <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESPRESSO }}>Margem realizada</div>
                        <div style={{ gridColumn: '2 / -1', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: margem >= 0 ? GREEN : RED, textAlign: 'right' }}>
                          {brl(margem)}{margemPct != null && ` (${margemPct}%)`}
                        </div>
                      </div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>
                        Realizado de {realizado.nJobs.toLocaleString('pt-BR')} job(s) ligado(s). Margem = valor orçado − custo realizado.
                        {realizado.nSemCusto > 0 && ` ${realizado.nSemCusto} job(s) ainda sem custo lançado não entram no custo realizado.`}
                      </div>
                    </>
                  )}
                </div>
              )
            })()}

            {/* PM-1 PR-D · seletor múltiplo do catálogo (checkbox + busca + agrupado por modelo_preco) */}
            {catOpen && (() => {
              const jaIds = new Set(itens.map((it) => it.servico_id).filter(Boolean) as string[])
              const filtro = catBusca.trim().toLowerCase()
              const cat = catalogo.filter((s) => !filtro || s.nome.toLowerCase().includes(filtro))
              return (
                <div onClick={() => setCatOpen(false)} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 50%, transparent)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                  <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: 12, width: '100%', maxWidth: 520, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: 'var(--ps-sombra)' }}>
                    <div data-ajuda="pm.propostas.itens" style={{ padding: '14px 16px', borderBottom: `1px solid ${BORDA}` }}>
                      <div style={{ fontWeight: 700, color: ESPRESSO, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 4 }}>Adicionar do catálogo<AjudaCampo chave="pm.propostas.itens" /></div>
                      <input autoFocus value={catBusca} onChange={(e) => setCatBusca(e.target.value)} placeholder="Buscar serviço…" style={inp} />
                    </div>
                    <div style={{ overflowY: 'auto', padding: '8px 12px', flex: 1 }}>
                      {GRUPOS_CAT.map((g) => {
                        const its = cat.filter((s) => (s.modelo_preco || 'outros') === g.id)
                        if (!its.length) return null
                        return (
                          <div key={g.id} style={{ marginBottom: 8 }}>
                            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.5, margin: '6px 0 2px' }}>{g.label}</div>
                            {its.map((s) => {
                              const ja = jaIds.has(s.id); const sel = catSel.has(s.id)
                              return (
                                <label key={s.id} data-ajuda="pm.propostas.itens" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 4px', opacity: ja ? 0.55 : 1, cursor: ja ? 'default' : 'pointer' }}>
                                  <input type="checkbox" disabled={ja} checked={ja || sel} onChange={() => setCatSel((prev) => { const n = new Set(prev); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })} />
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESPRESSO }}>{s.nome}{ja && <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}> · já adicionado</span>}</div>
                                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{s.periodicidade ?? (s.modelo_preco === 'fee_mensal' ? 'mensal' : 'pontual')} · {s.valor_base != null ? brl(s.valor_base) : '—'}{s.unidade ? `/${s.unidade}` : ''}</div>
                                  </div>
                                </label>
                              )
                            })}
                          </div>
                        )
                      })}
                      {cat.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, padding: 12 }}>Nenhum serviço encontrado.</div>}
                    </div>
                    <div style={{ padding: '12px 16px', borderTop: `1px solid ${BORDA}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{catSel.size} selecionado{catSel.size === 1 ? '' : 's'}</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button onClick={() => { setCatOpen(false); setCatSel(new Set()) }} style={btnSec}>Cancelar</button>
                        <button disabled={catSel.size === 0} onClick={confirmarCatalogo} style={{ ...btnGanhar, opacity: catSel.size === 0 ? 0.5 : 1 }}>Adicionar ({catSel.size})</button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Desconto (R$)<AjudaCampo chave="pm.propostas.desconto" /></span><CampoMoeda value={fDesconto} onChange={setFDesconto} placeholder="R$ 0,00" style={inp} /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Condição<AjudaCampo chave="pm.propostas.condicao" /></span>
                <select style={inp} value={fCondicao} onChange={(e) => setFCondicao(e.target.value)}>
                  <option>Mensal</option><option>Projeto (à vista)</option><option>Projeto (parcelado)</option>
                </select>
              </label>
            </div>

            <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px', marginTop: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <Row l="Subtotal (itens)" v={brl(somaItens)} />
              <Row l="Desconto" v={`− ${brl(descNum)}`} />
              <div style={{ height: 1, background: BORDA, margin: '2px 0' }} />
              <Row l="Valor final" v={brl(valorFinal)} big />
            </div>

            <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Observações<AjudaCampo chave="pm.propostas.observacoes" /></span><textarea style={{ ...inp, minHeight: 60, resize: 'vertical' }} value={fObs} onChange={(e) => setFObs(e.target.value)} /></label>

            {/* ANEXO-1/2 · anexos com descrição. Proposta nova (editId null) → modo staging (anexa antes de salvar). */}
            {empresa && <AnexosCard ref={anexosRef} companyId={empresa} vinculoTipo="proposta" vinculoId={editId} />}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button onClick={() => { if (!editId) void anexosRef.current?.limpar(); setNovo(false); setEditId(null) }} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={editId ? salvarEdicao : criar} style={btnPri}>{busy ? 'Salvando…' : (editId ? 'SALVAR' : 'CRIAR')}</button>
            </div>
          </div>
        </div>
      )}

      {apr && (
        <div style={overlay} onClick={() => setApr(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 4px' }}>Aprovar proposta</h2>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 12px' }}>{apr.titulo} · {nomeCliente(apr.cliente_id)}</p>
            <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-xs)', color: ESPRESSO, marginBottom: 10 }}>
              Ao aprovar: nasce um <strong>contrato recorrente na GE</strong> (o faturamento passa a ser automático) e a <strong>comissão do comercial</strong>.
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, margin: '4px 0' }}>Contrato (fee recorrente)</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Fee mensal (R$)<AjudaCampo chave="pm.propostas.fee" /></span><CampoMoeda value={aprForm.fee} onChange={(v) => setAprForm({ ...aprForm, fee: v })} placeholder="R$ 0,00 = sem contrato" style={inp} /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Dia venc.<AjudaCampo chave="pm.propostas.dia_venc" /></span><input style={inp} type="number" min={1} max={28} value={aprForm.dia} onChange={(e) => setAprForm({ ...aprForm, dia: e.target.value })} /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Periodicidade<AjudaCampo chave="pm.propostas.periodicidade" /></span>
                <select style={inp} value={aprForm.periodicidade} onChange={(e) => setAprForm({ ...aprForm, periodicidade: e.target.value })}>
                  <option value="mensal">Mensal</option><option value="trimestral">Trimestral</option><option value="anual">Anual</option>
                </select>
              </label>
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>Fee 0 → aprova sem contrato recorrente (ex.: projeto avulso). A comissão ainda é gerada.</div>

            {/* SPEC 4.1 · Dados para o financeiro — contato + nº de parcelas viajam para o pedido de contrato.
                SPEC Master §3 (Júlia) · obrigatórios do comercial VISÍVEIS quando há fee (paridade com a GE). */}
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, margin: '12px 0 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
              Dados para o financeiro
              {(moedaParaNumero(aprForm.fee) ?? 0) > 0 && <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESPRESSO, background: DEST_SOFT, border: `1px solid ${DOURADO}`, borderRadius: 999, padding: '1px 8px', textTransform: 'none', letterSpacing: 0 }}>obrigatórios quando há fee</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Nº de parcelas<AjudaCampo chave="pm.propostas.numero_parcelas" /></span><input style={inp} type="number" min={1} value={aprForm.nParcelas} onChange={(e) => setAprForm({ ...aprForm, nParcelas: e.target.value })} placeholder="Ex.: 12" /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Fim da vigência<AjudaCampo chave="pm.propostas.data_fim" /></span><input style={inp} type="date" value={aprForm.dataFim} onChange={(e) => setAprForm({ ...aprForm, dataFim: e.target.value })} /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>1º vencimento<AjudaCampo chave="pm.propostas.primeiro_vencimento" /></span><input style={inp} type="date" value={aprForm.primeiroVenc} onChange={(e) => setAprForm({ ...aprForm, primeiroVenc: e.target.value })} /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>E-mail do cliente<AjudaCampo chave="pm.propostas.cliente_email" /></span><input style={inp} type="email" value={aprForm.clienteEmail} onChange={(e) => setAprForm({ ...aprForm, clienteEmail: e.target.value })} placeholder="do cadastro" /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Telefone do cliente<AjudaCampo chave="pm.propostas.cliente_telefone" /></span><input style={inp} value={aprForm.clienteTelefone} onChange={(e) => setAprForm({ ...aprForm, clienteTelefone: e.target.value })} placeholder="do cadastro" /></label>
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>Sem o contato, a Julia não consegue enviar o boleto/cobrança. Sem o nº de parcelas, ela não sabe em quantas vezes faturar. Vêm do cadastro do cliente — ajuste se mudaram.</div>
            {(moedaParaNumero(aprForm.fee) ?? 0) > 0 && !aprForm.clienteCnpj.trim() && (
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: RED, marginTop: 6, fontWeight: 600 }}>O cliente está sem CNPJ/CPF no cadastro — obrigatório para gerar o contrato. Complete o cadastro do cliente antes de aprovar.</div>
            )}

            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, margin: '12px 0 4px' }}>Comissão do comercial</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Percentual (%)<AjudaCampo chave="pm.propostas.comissao_pct" /></span><input style={inp} type="text" inputMode="decimal" value={aprForm.comPct} onChange={(e) => setAprForm({ ...aprForm, comPct: e.target.value })} placeholder="0" /></label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Base<AjudaCampo chave="pm.propostas.comissao_base" /></span>
                <select style={inp} value={aprForm.comBase} onChange={(e) => setAprForm({ ...aprForm, comBase: e.target.value })}>
                  <option value="fee">Fee mensal</option><option value="contrato">Valor da proposta</option>
                </select>
              </label>
              <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Tipo<AjudaCampo chave="pm.propostas.comissao_tipo" /></span>
                <select style={inp} value={aprForm.comTipo} onChange={(e) => setAprForm({ ...aprForm, comTipo: e.target.value })}>
                  <option value="unica">Única</option><option value="recorrente">Recorrente</option>
                </select>
              </label>
            </div>

            {/* tela 101 · req c984224f — antes de aprovar, a tela diz o que acontece na GE (título? quando? quanto?).
                Lido das regras que JÁ existem (fn_agency_proposta_aprovar): nasce um pedido de contrato de
                receita (status "solicitado"); o financeiro da GE confirma e gera os títulos a receber.
                Sem fee → nenhum lançamento recorrente. Nenhuma regra nova, nenhum movimento de dinheiro aqui. */}
            {(() => {
              const feeNum = moedaParaNumero(aprForm.fee) ?? 0
              const valorProposta = num(apr.valor_final ?? apr.valor_total)
              const pctNum = Number(String(aprForm.comPct).replace(',', '.')) || 0
              const baseComissao = aprForm.comBase === 'fee' ? feeNum : valorProposta
              const comissaoPrev = Math.round(baseComissao * pctNum) / 100
              const periodicidadeLabel: Record<string, string> = { mensal: 'mensal', trimestral: 'trimestral', anual: 'anual' }
              const fmtData = (s: string) => { const [y, m, d] = (s || '').split('-'); return d && m && y ? `${d}/${m}/${y}` : '' }
              const linha = (k: string, v: string) => (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '2px 0' }}>
                  <span style={{ color: TEXTM }}>{k}</span>
                  <span style={{ fontWeight: 600, color: ESPRESSO, textAlign: 'right' }}>{v}</span>
                </div>
              )
              const venc1 = fmtData(aprForm.primeiroVenc)
              return (
                <div style={{ background: GOLD_PANEL, border: `1px solid ${BORDA}`, borderRadius: 8, padding: '10px 12px', marginTop: 14, fontSize: 'var(--ps-fs-xs)', color: ESPRESSO }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700, color: DOURADO, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                    O que acontece ao aprovar<AjudaCampo chave="pm.propostas.previa_ge" />
                  </div>
                  {feeNum > 0 ? (
                    <>
                      <div style={{ marginBottom: 6 }}>
                        Nasce na GE um <strong>pedido de contrato de receita</strong> (a receber). O financeiro confirma e gera os títulos a receber.
                      </div>
                      {linha('Título', `A receber · fee ${brl(feeNum)} (${periodicidadeLabel[aprForm.periodicidade] ?? aprForm.periodicidade})`)}
                      {linha('Vencimento', `todo dia ${aprForm.dia || '—'}${venc1 ? ` · 1º em ${venc1}` : ' · defina o 1º vencimento'}`)}
                      {linha('Parcelas', aprForm.nParcelas ? `${aprForm.nParcelas}x` : '—')}
                      {linha('Vigência até', fmtData(aprForm.dataFim) || '—')}
                      {linha('Comissão prevista', comissaoPrev > 0 ? `${brl(comissaoPrev)} (${pctNum}% sobre ${aprForm.comBase === 'fee' ? 'o fee' : 'o valor da proposta'})` : 'nenhuma')}
                      <div style={{ color: TEXTM, marginTop: 6 }}>A conta e o boleto são definidos pela GE no cadastro do contrato.</div>
                    </>
                  ) : (
                    <>
                      <div><strong>Nenhum título a receber será gerado na GE</strong> (fee R$ 0 = sem contrato recorrente).</div>
                      <div style={{ color: TEXTM, marginTop: 6 }}>
                        {comissaoPrev > 0
                          ? `Só a comissão prevista de ${brl(comissaoPrev)} é registrada.`
                          : 'Nenhum lançamento será gerado.'}
                      </div>
                    </>
                  )}
                </div>
              )
            })()}

            {(() => {
              const faltando = aprovarObrigatoriosFaltando(aprForm)
              return (
                <>
                  {faltando.length > 0 && (
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: RED, background: ERRO_SOFT, border: `1px solid ${ERRO_BD}`, borderRadius: 8, padding: '8px 10px', marginTop: 12 }}>
                      Para aprovar e gerar o contrato, falta: <strong>{faltando.join(' · ')}</strong>. Sem isso o financeiro não consegue faturar/emitir NF.
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                    <button onClick={() => setApr(null)} style={btnGhost}>Cancelar</button>
                    <button disabled={busy || faltando.length > 0} onClick={confirmarAprovar} style={{ ...btnPri, ...(faltando.length > 0 ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}>{busy ? 'Aprovando…' : 'Aprovar e gerar contrato'}</button>
                  </div>
                </>
              )
            })()}
          </div>
        </div>
      )}


      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir a proposta "${excluirAlvo?.titulo ?? ''}"?`}
        subtitle="Ela sai da lista. Exclusão reversível — nada é apagado de vez."
        footer={<>
          <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
          <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnPri, background: RED }} data-testid="proposta-excluir-confirmar">Excluir proposta</button>
        </>}
      >
        <label style={lbl}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Motivo da exclusão (opcional)<AjudaCampo chave="pm.propostas.excluir" /></span>
          <textarea value={motivoExcl} onChange={(e) => setMotivoExcl(e.target.value)} rows={3} autoFocus
            placeholder="Ex.: cliente desistiu, proposta duplicada…"
            style={{ ...inp, resize: 'vertical', minHeight: 72 }} data-testid="proposta-excluir-motivo" />
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 4 }}>Fica no histórico de auditoria (quem, quando e por quê).</span>
        </label>
      </Modal>
      {toast && <div style={toastStyle}>{toast}</div>}
    </>
  )
}

function Row({ l, v, big }: { l: string; v: string; big?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: big ? 'var(--ps-fs-base)' : 'var(--ps-fs-xs)', color: big ? ESPRESSO : TEXTM, fontWeight: big ? 700 : 400 }}>
      <span>{l}</span><span>{v}</span>
    </div>
  )
}

const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', minHeight: 40, background: 'var(--ps-superficie)', color: ESPRESSO, width: '100%' }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }
const btnPri: CSSProperties = { border: 'none', background: DOURADO, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 10, padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnGhost: CSSProperties = { border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', borderRadius: 10, padding: '10px 16px', cursor: 'pointer', minHeight: 42 }
const btnSec: CSSProperties = { border: `1px solid ${BORDA}`, color: ESPRESSO, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', minHeight: 40 }
const btnGanhar: CSSProperties = { border: `1px solid ${GREEN}`, color: GREEN, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', fontWeight: 600, minHeight: 40 }
const btnPerder: CSSProperties = { border: `1px solid ${RED}`, color: RED, background: 'var(--ps-superficie)', borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', minHeight: 40 }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, zIndex: 50, overflow: 'auto' }
const modal: CSSProperties = { background: 'var(--ps-superficie)', borderRadius: 16, padding: 20, width: '100%', maxWidth: 480, marginTop: 40 }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESPRESSO, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 60 }
