'use client'

// Revenda · Chamado #8162 (etapa 2) — Cadastro de "Bancos parceiros" de financiamento.
// Seção nova da Configuração da garagem (/dashboard/revenda/config), separada das contas
// bancárias da própria empresa (erp_banco_*). Grava em veic_banco_parceiro (tabela aditiva da
// etapa 1, RLS por company_id). Aqui a garagem cadastra os bancos que pagam retorno sobre o
// financiamento: nome, % de retorno sobre o valor financiado e prazo médio de pagamento (dias).
// A seleção do banco na venda e a geração da receita vêm nas etapas seguintes.
// RD-98: incluir/editar/excluir visíveis. RD-95: "?" em cada campo. Erro sempre em linguagem
// do usuário (RD-98 e) — nunca a mensagem crua do Postgres.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { buscarClientesErp, nomeErp, type ErpCliente } from '@/components/pm/ClienteBusca'

const C = {
  esp: '#3D2314', espM: '#6B5D4F', espL: '#9C8E80', white: '#FFFFFF', cream: '#F0ECE3',
  border: '#E0D8CC', gold: '#C8941A', green: '#166534', greenBg: '#ECFDF5',
  red: '#A32D2D', redBg: '#FDECEC',
}
const ROTA = '/dashboard/revenda/config'

type Banco = {
  id: string
  nome: string
  retorno_pct: number | null
  prazo_dias: number | null
  ativo: boolean
  // NFS-e de intermediação (10.02): cadastro fiscal do banco (erp_clientes) usado como TOMADOR da nota.
  // Travado pelo cadastro (CNPJ/razão/endereço/IBGE) — a ficha do veículo puxa daqui, nunca texto livre.
  cliente_id: string | null
}
type Form = { nome: string; retorno_pct: string; prazo_dias: string; ativo: boolean; cliente_id: string | null; cliente_nome: string }
const VAZIO: Form = { nome: '', retorno_pct: '', prazo_dias: '', ativo: true, cliente_id: null, cliente_nome: '' }

// Chamado #5660: aceitar vírgula como separador decimal (e ponto de milhar) no % de
// retorno. Reusa a fonte única parseNumBR (src/lib/num.ts): "2,5"→2.5, "1.234,56"→1234.56.
// Antes, Number("1.234,56".replace(',','.'))="1.234.56"→NaN zerava o valor silenciosamente.
const decOrNull = (s: string): number | null => parseNumBR(s)
const intOrNull = (s: string): number | null => {
  const n = parseInt(String(s).replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(n) ? n : null
}
const pct = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`)

export function BancosParceiros({ companyId }: { companyId: string | null }) {
  const [lista, setLista] = useState<Banco[]>([])
  const [carregando, setCarregando] = useState(true)
  const [form, setForm] = useState<Form>(VAZIO)
  const [editId, setEditId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  // busca do cadastro fiscal do banco (erp_clientes) por nome/CNPJ — binda o tomador da NFS-e ao cadastro
  const [cliBusca, setCliBusca] = useState('')
  const [cliLista, setCliLista] = useState<ErpCliente[]>([])
  const [cliAberto, setCliAberto] = useState(false)

  useEffect(() => {
    if (!cliAberto || !companyId || cliBusca.trim().length < 2) { setCliLista([]); return }
    const t = setTimeout(() => { void buscarClientesErp(companyId, cliBusca).then(setCliLista) }, 220)
    return () => clearTimeout(t)
  }, [cliBusca, cliAberto, companyId])

  const carregar = useCallback(async () => {
    if (!companyId) { setLista([]); setCarregando(false); return }
    setCarregando(true)
    const { data, error } = await supabase
      .from('veic_banco_parceiro')
      .select('id, nome, retorno_pct, prazo_dias, ativo, cliente_id')
      .eq('company_id', companyId)
      .order('ativo', { ascending: false })
      .order('nome', { ascending: true })
    if (error) { setErro('Não foi possível carregar os bancos parceiros. Tente recarregar a página.'); setLista([]) }
    else { setErro(null); setLista((data ?? []) as Banco[]) }
    setCarregando(false)
  }, [companyId])

  useEffect(() => { void carregar() }, [carregar])

  function limpar() { setForm(VAZIO); setEditId(null); setErro(null); setCliBusca(''); setCliAberto(false) }

  async function editar(b: Banco) {
    setEditId(b.id)
    setForm({
      nome: b.nome ?? '',
      retorno_pct: b.retorno_pct == null ? '' : String(b.retorno_pct).replace('.', ','),
      prazo_dias: b.prazo_dias == null ? '' : String(b.prazo_dias),
      ativo: b.ativo,
      cliente_id: b.cliente_id ?? null,
      cliente_nome: '',
    })
    setErro(null); setMsg(null)
    // resolve o nome do cadastro fiscal vinculado (para mostrar no campo de busca)
    if (b.cliente_id && companyId) {
      const { data } = await supabase.from('erp_clientes').select('razao_social, nome_fantasia').eq('id', b.cliente_id).eq('company_id', companyId).maybeSingle()
      const c = data as { razao_social?: string | null; nome_fantasia?: string | null } | null
      if (c) setForm((s) => (s.cliente_id === b.cliente_id ? { ...s, cliente_nome: nomeErp({ razao_social: c.razao_social ?? null, nome_fantasia: c.nome_fantasia ?? null }) } : s))
    }
  }

  async function salvar() {
    if (!companyId) { setErro('Selecione uma empresa para cadastrar bancos parceiros.'); return }
    const nome = form.nome.trim()
    if (!nome) { setErro('Informe o nome do banco parceiro.'); return }
    const retorno = decOrNull(form.retorno_pct)
    if (form.retorno_pct.trim() !== '' && (retorno == null || retorno < 0)) {
      setErro('O % de retorno deve ser um número válido (ex.: 2 ou 2,5). Nada foi gravado.'); return
    }
    const prazo = intOrNull(form.prazo_dias)
    if (form.prazo_dias.trim() !== '' && (prazo == null || prazo < 0)) {
      setErro('O prazo deve ser um número inteiro de dias (ex.: 30). Nada foi gravado.'); return
    }
    setBusy(true); setErro(null); setMsg(null)
    const payload = { nome, retorno_pct: retorno, prazo_dias: prazo, ativo: form.ativo, cliente_id: form.cliente_id }
    let dbErr
    if (editId) {
      const { error } = await supabase.from('veic_banco_parceiro').update(payload).eq('id', editId).eq('company_id', companyId)
      dbErr = error
    } else {
      const { error } = await supabase.from('veic_banco_parceiro').insert({ ...payload, company_id: companyId })
      dbErr = error
    }
    setBusy(false)
    if (dbErr) {
      const dup = (dbErr.code === '23505') || /duplicate|ux_veic_banco_parceiro_company_nome|unique/i.test(dbErr.message || '')
      setErro(dup
        ? `Já existe um banco parceiro chamado "${nome}" nesta empresa. Use outro nome ou edite o existente.`
        : 'Não foi possível salvar o banco parceiro. Confira os dados e tente de novo.')
      return
    }
    setMsg(editId ? 'Banco parceiro atualizado.' : 'Banco parceiro cadastrado.')
    limpar()
    await carregar()
  }

  async function excluir(b: Banco) {
    if (!companyId) return
    if (!window.confirm(`Excluir o banco parceiro "${b.nome}"? As vendas já registradas com ele não são alteradas.`)) return
    setBusy(true); setErro(null); setMsg(null)
    const { error } = await supabase.from('veic_banco_parceiro').delete().eq('id', b.id).eq('company_id', companyId)
    setBusy(false)
    if (error) { setErro('Não foi possível excluir. Tente novamente.'); return }
    setMsg('Banco parceiro excluído.')
    if (editId === b.id) limpar()
    await carregar()
  }

  async function alternarAtivo(b: Banco) {
    if (!companyId) return
    setBusy(true); setErro(null)
    const { error } = await supabase.from('veic_banco_parceiro').update({ ativo: !b.ativo }).eq('id', b.id).eq('company_id', companyId)
    setBusy(false)
    if (error) { setErro('Não foi possível alterar a situação. Tente novamente.'); return }
    await carregar()
  }

  const lbl: React.CSSProperties = { fontSize: 11.5, color: C.espM, display: 'block' }
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', marginTop: 4, padding: 10, fontSize: 14, border: `1px solid ${C.border}`, borderRadius: 8, color: C.esp, background: C.white }

  return (
    <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
        Bancos parceiros (financiamento)
        <AjudaCampo chave="revenda.config.banco_parceiro.secao" rota={ROTA} />
      </div>
      <div style={{ fontSize: 11.5, color: C.espL, margin: '2px 0 10px', lineHeight: 1.45 }}>
        Bancos que pagam retorno sobre o financiamento do veículo. Não confunda com as contas bancárias da empresa.
        O % e o prazo cadastrados aqui são usados na venda para calcular e provisionar a receita de intermediação.
      </div>

      {carregando ? (
        <div style={{ fontSize: 12.5, color: C.espL, fontStyle: 'italic' }}>Carregando…</div>
      ) : lista.length === 0 ? (
        <div style={{ fontSize: 12.5, color: C.espL, fontStyle: 'italic', marginBottom: 10 }}>
          Nenhum banco parceiro cadastrado. Adicione o primeiro no formulário abaixo.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
          {lista.map((b) => (
            <div key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${C.border}`, borderRadius: 9, padding: '8px 10px', opacity: b.ativo ? 1 : 0.6 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.esp }}>{b.nome}{!b.ativo && <span style={{ fontSize: 10.5, color: C.espL, fontWeight: 400 }}> · inativo</span>}</div>
                <div style={{ fontSize: 11.5, color: C.espM }}>Retorno {pct(b.retorno_pct)} · prazo {b.prazo_dias == null ? '—' : `${b.prazo_dias} dia(s)`}</div>
                <div style={{ fontSize: 11, color: b.cliente_id ? C.green : C.espL, marginTop: 2 }}>
                  {b.cliente_id ? '✓ cadastro fiscal p/ NFS-e vinculado' : '• sem cadastro fiscal — a NFS-e usa só o nome (defina para puxar CNPJ/endereço)'}
                </div>
              </div>
              <button onClick={() => void alternarAtivo(b)} disabled={busy} title={b.ativo ? 'inativar' : 'ativar'}
                style={{ border: `1px solid ${C.border}`, background: C.white, color: b.ativo ? C.espM : C.green, borderRadius: 6, padding: '4px 9px', cursor: busy ? 'wait' : 'pointer', fontSize: 11.5 }}>
                {b.ativo ? 'Inativar' : 'Ativar'}
              </button>
              <button onClick={() => void editar(b)} disabled={busy} title="editar"
                style={{ border: `1px solid ${C.border}`, background: C.white, color: C.esp, borderRadius: 6, padding: '4px 9px', cursor: busy ? 'wait' : 'pointer', fontSize: 11.5 }}>
                Editar
              </button>
              <button onClick={() => void excluir(b)} disabled={busy} title="excluir"
                style={{ border: `1px solid ${C.border}`, background: C.white, color: C.red, borderRadius: 6, padding: '4px 9px', cursor: busy ? 'wait' : 'pointer', fontSize: 12 }}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div style={{ borderTop: `1px solid ${C.cream}`, paddingTop: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.espM, marginBottom: 8 }}>{editId ? 'Editar banco parceiro' : 'Novo banco parceiro'}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
          <label style={{ ...lbl, gridColumn: '1 / -1' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>Nome do banco<AjudaCampo chave="revenda.config.banco_parceiro.nome" rota={ROTA} /></span>
            <input value={form.nome} onChange={(e) => setForm((s) => ({ ...s, nome: e.target.value }))} placeholder="Ex.: Banco X Financiamentos" style={inp} />
          </label>
          <label style={lbl}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>% de retorno<AjudaCampo chave="revenda.config.banco_parceiro.retorno_pct" rota={ROTA} /></span>
            <input value={form.retorno_pct} onChange={(e) => setForm((s) => ({ ...s, retorno_pct: e.target.value }))} inputMode="decimal" placeholder="Ex.: 2" style={inp} />
          </label>
          <label style={lbl}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>Prazo (dias)<AjudaCampo chave="revenda.config.banco_parceiro.prazo_dias" rota={ROTA} /></span>
            <input value={form.prazo_dias} onChange={(e) => setForm((s) => ({ ...s, prazo_dias: e.target.value }))} inputMode="numeric" placeholder="Ex.: 30" style={inp} />
          </label>
        </div>
        <div data-ajuda="revenda.config.banco_parceiro.cliente_fiscal" style={{ marginTop: 10, position: 'relative' }}>
          <span style={{ ...lbl, display: 'inline-flex', alignItems: 'center', gap: 3 }}>Cadastro fiscal do banco (tomador da NFS-e)<AjudaCampo chave="revenda.config.banco_parceiro.cliente_fiscal" rota={ROTA} /></span>
          {form.cliente_id && !cliAberto ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px', background: C.white }}>
              <button type="button" onClick={() => { setCliAberto(true); setCliBusca('') }} style={{ flex: 1, minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent', color: C.esp, fontSize: 13, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {form.cliente_nome || 'Cadastro vinculado'}
              </button>
              <button type="button" aria-label="desvincular cadastro fiscal" onClick={() => setForm((s) => ({ ...s, cliente_id: null, cliente_nome: '' }))} style={{ border: `1px solid ${C.border}`, background: C.white, color: C.red, borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 12 }}>✕</button>
            </div>
          ) : (
            <>
              <input value={cliBusca} onFocus={() => setCliAberto(true)} onChange={(e) => { setCliBusca(e.target.value); setCliAberto(true) }} placeholder="Buscar o banco pelo nome ou CNPJ no cadastro de clientes…" style={inp} />
              {cliAberto && (
                <div style={{ position: 'absolute', left: 0, right: 0, zIndex: 30, marginTop: 4, maxHeight: 260, overflowY: 'auto', background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, boxShadow: '0 8px 24px rgba(61,35,20,0.12)' }}>
                  {cliLista.map((c) => (
                    <button key={c.id} type="button" onClick={() => { setForm((s) => ({ ...s, cliente_id: c.id, cliente_nome: nomeErp(c) })); setCliAberto(false); setCliBusca('') }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderBottom: `1px solid ${C.cream}`, background: C.white, cursor: 'pointer', fontSize: 12.5, color: C.esp }}>
                      <span style={{ fontWeight: 600 }}>{nomeErp(c)}</span>
                      <span style={{ display: 'block', fontSize: 11, color: C.espL }}>{[c.razao_social && c.razao_social !== c.nome_fantasia ? c.razao_social : null, c.cpf_cnpj || c.cnpj_cpf, c.cidade].filter(Boolean).join(' · ') || 'sem CNPJ/cidade no cadastro'}</span>
                    </button>
                  ))}
                  {cliLista.length === 0 && <div style={{ padding: '8px 10px', fontSize: 12, color: C.espL }}>{cliBusca.trim().length < 2 ? 'Digite ao menos 2 letras para buscar…' : 'Nenhum cadastro com esse nome/CNPJ. Cadastre o banco em Cadastros › Clientes.'}</div>}
                  <button type="button" onClick={() => { setCliAberto(false); setCliBusca('') }} style={{ position: 'sticky', bottom: 0, display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 'none', borderTop: `1px solid ${C.border}`, background: C.cream, cursor: 'pointer', fontSize: 11.5, color: C.espM }}>fechar</button>
                </div>
              )}
            </>
          )}
          <div style={{ fontSize: 11, color: C.espL, marginTop: 4, lineHeight: 1.4 }}>
            Opcional. Define o CNPJ, a razão social e o endereço (com município/IBGE) que a <b>NFS-e de intermediação</b> usa como tomador — travados do cadastro, sem redigitar. Sem vínculo, a nota sai só com o nome do banco.
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: C.esp, cursor: 'pointer', margin: '10px 0 2px' }}>
          <input type="checkbox" checked={form.ativo} onChange={(e) => setForm((s) => ({ ...s, ativo: e.target.checked }))} style={{ width: 16, height: 16 }} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>Ativo (aparece para seleção na venda)<AjudaCampo chave="revenda.config.banco_parceiro.ativo" rota={ROTA} /></span>
        </label>

        {erro && <div style={{ marginTop: 10, background: C.redBg, border: `1px solid ${C.red}44`, borderRadius: 8, padding: '9px 11px', fontSize: 12.5, color: C.red }}>{erro}</div>}
        {msg && <div style={{ marginTop: 10, background: C.greenBg, border: `1px solid ${C.green}44`, borderRadius: 8, padding: '9px 11px', fontSize: 12.5, color: C.green }}>{msg}</div>}

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button onClick={() => void salvar()} disabled={busy || !companyId}
            style={{ border: 'none', background: busy || !companyId ? C.espL : C.gold, color: '#fff', borderRadius: 9, padding: '10px 18px', fontSize: 13, fontWeight: 800, cursor: busy || !companyId ? 'not-allowed' : 'pointer' }}>
            {busy ? 'Salvando…' : editId ? 'Salvar alterações' : 'Adicionar banco'}
          </button>
          {editId && (
            <button onClick={limpar} disabled={busy}
              style={{ border: `1px solid ${C.border}`, background: C.white, color: C.espM, borderRadius: 9, padding: '10px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              Cancelar
            </button>
          )}
        </div>
        {!companyId && <div style={{ fontSize: 11.5, color: C.espL, marginTop: 8, fontStyle: 'italic' }}>Selecione uma empresa (não consolidado) para cadastrar.</div>}
      </div>
    </div>
  )
}
