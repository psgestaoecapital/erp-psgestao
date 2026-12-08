'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import ContratoArquivos from './ContratoArquivos'
import ContratoAssinatura from './ContratoAssinatura'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { numeroParaMoeda, moedaParaNumero } from '@/lib/moeda-mascara'
import { erroAmigavel } from '@/lib/erroAmigavel'

// RD-95: chaves ge.contratos.* cadastradas na rota canônica (o form abre dentro dela).
const ROTA_AJUDA = '/dashboard/cadastros/contratos-recorrentes'

// RD-106: cor só por token PS (hex apenas como fallback dentro de var()); color-mix preserva o alfa exato.
const ESTRUTURA = 'var(--ps-estrutura, #3D2314)'
const DESTAQUE = 'var(--ps-destaque, #C8941A)'
const DESTAQUE_ESCURO = 'var(--ps-destaque-escuro, #854F0B)'
const VERDE = 'var(--ps-verde, #3B6D11)'
const VERMELHO = 'var(--ps-vermelho, #A32D2D)'
const VERMELHO_SUAVE = 'var(--ps-vermelho-suave, #FCEBEB)'
const AMARELO = 'var(--ps-amarelo, #BA7517)'
const SUPERFICIE = 'var(--ps-superficie, #FFFFFF)'
const FUNDO = 'var(--ps-fundo, #FAF7F2)'
const estruturaAlfa = (p: number) => `color-mix(in srgb, var(--ps-estrutura, #3D2314) ${p}%, transparent)`
const verdeAlfa = (p: number) => `color-mix(in srgb, var(--ps-verde, #3B6D11) ${p}%, transparent)`
const destaqueAlfa = (p: number) => `color-mix(in srgb, var(--ps-destaque, #C8941A) ${p}%, transparent)`
const vermelhoAlfa = (p: number) => `color-mix(in srgb, var(--ps-vermelho, #A32D2D) ${p}%, transparent)`
const amareloAlfa = (p: number) => `color-mix(in srgb, var(--ps-amarelo, #BA7517) ${p}%, transparent)`

interface Cliente {
  id: string
  nome_fantasia: string
  razao_social: string | null
  cnpj_cpf: string | null
  email: string | null
  telefone: string | null
}

export interface Contrato {
  id?: string
  numero?: string
  nome?: string
  tipo?: string
  cliente_id?: string | null
  cliente_nome?: string | null
  cliente_cnpj?: string | null
  cliente_email?: string | null
  cliente_telefone?: string | null
  valor_mensal?: number
  valor_atual?: number | null
  data_inicio?: string
  data_fim?: string | null
  data_primeiro_vencimento?: string | null
  dia_vencimento?: number
  periodicidade?: string
  tipo_reajuste?: string
  reajuste_percentual?: number
  forma_pagamento?: string
  status?: string
  descricao?: string | null
}

const TIPOS = [
  { value: 'mensalidade', label: 'Mensalidade' },
  { value: 'aluguel', label: 'Aluguel' },
  { value: 'servico', label: 'Serviço continuado' },
  { value: 'assinatura', label: 'Assinatura' },
  { value: 'manutencao', label: 'Manutenção' },
  { value: 'bpo_financeiro', label: 'BPO Financeiro' },
  { value: 'outros', label: 'Outros' },
]

const PERIODICIDADES = [
  { value: 'mensal', label: 'Todo mês' },
  { value: 'bimestral', label: 'A cada 2 meses' },
  { value: 'trimestral', label: 'A cada 3 meses' },
  { value: 'semestral', label: 'A cada 6 meses' },
  { value: 'anual', label: 'Uma vez por ano' },
]

// RD-38: sem percentual "aproximado" cravado no rótulo (não vinha de índice real e induzia a erro).
// O usuário informa o % no campo "% anual"; estes são só a base de cálculo.
const TIPOS_REAJUSTE = [
  { value: 'nenhum', label: 'Sem reajuste' },
  { value: 'ipca', label: 'Anual pelo IPCA' },
  { value: 'igpm', label: 'Anual pelo IGP-M' },
  { value: 'personalizado', label: 'Personalizado' },
]

interface Props {
  companyId: string
  contrato: Contrato | null
  onClose: () => void
  onSaved: () => void
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  border: `0.5px solid ${estruturaAlfa(25)}`,
  borderRadius: 6,
  fontSize: 14,
  color: ESTRUTURA,
  background: SUPERFICIE,
  boxSizing: 'border-box',
}

const gridResponsivo: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: 12,
}

function nomeDoCliente(c: Cliente): string {
  return c.nome_fantasia || c.razao_social || 'Cliente sem nome'
}

export default function ContratoForm({ companyId, contrato, onClose, onSaved }: Props) {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [nome, setNome] = useState(contrato?.nome ?? '')
  const [tipo, setTipo] = useState(contrato?.tipo ?? 'mensalidade')
  const [clienteId, setClienteId] = useState(contrato?.cliente_id ?? '')
  // #6874 — valor com máscara R$: o estado guarda o texto mascarado; moedaParaNumero converte na validação e no envio.
  const [valorMensal, setValorMensal] = useState(contrato?.valor_mensal != null ? numeroParaMoeda(Number(contrato.valor_mensal)) : '')
  const [dataInicio, setDataInicio] = useState(
    contrato?.data_inicio ?? new Date().toISOString().split('T')[0],
  )
  const [dataFim, setDataFim] = useState(contrato?.data_fim ?? '')
  const [diaVencimento, setDiaVencimento] = useState(contrato?.dia_vencimento?.toString() ?? '10')
  const [periodicidade, setPeriodicidade] = useState(contrato?.periodicidade ?? 'mensal')
  const [tipoReajuste, setTipoReajuste] = useState(contrato?.tipo_reajuste ?? 'nenhum')
  const [reajustePercentual, setReajustePercentual] = useState(
    contrato?.reajuste_percentual?.toString() ?? '0',
  )
  const [descricao, setDescricao] = useState(contrato?.descricao ?? '')
  const [status, setStatus] = useState(contrato?.status ?? 'ativo')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    ;(async () => {
      const { data } = await supabase
        .from('erp_clientes')
        .select('id, nome_fantasia, razao_social, cnpj_cpf, email, telefone')
        .eq('company_id', companyId)
        .eq('ativo', true)
        .order('nome_fantasia')
      if (!ignore && data) setClientes(data as Cliente[])
    })()
    return () => { ignore = true }
  }, [companyId])

  async function handleSalvar() {
    if (!nome.trim()) {
      setErro('Dá um nome para essa cobrança — ex: "Aluguel sala 101"')
      return
    }
    const valorMensalNum = moedaParaNumero(valorMensal)
    if (valorMensalNum == null || valorMensalNum <= 0) {
      setErro('Valor precisa ser maior que zero')
      return
    }
    if (!dataInicio) {
      setErro('Quando essa cobrança começa?')
      return
    }
    setSalvando(true)
    setErro(null)

    const clienteSel = clientes.find((c) => c.id === clienteId) ?? null

    // RD-98/RD-99: salvar via RPC guardada fn_contrato_salvar (validação + multi-tenant + audit + número único no
    // servidor). Antes era INSERT/UPDATE direto em erp_contratos, sem guarda e com número CTR-Date.now que podia colidir.
    const dados = {
      nome: nome.trim(),
      tipo,
      cliente_id: clienteId || null,
      cliente_nome: clienteSel ? nomeDoCliente(clienteSel) : null,
      cliente_cnpj: clienteSel?.cnpj_cpf ?? null,
      cliente_email: clienteSel?.email ?? null,
      cliente_telefone: clienteSel?.telefone ?? null,
      valor_mensal: String(valorMensalNum),
      data_inicio: dataInicio,
      data_fim: dataFim || null,
      dia_vencimento: diaVencimento,
      periodicidade,
      tipo_reajuste: tipoReajuste,
      reajuste_percentual: reajustePercentual,
      descricao: descricao.trim() || null,
      status,
    }

    const { data, error } = await supabase.rpc('fn_contrato_salvar', {
      p_id: contrato?.id ?? null,
      p_company_id: companyId,
      p_dados: dados,
    })

    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string; mensagem?: string } | null
    if (error || !r?.ok) {
      // A RPC devolve mensagem em linguagem do usuário; falha de transporte vira texto amigável (nunca o erro cru do banco).
      setErro(!error && r?.mensagem ? r.mensagem : erroAmigavel(error, 'Não consegui salvar a cobrança. Tente de novo.'))
      return
    }
    onSaved()
  }

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: estruturaAlfa(50), display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: FUNDO, borderRadius: 12, maxWidth: 700, width: '100%', maxHeight: '92vh', overflowY: 'auto' }}
      >
        <div style={{ background: ESTRUTURA, color: FUNDO, padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTopLeftRadius: 12, borderTopRightRadius: 12, position: 'sticky', top: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {contrato?.id ? 'Editar cobrança' : 'Nova cobrança recorrente'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            style={{ background: 'transparent', color: FUNDO, border: 'none', fontSize: 22, cursor: 'pointer', padding: 0, width: 28, height: 28, lineHeight: 1 }}
          >
            ×
          </button>
        </div>

        <div style={{ padding: 20 }}>
          {erro && (
            <div style={{ background: VERMELHO_SUAVE, color: VERMELHO, padding: '10px 14px', borderRadius: 6, marginBottom: 16, fontSize: 13 }}>{erro}</div>
          )}

          <Campo ajuda="ge.contratos.form.nome" label="Nome da cobrança *" hint='Ex: "Aluguel sala 101", "Mensalidade Cliente ABC"'>
            <input value={nome} onChange={(e) => setNome(e.target.value)} style={inputStyle} />
          </Campo>

          <div style={gridResponsivo}>
            <Campo ajuda="ge.contratos.form.tipo" label="Tipo *">
              <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={inputStyle}>
                {TIPOS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </Campo>
            <Campo ajuda="ge.contratos.form.status" label="Status">
              <select value={status} onChange={(e) => setStatus(e.target.value)} style={inputStyle}>
                <option value="ativo">Ativo · cobrando</option>
                <option value="suspenso">Pausado</option>
                <option value="encerrado">Encerrado</option>
              </select>
            </Campo>
          </div>

          <Campo ajuda="ge.contratos.form.cliente" label="Cliente (opcional)" hint="Vincule a um cliente cadastrado. Se vazio, fica como cobrança avulsa.">
            <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} style={inputStyle}>
              <option value="">— Sem cliente vinculado —</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {nomeDoCliente(c)}
                  {c.cnpj_cpf ? ` · ${c.cnpj_cpf}` : ''}
                </option>
              ))}
            </select>
          </Campo>

          <div style={{ ...gridResponsivo, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <Campo ajuda="ge.contratos.form.valor" label="Valor *">
              <CampoMoeda value={valorMensal} onChange={setValorMensal} placeholder="0,00" style={inputStyle} />
            </Campo>
            <Campo ajuda="ge.contratos.form.frequencia" label="Frequência *">
              <select value={periodicidade} onChange={(e) => setPeriodicidade(e.target.value)} style={inputStyle}>
                {PERIODICIDADES.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </Campo>
            <Campo ajuda="ge.contratos.form.dia_vencimento" label="Dia vence *">
              <input type="number" min={1} max={31} value={diaVencimento} onChange={(e) => setDiaVencimento(e.target.value)} style={inputStyle} />
            </Campo>
          </div>

          <div style={gridResponsivo}>
            <Campo ajuda="ge.contratos.form.inicio" label="Quando começa *">
              <input type="date" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} style={inputStyle} />
            </Campo>
            <Campo ajuda="ge.contratos.form.fim" label="Quando acaba (deixe vazio se indefinido)">
              <input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} style={inputStyle} />
            </Campo>
          </div>

          <div style={gridResponsivo}>
            <Campo ajuda="ge.contratos.form.reajuste" label="Reajuste">
              <select value={tipoReajuste} onChange={(e) => setTipoReajuste(e.target.value)} style={inputStyle}>
                {TIPOS_REAJUSTE.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </Campo>
            <Campo ajuda="ge.contratos.form.reajuste_pct" label="% anual">
              <input type="number" step="0.01" value={reajustePercentual} onChange={(e) => setReajustePercentual(e.target.value)} disabled={tipoReajuste === 'nenhum'} style={inputStyle} />
            </Campo>
          </div>

          <Campo ajuda="ge.contratos.form.observacoes" label="Observações (opcional)">
            <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={3} style={{ ...inputStyle, fontFamily: 'inherit' }} placeholder="Algum detalhe importante?" />
          </Campo>

          <div style={{ marginTop: 18, paddingTop: 16, borderTop: `0.5px solid ${estruturaAlfa(12)}` }}>
            {contrato?.id ? (
              <>
                <ContratoArquivos companyId={companyId} contratoId={contrato.id} />
                <ContratoAssinatura contratoId={contrato.id} cliente={{
                  nome: contrato.cliente_nome, documento: contrato.cliente_cnpj, email: contrato.cliente_email, telefone: contrato.cliente_telefone,
                }} />
              </>
            ) : (
              <div style={{ fontSize: 12, color: estruturaAlfa(60), fontStyle: 'italic', padding: '4px 0' }}>
                Salve a cobrança primeiro pra anexar o contrato assinado (PDF/imagem).
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20, flexWrap: 'wrap' }}>
            <button type="button" onClick={onClose} disabled={salvando} style={{ background: 'transparent', color: ESTRUTURA, border: `0.5px solid ${estruturaAlfa(25)}`, padding: '10px 20px', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>
              Cancelar
            </button>
            <button type="button" onClick={handleSalvar} disabled={salvando} style={{ background: DESTAQUE, color: ESTRUTURA, border: 'none', padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: salvando ? 'wait' : 'pointer' }}>
              {salvando ? 'Salvando…' : contrato?.id ? 'Salvar alterações' : 'Cadastrar cobrança'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Campo({ label, hint, ajuda, children }: { label: string; hint?: string; ajuda?: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>
        {label}
        {ajuda && <AjudaCampo chave={ajuda} rota={ROTA_AJUDA} />}
      </label>
      {children}
      {hint && <div style={{ fontSize: 11, color: estruturaAlfa(50), marginTop: 4 }}>{hint}</div>}
    </div>
  )
}
