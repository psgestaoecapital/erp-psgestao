'use client'

// #59 PDOIS parte 2 · "Solicitar elaboração de contrato" (comercial). Dois modos:
//  - "A partir de uma proposta": fn_contrato_solicitar copia cliente/título/valor/escopo da proposta
//    (e a condição de pagamento dela); o que for preenchido aqui prevalece;
//  - "Com dados novos": cliente (cadastro rápido) + título + código + valor.
// CEO (reunião Pdois 14/10) · "Comunicação P&M ↔ Financeiro nos contratos": ao abrir a partir de uma proposta, o modal
//  PREENCHE automaticamente os campos com os dados reais (editáveis) — cliente, CPF/CNPJ, contato, objeto, serviços
//  (itens com qtd e valor), valor por parcela, condição e periodicidade — marcando "veio da proposta"/"do cadastro",
//  para o usuário ver o que será enviado. Proposta sem cliente: avisa e exige escolher/cadastrar. Só deixa solicitar de
//  proposta APROVADA. Obrigatórios para o financeiro: cliente, CPF/CNPJ, objeto, valor, periodicidade. "?" em todo campo (RD-95).
// Cria o contrato em status 'solicitado' e dispara o aviso ao responsável (fn_contrato_solicitar). Depois de criado,
// o comercial pode anexar modelos/prints de referência (tipo 'outro' — não conta como contrato assinado).

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import ClientePickerInline from './ClientePickerInline'
import ContratoArquivos from './ContratoArquivos'
import { FORMAS_PAGAMENTO, PERIODICIDADES_CONTRATO, TIPOS_REAJUSTE_CONTRATO, gradeContrato } from './contratoOpcoes'
import { cpfValido, soDigitosCpf, mascaraCpf } from '@/lib/documentos/cpf'
import { cnpjValido, mascaraCnpj } from '@/lib/documentos/cnpj'

// CPF (11 díg) ou CNPJ (14 díg) válido — bloqueia texto livre tipo "conforme cadastro" (CEO P2 12/11).
function docValido(v: string): boolean {
  const d = soDigitosCpf(v)
  return d.length === 14 ? cnpjValido(v) : cpfValido(v)
}
// aplica a máscara certa conforme a quantidade de dígitos já digitada (<=11 trata como CPF)
function mascaraDoc(v: string): string {
  return soDigitosCpf(v).length > 11 ? mascaraCnpj(v) : mascaraCpf(v)
}

const ROTA = '/dashboard/pm/propostas'
// RD-106: tokens do design system (--ps-*); fallback = cor anterior, aparência idêntica sem o banco (ui_padrao_tela).
// vermelho/verde = semáforo fixo do kit; amber (aviso) usa color-mix dark para manter contraste de TEXTO.
const C = {
  espresso: 'var(--ps-estrutura, #3D2314)',
  espressoM: 'var(--ps-texto-suave, #6B5D4F)',
  cream: 'var(--ps-fundo, #FAF7F2)',
  border: 'var(--ps-borda, #E0D8CC)',
  gold: 'var(--ps-destaque, #C8941A)',
  white: 'var(--ps-superficie, #FFFFFF)',
  red: 'var(--ps-vermelho, #A32D2D)',
  redBg: 'color-mix(in srgb, var(--ps-vermelho, #A32D2D) 10%, var(--ps-superficie, #FFFFFF))',
  green: 'var(--ps-verde, #1E7A46)',
  greenBg: 'color-mix(in srgb, var(--ps-verde, #1E7A46) 10%, var(--ps-superficie, #FFFFFF))',
  amber: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 55%, var(--ps-estrutura, #3D2314))',
  amberBg: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 12%, var(--ps-superficie, #FFFFFF))',
}
const inp: React.CSSProperties = { width: '100%', minHeight: 38, padding: '8px 10px', fontSize: 13, border: `1px solid ${C.border}`, borderRadius: 6, background: C.white, color: C.espresso, outline: 'none', boxSizing: 'border-box' }

export interface SolicitarResultado { contrato_id: string; numero: string; responsavel_id: string | null; aviso: string | null }

// #6703 (Edney/Pdois) critério 4: ao escolher o cliente, avisar QUAIS dados faltam no cadastro — sem gerar o contrato
// com campo em branco. Não bloqueia (o CPF/CNPJ continua barrando no envio); só lista o que completar no cadastro.
function faltantesCadastro(info: ClienteInfo | null): string[] {
  if (!info) return []
  const falta: string[] = []
  if (!info.doc?.trim()) falta.push('CPF/CNPJ')
  if (!info.endereco?.trim()) falta.push('endereço')
  if (!info.email?.trim()) falta.push('e-mail')
  if (!info.telefone?.trim()) falta.push('telefone')
  return falta
}

interface Props {
  companyId: string
  propostaId?: string | null
  propostaLabel?: string | null      // rótulo p/ mostrar de qual proposta veio
  propostaStatus?: string | null     // status da proposta (gate: só 'aprovada' pode solicitar)
  clienteId?: string | null          // prefill (aberto do cliente/lead)
  onClose: () => void
  onSolicitado?: (r: SolicitarResultado) => void
}

interface ClienteInfo { id: string | null; nome: string; doc: string; email: string; telefone: string; endereco: string }

// "1.500,50" e "1500.50" → 1500.5
const num = (s: string) => {
  const t = s.trim()
  if (!t) return null
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : null
}
const brl = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// prazo sugerido: 5 dias úteis a partir de hoje (pula sáb/dom)
function prazoSugerido(): string {
  const d = new Date(); let u = 0
  while (u < 5) { d.setDate(d.getDate() + 1); const dia = d.getDay(); if (dia !== 0 && dia !== 6) u++ }
  return d.toISOString().slice(0, 10)
}

export default function SolicitarContratoModal({ companyId, propostaId, propostaLabel, propostaStatus, clienteId, onClose, onSolicitado }: Props) {
  const [modo, setModo] = useState<'proposta' | 'manual'>(propostaId ? 'proposta' : 'manual')
  const [cli, setCli] = useState(clienteId ?? '')
  const [titulo, setTitulo] = useState('')
  const [valorMensal, setValorMensal] = useState('')
  // #59 · identificação e objeto
  const [doc, setDoc] = useState('')
  const [responsavel, setResponsavel] = useState('')
  const [objeto, setObjeto] = useState('')
  const [escopo, setEscopo] = useState('')
  // #59 · pagamento
  const [forma, setForma] = useState('boleto')
  const [condicao, setCondicao] = useState('')
  const [nParcelas, setNParcelas] = useState('')
  const [periodicidade, setPeriodicidade] = useState('mensal')
  const [diaVenc, setDiaVenc] = useState('')
  const [primeiroVenc, setPrimeiroVenc] = useState('')
  // #59 · vigência e condições
  const [inicio, setInicio] = useState('')
  const [fim, setFim] = useState('')
  const [reajuste, setReajuste] = useState('nenhum')
  const [reajustePct, setReajustePct] = useState('')
  const [especificas, setEspecificas] = useState('')
  const [prazo, setPrazo] = useState('')
  const [obs, setObs] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [criado, setCriado] = useState<SolicitarResultado | null>(null)
  // CEO 14/10 · dados reais da proposta/cadastro (preenchidos ao abrir)
  const [status, setStatus] = useState<string | null>(propostaStatus ?? null)
  const [cliInfo, setCliInfo] = useState<ClienteInfo | null>(null)
  const [semCliente, setSemCliente] = useState(false)
  const [prefilled, setPrefilled] = useState(false)

  // Preenche a partir da proposta + cadastro do cliente (fonte da verdade do que será enviado).
  useEffect(() => {
    if (!propostaId) { setPrefilled(true); return }
    let vivo = true
    void (async () => {
      const { data: p } = await supabase.from('agency_propostas')
        .select('titulo, descricao, condicao_pagamento, valor_final, valor_total, erp_cliente_id, cliente_id, status, numero')
        .eq('id', propostaId).maybeSingle()
      if (!vivo || !p) { setPrefilled(true); return }
      const prop = p as { titulo?: string | null; descricao?: string | null; condicao_pagamento?: string | null; valor_final?: number | null; valor_total?: number | null; erp_cliente_id?: string | null; cliente_id?: string | null; status?: string | null; numero?: string | null }
      setStatus(prop.status ?? propostaStatus ?? null)

      // itens da proposta → escopo (• desc (qtd x R$ unit)) + valor somado
      const { data: itensRaw } = await supabase.from('agency_proposta_itens')
        .select('descricao, quantidade, valor_unitario, valor_total, ordem, excluido_em')
        .eq('proposta_id', propostaId).order('ordem')
      const itens = ((itensRaw ?? []) as Array<{ descricao: string | null; quantidade: number | null; valor_unitario: number | null; valor_total: number | null; excluido_em: string | null }>).filter((i) => !i.excluido_em)
      const escopoTxt = itens.map((i) => `• ${i.descricao ?? 'item'} (${i.quantidade ?? 1} x R$ ${brl(Number(i.valor_unitario) || 0)})`).join('\n')
      const somaItens = itens.reduce((s, i) => s + (Number(i.valor_total) || 0), 0)
      const valorBase = somaItens > 0 ? somaItens : (Number(prop.valor_final) || Number(prop.valor_total) || 0)

      // cliente: erp_clientes (erp_cliente_id) → agency_clientes (cliente_id) → sem cliente
      let info: ClienteInfo | null = null
      if (prop.erp_cliente_id) {
        const { data: ec } = await supabase.from('erp_clientes')
          .select('razao_social, nome_fantasia, cnpj_cpf, email, telefone, celular, logradouro, numero, bairro, cidade, uf, endereco, contato_operacional')
          .eq('id', prop.erp_cliente_id).maybeSingle()
        if (ec) {
          const e = ec as Record<string, string | null>
          const end = e.endereco || [e.logradouro, e.numero, e.bairro, e.cidade && e.uf ? `${e.cidade}/${e.uf}` : (e.cidade || e.uf)].filter(Boolean).join(', ')
          info = { id: prop.erp_cliente_id, nome: e.nome_fantasia || e.razao_social || '', doc: e.cnpj_cpf || '', email: e.email || '', telefone: e.telefone || e.celular || '', endereco: end }
        }
      } else if (prop.cliente_id) {
        const { data: ac } = await supabase.from('agency_clientes')
          .select('nome_fantasia, nome, cnpj_cpf, email, telefone').eq('id', prop.cliente_id).maybeSingle()
        if (ac) {
          const a = ac as Record<string, string | null>
          info = { id: null, nome: a.nome_fantasia || a.nome || '', doc: a.cnpj_cpf || '', email: a.email || '', telefone: a.telefone || '', endereco: '' }
        }
      }
      if (!vivo) return
      setCliInfo(info)
      setSemCliente(!info || !info.nome)
      // prefill (só se o campo ainda está vazio, para não apagar edição do usuário)
      setTitulo((v) => v || (prop.titulo ?? ''))
      setObjeto((v) => v || (prop.descricao ?? ''))
      setEscopo((v) => v || escopoTxt)
      setValorMensal((v) => v || (valorBase ? brl(valorBase) : ''))
      setCondicao((v) => v || (prop.condicao_pagamento ?? ''))
      setDoc((v) => v || (info?.doc ?? ''))
      setResponsavel((v) => v) // contato do cadastro não existe em agency_clientes; vem do erp quando houver
      if (info && 'id' in info) { /* contato vem abaixo */ }
      setPrazo((v) => v || prazoSugerido())
      setPrefilled(true)
    })()
    return () => { vivo = false }
  }, [propostaId, propostaStatus])

  // contato operacional do cadastro ERP → responsável (quando houver)
  useEffect(() => {
    if (!propostaId || !cliInfo?.id) return
    let vivo = true
    void supabase.from('erp_clientes').select('contato_operacional').eq('id', cliInfo.id).maybeSingle()
      .then(({ data }) => { const c = (data as { contato_operacional?: string | null } | null)?.contato_operacional; if (vivo && c) setResponsavel((v) => v || c) })
    return () => { vivo = false }
  }, [propostaId, cliInfo?.id])

  const aprovada = modo !== 'proposta' || status === 'aprovada'
  const chip = (txt: string, cor: string, bg: string) => <span style={{ fontSize: 10, fontWeight: 700, color: cor, background: bg, padding: '1px 6px', borderRadius: 999, marginLeft: 6 }}>{txt}</span>
  const daProposta = modo === 'proposta' ? chip('da proposta', C.amber, C.amberBg) : null
  const doCadastro = modo === 'proposta' && cliInfo ? chip('do cadastro', C.green, C.greenBg) : null

  // escolher cliente: puxa nome/doc/contato/endereço do cadastro (não só o nome — #6703 Edney/Pdois).
  // `sobrescrever`: na escolha manual ("Com dados novos"), os dados do cliente escolhido são a verdade e preenchem
  // os campos; na proposta, mantém o fill-só-se-vazio para não apagar o que veio da proposta.
  async function escolherCliente(id: string, sobrescrever = false) {
    const { data } = await supabase.from('erp_clientes').select('razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj, email, telefone, celular, logradouro, numero, bairro, cidade, uf, endereco, contato_operacional').eq('id', id).maybeSingle()
    const e = (data ?? {}) as Record<string, string | null>
    const end = e.endereco || [e.logradouro, e.numero, e.bairro, e.cidade && e.uf ? `${e.cidade}/${e.uf}` : (e.cidade || e.uf)].filter(Boolean).join(', ')
    const docCad = e.cnpj_cpf || e.cpf_cnpj || ''
    const contato = e.contato_operacional || ''
    setCliInfo({ id, nome: e.nome_fantasia || e.razao_social || '', doc: docCad, email: e.email || '', telefone: e.telefone || e.celular || '', endereco: end })
    setSemCliente(false)
    setDoc((v) => sobrescrever ? (docCad || v) : (v || docCad))
    if (contato) setResponsavel((v) => sobrescrever ? contato : (v || contato))
  }

  async function solicitar() {
    setErro(null)
    if (modo === 'proposta' && !aprovada) { setErro('Só dá para solicitar o contrato de uma proposta APROVADA. Aprove a proposta primeiro.'); return }
    if (modo === 'proposta' && !propostaId) { setErro('Proposta não informada.'); return }
    // Obrigatórios para enviar ao financeiro (CEO 14/10): cliente, CPF/CNPJ, objeto, valor, periodicidade.
    const temCliente = modo === 'proposta' ? !!(cliInfo && cliInfo.nome) : !!cli
    // #9446 (Pdois): aberto do lead é SEMPRE modo manual (sem proposta). A mensagem antiga citava "Esta proposta",
    // que não existe aqui — confunde quem pede o contrato de um lead sem cliente. Mensagem por modo.
    if (!temCliente) { setErro(modo === 'proposta' ? 'Esta proposta não tem cliente — escolha ou cadastre um cliente antes de pedir o contrato.' : 'Escolha ou cadastre o cliente antes de pedir o contrato.'); return }
    if (!doc.trim()) { setErro('Informe o CPF/CNPJ do cliente.'); return }
    if (!docValido(doc)) { setErro('CPF/CNPJ do cliente inválido — informe os números do documento (do cadastro do cliente), não um texto.'); return }
    if (!objeto.trim()) { setErro('Informe o objeto do contrato (o que está sendo contratado).'); return }
    if (num(valorMensal) == null || (num(valorMensal) ?? 0) <= 0) { setErro('Informe o valor (por parcela).'); return }
    if (!periodicidade) { setErro('Escolha a periodicidade.'); return }
    const dia = diaVenc ? Number(diaVenc) : null
    if (dia != null && (!Number.isInteger(dia) || dia < 1 || dia > 28)) { setErro('Dia de vencimento: de 1 a 28.'); return }
    if (inicio && fim && fim < inicio) { setErro('O fim da vigência não pode ser antes do início.'); return }
    // Novos obrigatórios (CEO 11/11, item 4A): título, vigência De/Até, nº parcelas, dia venc e 1º venc.
    // Vêm pré-preenchidos da proposta aprovada; aqui a tela exige que cheguem (a régua do backend é igual, fail-closed).
    if (!titulo.trim()) { setErro('Informe o título do contrato.'); return }
    if (!inicio) { setErro('Informe o início da vigência (De).'); return }
    if (!fim) { setErro('Informe o fim da vigência (Até).'); return }
    if (!nParcelas || !Number.isInteger(Number(nParcelas)) || Number(nParcelas) < 1) { setErro('Informe o nº de parcelas (1 ou mais).'); return }
    if (dia == null) { setErro('Informe o dia do vencimento (de 1 a 28).'); return }
    if (!primeiroVenc) { setErro('Informe o 1º vencimento.'); return }
    const dados: Record<string, unknown> = {
      cliente_cnpj: doc.trim() || null,
      responsavel: responsavel.trim() || null,
      objeto: objeto.trim() || null,
      escopo: escopo.trim() || null,
      forma_pagamento: forma || null,
      condicao_pagamento: condicao.trim() || null,
      numero_parcelas: periodicidade === 'unica' ? 1 : (nParcelas ? Number(nParcelas) : null),
      periodicidade: periodicidade || null,
      dia_vencimento: dia,
      data_primeiro_vencimento: primeiroVenc || null,
      data_inicio: inicio || null,
      // 'Única' (evento/avulso): vigência de 1 dia — Até = De quando não informado
      data_fim: (periodicidade === 'unica' && !fim) ? (inicio || null) : (fim || null),
      tipo_reajuste: reajuste || null,
      reajuste_percentual: reajuste !== 'nenhum' ? num(reajustePct) : null,
      condicoes_especificas: especificas.trim() || null,
      titulo: titulo.trim() || null,
      valor_mensal: num(valorMensal),
      // SPEC 4.2: o contato do cadastro (email/telefone) viaja para o contrato — assim a Julia recebe
      // completo. Na ausência aqui, o backend ainda puxa do cadastro do cliente (fn_contrato_solicitar).
      cliente_email: cliInfo?.email?.trim() || null,
      cliente_telefone: cliInfo?.telefone?.trim() || null,
    }
    if (modo === 'proposta' && cliInfo?.nome) dados.cliente_nome = cliInfo.nome   // identidade do cliente escolhido/vinculado
    if (modo === 'manual') {
      dados.cliente_id = cli || null
    }
    setSalvando(true)
    try {
      const { data, error } = await supabase.rpc('fn_contrato_solicitar', {
        p_company_id: companyId,
        p_proposta_id: modo === 'proposta' ? propostaId : null,
        p_prazo_desejado: prazo || null,
        p_observacoes: obs.trim() || null,
        p_dados: dados,
      })
      setSalvando(false)
      if (error) { setErro(error.message); return }
      const r = data as { ok?: boolean; erro?: string; contrato_id?: string; numero?: string; responsavel_id?: string | null; aviso?: string | null }
      if (!r?.ok) { setErro(traduz(r?.erro)); return }
      setCriado({ contrato_id: r.contrato_id!, numero: r.numero ?? '', responsavel_id: r.responsavel_id ?? null, aviso: r.aviso ?? null })
    } catch (e) {
      setSalvando(false); setErro(e instanceof Error ? e.message : String(e))
    }
  }

  const concluir = () => { if (criado) onSolicitado?.(criado); else onClose() }

  // Avisos de coerência (não bloqueiam) — pegam os erros vistos no teste real do CEO (CTR-2026-0012):
  // mensal com 1 parcela só, 1º vencimento no passado, dia do vencimento ≠ dia do 1º vencimento.
  const coerenciaAvisos = (): string[] => {
    const av: string[] = []
    const np = nParcelas ? Number(nParcelas) : null
    if (np === 1 && periodicidade === 'mensal') av.push('Periodicidade "Todo mês" com apenas 1 parcela — para evento único/avulso, confira a periodicidade e o nº de parcelas.')
    if (primeiroVenc && primeiroVenc < new Date().toISOString().slice(0, 10)) av.push('O 1º vencimento já passou (está em data no passado).')
    if (diaVenc && primeiroVenc) {
      const diaPv = Number(primeiroVenc.slice(8, 10))
      if (Number(diaVenc) !== diaPv) av.push(`O dia do vencimento (${diaVenc}) é diferente do dia do 1º vencimento (${diaPv}).`)
    }
    return av
  }
  const avisos = coerenciaAvisos()

  return (
    <div onClick={criado ? concluir : onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Solicitar elaboração de contrato" style={{ background: C.cream, borderRadius: 12, maxWidth: 680, width: '100%', maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ background: C.espresso, color: C.cream, padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTopLeftRadius: 12, borderTopRightRadius: 12, position: 'sticky', top: 0, zIndex: 5 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Solicitar elaboração de contrato</h2>
          <button type="button" onClick={criado ? concluir : onClose} aria-label="Fechar" style={{ background: 'transparent', color: C.cream, border: 'none', fontSize: 22, cursor: 'pointer', width: 28, height: 28, lineHeight: 1 }}>×</button>
        </div>

        <div style={{ padding: 20 }}>
          {erro && <div style={{ background: C.redBg, color: C.red, padding: '10px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13 }}>{erro}</div>}
          {toast && <div style={{ background: C.greenBg, color: C.green, padding: '10px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13 }}>{toast}</div>}

          {criado ? (
            <div data-testid="solicitacao-criada">
              <div style={{ background: C.greenBg, color: C.green, padding: '12px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13, lineHeight: 1.5 }}>
                Solicitação enviada{criado.numero ? <> — contrato nº <strong>{criado.numero}</strong></> : null}.
                {criado.aviso ? <> {criado.aviso}.</> : null}
              </div>
              <p style={{ fontSize: 13, color: C.espresso, margin: '0 0 8px' }}>
                Tem um modelo de contrato, print ou documento do cliente? Anexe aqui para quem vai elaborar (opcional).
              </p>
              <ContratoArquivos companyId={companyId} contratoId={criado.contrato_id} tipo="outro" titulo="Modelos e documentos de referência" />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
                <button type="button" onClick={concluir} style={{ background: C.gold, color: C.white, border: 'none', padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>Concluir</button>
              </div>
            </div>
          ) : (
            <>
              {/* seletor de modo */}
              <div style={{ display: 'flex', gap: 6, marginBottom: 16, background: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 9%, var(--ps-superficie, #FFFFFF))', borderRadius: 8, padding: 4 }}>
                <button type="button" onClick={() => setModo('proposta')} disabled={!propostaId}
                  style={tab(modo === 'proposta', !propostaId)}>A partir de uma proposta</button>
                <button type="button" onClick={() => setModo('manual')} style={tab(modo === 'manual', false)}>Com dados novos</button>
              </div>

              {/* gate: proposta não aprovada */}
              {modo === 'proposta' && prefilled && !aprovada && (
                <div style={{ background: C.amberBg, color: C.amber, padding: '10px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13, lineHeight: 1.5 }}>
                  Esta proposta está em <strong>{rotuloStatus(status)}</strong>. Só dá para solicitar o contrato de uma proposta
                  <strong> aprovada</strong> — aprove a proposta primeiro (botão “Aprovar” na proposta) e depois peça o contrato.
                </div>
              )}

              <Secao titulo="Cliente e contrato">
                {modo === 'proposta' ? (
                  <>
                    <div style={{ fontSize: 13, color: C.espresso, lineHeight: 1.6, marginBottom: 12 }}>
                      Os campos abaixo já vêm preenchidos com os dados da proposta
                      {propostaLabel ? <> <strong>{propostaLabel}</strong></> : null} e do cadastro do cliente — confira e ajuste o que precisar.
                    </div>
                    {semCliente ? (
                      <div style={{ background: C.redBg, borderRadius: 8, padding: 12, marginBottom: 12 }}>
                        <div style={{ fontSize: 13, color: C.red, fontWeight: 700, marginBottom: 8 }}>
                          Esta proposta não tem cliente — escolha ou cadastre antes de pedir o contrato.
                        </div>
                        <ClientePickerInline companyId={companyId} value={cliInfo?.id ?? ''} onChange={(id) => { if (id) void escolherCliente(id) }} onToast={(s) => setToast(s)} onErro={(s) => setErro(s)} />
                      </div>
                    ) : cliInfo ? (
                      <>
                        <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, padding: 12, marginBottom: 12 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: C.espresso }}>{cliInfo.nome}{doCadastro}</div>
                          {cliInfo.endereco && <div style={{ fontSize: 12, color: C.espressoM, marginTop: 4 }}>{cliInfo.endereco}</div>}
                          <div style={{ fontSize: 12, color: C.espressoM, marginTop: 2 }}>
                            {cliInfo.email || 'sem e-mail'} · {cliInfo.telefone || 'sem telefone'}
                          </div>
                          <div style={{ fontSize: 11, color: C.espressoM, marginTop: 6 }}>Endereço, e-mail e telefone vêm do cadastro do cliente — edite no cadastro se mudaram.</div>
                        </div>
                        <AvisoCadastroIncompleto info={cliInfo} />
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Campo label="Cliente (obrigatório)" chave="pm.solicitar_contrato.cliente" ajuda>
                      <ClientePickerInline companyId={companyId} value={cli}
                        onChange={(id) => { setCli(id); if (id) void escolherCliente(id, true); else setCliInfo(null) }}
                        onToast={(s) => setToast(s)} onErro={(s) => setErro(s)} />
                      {/* #9446 (Pdois): lead sem cliente — guia a pessoa a escolher/cadastrar ANTES de preencher o resto,
                          em vez de só barrar no envio. O cadastro rápido cria o cliente na GE (fn_cliente_criar_inline). */}
                      {!cli && <div style={{ fontSize: 11, color: C.espressoM, marginTop: 6 }}>Escolha um cliente da Gestão Empresarial ou cadastre um novo aqui — é obrigatório para pedir o contrato.</div>}
                    </Campo>
                    {/* #6703 (Edney/Pdois): ao escolher o cliente, traz os dados do cadastro — o CPF/CNPJ e o
                        responsável preenchem os campos abaixo; endereço/e-mail/telefone aparecem aqui para conferência. */}
                    {cli && cliInfo && (cliInfo.endereco || cliInfo.email || cliInfo.telefone) ? (
                      <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, padding: 12, marginBottom: 14, marginTop: -6 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: C.espresso }}>{cliInfo.nome || 'Cliente'}{chip('do cadastro', C.green, C.greenBg)}</div>
                        {cliInfo.endereco && <div style={{ fontSize: 12, color: C.espressoM, marginTop: 4 }}>{cliInfo.endereco}</div>}
                        <div style={{ fontSize: 12, color: C.espressoM, marginTop: 2 }}>{cliInfo.email || 'sem e-mail'} · {cliInfo.telefone || 'sem telefone'}</div>
                        <div style={{ fontSize: 11, color: C.espressoM, marginTop: 6 }}>Dados vindos do cadastro do cliente — edite no cadastro se mudaram.</div>
                      </div>
                    ) : null}
                    {cli && cliInfo ? <AvisoCadastroIncompleto info={cliInfo} /> : null}
                  </>
                )}
                <div style={gradeContrato}>
                  <Campo label="CPF/CNPJ do cliente" chave="pm.solicitar_contrato.cpf_cnpj" ajuda>
                    <input style={{ ...inp, ...(doc.trim() && !docValido(doc) ? { borderColor: C.red } : {}) }} inputMode="numeric" maxLength={18} value={doc} onChange={(e) => setDoc(mascaraDoc(e.target.value))} placeholder="Obrigatório (só números do documento)" />
                    {doc.trim() && !docValido(doc) ? <div style={{ fontSize: 11, color: C.red, marginTop: 4 }}>CPF/CNPJ inválido — confira os números do cadastro do cliente.</div> : null}
                  </Campo>
                  <Campo label="Responsável pelo contrato" chave="pm.solicitar_contrato.responsavel" ajuda>
                    <input style={inp} value={responsavel} onChange={(e) => setResponsavel(e.target.value)} placeholder="Quem assina / contato no cliente" />
                  </Campo>
                </div>
                <Campo label="Título do contrato" chave="pm.solicitar_contrato.titulo" ajuda>
                  <input style={inp} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={modo === 'proposta' ? 'O título da proposta' : 'Ex.: "Fee mensal — assessoria contábil"'} />
                </Campo>
                <Campo label="Objeto do contrato" chave="pm.solicitar_contrato.objeto" ajuda>
                  <textarea style={{ ...inp, minHeight: 56, fontFamily: 'inherit' }} value={objeto} onChange={(e) => setObjeto(e.target.value)} placeholder="O que está sendo contratado" />
                </Campo>
                <Campo label="Serviços / produtos" chave="pm.solicitar_contrato.servicos" ajuda>
                  <textarea style={{ ...inp, minHeight: 56, fontFamily: 'inherit' }} value={escopo} onChange={(e) => setEscopo(e.target.value)} placeholder={modo === 'proposta' ? 'Os itens da proposta' : 'Um por linha'} />
                </Campo>
                <div style={gradeContrato}>
                  <Campo label="Código identificador (automático)" chave="pm.solicitar_contrato.codigo" ajuda>
                    <input style={inp} value="" readOnly disabled placeholder="Gerado automaticamente ao solicitar (ex.: CTR-2026-0001)" />
                  </Campo>
                  <Campo label="Valor (por parcela)" chave="pm.solicitar_contrato.valor" ajuda>
                    <input style={inp} inputMode="decimal" value={valorMensal} onChange={(e) => setValorMensal(e.target.value)} placeholder={modo === 'proposta' ? 'Somado dos itens da proposta' : '0,00'} />
                    {modo === 'proposta' && valorMensal ? daProposta : null}
                  </Campo>
                </div>
              </Secao>

              <Secao titulo="Pagamento">
                <div style={gradeContrato}>
                  <Campo label="Forma de pagamento" chave="pm.solicitar_contrato.forma_pagamento" ajuda>
                    <select style={inp} value={forma} onChange={(e) => setForma(e.target.value)}>
                      {FORMAS_PAGAMENTO.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="Condição de pagamento" chave="pm.solicitar_contrato.condicao_pagamento" ajuda>
                    <input style={inp} value={condicao} onChange={(e) => setCondicao(e.target.value)} placeholder="Ex.: entrada + 5x, 30/60/90" />
                  </Campo>
                  <Campo label="Nº de parcelas" chave="pm.solicitar_contrato.num_parcelas" ajuda>
                    <input style={inp} type="number" min={1} value={nParcelas} onChange={(e) => setNParcelas(e.target.value)} />
                  </Campo>
                  <Campo label="Periodicidade" chave="pm.solicitar_contrato.periodicidade" ajuda>
                    <select style={inp} value={periodicidade} onChange={(e) => { const v = e.target.value; setPeriodicidade(v); if (v === 'unica') { setNParcelas('1'); if (inicio && !fim) setFim(inicio) } }}>
                      {PERIODICIDADES_CONTRATO.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="Dia do vencimento" chave="pm.solicitar_contrato.dia_vencimento" ajuda>
                    <input style={inp} type="number" min={1} max={28} value={diaVenc} onChange={(e) => setDiaVenc(e.target.value)} placeholder="1 a 28" />
                  </Campo>
                  <Campo label="1º vencimento" chave="pm.solicitar_contrato.primeiro_vencimento" ajuda>
                    <input style={inp} type="date" value={primeiroVenc} onChange={(e) => setPrimeiroVenc(e.target.value)} />
                  </Campo>
                </div>
              </Secao>

              <Secao titulo="Vigência e condições">
                <div style={gradeContrato}>
                  <Campo label="Início previsto" chave="pm.solicitar_contrato.inicio" ajuda>
                    <input style={inp} type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
                  </Campo>
                  <Campo label="Fim da vigência" chave="pm.solicitar_contrato.fim" ajuda>
                    <input style={inp} type="date" value={fim} onChange={(e) => setFim(e.target.value)} />
                  </Campo>
                  <Campo label="Reajuste" chave="pm.solicitar_contrato.reajuste" ajuda>
                    <select style={inp} value={reajuste} onChange={(e) => setReajuste(e.target.value)}>
                      {TIPOS_REAJUSTE_CONTRATO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="% de reajuste" chave="pm.solicitar_contrato.reajuste_pct" ajuda>
                    <input style={inp} inputMode="decimal" value={reajustePct} onChange={(e) => setReajustePct(e.target.value)} disabled={reajuste === 'nenhum'} placeholder="0,00" />
                  </Campo>
                </div>
                <Campo label="Condições específicas" chave="pm.solicitar_contrato.condicoes_especificas" ajuda>
                  <textarea style={{ ...inp, minHeight: 56, fontFamily: 'inherit' }} value={especificas} onChange={(e) => setEspecificas(e.target.value)} placeholder="Multa, fidelidade, garantias, o que foi combinado" />
                </Campo>
                <Campo label="Prazo desejado para o contrato" chave="pm.solicitar_contrato.prazo" ajuda>
                  <input type="date" style={inp} value={prazo} onChange={(e) => setPrazo(e.target.value)} />
                </Campo>
                <Campo label="Observação para quem vai elaborar" chave="pm.solicitar_contrato.observacao" ajuda>
                  <textarea style={{ ...inp, minHeight: 70, fontFamily: 'inherit' }} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Contexto, pedidos do cliente, etc." />
                </Campo>
                <div style={{ fontSize: 11, color: C.espressoM, marginTop: -6, marginBottom: 12 }}>
                  Obrigatórios para enviar ao financeiro: título, cliente, CPF/CNPJ, objeto, valor, periodicidade, vigência (De e Até), nº de parcelas, dia do vencimento e 1º vencimento. Vêm pré-preenchidos da proposta aprovada.
                </div>
              </Secao>

              {avisos.length > 0 && (
                <div style={{ background: C.amberBg, color: C.amber, padding: '10px 14px', borderRadius: 6, marginBottom: 4, marginTop: 4, fontSize: 12.5, lineHeight: 1.5 }}>
                  <strong>Confira antes de enviar:</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8, flexWrap: 'wrap' }}>
                <button type="button" onClick={onClose} disabled={salvando} style={{ background: 'transparent', color: C.espresso, border: `1px solid ${C.border}`, padding: '10px 20px', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
                <button type="button" data-testid="solicitar-contrato" onClick={() => void solicitar()} disabled={salvando || (modo === 'proposta' && !aprovada)} style={{ background: C.gold, color: C.white, border: 'none', padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: salvando ? 'wait' : (modo === 'proposta' && !aprovada) ? 'not-allowed' : 'pointer', opacity: (modo === 'proposta' && !aprovada) ? 0.5 : 1 }}>
                  {salvando ? 'Enviando…' : 'Solicitar elaboração'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// #6703 critério 4: avisa (sem bloquear) quais dados do cadastro do cliente estão em branco, para o contrato não sair
// com campo vazio. O envio continua barrando o CPF/CNPJ; este aviso cobre também endereço, e-mail e telefone.
function AvisoCadastroIncompleto({ info }: { info: ClienteInfo | null }) {
  const faltam = faltantesCadastro(info)
  if (faltam.length === 0) return null
  return (
    <div style={{ background: C.amberBg, color: C.amber, padding: '8px 12px', borderRadius: 6, marginBottom: 12, fontSize: 12, lineHeight: 1.5 }}>
      Faltam no cadastro deste cliente: <strong>{faltam.join(', ')}</strong>. Complete em Cadastros → Clientes para o contrato sair sem campo em branco (o CPF/CNPJ também pode ser preenchido abaixo).
    </div>
  )
}
function tab(active: boolean, disabled: boolean): React.CSSProperties {
  return { flex: 1, minHeight: 36, border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.4 : 1, background: active ? 'var(--ps-superficie, #FFFFFF)' : 'transparent', color: active ? 'var(--ps-estrutura, #3D2314)' : 'var(--ps-texto-suave, #6B5D4F)', boxShadow: active ? '0 1px 3px rgba(0,0,0,.08)' : 'none' }
}
function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 8, paddingTop: 12, borderTop: '1px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 10%, transparent)' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ps-estrutura, #3D2314)', marginBottom: 10 }}>{titulo}</div>
      {children}
    </div>
  )
}
// RD-95: o "?" (AjudaCampo) renderiza ao lado do rótulo quando há `chave`; o atributo `ajuda` marca o campo como coberto
// para o gate check-ajuda-campo-telas-alteradas (que lê o call-site, não o interior deste componente).
function Campo({ label, chave, children }: { label: string; chave?: string; ajuda?: boolean; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: 'rgba(61,35,20,0.55)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>
        {label}{chave ? <AjudaCampo chave={chave} rota={ROTA} /> : null}
      </label>
      {children}
    </div>
  )
}
function rotuloStatus(s: string | null): string {
  switch (s) { case 'rascunho': return 'Rascunho'; case 'enviada': return 'Enviada'; case 'recusada': return 'Recusada'; case 'aprovada': return 'Aprovada'; default: return s || 'rascunho' }
}
function traduz(e?: string): string {
  switch (e) {
    case 'company_id_ausente': return 'Empresa não informada.'
    case 'sem_acesso': return 'Você não tem acesso a esta empresa.'
    case 'proposta_nao_encontrada': return 'Proposta não encontrada nesta empresa.'
    case 'cliente_de_outra_empresa': return 'Esse cliente não é desta empresa.'
    case 'dia_vencimento_invalido': return 'Dia de vencimento: de 1 a 28.'
    case 'numero_parcelas_invalido': return 'Nº de parcelas precisa ser pelo menos 1.'
    case 'vigencia_invalida': return 'O fim da vigência não pode ser antes do início.'
    case 'titulo_obrigatorio': return 'Informe o título do contrato.'
    case 'vigencia_inicio_obrigatoria': return 'Informe o início da vigência (De).'
    case 'vigencia_fim_obrigatoria': return 'Informe o fim da vigência (Até).'
    case 'numero_parcelas_obrigatorio': return 'Informe o nº de parcelas.'
    case 'dia_vencimento_obrigatorio': return 'Informe o dia do vencimento (de 1 a 28).'
    case 'primeiro_vencimento_obrigatorio': return 'Informe o 1º vencimento.'
    default: return e || 'Não foi possível solicitar o contrato.'
  }
}
