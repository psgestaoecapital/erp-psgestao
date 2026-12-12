'use client'

// PS EHS · M6 Saúde ocupacional — EHS-2 fatia 4: tela do ASO (lista + situação de vencimento + importar externo).
// Backend: #8987 (ehs_aso + fn_ehs_aso_listar) + #8996 (fn_ehs_aso_importar, casa por CPF). Base do S-2220.
// Casco RD-106 (PaginaPremium) + tokens --ps-*; "?" (RD-95) em todo campo/coluna/filtro/ação; celular.
// Code: auditor_pdca_2

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { type KpiBloco } from '@/components/comum/FaixaKpi'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { Esqueleto, ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'

type Situacao = 'vigente' | 'a_vencer' | 'vencido' | 'sem_validade'
type Aso = {
  id: string
  funcionario_id: string | null
  cpf: string | null
  tipo: string
  data_exame: string | null
  medico_nome: string | null
  medico_crm: string | null
  medico_crm_uf: string | null
  conclusao: string | null
  vencimento: string | null
  origem: string | null
  situacao: Situacao
}
type Resumo = { total: number; vigente: number; a_vencer: number; vencido: number; sem_validade: number; inaptos: number }
type Retorno = { ok: boolean; erro?: string; asos: Aso[]; resumo: Resumo }
type Importado = { ok: boolean; erro?: string; casado?: boolean; funcionario_nome?: string | null }

const TIPOS: { v: string; r: string }[] = [
  { v: 'admissional', r: 'Admissional' },
  { v: 'periodico', r: 'Periódico' },
  { v: 'retorno_ao_trabalho', r: 'Retorno ao trabalho' },
  { v: 'mudanca_de_funcao', r: 'Mudança de função' },
  { v: 'monitoracao_pontual', r: 'Monitoração pontual' },
  { v: 'demissional', r: 'Demissional' },
]
const CONCLUSOES: { v: string; r: string }[] = [
  { v: 'apto', r: 'Apto' },
  { v: 'inapto', r: 'Inapto' },
  { v: 'apto_com_restricao', r: 'Apto com restrição' },
]
const SITUACAO_ROTULO: Record<Situacao, string> = {
  vigente: 'Vigente', a_vencer: 'A vencer', vencido: 'Vencido', sem_validade: 'Sem validade',
}
const SITUACAO_COR: Record<Situacao, string> = {
  vigente: 'var(--ps-verde)', a_vencer: 'var(--ps-amarelo)', vencido: 'var(--ps-vermelho)', sem_validade: 'var(--ps-texto-suave)',
}

const campo: React.CSSProperties = {
  minHeight: 40,
  border: '1px solid var(--ps-borda)',
  borderRadius: 'var(--ps-raio-campo, 10px)',
  padding: '6px 10px',
  fontSize: 'var(--ps-fs-sm)',
  background: 'var(--ps-superficie)',
  color: 'var(--ps-texto)',
  width: '100%',
}
const btnPrimario: React.CSSProperties = {
  background: 'var(--ps-estrutura)',
  color: 'var(--ps-contraste, var(--ps-fundo))',
  border: 'none',
  borderRadius: 'var(--ps-raio-botao, 10px)',
  padding: '8px 16px',
  fontWeight: 700,
  fontSize: 'var(--ps-fs-sm)',
  cursor: 'pointer',
  minHeight: 40,
}

// Invólucro de campo com "?" (RD-95): delega ao CampoFormulario do kit (rótulo ACIMA + AjudaCampo pela chave).
// O atributo `chave` deixa o gate RD-95 (check-ajuda-campo-telas-alteradas) reconhecer o "?" no estático.
function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: React.ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

function fmtData(d: string | null): string {
  if (!d) return '—'
  const [a, m, dia] = d.slice(0, 10).split('-')
  return a && m && dia ? `${dia}/${m}/${a}` : d
}
function fmtCpf(c: string | null): string {
  const s = (c ?? '').replace(/\D/g, '')
  return s.length === 11 ? `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}` : (c ?? '—')
}
function rotuloTipo(v: string): string { return TIPOS.find((t) => t.v === v)?.r ?? v }
function rotuloConclusao(v: string | null): string { return CONCLUSOES.find((c) => c.v === v)?.r ?? (v ?? '—') }

export default function SaudeOcupacionalPage() {
  const { companyIds } = useCompanyIds()
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const empresa = useMemo(() => (companyIds ?? [])[0] ?? '', [companyIdsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [asos, setAsos] = useState<Aso[]>([])
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [nomes, setNomes] = useState<Record<string, string>>({})
  const [filtro, setFiltro] = useState<string>('')

  // formulário de importação
  const [importar, setImportar] = useState(false)
  const [cpf, setCpf] = useState('')
  const [tipo, setTipo] = useState('periodico')
  const [dataExame, setDataExame] = useState('')
  const [conclusao, setConclusao] = useState('apto')
  const [medicoNome, setMedicoNome] = useState('')
  const [medicoCrm, setMedicoCrm] = useState('')
  const [medicoUf, setMedicoUf] = useState('')
  const [vencimento, setVencimento] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); setAsos([]); setResumo(null); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_aso_listar', {
      p_company_id: empresa, p_funcionario_id: null, p_situacao: filtro || null,
    })
    if (error || !data || (data as Retorno).ok === false) {
      setErro((data as Retorno)?.erro || error?.message || 'Não foi possível carregar os ASO agora.')
      setAsos([]); setResumo(null); setLoading(false); return
    }
    const ret = data as Retorno
    const lista = ret.asos ?? []
    setAsos(lista); setResumo(ret.resumo ?? null)
    const ids = Array.from(new Set(lista.map((a) => a.funcionario_id).filter(Boolean))) as string[]
    if (ids.length > 0) {
      const { data: fs } = await supabase.from('compliance_funcionarios').select('id,nome_completo').in('id', ids)
      const mapa: Record<string, string> = {}
      for (const f of (fs ?? []) as { id: string; nome_completo: string }[]) mapa[f.id] = f.nome_completo
      setNomes(mapa)
    } else { setNomes({}) }
    setLoading(false)
  }, [empresa, filtro])

  useEffect(() => { void carregar() }, [carregar])

  const limparForm = () => {
    setCpf(''); setTipo('periodico'); setDataExame(''); setConclusao('apto')
    setMedicoNome(''); setMedicoCrm(''); setMedicoUf(''); setVencimento(''); setMsg(null)
  }

  const enviarImportacao = async () => {
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_ehs_aso_importar', {
      p_company_id: empresa,
      p_cpf: cpf,
      p_tipo: tipo,
      p_data_exame: dataExame || null,
      p_conclusao: conclusao || null,
      p_medico_nome: medicoNome || null,
      p_medico_crm: medicoCrm || null,
      p_medico_crm_uf: medicoUf || null,
      p_vencimento: vencimento || null,
    })
    setSalvando(false)
    const ret = data as Importado | null
    if (error || !ret || ret.ok === false) {
      const mapaErro: Record<string, string> = {
        cpf_invalido: 'CPF inválido: informe os 11 dígitos.',
        tipo_invalido: 'Escolha um tipo de exame válido.',
        data_exame_obrigatoria: 'Informe a data do exame.',
        conclusao_invalida: 'Conclusão inválida.',
        sem_acesso: 'Sem acesso a esta empresa.',
        empresa_obrigatoria: 'Nenhuma empresa selecionada.',
      }
      setMsg(mapaErro[ret?.erro ?? ''] ?? error?.message ?? 'Não foi possível importar o ASO.')
      return
    }
    setMsg(ret.casado
      ? `ASO importado e vinculado a ${ret.funcionario_nome ?? 'trabalhador'}.`
      : 'ASO importado. Ainda sem trabalhador com este CPF — o vínculo é feito quando o cadastro existir.')
    limparForm()
    void carregar()
  }

  const kpis: KpiBloco[] = resumo ? [
    { rotulo: 'Total de ASO', valor: resumo.total, ajudaChave: 'ehs.saude_ocupacional.kpi_total' },
    { rotulo: 'Vigentes', valor: resumo.vigente, ajudaChave: 'ehs.saude_ocupacional.kpi_vigente' },
    { rotulo: 'A vencer (30 dias)', valor: resumo.a_vencer, ajudaChave: 'ehs.saude_ocupacional.kpi_a_vencer' },
    { rotulo: 'Vencidos', valor: resumo.vencido, quedaEhBoa: true, ajudaChave: 'ehs.saude_ocupacional.kpi_vencido' },
    { rotulo: 'Inaptos', valor: resumo.inaptos, quedaEhBoa: true, ajudaChave: 'ehs.saude_ocupacional.kpi_inaptos' },
  ] : []

  const colunas: ColunaTabela<Aso>[] = [
    {
      chave: 'trabalhador', titulo: 'Trabalhador', ajudaChave: 'ehs.saude_ocupacional.col_trabalhador',
      render: (a: Aso) => (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontWeight: 600 }}>{(a.funcionario_id && nomes[a.funcionario_id]) || 'Sem vínculo'}</span>
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{fmtCpf(a.cpf)}</span>
        </div>
      ),
    },
    { chave: 'tipo', titulo: 'Tipo', ajudaChave: 'ehs.saude_ocupacional.col_tipo', render: (a: Aso) => rotuloTipo(a.tipo) },
    { chave: 'data_exame', titulo: 'Data do exame', ajudaChave: 'ehs.saude_ocupacional.col_data', render: (a: Aso) => fmtData(a.data_exame) },
    {
      chave: 'medico', titulo: 'Médico', ajudaChave: 'ehs.saude_ocupacional.col_medico',
      render: (a: Aso) => a.medico_nome ? `${a.medico_nome}${a.medico_crm ? ` · CRM ${a.medico_crm}${a.medico_crm_uf ? '/' + a.medico_crm_uf : ''}` : ''}` : '—',
    },
    { chave: 'conclusao', titulo: 'Conclusão', ajudaChave: 'ehs.saude_ocupacional.col_conclusao', render: (a: Aso) => rotuloConclusao(a.conclusao) },
    { chave: 'vencimento', titulo: 'Vencimento', ajudaChave: 'ehs.saude_ocupacional.col_vencimento', render: (a: Aso) => fmtData(a.vencimento) },
    {
      chave: 'situacao', titulo: 'Situação', ajudaChave: 'ehs.saude_ocupacional.col_situacao',
      render: (a: Aso) => (
        <span style={{
          display: 'inline-block', padding: '2px 10px', borderRadius: 'var(--ps-raio-botao, 10px)',
          fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-contraste, var(--ps-fundo))',
          background: SITUACAO_COR[a.situacao],
        }}>{SITUACAO_ROTULO[a.situacao]}</span>
      ),
    },
  ]

  const botaoImportar = (
    <button type="button" style={btnPrimario} onClick={() => { limparForm(); setImportar(true) }} data-testid="aso-importar">
      Importar ASO externo
    </button>
  )

  return (
    <PaginaPremium
      titulo="Saúde ocupacional (ASO)"
      subtitulo="Atestados de Saúde Ocupacional: situação de vencimento e importação do exame feito fora. Base do S-2220."
      ajudaChave="ehs.saude_ocupacional.pagina"
      acaoPrincipal={botaoImportar}
    >
      {loading ? (
        <Esqueleto linhas={6} />
      ) : erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : !empresa ? (
        <ErroAmigavel titulo="Nenhuma empresa selecionada" descricao="Escolha uma empresa no topo para ver os ASO." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          <FaixaKpi itens={kpis} />

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)', display: 'inline-flex', alignItems: 'center' }}>
              Situação
              <AjudaCampo chave="ehs.saude_ocupacional.filtro_situacao" />
            </label>
            <select value={filtro} onChange={(e) => setFiltro(e.target.value)} style={{ ...campo, width: 220 }} data-testid="aso-filtro-situacao">
              <option value="">Todas</option>
              <option value="vigente">Vigentes</option>
              <option value="a_vencer">A vencer</option>
              <option value="vencido">Vencidos</option>
              <option value="sem_validade">Sem validade</option>
            </select>
          </div>

          {asos.length === 0 ? (
            <EstadoVazio
              titulo="Nenhum ASO ainda"
              descricao="Importe o ASO de um exame feito fora para começar — ele casa com o trabalhador pelo CPF."
              acao={botaoImportar}
            />
          ) : (
            <TabelaPremium colunas={colunas} linhas={asos} chaveLinha={(a) => a.id} />
          )}
        </div>
      )}

      <FormularioLateral
        aberto={importar}
        aoFechar={() => setImportar(false)}
        titulo="Importar ASO externo"
        subtitulo="Exame feito em clínica de fora — casa o trabalhador pelo CPF."
        ajudaChave="ehs.saude_ocupacional.acao_importar"
        rodape={
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
            {msg && <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)' }}>{msg}</span>}
            <button type="button" style={btnPrimario} disabled={salvando} onClick={() => void enviarImportacao()} data-testid="aso-salvar-importacao">
              {salvando ? 'Importando…' : 'Importar'}
            </button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)' }}>
          <Campo rotulo="CPF do trabalhador" chave="ehs.saude_ocupacional.cpf" obrigatorio>
            <input value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" style={campo} inputMode="numeric" />
          </Campo>
          <Campo rotulo="Tipo do exame" chave="ehs.saude_ocupacional.tipo" obrigatorio>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={campo}>
              {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.r}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Data do exame" chave="ehs.saude_ocupacional.data_exame" obrigatorio>
            <input type="date" value={dataExame} onChange={(e) => setDataExame(e.target.value)} style={campo} />
          </Campo>
          <Campo rotulo="Conclusão" chave="ehs.saude_ocupacional.conclusao">
            <select value={conclusao} onChange={(e) => setConclusao(e.target.value)} style={campo}>
              {CONCLUSOES.map((c) => <option key={c.v} value={c.v}>{c.r}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Médico" chave="ehs.saude_ocupacional.medico_nome">
            <input value={medicoNome} onChange={(e) => setMedicoNome(e.target.value)} placeholder="Nome do médico" style={campo} />
          </Campo>
          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)' }}>
            <Campo rotulo="CRM" chave="ehs.saude_ocupacional.medico_crm">
              <input value={medicoCrm} onChange={(e) => setMedicoCrm(e.target.value)} placeholder="12345" style={campo} />
            </Campo>
            <Campo rotulo="UF do CRM" chave="ehs.saude_ocupacional.medico_crm_uf">
              <input value={medicoUf} onChange={(e) => setMedicoUf(e.target.value.toUpperCase().slice(0, 2))} placeholder="SP" style={campo} />
            </Campo>
          </div>
          <Campo rotulo="Vencimento" chave="ehs.saude_ocupacional.vencimento">
            <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} style={campo} />
          </Campo>
        </div>
      </FormularioLateral>
    </PaginaPremium>
  )
}
