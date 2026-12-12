'use client'

// Indústria · Produção genérica · fatia c (FRONTEND) — tarefa 8b73ea60 (Code: auditor_pdca_2).
// "Lançar produção do dia" no MODO PRÓPRIO: a empresa SEM sistema de produção integrado lança aqui,
// celular primeiro, em poucos toques. Mesmos campos do modelo canônico (prod_producao_mov). O modo
// CONECTADO (vem do sistema de produção) é só leitura; esta fatia liga o DISPARO da sincronização
// a partir da tela (fn_prod_producao_dia_sync_conectado, #8500) — idempotente, não toca o modo próprio.
// Backend já na main: fn_prod_producao_dia_lancar (#8499) + fn_prod_producao_dia_listar (#8476)
//   + fn_prod_producao_dia_corrigir + fn_prod_producao_dia_excluir (#8499).
// RD-98 (CRUD completo): esta fatia liga EDITAR e EXCLUIR nos lançamentos do modo próprio; as linhas
//   conectadas (fonte='conectado') ficam só leitura. Exclusão é lógica (rastreável) no backend.
// RD-106: cores por token do design system PS (sem hex cravado). RD-95: "?" em todo campo/ação.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/industrial/producao-dia'
const hojeISO = () => new Date().toISOString().slice(0, 10)
const ddmm = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7)
// pt-BR → número: "1.200,5" vira 1200.5; vazio vira null.
const numBR = (s: string): number | null => {
  const t = (s || '').trim()
  if (!t) return null
  const n = Number(t.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
// número → pt-BR em campo de edição (sem separador de milhar, vírgula decimal): 1020 → "1020"; 1200.5 → "1200,5"
const numParaCampo = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const fmtN = (v: number | null, dec = 0) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec })

type Planta = { id: string; nome_planta: string }
type Setor = { id: string; nome: string }
type Mov = {
  id: string; documento: string | null; data: string; turno: string | null
  setor_id: string | null; setor_nome: string | null
  produto_id: string | null; produto_codigo: string; produto_nome: string; tipo_mov: string
  quantidade: number; unidade: string; pecas: number | null; volumes: number | null
  lote: string | null; responsavel: string | null; fonte: string; sistema_origem: string | null
}
type Tipo = 'producao' | 'consumo' | 'perda'
const TIPOS: { v: Tipo; r: string }[] = [
  { v: 'producao', r: 'Produção' },
  { v: 'consumo', r: 'Consumo (origem)' },
  { v: 'perda', r: 'Perda / condenação' },
]
const UNIDADES = ['kg', 'un', 'cx', 'm', 'L']
const rotuloTipo = (t: string) => TIPOS.find((x) => x.v === t)?.r ?? t

const FORM0 = {
  data: hojeISO(), tipo_mov: 'producao' as Tipo, produto_codigo: '', produto_nome: '', produto_id: '',
  quantidade: '', unidade: 'kg', setor_id: '', turno: '', documento: '',
  pecas: '', volumes: '', lote: '', responsavel: '', observacao: '',
}

export default function LancarProducaoDiaPage() {
  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null

  const [form, setForm] = useState({ ...FORM0 })
  const set = (k: keyof typeof FORM0, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const [plantas, setPlantas] = useState<Planta[]>([])
  const [plantId, setPlantId] = useState('')
  const [setores, setSetores] = useState<Setor[]>([])
  const [carregandoPl, setCarregandoPl] = useState(false)
  const [maisDetalhes, setMaisDetalhes] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [movs, setMovs] = useState<Mov[]>([])
  const [aviso, setAviso] = useState<{ texto: string; tipo: 'ok' | 'erro' | 'info' } | null>(null)
  const avisar = (texto: string, tipo: 'ok' | 'erro' | 'info' = 'info') => setAviso({ texto, tipo })
  // RD-98: editar e excluir o lançamento do modo próprio.
  const [editId, setEditId] = useState<string | null>(null)
  const [pendenteExcluir, setPendenteExcluir] = useState<Mov | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  // Modo conectado: trazer para o modelo canônico o que já veio do sistema de produção (idempotente).
  const [sincronizando, setSincronizando] = useState(false)

  const semEmpresa = !companyId
  const semPlanta = !!companyId && !carregandoPl && plantas.length === 0

  // Plantas ativas e setores da empresa (guarda de empresa por RLS).
  /* eslint-disable-next-line react-hooks/set-state-in-effect */
  useEffect(() => {
    let vivo = true
    setPlantas([]); setPlantId(''); setSetores([])
    if (!companyId) return
    setCarregandoPl(true)
    void (async () => {
      try {
        const [pl, se] = await Promise.all([
          supabase.from('industrial_plants').select('id,nome_planta').eq('company_id', companyId).eq('is_active', true).order('nome_planta'),
          supabase.from('prod_setor').select('id,nome,plant_id').eq('company_id', companyId).eq('ativo', true).order('ordem'),
        ])
        if (!vivo) return
        const ps = (pl.data ?? []) as Planta[]
        setPlantas(ps)
        if (ps.length === 1) setPlantId(ps[0].id) // única planta: já escolhe (menos 1 toque)
        setSetores((se.data ?? []) as Setor[])
      } finally {
        if (vivo) setCarregandoPl(false)
      }
    })()
    return () => { vivo = false }
  }, [companyId])

  const carregarLista = useCallback(async () => {
    if (!companyId || !plantId) { setMovs([]); return }
    const { data, error } = await supabase.rpc('fn_prod_producao_dia_listar', {
      p_company_id: companyId, p_plant_id: plantId, p_data_ini: form.data, p_data_fim: form.data,
    })
    if (!error) setMovs((data ?? []) as Mov[])
  }, [companyId, plantId, form.data])
  /* eslint-disable-next-line react-hooks/set-state-in-effect */
  useEffect(() => { void carregarLista() }, [carregarLista])

  const podeLancar = useMemo(
    () => !!companyId && !!plantId && !!form.produto_codigo.trim() && !!form.produto_nome.trim() && numBR(form.quantidade) != null && numBR(form.quantidade)! > 0,
    [companyId, plantId, form.produto_codigo, form.produto_nome, form.quantidade],
  )

  // Começar a corrigir um lançamento do modo próprio: carrega os campos (inclui observacao, que a lista
  // não traz, lida direto da tabela — a RLS por empresa garante que só vê o da própria empresa).
  async function iniciarEdicao(m: Mov) {
    if (m.fonte !== 'proprio') { avisar('Lançamento do sistema de produção é só leitura — corrija na origem.', 'info'); return }
    let observacao = ''
    const { data } = await supabase.from('prod_producao_mov').select('observacao').eq('id', m.id).maybeSingle()
    if (data && typeof (data as { observacao?: string }).observacao === 'string') observacao = (data as { observacao: string }).observacao
    setForm({
      data: m.data, tipo_mov: (m.tipo_mov as Tipo), produto_codigo: m.produto_codigo, produto_nome: m.produto_nome,
      produto_id: m.produto_id ?? '', quantidade: numParaCampo(m.quantidade), unidade: m.unidade,
      setor_id: m.setor_id ?? '', turno: m.turno ?? '', documento: m.documento ?? '',
      pecas: numParaCampo(m.pecas), volumes: numParaCampo(m.volumes), lote: m.lote ?? '',
      responsavel: m.responsavel ?? '', observacao,
    })
    setEditId(m.id)
    if (m.setor_id || m.turno || m.documento || m.pecas != null || m.volumes != null || m.lote || m.responsavel || observacao) setMaisDetalhes(true)
    setAviso(null)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelarEdicao() {
    setEditId(null)
    setForm((f) => ({ ...FORM0, data: f.data })) // mantém a data escolhida; limpa o resto
    setAviso(null)
  }

  async function salvar() {
    if (!companyId || !plantId) { avisar('Escolha a empresa no topo e a planta antes de lançar.', 'erro'); return }
    const q = numBR(form.quantidade)
    if (!form.produto_codigo.trim() || !form.produto_nome.trim()) { avisar('Informe o código e o nome do produto.', 'erro'); return }
    if (q == null || q <= 0) { avisar('Informe uma quantidade maior que zero.', 'erro'); return }
    setSalvando(true); setAviso(null)
    try {
      if (editId) {
        const { error } = await supabase.rpc('fn_prod_producao_dia_corrigir', {
          p_id: editId, p_company_id: companyId, p_plant_id: plantId, p_data: form.data,
          p_produto_codigo: form.produto_codigo.trim(), p_produto_nome: form.produto_nome.trim(),
          p_tipo_mov: form.tipo_mov, p_quantidade: q, p_unidade: form.unidade,
          p_setor_id: form.setor_id || null, p_produto_id: form.produto_id || null,
          p_turno: form.turno.trim() || null, p_documento: form.documento.trim() || null,
          p_pecas: numBR(form.pecas), p_volumes: numBR(form.volumes), p_lote: form.lote.trim() || null,
          p_responsavel: form.responsavel.trim() || null, p_observacao: form.observacao.trim() || null,
        })
        if (error) throw error
        avisar(`Lançamento corrigido — ${form.produto_codigo.trim()} ${form.produto_nome.trim()}.`, 'ok')
        setEditId(null)
        setForm((f) => ({ ...FORM0, data: f.data }))
      } else {
        const { error } = await supabase.rpc('fn_prod_producao_dia_lancar', {
          p_company_id: companyId, p_plant_id: plantId, p_data: form.data,
          p_produto_codigo: form.produto_codigo.trim(), p_produto_nome: form.produto_nome.trim(),
          p_tipo_mov: form.tipo_mov, p_quantidade: q, p_unidade: form.unidade,
          p_setor_id: form.setor_id || null, p_turno: form.turno.trim() || null,
          p_documento: form.documento.trim() || null, p_pecas: numBR(form.pecas),
          p_volumes: numBR(form.volumes), p_lote: form.lote.trim() || null,
          p_responsavel: form.responsavel.trim() || null, p_observacao: form.observacao.trim() || null,
        })
        if (error) throw error
        avisar(`${rotuloTipo(form.tipo_mov)} de ${fmtN(q, q % 1 ? 1 : 0)} ${form.unidade} lançada — ${form.produto_codigo.trim()} ${form.produto_nome.trim()}.`, 'ok')
        // mantém planta/data/tipo/unidade; limpa só o produto e as quantidades (próximo lançamento rápido)
        setForm((f) => ({ ...f, produto_codigo: '', produto_nome: '', produto_id: '', quantidade: '', pecas: '', volumes: '', lote: '' }))
      }
      await carregarLista()
    } catch (e: any) {
      avisar(erroAmigavel(e, editId ? 'Não foi possível corrigir o lançamento agora.' : 'Não foi possível lançar a produção agora.'), 'erro')
    } finally { setSalvando(false) }
  }

  async function excluir() {
    const m = pendenteExcluir
    if (!m || !companyId || !plantId) return
    setExcluindo(true)
    try {
      const { error } = await supabase.rpc('fn_prod_producao_dia_excluir', {
        p_id: m.id, p_company_id: companyId, p_plant_id: plantId,
      })
      if (error) throw error
      setPendenteExcluir(null)
      if (editId === m.id) cancelarEdicao()
      avisar(`Lançamento excluído — ${m.produto_codigo} ${m.produto_nome}.`, 'ok')
      await carregarLista()
    } catch (e: any) {
      avisar(erroAmigavel(e, 'Não foi possível excluir o lançamento agora.'), 'erro')
    } finally { setExcluindo(false) }
  }

  // Modo conectado: puxa do sistema de produção integrado os movimentos da data escolhida para o
  // modelo canônico (fn_prod_producao_dia_sync_conectado, #8500). Não toca o lançamento do modo próprio.
  async function sincronizar() {
    if (!companyId || !plantId) { avisar('Escolha a empresa no topo e a planta antes de sincronizar.', 'erro'); return }
    setSincronizando(true); setAviso(null)
    try {
      const { data, error } = await supabase.rpc('fn_prod_producao_dia_sync_conectado', {
        p_company_id: companyId, p_plant_id: plantId, p_data_ini: form.data, p_data_fim: form.data,
      })
      if (error) throw error
      const r = (data ?? {}) as { movimentos_gravados?: number; origens_lidas?: number }
      const gravados = Number(r.movimentos_gravados ?? 0)
      if (gravados > 0) avisar(`${fmtN(gravados)} lançamento(s) trazido(s) do sistema de produção para ${ddmm(form.data)}.`, 'ok')
      else avisar(`Nada a trazer para ${ddmm(form.data)} — o dia ainda não foi importado do sistema de produção. Os lançamentos do modo próprio não mudam.`, 'info')
      await carregarLista()
    } catch (e: any) {
      avisar(erroAmigavel(e, 'Não foi possível sincronizar com o sistema de produção agora.'), 'erro')
    } finally { setSincronizando(false) }
  }

  const avisoCor = (t: 'ok' | 'erro' | 'info') => t === 'ok' ? 'var(--ps-verde)' : t === 'erro' ? 'var(--ps-vermelho)' : 'var(--ps-amarelo)'

  return (
    <div className='p-4 sm:p-6 max-w-2xl mx-auto space-y-5'>
      <div>
        <h1 className='text-xl font-bold'>Lançar produção do dia</h1>
        <p className='text-sm' style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 60%, transparent)' }}>
          Para quem lança a produção direto no PS (modo próprio). Quando a empresa tem um sistema de produção
          integrado, a produção vem dele e esta tela mostra só para conferência.
        </p>
      </div>

      {editId && (
        <div className='p-3 rounded text-sm flex items-center justify-between gap-3'
          style={{ background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 12%, transparent)', color: 'var(--ps-texto)' }}>
          <span>Corrigindo um lançamento — altere os campos acima e clique em <strong>Salvar correção</strong>.</span>
          <button type='button' onClick={cancelarEdicao} className='underline underline-offset-2 shrink-0' style={{ color: 'var(--ps-destaque, #C8941A)' }}>Cancelar</button>
        </div>
      )}

      {aviso && (
        <div className='p-3 rounded text-sm' style={{
          background: `color-mix(in srgb, ${avisoCor(aviso.tipo)} 12%, transparent)`,
          color: aviso.tipo === 'info' ? 'var(--ps-texto)' : avisoCor(aviso.tipo),
        }}>{aviso.texto}</div>
      )}

      {semEmpresa && (
        <div className='p-3 rounded text-sm' style={{ background: 'color-mix(in srgb, var(--ps-amarelo) 14%, transparent)', color: 'var(--ps-texto)' }}>
          Escolha uma <strong>empresa específica</strong> no seletor do topo para lançar a produção (não funciona no consolidado).
        </div>
      )}
      {semPlanta && (
        <div className='p-3 rounded text-sm' style={{ background: 'color-mix(in srgb, var(--ps-amarelo) 14%, transparent)', color: 'var(--ps-texto)' }}>
          Esta empresa ainda não tem planta cadastrada. Cadastre a planta em Industrial › Plantas para liberar o lançamento.
        </div>
      )}

      <div className='space-y-4'>
        <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
          <label className='block'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Planta / unidade *<AjudaCampo chave='industria.producao_dia.plant_id' rota={ROTA} /></span>
            <select value={plantId} onChange={(e) => setPlantId(e.target.value)} disabled={semEmpresa || carregandoPl || plantas.length === 0}
              className='w-full border rounded px-3 py-2 text-sm bg-background disabled:opacity-50'>
              <option value=''>{carregandoPl ? 'Carregando…' : semEmpresa ? 'Escolha a empresa no topo' : plantas.length === 0 ? 'Nenhuma planta cadastrada' : 'Selecione a planta'}</option>
              {plantas.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </label>
          <label className='block'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Data da produção *<AjudaCampo chave='industria.producao_dia.data' rota={ROTA} /></span>
            <input type='date' value={form.data} onChange={(e) => set('data', e.target.value)} className='w-full border rounded px-3 py-2 text-sm' />
          </label>
        </div>

        <div className='block'>
          <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>O que você está lançando<AjudaCampo chave='industria.producao_dia.tipo_mov' rota={ROTA} /></span>
          <div className='grid grid-cols-3 gap-2'>
            {TIPOS.map((t) => {
              const ativo = form.tipo_mov === t.v
              return (
                <button key={t.v} type='button' onClick={() => set('tipo_mov', t.v)}
                  className='rounded px-2 py-2 text-xs font-medium border'
                  style={ativo
                    ? { background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-contraste, #FFFFFF)', borderColor: 'var(--ps-destaque, #C8941A)' }
                    : { background: 'var(--ps-superficie, #FFFFFF)', color: 'var(--ps-texto)', borderColor: 'var(--ps-borda, #E7DECF)' }}>
                  {t.r}
                </button>
              )
            })}
          </div>
        </div>

        <div className='grid grid-cols-1 sm:grid-cols-3 gap-3'>
          <label className='block'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Código do produto *<AjudaCampo chave='industria.producao_dia.produto_codigo' rota={ROTA} /></span>
            <input value={form.produto_codigo} onChange={(e) => set('produto_codigo', e.target.value)} inputMode='text'
              placeholder='Ex.: 47' className='w-full border rounded px-3 py-2 text-sm' />
          </label>
          <label className='block sm:col-span-2'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Nome do produto *<AjudaCampo chave='industria.producao_dia.produto_nome' rota={ROTA} /></span>
            <input value={form.produto_nome} onChange={(e) => set('produto_nome', e.target.value)}
              placeholder='Ex.: COXÃO MOLE RESF' className='w-full border rounded px-3 py-2 text-sm' />
          </label>
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <label className='block'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Quantidade *<AjudaCampo chave='industria.producao_dia.quantidade' rota={ROTA} /></span>
            <input value={form.quantidade} onChange={(e) => set('quantidade', e.target.value)} inputMode='decimal'
              placeholder='Ex.: 1.200,5' className='w-full border rounded px-3 py-2 text-sm' />
          </label>
          <label className='block'>
            <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Unidade *<AjudaCampo chave='industria.producao_dia.unidade' rota={ROTA} /></span>
            <select value={form.unidade} onChange={(e) => set('unidade', e.target.value)} className='w-full border rounded px-3 py-2 text-sm bg-background'>
              {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </label>
        </div>

        <button type='button' onClick={() => setMaisDetalhes((v) => !v)} className='text-sm underline underline-offset-2' style={{ color: 'var(--ps-destaque, #C8941A)' }}>
          {maisDetalhes ? 'Menos detalhes' : 'Mais detalhes (setor, turno, documento, lote…)'}
        </button>

        {maisDetalhes && (
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1'>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Setor / linha<AjudaCampo chave='industria.producao_dia.setor_id' rota={ROTA} /></span>
              <select value={form.setor_id} onChange={(e) => set('setor_id', e.target.value)} className='w-full border rounded px-3 py-2 text-sm bg-background'>
                <option value=''>Sem setor</option>
                {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </select>
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Turno<AjudaCampo chave='industria.producao_dia.turno' rota={ROTA} /></span>
              <input value={form.turno} onChange={(e) => set('turno', e.target.value)} placeholder='Ex.: A' className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Documento / nº do apontamento<AjudaCampo chave='industria.producao_dia.documento' rota={ROTA} /></span>
              <input value={form.documento} onChange={(e) => set('documento', e.target.value)} placeholder='Ex.: OP-10542' className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Lote<AjudaCampo chave='industria.producao_dia.lote' rota={ROTA} /></span>
              <input value={form.lote} onChange={(e) => set('lote', e.target.value)} className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Peças<AjudaCampo chave='industria.producao_dia.pecas' rota={ROTA} /></span>
              <input value={form.pecas} onChange={(e) => set('pecas', e.target.value)} inputMode='decimal' className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Volumes / caixas<AjudaCampo chave='industria.producao_dia.volumes' rota={ROTA} /></span>
              <input value={form.volumes} onChange={(e) => set('volumes', e.target.value)} inputMode='decimal' className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Responsável<AjudaCampo chave='industria.producao_dia.responsavel' rota={ROTA} /></span>
              <input value={form.responsavel} onChange={(e) => set('responsavel', e.target.value)} className='w-full border rounded px-3 py-2 text-sm' />
            </label>
            <label className='block sm:col-span-2'>
              <span className='text-xs uppercase tracking-wide mb-1 flex items-center'>Observação<AjudaCampo chave='industria.producao_dia.observacao' rota={ROTA} /></span>
              <textarea value={form.observacao} onChange={(e) => set('observacao', e.target.value)} rows={2} className='w-full border rounded px-3 py-2 text-sm' />
            </label>
          </div>
        )}
      </div>

      <button onClick={salvar} disabled={salvando || !podeLancar}
        className='w-full py-3 rounded font-medium disabled:opacity-50'
        style={{ background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-contraste, #FFFFFF)' }}>
        {salvando ? (editId ? 'Salvando…' : 'Lançando…') : (editId ? 'Salvar correção' : 'Lançar produção')}
      </button>

      <div className='space-y-2 pt-2'>
        <div className='flex items-center justify-between gap-3'>
          <span className='inline-flex items-center text-xs font-bold uppercase tracking-wider' style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 60%, transparent)' }}>
            Lançamentos de {ddmm(form.data)}
            <AjudaCampo chave='industria.producao_dia.lista_hoje' rota={ROTA} />
          </span>
          {companyId && plantId && (
            <span className='inline-flex items-center shrink-0'>
              <button type='button' onClick={sincronizar} disabled={sincronizando}
                className='text-sm underline underline-offset-2 disabled:opacity-50' style={{ color: 'var(--ps-destaque, #C8941A)' }}>
                {sincronizando ? 'Sincronizando…' : 'Sincronizar do sistema de produção'}
              </button>
              <AjudaCampo chave='industria.producao_dia.sincronizar' rota={ROTA} />
            </span>
          )}
        </div>
        {!companyId || !plantId ? (
          <div className='text-sm p-3 border rounded' style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 55%, transparent)' }}>
            Escolha a empresa e a planta para ver os lançamentos do dia.
          </div>
        ) : movs.length === 0 ? (
          <div className='text-sm p-3 border rounded' style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 55%, transparent)' }}>
            Nenhum lançamento nesta data ainda. Preencha acima e clique em <strong>Lançar produção</strong> — o que você lançar aparece aqui para conferência.
          </div>
        ) : (
          <table className='w-full text-sm border rounded overflow-hidden'>
            <thead>
              <tr className='text-left text-xs uppercase tracking-wide' style={{ background: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 6%, transparent)' }}>
                <th className='px-3 py-2'>Tipo</th>
                <th className='px-3 py-2'>Produto</th>
                <th className='px-3 py-2 text-right'>Quantidade</th>
                <th className='px-3 py-2'>Origem</th>
                <th className='px-3 py-2 text-right'><span className='inline-flex items-center justify-end'>Ações<AjudaCampo chave='industria.producao_dia.acoes' rota={ROTA} /></span></th>
              </tr>
            </thead>
            <tbody>
              {movs.map((m) => (
                <tr key={m.id} className='border-t' style={editId === m.id ? { background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 8%, transparent)' } : undefined}>
                  <td className='px-3 py-2'>{rotuloTipo(m.tipo_mov)}</td>
                  <td className='px-3 py-2'>{m.produto_codigo} · {m.produto_nome}</td>
                  <td className='px-3 py-2 text-right' style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtN(m.quantidade, m.quantidade % 1 ? 1 : 0)} {m.unidade}</td>
                  <td className='px-3 py-2'>{m.fonte === 'conectado' ? 'Sistema de produção' : 'Lançado aqui'}</td>
                  <td className='px-3 py-2 text-right whitespace-nowrap'>
                    {m.fonte === 'proprio' ? (
                      <span className='inline-flex gap-3 justify-end'>
                        <button type='button' onClick={() => iniciarEdicao(m)} className='underline underline-offset-2' style={{ color: 'var(--ps-destaque, #C8941A)' }}>Corrigir</button>
                        <button type='button' onClick={() => setPendenteExcluir(m)} className='underline underline-offset-2' style={{ color: 'var(--ps-vermelho)' }}>Excluir</button>
                      </span>
                    ) : (
                      <span style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 45%, transparent)' }}>só leitura</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {pendenteExcluir && (
        <div className='fixed inset-0 z-50 flex items-center justify-center p-4' style={{ background: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 45%, transparent)' }}
          role='dialog' aria-modal='true' aria-label='Confirmar exclusão'>
          <div className='w-full max-w-sm rounded-lg p-5 space-y-4' style={{ background: 'var(--ps-superficie, #FFFFFF)', color: 'var(--ps-texto)' }}>
            <div className='space-y-1'>
              <h2 className='text-base font-bold'>Excluir lançamento?</h2>
              <p className='text-sm' style={{ color: 'color-mix(in srgb, var(--ps-texto, #3D2314) 65%, transparent)' }}>
                {rotuloTipo(pendenteExcluir.tipo_mov)} de {fmtN(pendenteExcluir.quantidade, pendenteExcluir.quantidade % 1 ? 1 : 0)} {pendenteExcluir.unidade} — {pendenteExcluir.produto_codigo} {pendenteExcluir.produto_nome}.
                A exclusão é rastreável (guarda quem e quando) e sai da lista do dia.
              </p>
            </div>
            <div className='flex justify-end gap-3'>
              <button type='button' onClick={() => setPendenteExcluir(null)} disabled={excluindo}
                className='px-4 py-2 rounded text-sm border disabled:opacity-50'
                style={{ borderColor: 'var(--ps-borda, #E7DECF)', color: 'var(--ps-texto)' }}>Cancelar</button>
              <button type='button' onClick={excluir} disabled={excluindo}
                className='px-4 py-2 rounded text-sm font-medium disabled:opacity-50'
                style={{ background: 'var(--ps-vermelho)', color: 'var(--ps-contraste, #FFFFFF)' }}>
                {excluindo ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
