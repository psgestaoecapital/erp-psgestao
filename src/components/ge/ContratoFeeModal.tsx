'use client'

// #59 PDOIS parte 2 · Formulário de fee (padrão SIGA "Adicionar Fee"). Elabora um contrato já
// solicitado: Cliente (cadastro rápido) · Código · Título · De · Até · Nº parcelas (calc De/Até,
// editável) · Valor mensal · Parcelas (+/Automáticas via ParcelasContratoEditor) · abas Observação
// e Texto Legal · anexo do contrato assinado (ContratoArquivos, atende #57) · ações de status
// (fn_contrato_mudar_status: "Pedir informação" exige mensagem; "Ativar" exige anexo + plano>0).
// Cabeçalho grava direto em erp_contratos (RLS por empresa, igual ao ContratoForm da GE).

import { useCallback, useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import ContratoArquivos from './ContratoArquivos'
import { SeloContratoSemAnexoBanner } from './SeloContratoSemAnexo'
import ClientePickerInline from './ClientePickerInline'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import ParcelasContratoEditor from './ParcelasContratoEditor'
import { FORMAS_PAGAMENTO, PERIODICIDADES_CONTRATO, TIPOS_REAJUSTE_CONTRATO, gradeContrato } from './contratoOpcoes'

// RD-106: paleta derivada dos tokens do design system (var(--ps-*)), sem hex cravado.
const C = { espresso: 'var(--ps-estrutura)', espressoM: 'var(--ps-texto-suave)', cream: 'var(--ps-fundo)', border: 'var(--ps-borda)', gold: 'var(--ps-destaque)', white: 'var(--ps-superficie)', red: 'var(--ps-vermelho)', redBg: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', green: 'var(--ps-verde)', greenBg: 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))', cream2: 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))' }
const inp: React.CSSProperties = { width: '100%', minHeight: 38, padding: '8px 10px', fontSize: 13, border: `1px solid ${C.border}`, borderRadius: 6, background: C.white, color: C.espresso, outline: 'none', boxSizing: 'border-box' }

const STATUS_LABEL: Record<string, string> = {
  solicitado: 'Solicitado', em_elaboracao: 'Em elaboração', aguardando_info: 'Aguardando informações',
  em_revisao: 'Em revisão', aguardando_aprovacao: 'Aguardando aprovação', ativo: 'Ativo',
  cancelado: 'Cancelado', suspenso: 'Suspenso', encerrado: 'Encerrado',
}
const TRANSICOES = [
  { v: 'em_elaboracao', l: 'Pôr em elaboração' },
  { v: 'em_revisao', l: 'Enviar para revisão' },
  { v: 'aguardando_aprovacao', l: 'Enviar para aprovação' },
  { v: 'suspenso', l: 'Suspender' },
  { v: 'encerrado', l: 'Encerrar' },
  { v: 'cancelado', l: 'Cancelar' },
]

interface ContratoRow {
  id: string; numero: string | null; nome: string | null; cliente_id: string | null; cliente_nome: string | null
  codigo_identificador: string | null; data_inicio: string | null; data_fim: string | null
  valor_mensal: number | null; observacoes: string | null; texto_legal: string | null; status: string | null
  // #59 · o que o comercial combinou na solicitação
  cliente_cnpj: string | null; responsavel: string | null; objeto: string | null; escopo: string | null
  forma_pagamento: string | null; condicao_pagamento: string | null; numero_parcelas: number | null; periodicidade: string | null
  dia_vencimento: number | null; data_primeiro_vencimento: string | null; tipo_reajuste: string | null; reajuste_percentual: number | null
  condicoes_especificas: string | null; prazo_desejado: string | null
}

function mesesEntre(de: string, ate: string): number {
  if (!de || !ate) return 0
  const a = new Date(de + 'T00:00:00'), b = new Date(ate + 'T00:00:00')
  if (isNaN(a.getTime()) || isNaN(b.getTime()) || b < a) return 0
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1
}

interface Props { companyId: string; contratoId: string; onClose: () => void; onSaved?: () => void }

export default function ContratoFeeModal({ companyId, contratoId, onClose, onSaved }: Props) {
  const [row, setRow] = useState<ContratoRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [salvandoCab, setSalvandoCab] = useState(false)
  const [mudando, setMudando] = useState(false)
  const [abaTexto, setAbaTexto] = useState<'obs' | 'legal'>('obs')
  // P2 (CEO 11/11): nº de anexos assinados, para o selo "Contrato não anexado". null = ainda carregando.
  const [anexosAssinados, setAnexosAssinados] = useState<number | null>(null)
  // P2 (CEO 12/11): gerar contas a receber ao ativar — ligado por padrão; desligue p/ cobrança externa/permuta/manual.
  const [gerarReceber, setGerarReceber] = useState(true)

  // campos do cabeçalho
  const [titulo, setTitulo] = useState('')
  const [cli, setCli] = useState('')
  const [codigo, setCodigo] = useState('')
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [nParcelas, setNParcelas] = useState('')
  const [valorMensal, setValorMensal] = useState('')
  const [obs, setObs] = useState('')
  const [textoLegal, setTextoLegal] = useState('')
  // #59 · pagamento e condições combinadas
  const [doc, setDoc] = useState('')
  const [responsavel, setResponsavel] = useState('')
  const [objeto, setObjeto] = useState('')
  const [escopo, setEscopo] = useState('')
  const [forma, setForma] = useState('boleto')
  const [condicao, setCondicao] = useState('')
  const [periodicidade, setPeriodicidade] = useState('mensal')
  const [diaVenc, setDiaVenc] = useState('')
  const [primeiroVenc, setPrimeiroVenc] = useState('')
  const [reajuste, setReajuste] = useState('nenhum')
  const [reajustePct, setReajustePct] = useState('')
  const [especificas, setEspecificas] = useState('')
  // P2 (CEO 11/11): empresa que fatura (escolha do financeiro). Lista = empresas do mesmo grupo com acesso.
  const [empresasFat, setEmpresasFat] = useState<{ company_id: string; nome: string; atual: boolean }[]>([])
  const [empresaFatId, setEmpresaFatId] = useState<string>('')
  const [salvandoFat, setSalvandoFat] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    const { data, error } = await supabase
      .from('erp_contratos')
      .select('id,numero,nome,cliente_id,cliente_nome,codigo_identificador,data_inicio,data_fim,valor_mensal,observacoes,texto_legal,status,' +
        'cliente_cnpj,responsavel,objeto,escopo,forma_pagamento,condicao_pagamento,numero_parcelas,periodicidade,dia_vencimento,' +
        'data_primeiro_vencimento,tipo_reajuste,reajuste_percentual,condicoes_especificas,prazo_desejado')
      .eq('id', contratoId).maybeSingle()
    if (error) { setErro(error.message); setLoading(false); return }
    const r = data as ContratoRow | null
    if (!r) { setErro('Contrato não encontrado.'); setLoading(false); return }
    setRow(r)
    setTitulo(r.nome ?? ''); setCli(r.cliente_id ?? ''); setCodigo(r.codigo_identificador ?? '')
    setDe(r.data_inicio ?? ''); setAte(r.data_fim ?? '')
    setValorMensal(r.valor_mensal != null ? String(r.valor_mensal) : '')
    setObs(r.observacoes ?? ''); setTextoLegal(r.texto_legal ?? '')
    setNParcelas(r.data_inicio && r.data_fim ? String(mesesEntre(r.data_inicio, r.data_fim)) : r.numero_parcelas ? String(r.numero_parcelas) : '')
    setDoc(r.cliente_cnpj ?? ''); setResponsavel(r.responsavel ?? ''); setObjeto(r.objeto ?? ''); setEscopo(r.escopo ?? '')
    setForma(r.forma_pagamento ?? 'boleto'); setCondicao(r.condicao_pagamento ?? ''); setPeriodicidade(r.periodicidade ?? 'mensal')
    setDiaVenc(r.dia_vencimento != null ? String(r.dia_vencimento) : ''); setPrimeiroVenc(r.data_primeiro_vencimento ?? '')
    setReajuste(r.tipo_reajuste ?? 'nenhum'); setReajustePct(r.reajuste_percentual ? String(r.reajuste_percentual) : '')
    setEspecificas(r.condicoes_especificas ?? '')
    setLoading(false)
  }, [contratoId])

  useEffect(() => { void carregar() }, [carregar])

  // P2 (CEO 11/11): carrega as empresas que podem faturar (mesmo grupo + acesso do usuário)
  const carregarEmpresasFat = useCallback(async () => {
    const { data } = await supabase.rpc('fn_contrato_empresas_faturadoras', { p_contrato_id: contratoId })
    const lista = (data ?? []) as { company_id: string; nome: string; atual: boolean }[]
    setEmpresasFat(lista)
    const atual = lista.find((e) => e.atual)
    setEmpresaFatId(atual?.company_id ?? lista[0]?.company_id ?? '')
  }, [contratoId])
  useEffect(() => { void carregarEmpresasFat() }, [carregarEmpresasFat])

  async function definirEmpresaFat(id: string) {
    const anterior = empresaFatId
    setEmpresaFatId(id)
    setSalvandoFat(true)
    const { data, error } = await supabase.rpc('fn_contrato_definir_empresa_faturadora', { p_contrato_id: contratoId, p_empresa_id: id })
    setSalvandoFat(false)
    const res = data as { ok?: boolean; erro?: string } | null
    if (error || !res?.ok) {
      setEmpresaFatId(anterior)
      setErro(error?.message ?? traduz(res?.erro))
      return
    }
    setToast('Empresa que fatura atualizada.')
  }

  // Nº parcelas recalcula de De/Até (editável depois)
  useEffect(() => {
    const n = mesesEntre(de, ate)
    if (n > 0) setNParcelas(String(n))
  }, [de, ate])

  // P2 (CEO 12/11): "Única (evento/avulso)" → 1 parcela, Até = De (vigência de 1 dia)
  useEffect(() => {
    if (periodicidade !== 'unica') return
    if (de) setAte(de)
    else setNParcelas('1')
  }, [periodicidade, de])

  const ativo = row?.status === 'ativo'

  // #6703 · ao escolher o cliente, o CPF/CNPJ do contratante vem do cadastro do cliente (erp_clientes),
  // em vez de ser digitado à mão. Continua editável antes de gerar o contrato (RD-38: dado vem do cadastro).
  async function escolherCliente(id: string) {
    setCli(id)
    if (!id) return
    const { data } = await supabase
      .from('erp_clientes')
      .select('cnpj_cpf,cpf_cnpj')
      .eq('id', id)
      .maybeSingle()
    const c = data as { cnpj_cpf?: string | null; cpf_cnpj?: string | null } | null
    const docCad = (c?.cnpj_cpf ?? c?.cpf_cnpj ?? '').trim()
    if (docCad) setDoc(docCad)
  }

  async function salvarCabecalho() {
    setErro(null); setToast(null)
    const dia = diaVenc ? Number(diaVenc) : null
    if (dia != null && (!Number.isInteger(dia) || dia < 1 || dia > 28)) { setErro('Dia de vencimento: de 1 a 28.'); return }
    setSalvandoCab(true)
    const clienteSel = cli
      ? await supabase.from('erp_clientes').select('nome_fantasia,razao_social').eq('id', cli).maybeSingle()
      : { data: null }
    const cnome = clienteSel.data ? ((clienteSel.data as { nome_fantasia?: string | null; razao_social?: string | null }).nome_fantasia ?? (clienteSel.data as { razao_social?: string | null }).razao_social ?? null) : null
    const v = valorMensal ? Number(String(valorMensal).replace(',', '.')) : null
    const { error } = await supabase.from('erp_contratos').update({
      nome: titulo.trim() || null,
      cliente_id: cli || null,
      cliente_nome: cnome,
      codigo_identificador: codigo.trim() || null,
      data_inicio: de || null,
      data_fim: ate || null,
      valor_mensal: v, valor_atual: v,
      observacoes: obs.trim() || null,
      texto_legal: textoLegal.trim() || null,
      cliente_cnpj: doc.trim() || null,
      responsavel: responsavel.trim() || null,
      objeto: objeto.trim() || null,
      escopo: escopo.trim() || null,
      forma_pagamento: forma || null,
      condicao_pagamento: condicao.trim() || null,
      numero_parcelas: nParcelas ? Number(nParcelas) : null,
      periodicidade: periodicidade || 'mensal',
      dia_vencimento: dia ?? 10,
      data_primeiro_vencimento: primeiroVenc || null,
      tipo_reajuste: reajuste || 'nenhum',
      reajuste_percentual: reajuste !== 'nenhum' && reajustePct ? Number(String(reajustePct).replace(',', '.')) : 0,
      condicoes_especificas: especificas.trim() || null,
      updated_at: new Date().toISOString(),
    }).eq('id', contratoId)
    setSalvandoCab(false)
    if (error) { setErro('Não consegui salvar: ' + error.message); return }
    setToast('Dados do contrato salvos.')
    await carregar(); onSaved?.()
    setTimeout(() => setToast(null), 3500)
  }

  async function mudarStatus(status: string) {
    let mensagem: string | null = null
    if (status === 'aguardando_info') {
      mensagem = window.prompt('Qual informação você precisa do solicitante?') || ''
      if (!mensagem.trim()) { setErro('Para pedir informação, escreva a mensagem.'); return }
    }
    setErro(null); setToast(null); setMudando(true)
    const { data, error } = await supabase.rpc('fn_contrato_mudar_status', { p_contrato_id: contratoId, p_status: status, p_mensagem: mensagem, p_gerar_receber: status === 'ativo' ? gerarReceber : true })
    setMudando(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; erro?: string; gerador?: { gerados?: number; total?: number } }
    if (!r?.ok) { setErro((r as { msg?: string })?.msg ?? traduz(r?.erro)); return }
    if (status === 'ativo') {
      if (!gerarReceber) {
        setToast('Contrato ativado sem gerar contas a receber. Use "Gerar agora" no contrato quando quiser lançar as parcelas.')
      } else {
        const g = r.gerador
        setToast(`Contrato ativado. ${g?.gerados ?? 0} título(s) lançado(s) no financeiro${g?.total ? ` (de ${g.total})` : ''}.`)
      }
    } else {
      setToast(`Status alterado para "${STATUS_LABEL[status] ?? status}".`)
    }
    await carregar(); onSaved?.()
    setTimeout(() => setToast(null), 4500)
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.cream, borderRadius: 12, maxWidth: 760, width: '100%', maxHeight: '94vh', overflowY: 'auto' }}>
        <div style={{ background: C.espresso, color: C.cream, padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTopLeftRadius: 12, borderTopRightRadius: 12, position: 'sticky', top: 0, zIndex: 5 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            Contrato de fee{row?.numero ? ` · nº ${row.numero}` : ''}
            {row?.status ? <span style={{ marginLeft: 10, fontSize: 11, fontWeight: 600, background: 'color-mix(in srgb, var(--ps-estrutura) 78%, var(--ps-superficie))', padding: '2px 8px', borderRadius: 10 }}>{STATUS_LABEL[row.status] ?? row.status}</span> : null}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {contratoId ? (
              <button type="button" onClick={() => window.open(`/dashboard/contratos/${contratoId}/imprimir`, '_blank')}
                title="Imprimir / gerar PDF do contrato de fee"
                style={{ background: 'transparent', color: C.cream, border: `1px solid ${C.cream}`, borderRadius: 8, padding: '5px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                <Printer size={13} strokeWidth={1.75} aria-hidden style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Imprimir / PDF
              </button>
            ) : null}
            <button type="button" onClick={onClose} aria-label="Fechar" style={{ background: 'transparent', color: C.cream, border: 'none', fontSize: 22, cursor: 'pointer', width: 28, height: 28, lineHeight: 1 }}>×</button>
          </div>
        </div>

        <div style={{ padding: 20 }}>
          {loading ? (
            <p style={{ fontSize: 13, color: C.espressoM, fontStyle: 'italic' }}>Carregando…</p>
          ) : (
            <>
              {erro && <div style={{ background: C.redBg, color: C.red, padding: '10px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13 }}>{erro}</div>}
              {toast && <div style={{ background: C.greenBg, color: C.green, padding: '10px 14px', borderRadius: 6, marginBottom: 14, fontSize: 13 }}>{toast}</div>}
              {/* P2 (CEO 11/11): contrato ativo sem anexo assinado → aviso permanente com atalho para anexar */}
              {ativo && anexosAssinados === 0 && (
                <div style={{ marginBottom: 14 }}>
                  <SeloContratoSemAnexoBanner onAnexar={() => document.getElementById('contrato-anexos')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
                </div>
              )}

              {/* Cabeçalho do fee */}
              <Campo label="Cliente">
                <ClientePickerInline companyId={companyId} value={cli} onChange={(id) => void escolherCliente(id)} onToast={(s) => setToast(s)} onErro={(s) => setErro(s)} />
              </Campo>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Campo label="Código identificador"><input style={inp} value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Ex.: FEE-2026-001" /></Campo>
                <Campo label="Título"><input style={inp} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Fee mensal — assessoria" /></Campo>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
                <Campo label="De"><input type="date" style={inp} value={de} onChange={(e) => setDe(e.target.value)} /></Campo>
                <Campo label="Até"><input type="date" style={inp} value={ate} onChange={(e) => setAte(e.target.value)} /></Campo>
                <Campo label="Nº de parcelas"><input type="number" min="1" style={inp} value={nParcelas} onChange={(e) => setNParcelas(e.target.value)} /></Campo>
                <Campo label="Valor mensal"><input inputMode="decimal" style={inp} value={valorMensal} onChange={(e) => setValorMensal(e.target.value)} placeholder="0,00" /></Campo>
              </div>

              {/* #59 · o que o comercial combinou com o cliente (vem da solicitação; editável aqui) */}
              <Secao titulo="Pagamento e condições combinadas">
                {row?.prazo_desejado && (
                  <div style={{ fontSize: 12, color: C.espressoM, marginBottom: 10 }}>
                    Prazo desejado pelo comercial: <strong>{row.prazo_desejado.split('-').reverse().join('/')}</strong>
                  </div>
                )}
                <div style={gradeContrato}>
                  <Campo label="CPF/CNPJ do cliente"><input style={inp} value={doc} onChange={(e) => setDoc(e.target.value)} /></Campo>
                  <Campo label="Responsável pelo contrato"><input style={inp} value={responsavel} onChange={(e) => setResponsavel(e.target.value)} /></Campo>
                  <Campo label="Forma de pagamento">
                    <select style={inp} value={forma} onChange={(e) => setForma(e.target.value)}>
                      {forma && !FORMAS_PAGAMENTO.some((f) => f.v === forma) && <option value={forma}>{forma}</option>}
                      {FORMAS_PAGAMENTO.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="Condição de pagamento"><input style={inp} value={condicao} onChange={(e) => setCondicao(e.target.value)} placeholder="Ex.: entrada + 5x" /></Campo>
                  <Campo label="Periodicidade">
                    <select style={inp} value={periodicidade} onChange={(e) => setPeriodicidade(e.target.value)}>
                      {PERIODICIDADES_CONTRATO.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="Dia do vencimento"><input style={inp} type="number" min={1} max={28} value={diaVenc} onChange={(e) => setDiaVenc(e.target.value)} /></Campo>
                  <Campo label="1º vencimento"><input style={inp} type="date" value={primeiroVenc} onChange={(e) => setPrimeiroVenc(e.target.value)} /></Campo>
                  <Campo label="Reajuste">
                    <select style={inp} value={reajuste} onChange={(e) => setReajuste(e.target.value)}>
                      {TIPOS_REAJUSTE_CONTRATO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                    </select>
                  </Campo>
                  <Campo label="% de reajuste"><input style={inp} inputMode="decimal" value={reajustePct} onChange={(e) => setReajustePct(e.target.value)} disabled={reajuste === 'nenhum'} /></Campo>
                </div>
                <Campo label="Objeto do contrato"><textarea style={{ ...inp, minHeight: 50, fontFamily: 'inherit' }} value={objeto} onChange={(e) => setObjeto(e.target.value)} /></Campo>
                <Campo label="Serviços / produtos"><textarea style={{ ...inp, minHeight: 50, fontFamily: 'inherit' }} value={escopo} onChange={(e) => setEscopo(e.target.value)} /></Campo>
                <Campo label="Condições específicas"><textarea style={{ ...inp, minHeight: 50, fontFamily: 'inherit' }} value={especificas} onChange={(e) => setEspecificas(e.target.value)} /></Campo>
              </Secao>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -4, marginBottom: 8 }}>
                <button type="button" onClick={() => void salvarCabecalho()} disabled={salvandoCab} style={{ background: C.gold, color: C.white, border: 'none', padding: '8px 18px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: salvandoCab ? 'wait' : 'pointer' }}>
                  {salvandoCab ? 'Salvando…' : 'Salvar dados do contrato'}
                </button>
              </div>

              {/* P2 (CEO 11/11): empresa que fatura — escolha do financeiro, só empresas do mesmo grupo com acesso */}
              {empresasFat.length > 0 && (
                <Secao titulo="Faturamento">
                  <Campo label={<>Empresa que fatura <AjudaCampo chave="contrato.empresa_faturadora" rota="/dashboard/contratos" /></>}>
                    <select
                      style={inp}
                      value={empresaFatId}
                      disabled={ativo || salvandoFat || empresasFat.length < 2}
                      onChange={(e) => void definirEmpresaFat(e.target.value)}
                    >
                      {empresasFat.map((e) => <option key={e.company_id} value={e.company_id}>{e.nome}</option>)}
                    </select>
                    <p style={{ fontSize: 11, color: C.espressoM, marginTop: 6 }}>
                      As parcelas, as contas a receber e a nota fiscal nascem nesta empresa. O contrato e a produção seguem na empresa de origem.
                      {empresasFat.length < 2 ? ' Não há outra empresa do mesmo grupo com o seu acesso.' : ''}
                      {ativo ? ' Contrato ativo: não é mais possível trocar.' : ''}
                    </p>
                  </Campo>
                </Secao>
              )}

              {/* Parcelas */}
              <Secao titulo="Parcelas do fee">
                <ParcelasContratoEditor
                  contratoId={contratoId} companyId={companyId}
                  contasCompanyId={empresaFatId || companyId}
                  valorMensal={valorMensal ? Number(String(valorMensal).replace(',', '.')) : 0}
                  readOnly={ativo}
                  defaultPrimeiro={primeiroVenc || de || null}
                  defaultN={nParcelas ? Number(nParcelas) : null}
                  onSaved={() => onSaved?.()}
                />
              </Secao>

              {/* Abas Observação / Texto Legal */}
              <Secao titulo="Textos">
                <div style={{ display: 'flex', gap: 6, marginBottom: 8, background: C.cream2, borderRadius: 8, padding: 4 }}>
                  <button type="button" onClick={() => setAbaTexto('obs')} style={tabStyle(abaTexto === 'obs')}>Observação</button>
                  <button type="button" onClick={() => setAbaTexto('legal')} style={tabStyle(abaTexto === 'legal')}>Texto Legal</button>
                </div>
                {abaTexto === 'obs' ? (
                  <textarea style={{ ...inp, minHeight: 90, fontFamily: 'inherit' }} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observações internas do contrato." />
                ) : (
                  <textarea style={{ ...inp, minHeight: 140, fontFamily: 'inherit', whiteSpace: 'pre-wrap' }} value={textoLegal} onChange={(e) => setTextoLegal(e.target.value)} placeholder="Cláusulas / texto legal do contrato (texto formatado por quebras de linha)." />
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <button type="button" onClick={() => void salvarCabecalho()} disabled={salvandoCab} style={{ background: 'transparent', color: C.espresso, border: `1px solid ${C.border}`, padding: '8px 16px', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                    {salvandoCab ? 'Salvando…' : 'Salvar textos'}
                  </button>
                </div>
              </Secao>

              {/* Anexo do contrato assinado */}
              <div id="contrato-anexos">
                <Secao titulo="Contrato assinado e referências (anexos)">
                  <ContratoArquivos companyId={companyId} contratoId={contratoId} onContagemAssinados={setAnexosAssinados} />
                </Secao>
              </div>

              {/* P2 (CEO 12/11): gerar contas a receber ao ativar é opcional (ligado por padrão) */}
              {!ativo && (
                <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: C.espresso, cursor: 'pointer' }}>
                    <input type="checkbox" checked={gerarReceber} onChange={(e) => setGerarReceber(e.target.checked)} style={{ width: 16, height: 16, cursor: 'pointer' }} />
                    <span style={{ fontWeight: 600 }}>Gerar contas a receber ao ativar</span>
                    <AjudaCampo chave="ge.contrato.ativar.gerar_receber" rota="/dashboard/contratos" />
                  </label>
                  {!gerarReceber && (
                    <div style={{ fontSize: 12, color: C.espressoM, marginTop: 6, marginLeft: 24 }}>
                      Vai ativar <strong>sem lançar</strong> títulos no financeiro (cobrança por fora, permuta ou lançamento manual). Depois dá para gerar pelo botão “Gerar agora” no contrato.
                    </div>
                  )}
                </div>
              )}

              {/* Ações de status */}
              <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.border}`, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {!ativo && (
                  <>
                    <button type="button" onClick={() => void mudarStatus('aguardando_info')} disabled={mudando} style={{ background: 'transparent', color: C.espresso, border: `1px solid ${C.border}`, padding: '10px 16px', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>
                      Pedir informação ao solicitante
                    </button>
                    <select disabled={mudando} defaultValue="" onChange={(e) => { if (e.target.value) { void mudarStatus(e.target.value); e.target.value = '' } }} style={{ ...inp, width: 'auto', minWidth: 180 }}>
                      <option value="">Mudar status…</option>
                      {TRANSICOES.filter((t) => t.v !== row?.status).map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                    </select>
                    <button type="button" onClick={() => void mudarStatus('ativo')} disabled={mudando} style={{ background: C.gold, color: C.white, border: 'none', padding: '10px 22px', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: mudando ? 'wait' : 'pointer', marginLeft: 'auto' }}>
                      {mudando ? 'Processando…' : 'Ativar contrato'}
                    </button>
                  </>
                )}
                {ativo && (
                  <div style={{ fontSize: 12, color: C.green, fontWeight: 600 }}>
                    Contrato ativo — parcelas lançadas no financeiro. Para pausar/encerrar, use a gestão de contratos.
                  </div>
                )}
              </div>
              <p style={{ fontSize: 11, color: C.espressoM, marginTop: 10 }}>
                Para <strong>ativar</strong>, anexe o contrato assinado e monte as parcelas (soma &gt; 0). O sistema avisa o solicitante por e-mail a cada mudança.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function tabStyle(active: boolean): React.CSSProperties {
  return { flex: 1, minHeight: 34, border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', background: active ? C.white : 'transparent', color: active ? C.espresso : C.espressoM, boxShadow: active ? '0 1px 3px color-mix(in srgb, var(--ps-estrutura) 8%, transparent)' : 'none' }
}
function Campo({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 11, color: 'var(--ps-texto-suave)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>{label}</label>
      {children}
    </div>
  )
}
function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--ps-borda)' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ps-estrutura)', marginBottom: 10 }}>{titulo}</div>
      {children}
    </div>
  )
}
function traduz(e?: string): string {
  switch (e) {
    case 'anexo_contrato_obrigatorio': return 'Anexe o contrato assinado antes de ativar.'
    case 'elaboracao_obrigatoria': return 'Este contrato precisa passar pela elaboração (gere o contrato e envie para aprovação) antes de ativar. Se já foi assinado fora do sistema, anexe o assinado e ative com justificativa (financeiro/master).'
    case 'plano_sem_valor': return 'Monte o plano de parcelas (soma maior que zero) antes de ativar.'
    case 'mensagem_obrigatoria': return 'Escreva a mensagem para pedir informação.'
    case 'status_invalido': return 'Status inválido.'
    case 'contrato_nao_encontrado': return 'Contrato não encontrado.'
    case 'sem_acesso': return 'Você não tem acesso a esta empresa.'
    case 'contrato_ja_ativo': return 'O contrato já está ativo — a empresa que fatura não pode mais ser trocada.'
    case 'empresa_fora_do_grupo': return 'Essa empresa não é do mesmo grupo econômico do contrato.'
    case 'sem_acesso_empresa_faturadora': return 'Você não tem acesso à empresa escolhida para faturar.'
    default: return e || 'Não foi possível mudar o status.'
  }
}
