'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { authFetch } from '@/lib/authFetch'
import { fmtData, fmtDataHora } from '@/lib/psgc-tokens'
import { UploadDocumentoModal, type UploadContext } from '../../_components/UploadDocumentoModal'
import { C, StatusBadge, baixarDocumento } from '../../_components/ui'
import MarcarDocsPessoa from './MarcarDocsPessoa'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { supabase } from '@/lib/supabase'

type Matriz = {
  tipo_documento_id: string | null
  exigido_id?: string | null
  tipo_slug: string
  tipo_nome: string
  tipo_grupo: string | null
  obrigatorio: boolean
  documento_id: string | null
  data_emissao: string | null
  data_validade: string | null
  status_validade: string | null
  status_final: string
  dias_para_vencer: number | null
  arquivo_url: string | null
}

type Documento = {
  id: string
  tipo_documento_id: string
  data_emissao: string | null
  data_validade: string | null
  status_validade: string | null
  numero_documento: string | null
  emissor: string | null
  arquivo_nome_original: string
  uploaded_at: string
  versao: number
  ativo: boolean
}

type Funcionario = Record<string, any>
// LGPD (20261005180000): salário individual só para quem vê salário; os demais veem a média da função (grupo de 3+)
type SalarioInfo = { pode_ver: boolean; cargo?: string | null; pessoas_no_cargo?: number; media_funcao?: number | null }

export default function FuncionarioDetalhePage() {
  const params = useParams()
  const id = String(params?.id ?? '')
  const [tab, setTab] = useState<'dados' | 'documentos' | 'historico'>('dados')
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [funcionario, setFuncionario] = useState<Funcionario | null>(null)
  const [salario, setSalario] = useState<SalarioInfo | null>(null)
  const [matriz, setMatriz] = useState<Matriz[]>([])
  const [historico, setHistorico] = useState<Documento[]>([])
  const [uploadCtx, setUploadCtx] = useState<UploadContext | null>(null)

  const carregar = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setErro(null)
    try {
      const res = await authFetch(`/api/compliance/funcionarios/${id}`)
      const j = await res.json()
      if (!j.ok) throw new Error(j.error || 'falha')
      setFuncionario(j.funcionario)
      setSalario(j.salario ?? null)
      setMatriz(j.matriz || [])
      setHistorico(j.historico || [])
    } catch (e: any) {
      setErro(e.message)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { carregar() }, [carregar])

  // #47 · a lista de documentos mostra só o que se aplica à pessoa: o marcado "não se aplica" sai da lista
  // (continua visível — e reversível — em "Quais documentos esta pessoa precisa").
  const matrizAplicavel = matriz.filter((m) => m.status_final !== 'nao_se_aplica')

  // #4037 (Frioeste): botão "Não se aplica" ao lado de cada item, direto na lista de documentos.
  // Reutiliza a RPC provada do painel "Quais documentos esta pessoa precisa" (fn_compliance_pessoa_dispensar):
  // marca o treinamento como não aplicável SÓ para este colaborador (ex.: auxiliar mecânico sem NR12/NR10).
  // Reversível em "Voltar a exigir" no mesmo painel. Um clique, sem justificativa obrigatória (pedido da cliente #47).
  async function marcarNaoSeAplica(m: Matriz) {
    if (!funcionario || !m.tipo_documento_id) return
    if (!confirm(`Marcar "${m.tipo_nome}" como NÃO aplicável para ${funcionario.nome_completo}? Ele sai da lista de documentos desta pessoa. Dá para voltar a exigir em "Quais documentos esta pessoa precisa".`)) return
    setErro(null)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const { error } = await supabase.rpc('fn_compliance_pessoa_dispensar', {
        p_company_id: funcionario.company_id,
        p_funcionario_id: funcionario.id,
        p_tipo_documento_id: m.tipo_documento_id,
        p_on: true,
        p_motivo: null,
        p_user: user?.id ?? null,
      })
      if (error) throw error
      await carregar()
    } catch (e: any) {
      setErro(e?.message || 'Falha ao marcar não aplicável')
    }
  }

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 24px' }}>
        <header style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS · Funcionário</p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 30, fontWeight: 400, margin: '4px 0 4px' }}>
              {funcionario?.nome_completo || (loading ? 'Carregando…' : 'Não encontrado')}
            </h1>
            <p style={{ margin: 0, fontSize: 13, color: C.muted }}>
              {funcionario?.cargo || '—'} · {funcionario?.setor || '—'} · {funcionario?.empresa_tomadora_nome || 'sem tomadora'}
            </p>
          </div>
          <Link href="/dashboard/ehs/funcionarios" style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>
            ← Voltar
          </Link>
        </header>

        {erro && (<div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{erro}</div>)}

        {/* Abas */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 16, borderBottom: `1px solid ${C.borderLt}` }}>
          {([
            { k: 'dados', label: 'Dados' },
            { k: 'documentos', label: `Documentos (${matrizAplicavel.length})` },
            { k: 'historico', label: `Histórico (${historico.length})` },
          ] as const).map((t) => (
            <button
              key={t.k}
              onClick={() => setTab(t.k)}
              style={{
                padding: '10px 16px',
                border: 'none',
                borderBottom: tab === t.k ? `2px solid ${C.espresso}` : '2px solid transparent',
                background: 'transparent',
                color: tab === t.k ? C.espresso : C.muted,
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'dados' && funcionario && (
          <AbaDados funcionario={funcionario} salario={salario} onSaved={carregar} />
        )}
        {tab === 'documentos' && funcionario && (
          <MarcarDocsPessoa companyId={funcionario.company_id} funcionarioId={funcionario.id} onChanged={carregar} />
        )}
        {tab === 'documentos' && (
          <AbaDocumentos
            loading={loading}
            matriz={matrizAplicavel}
            onUpload={(m, modo) => {
              if (!funcionario) return
              setUploadCtx({
                companyId: funcionario.company_id,
                tipoDocumentoId: m.tipo_documento_id,
                exigidoId: m.exigido_id ?? null,
                tipoNome: m.tipo_nome,
                funcionarioId: funcionario.id,
                modo,
              })
            }}
            onBaixar={(docId) => baixarDocumento(docId)}
            onNaoSeAplica={marcarNaoSeAplica}
          />
        )}
        {tab === 'historico' && (
          <AbaHistorico historico={historico} onBaixar={(docId) => baixarDocumento(docId)} />
        )}
      </div>

      {uploadCtx && (
        <UploadDocumentoModal
          ctx={uploadCtx}
          onClose={() => setUploadCtx(null)}
          onUploaded={() => {
            setUploadCtx(null)
            carregar()
          }}
        />
      )}
    </div>
  )
}

function AbaDados({ funcionario, salario, onSaved }: { funcionario: Funcionario; salario: SalarioInfo | null; onSaved: () => void }) {
  const podeVerSalario = salario?.pode_ver === true
  const [form, setForm] = useState<Funcionario>(funcionario)
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => { setForm(funcionario) }, [funcionario])
  function set(k: string, v: any) { setForm((f: Funcionario) => ({ ...f, [k]: v })) }

  async function salvar() {
    setSalvando(true)
    setMsg(null)
    try {
      const payload = { ...form }
      delete payload.id
      delete payload.company_id
      delete payload.created_at
      delete payload.updated_at
      // salário só vai quando quem vê salário alterou (cada gravação fica registrada); os demais nunca enviam
      if (!podeVerSalario || (payload.salario_base ?? null) === (funcionario.salario_base ?? null)) delete payload.salario_base
      const res = await authFetch(`/api/compliance/funcionarios/${funcionario.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (!j.ok) throw new Error(j.error || 'falha')
      setMsg('Salvo com sucesso')
      onSaved()
    } catch (e: any) {
      setMsg(`Erro: ${e.message}`)
    } finally {
      setSalvando(false)
      setTimeout(() => setMsg(null), 4000)
    }
  }

  return (
    <section style={{ background: 'white', borderRadius: 12, padding: 24, boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
      {msg && (<div style={{ backgroundColor: C.beigeLt, color: C.espresso, padding: '8px 12px', borderRadius: 6, marginBottom: 16, fontSize: 13 }}>{msg}</div>)}
      <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, fontWeight: 500, margin: '0 0 12px' }}>Pessoais</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        <F label="Nome completo *" chave="compliance.funcionario.nome_completo" v={form.nome_completo || ''} onChange={(v) => set('nome_completo', v)} />
        <F label="CPF" chave="compliance.funcionario.cpf" v={form.cpf || ''} onChange={(v) => set('cpf', v)} />
        <F label="RG" chave="compliance.funcionario.rg" v={form.rg || ''} onChange={(v) => set('rg', v)} />
        <F label="Data nascimento" chave="compliance.funcionario.data_nascimento" v={form.data_nascimento || ''} onChange={(v) => set('data_nascimento', v)} type="date" />
        <F label="Email" chave="compliance.funcionario.email" v={form.email || ''} onChange={(v) => set('email', v)} />
        <F label="Telefone" chave="compliance.funcionario.telefone" v={form.telefone || ''} onChange={(v) => set('telefone', v)} />
      </div>

      <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, fontWeight: 500, margin: '20px 0 12px' }}>Endereço</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <F label="CEP" chave="compliance.funcionario.cep" v={form.cep || ''} onChange={(v) => set('cep', v)} />
        <F label="Logradouro" chave="compliance.funcionario.logradouro" v={form.logradouro || ''} onChange={(v) => set('logradouro', v)} />
        <F label="Número" chave="compliance.funcionario.numero" v={form.numero || ''} onChange={(v) => set('numero', v)} />
        <F label="Complemento" chave="compliance.funcionario.complemento" v={form.complemento || ''} onChange={(v) => set('complemento', v)} />
        <F label="Bairro" chave="compliance.funcionario.bairro" v={form.bairro || ''} onChange={(v) => set('bairro', v)} />
        <F label="Cidade" chave="compliance.funcionario.cidade" v={form.cidade || ''} onChange={(v) => set('cidade', v)} />
        <F label="UF" chave="compliance.funcionario.uf" v={form.uf || ''} onChange={(v) => set('uf', v)} />
      </div>

      <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, fontWeight: 500, margin: '20px 0 12px' }}>Contrato</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <F label="Matrícula" chave="compliance.funcionario.matricula" v={form.matricula || ''} onChange={(v) => set('matricula', v)} />
        <F label="Cargo" chave="compliance.funcionario.cargo" v={form.cargo || ''} onChange={(v) => set('cargo', v)} />
        <F label="Setor" chave="compliance.funcionario.setor" v={form.setor || ''} onChange={(v) => set('setor', v)} />
        <F label="Função" chave="compliance.funcionario.funcao" v={form.funcao || ''} onChange={(v) => set('funcao', v)} />
        <F label="Data admissão" chave="compliance.funcionario.data_admissao" v={form.data_admissao || ''} onChange={(v) => set('data_admissao', v)} type="date" />
        <F label="Data demissão" chave="compliance.funcionario.data_demissao" v={form.data_demissao || ''} onChange={(v) => set('data_demissao', v)} type="date" />
        <F label="Tipo contrato" chave="compliance.funcionario.tipo_contrato" v={form.tipo_contrato || ''} onChange={(v) => set('tipo_contrato', v)} />
        {podeVerSalario
          ? <F label="Salário base (R$)" chave="compliance.funcionario.salario_base" v={form.salario_base ?? ''} onChange={(v) => set('salario_base', v === '' ? null : Number(v))} type="number" />
          : (
            <div data-testid="salario-media-funcao" style={{ fontSize: 13, color: C.espresso }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Salário da função</div>
              {salario?.media_funcao != null
                ? <>Média da função{salario.cargo ? ` (${salario.cargo})` : ''}: <b>{Number(salario.media_funcao).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b> · {salario.pessoas_no_cargo} pessoas</>
                : <>Média da função indisponível (menos de 3 pessoas no cargo). O salário individual só aparece para quem tem permissão.</>}
            </div>
          )}
      </div>

      <JornadaEsocial funcionarioId={funcionario.id} />

      <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, fontWeight: 500, margin: '20px 0 12px' }}>Alocação</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <F label="Empresa tomadora" chave="compliance.funcionario.empresa_tomadora" v={form.empresa_tomadora_nome || ''} onChange={(v) => set('empresa_tomadora_nome', v)} />
        <F label="Obra" chave="compliance.funcionario.obra" v={form.obra_nome || ''} onChange={(v) => set('obra_nome', v)} />
      </div>

      <div style={{ marginTop: 12 }}>
        <F label="Observações" chave="compliance.funcionario.observacoes" v={form.observacoes || ''} onChange={(v) => set('observacoes', v)} textarea />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
        <button
          onClick={salvar}
          disabled={salvando}
          style={{ padding: '10px 18px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: salvando ? 'not-allowed' : 'pointer', opacity: salvando ? 0.6 : 1 }}
        >
          {salvando ? 'Salvando…' : 'Salvar alterações'}
        </button>
      </div>
    </section>
  )
}

// eSocial · EC 141/2026 (fim da escala 6x1) · RADAR RD-107 — seletor do tpJornada do vínculo.
// Fonte do domínio: fn_esocial_tp_jornada_listar (catálogo nacional, #7915). Ler/gravar o código do funcionário:
// fn_rh_funcionario_jornada_obter/_definir (#7975) — SECURITY DEFINER, não expõem salário. A escolha é da empresa;
// o sistema só informa e AVISA quando o código atual deixa de valer em 16/12/2026 (RD-107: nunca induzir a erro).
type CatJornada = { codigo: string; descricao: string; vigencia_inicio: string | null; vigencia_fim: string | null }
type JornadaAtual = { tp_jornada: string | null; precisa_ajuste: boolean | null; prazo_s2206: string | null; aviso: string | null }

// Mesma regra de validade do banco (fn__esocial_tp_jornada_validar, usada pela ficha e pelo lote): a data de referência
// é o dia seguinte ao maior fim de vigência do catálogo; código não vigente nela fica DESABILITADO com o motivo.
// Nada cravado aqui — as datas vêm do catálogo parametrizado (esocial_tp_jornada, com fonte_url).
const fmtDataBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
function dataReferencia(cat: CatJornada[]): string | null {
  const fins = cat.map((c) => c.vigencia_fim).filter(Boolean) as string[]
  if (fins.length === 0) return null
  const max = fins.sort().at(-1) as string
  const d = new Date(`${max.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
function motivoInvalido(c: CatJornada, ref: string | null): string | null {
  const r = ref ?? new Date().toISOString().slice(0, 10)
  if (c.vigencia_fim && c.vigencia_fim.slice(0, 10) < r) return `não aceito depois de ${fmtDataBR(c.vigencia_fim)} (EC 141/2026)`
  if (c.vigencia_inicio && c.vigencia_inicio.slice(0, 10) > r) return `aceito só a partir de ${fmtDataBR(c.vigencia_inicio)}`
  return null
}
function sufixoVigencia(c: CatJornada): string {
  if (c.vigencia_inicio && !c.vigencia_fim) return ' · novo (EC 141/2026)'
  return ''
}

function JornadaEsocial({ funcionarioId }: { funcionarioId: string }) {
  const [catalogo, setCatalogo] = useState<CatJornada[]>([])
  const [atual, setAtual] = useState<JornadaAtual | null>(null)
  const [valor, setValor] = useState<string>('')
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const hoje = new Date().toISOString().slice(0, 10)
    const [cat, cur] = await Promise.all([
      supabase.rpc('fn_esocial_tp_jornada_listar', { p_data: hoje, p_somente_vigentes: false }),
      supabase.rpc('fn_rh_funcionario_jornada_obter', { p_funcionario_id: funcionarioId }),
    ])
    if (!cat.error && cat.data) setCatalogo(cat.data as CatJornada[])
    const row = !cur.error && Array.isArray(cur.data) ? (cur.data[0] as JornadaAtual | undefined) : (cur.data as JornadaAtual | null)
    setAtual(row ?? null)
    setValor(row?.tp_jornada ?? '')
  }, [funcionarioId])

  useEffect(() => { carregar() }, [carregar])

  async function salvar(novo: string) {
    setSalvando(true)
    setMsg(null)
    try {
      const { error } = await supabase.rpc('fn_rh_funcionario_jornada_definir', {
        p_funcionario_id: funcionarioId,
        p_tp_jornada: novo === '' ? null : novo,
      })
      if (error) throw error
      setMsg('Tipo de jornada salvo.')
      await carregar()
    } catch (e: any) {
      // a mensagem do banco já diz o porquê (código vencido/inexistente, perfil sem permissão)
      setMsg(`Não salvou: ${e?.message || 'verifique a conexão e tente de novo.'}`)
      setValor(atual?.tp_jornada ?? '')
    } finally {
      setSalvando(false)
      setTimeout(() => setMsg(null), 4000)
    }
  }

  const precisaAjuste = atual?.precisa_ajuste === true
  const refData = useMemo(() => dataReferencia(catalogo), [catalogo])

  return (
    <div style={{ marginTop: 16, maxWidth: 520 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
        <label htmlFor="tp-jornada-esocial" style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Tipo de jornada (eSocial)
        </label>
        <AjudaCampo chave="compliance.funcionario.tp_jornada" rota="/dashboard/ehs/funcionarios/[id]" />
        <select
          id="tp-jornada-esocial"
          data-testid="tp-jornada-select"
          value={valor}
          disabled={salvando}
          onChange={(e) => { setValor(e.target.value); void salvar(e.target.value) }}
          style={{ ...inputStyle(), flexBasis: '100%', marginTop: 4, cursor: salvando ? 'not-allowed' : 'pointer' }}
        >
          <option value="">— não informado —</option>
          {catalogo.map((c) => {
            const motivo = motivoInvalido(c, refData)
            return (
              <option key={c.codigo} value={c.codigo} disabled={!!motivo}>
                {c.codigo} — {c.descricao}{motivo ? ` — ${motivo}` : sufixoVigencia(c)}
              </option>
            )
          })}
        </select>
      </div>

      {msg && (<div style={{ marginTop: 8, fontSize: 12, color: C.espresso }}>{msg}</div>)}

      {precisaAjuste && (
        <div data-testid="tp-jornada-aviso" style={{ marginTop: 10, backgroundColor: C.beigeLt, border: `1px solid ${C.amber}`, color: C.espresso, padding: '10px 12px', borderRadius: 8, fontSize: 12.5, lineHeight: 1.5 }}>
          Este tipo de jornada deixa de ser aceito em <b>16/12/2026</b> (EC 141/2026 — fim da escala 6x1).
          É preciso informar o novo tipo de jornada no evento <b>S-2206</b> até <b>15/01/2027</b>.
          A escolha do novo código é da empresa — este aviso só sinaliza o prazo legal.
        </div>
      )}
    </div>
  )
}

function AbaDocumentos({
  loading, matriz, onUpload, onBaixar, onNaoSeAplica,
}: {
  loading: boolean
  matriz: Matriz[]
  onUpload: (m: Matriz, modo: 'upload' | 'substituir') => void
  onBaixar: (documentoId: string) => void
  onNaoSeAplica: (m: Matriz) => void
}) {
  return (
    <section style={{ background: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ backgroundColor: C.beigeLt }}>
              <Th>Documento</Th>
              <Th>Grupo</Th>
              <Th>Status</Th>
              <Th>Validade</Th>
              <Th><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Ações <AjudaCampo chave="compliance.funcionario.doc_nao_se_aplica" rota="/dashboard/ehs/funcionarios/[id]" /></span></Th>
            </tr>
          </thead>
          <tbody>
            {loading && (<tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
            {!loading && matriz.length === 0 && (<tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Nenhum tipo de documento configurado</td></tr>)}
            {matriz.map((m, i) => {
              const temDoc = !!m.documento_id
              return (
                <tr key={m.tipo_documento_id ?? m.exigido_id ?? m.tipo_slug} data-testid="doc-linha" data-doc={m.tipo_nome} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}` }}>
                  <Td>
                    <div style={{ fontWeight: 600 }}>{m.tipo_nome}</div>
                    {m.obrigatorio && <div style={{ fontSize: 10, color: C.red, marginTop: 2, fontWeight: 600 }}>OBRIGATÓRIO</div>}
                  </Td>
                  <Td>{m.tipo_grupo || '—'}</Td>
                  <Td><StatusBadge status={m.status_final} /></Td>
                  <Td mono>
                    {fmtData(m.data_validade)}
                    {m.dias_para_vencer != null && m.status_final === 'vencendo' && (
                      <div style={{ fontSize: 11, color: C.amber, marginTop: 2 }}>em {m.dias_para_vencer}d</div>
                    )}
                  </Td>
                  <Td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {!temDoc ? (
                        <button onClick={() => onUpload(m, 'upload')} style={btnPrim()}>Upload</button>
                      ) : (
                        <>
                          <button onClick={() => onUpload(m, 'substituir')} style={btnPrim()}>Substituir</button>
                          <button onClick={() => onBaixar(m.documento_id!)} style={btnSec()}>Baixar</button>
                        </>
                      )}
                      {m.tipo_documento_id && (
                        <button onClick={() => onNaoSeAplica(m)} style={btnNaoAplica()} title="Marcar este treinamento/documento como não aplicável a esta pessoa">Não se aplica</button>
                      )}
                    </div>
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function AbaHistorico({ historico, onBaixar }: { historico: Documento[]; onBaixar: (id: string) => void }) {
  if (historico.length === 0) {
    return (
      <section style={{ background: 'white', borderRadius: 12, padding: 32, boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', textAlign: 'center', color: C.muted }}>
        Nenhum documento foi enviado ainda.
      </section>
    )
  }
  return (
    <section style={{ background: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ backgroundColor: C.beigeLt }}>
              <Th>Enviado em</Th>
              <Th>Versão</Th>
              <Th>Arquivo</Th>
              <Th>Emissão</Th>
              <Th>Validade</Th>
              <Th>Status</Th>
              <Th>Ativo</Th>
              <Th>Ações</Th>
            </tr>
          </thead>
          <tbody>
            {historico.map((d, i) => (
              <tr key={d.id} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}`, opacity: d.ativo ? 1 : 0.55 }}>
                <Td mono>{fmtDataHora(d.uploaded_at)}</Td>
                <Td mono>v{d.versao}</Td>
                <Td>{d.arquivo_nome_original}</Td>
                <Td mono>{fmtData(d.data_emissao)}</Td>
                <Td mono>{fmtData(d.data_validade)}</Td>
                <Td><StatusBadge status={d.status_validade} /></Td>
                <Td>{d.ativo ? 'Sim' : 'Substituído'}</Td>
                <Td><button onClick={() => onBaixar(d.id)} style={btnSec()}>Baixar</button></Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function F({ label, chave, v, onChange, type, textarea }: { label: string; chave?: string; v: any; onChange: (v: any) => void; type?: string; textarea?: boolean }) {
  // O "?" (AjudaCampo) fica como IRMÃO do <label>, nunca dentro dele: assim o texto
  // acessível do rótulo continua sendo só "{label}" e o <input> segue como following-sibling
  // direto do <label> (contrato das aceitações LGPD/ficha). O flexWrap mantém rótulo + "?" na
  // 1ª linha e o campo (flexBasis 100%) na 2ª, preservando o layout.
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
      <label style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</label>
      {chave ? <AjudaCampo chave={chave} rota="/dashboard/ehs/funcionarios/[id]" /> : null}
      {textarea ? (
        <textarea value={v} onChange={(e: any) => onChange(e.target.value)} style={{ ...inputStyle(), minHeight: 70, flexBasis: '100%', marginTop: 4 }} />
      ) : (
        <input type={type || 'text'} value={v ?? ''} onChange={(e: any) => onChange(e.target.value)} style={{ ...inputStyle(), flexBasis: '100%', marginTop: 4 }} />
      )}
    </div>
  )
}

function inputStyle() {
  return { width: '100%', padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 14, background: C.offwhite, color: C.ink, boxSizing: 'border-box', fontFamily: 'inherit' } as any
}
function btnPrim() { return { padding: '6px 12px', borderRadius: 6, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 12, fontWeight: 600, cursor: 'pointer' } as any }
function btnSec() { return { padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 12, fontWeight: 600, cursor: 'pointer' } as any }
function btnNaoAplica() { return { padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.red}`, backgroundColor: 'white', color: C.red, fontSize: 12, fontWeight: 600, cursor: 'pointer' } as any }
function Th({ children }: { children: any }) { return (<th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(61, 35, 20, 0.65)' }}>{children}</th>) }
function Td({ children, mono }: { children: any; mono?: boolean }) { return (<td style={{ padding: '10px 16px', verticalAlign: 'top', fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined }}>{children}</td>) }
