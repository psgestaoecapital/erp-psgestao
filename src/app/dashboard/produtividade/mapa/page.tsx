'use client'

// Produtividade da Indústria · TELA 1 — Mapa do fluxo (PR B, CEO 28/10).
// Um fluxograma ÚNICO, de ponta a ponta: cada RAIA é um bloco (prod_fluxo, em ordem); dentro dela as ATIVIDADES
// (prod_fluxo_etapa) em sequência, cada uma com posto, tipo, tempo de ciclo, pessoas e unidade. Cada raia diz o que
// ENTRA e o que SAI (prod_estrutura, com rendimento). Núcleo GENÉRICO (desmontagem de qualquer indústria): o
// "Abate de bovinos" é só um modelo (dado). Simples: blocos; no celular vira lista vertical por raia. Edição no
// lugar (CelulaEditavel). "?" (RD-95) em todo campo e ação. Lê fn_prod_mapa_completo; grava pelas RPCs da PR A.

import { useCallback, useEffect, useMemo, useState, Suspense } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CelulaEditavel } from '@/components/produtividade/CelulaEditavel'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { parseNumBR } from '@/lib/num'
import Modal from '@/components/ui/Modal'

const ROTA = '/dashboard/produtividade/mapa'
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

// RD-106: paleta por token do design system PS (fallback só para ambiente sem o token carregado).
const C = {
  esp: 'var(--ps-estrutura, #3D2314)',
  espM: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 62%, transparent)',
  espL: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 42%, transparent)',
  bg: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 4%, var(--ps-superficie))',
  white: 'var(--ps-superficie, #FFFFFF)',
  cream: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 8%, var(--ps-superficie))',
  border: 'var(--ps-borda, #E0D8CC)',
  gold: 'var(--ps-destaque, #C8941A)',
  goldD: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 80%, var(--ps-estrutura))',
  goldBg: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 12%, var(--ps-superficie))',
  green: 'var(--ps-verde, #166534)',
  greenBg: 'color-mix(in srgb, var(--ps-verde, #166534) 8%, var(--ps-superficie))',
  amber: 'var(--ps-amarelo, #BA7517)',
  amberBg: 'color-mix(in srgb, var(--ps-amarelo, #BA7517) 14%, var(--ps-superficie))',
  red: 'var(--ps-vermelho, #B42318)',
  redBg: 'color-mix(in srgb, var(--ps-vermelho, #B42318) 10%, var(--ps-superficie))',
  blue: 'var(--ps-azul, #2F5AA8)',
}
const inp: React.CSSProperties = { padding: '7px 9px', fontSize: 13, border: `1px solid ${C.border}`, borderRadius: 7, background: C.white, color: C.esp, outline: 'none', width: 'auto' }
const btn = (on = true): React.CSSProperties => ({ padding: '8px 14px', fontSize: 13, fontWeight: 700, borderRadius: 8, border: 'none', cursor: on ? 'pointer' : 'not-allowed', background: on ? C.gold : C.espL, color: C.white })
const btnGhost: React.CSSProperties = { padding: '5px 10px', fontSize: 12, fontWeight: 600, borderRadius: 7, border: `1px solid ${C.border}`, background: C.white, color: C.esp, cursor: 'pointer' }

type Plant = { id: string; nome_planta: string }
type Setor = { id: string; nome: string }
type Modelo = { modelo: string; modelo_nome: string; segmento: string | null }
type ProdLado = { produto_id: string; codigo: string | null; nome: string | null; tipo_saida?: string; rendimento_padrao_pct?: number | null }
type Produto = { id: string; codigo: string | null; nome: string | null }
// Uma ligação Entra→Sai da raia (prod_estrutura): origem → saída, com rendimento padrão %.
type Ligacao = { id: string; origem_produto_id: string; produto_id: string; tipo_saida: string; rendimento_padrao_pct: number | null }
type Atividade = {
  id: string; ordem: number; nome: string | null; tipo: string | null;
  tempo_ciclo_seg: number | null; pessoas: number | null; unidade: string | null;
  posto_id: string; posto_numero: string | null; posto_atividade: string | null
}
type Raia = {
  id: string; nome: string; ordem: number; direcao: string; setor_id: string | null; setor_nome: string | null;
  atividades: Atividade[]; entra: ProdLado[]; sai: ProdLado[]
}
type Mapa = { ok: boolean; erro?: string; raias: Raia[]; modelos: Modelo[] }

const TIPOS = [
  { value: 'manual', label: 'Manual' },
  { value: 'misto', label: 'Misto' },
  { value: 'equipamento', label: 'Equipamento' },
]
const rotuloTipo = (v: string | null) => TIPOS.find((t) => t.value === v)?.label ?? '—'
const seg = (n: number | null | undefined) => (n == null ? '' : String(n))

export default function MapaFluxoPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, color: C.espM, background: C.bg, minHeight: '100vh' }}>Carregando…</div>}>
      <Inner />
    </Suspense>
  )
}

function Inner() {
  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [setores, setSetores] = useState<Setor[]>([])
  const [mapa, setMapa] = useState<Mapa | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'erro'; v: string } | null>(null)
  const [modeloSel, setModeloSel] = useState('')
  // Diálogos de confirmação pelo Modal do kit — nunca window.confirm/prompt (RD-106).
  const [raiaExcluir, setRaiaExcluir] = useState<Raia | null>(null)
  const [motivoRaia, setMotivoRaia] = useState('')
  const [excluindoRaia, setExcluindoRaia] = useState(false)
  const [ativExcluir, setAtivExcluir] = useState<Atividade | null>(null)
  const [motivoAtiv, setMotivoAtiv] = useState('')
  const [excluindoAtiv, setExcluindoAtiv] = useState(false)
  const [modeloConfirmar, setModeloConfirmar] = useState(false)
  const [aplicandoModelo, setAplicandoModelo] = useState(false)

  const aviso = useCallback((t: 'ok' | 'erro', v: string) => { setMsg({ t, v }); window.setTimeout(() => setMsg(null), 3500) }, [])

  // planta(s) da empresa
  useEffect(() => {
    let vivo = true
    void (async () => {
      if (!companyId) { if (vivo) { setPlants([]); setPlantId(null) } return }
      const { data } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', companyId).eq('is_active', true).order('nome_planta')
      if (!vivo) return
      const ps = (data ?? []) as Plant[]
      setPlants(ps); setPlantId((prev) => (prev && ps.some((p) => p.id === prev) ? prev : ps[0]?.id ?? null))
    })()
    return () => { vivo = false }
  }, [companyId])

  // setores da planta (para criar raia / aplicar modelo)
  useEffect(() => {
    let vivo = true
    void (async () => {
      if (!companyId || !plantId) { if (vivo) setSetores([]); return }
      const { data } = await supabase.from('prod_setor').select('id, nome').eq('company_id', companyId).eq('plant_id', plantId).order('ordem')
      if (vivo) setSetores((data ?? []) as Setor[])
    })()
    return () => { vivo = false }
  }, [companyId, plantId])

  // produtos da planta (para o editor Entra/Sai da raia)
  const [produtos, setProdutos] = useState<Produto[]>([])
  useEffect(() => {
    let vivo = true
    void (async () => {
      if (!companyId || !plantId) { if (vivo) setProdutos([]); return }
      const { data } = await supabase.from('prod_produto').select('id, codigo, nome').eq('company_id', companyId).eq('plant_id', plantId).eq('ativo', true).order('codigo')
      if (vivo) setProdutos((data ?? []) as Produto[])
    })()
    return () => { vivo = false }
  }, [companyId, plantId])

  const carregar = useCallback(async () => {
    if (!companyId || !plantId) { setMapa(null); return }
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_prod_mapa_completo', { p_company_id: companyId, p_plant_id: plantId })
    setCarregando(false)
    if (error) { aviso('erro', 'Não deu para carregar o mapa agora.'); return }
    setMapa(data as Mapa)
  }, [companyId, plantId, aviso])
  useEffect(() => { let vivo = true; void (async () => { if (vivo) await carregar() })(); return () => { vivo = false } }, [carregar])

  const chamar = useCallback(async (fn: string, args: Record<string, unknown>): Promise<string | null> => {
    const { data, error } = await supabase.rpc(fn, args)
    if (error) return erroAmigavel(error)
    const r = data as { ok?: boolean; erro?: string } | null
    if (!r?.ok) return codigoAmigavel(r?.erro, 'Não foi possível concluir.')
    return null
  }, [])

  // ações de raia
  const salvarRaiaCampo = useCallback(async (raia: Raia, campo: Partial<Raia>): Promise<string | null> => {
    const e = await chamar('fn_prod_fluxo_salvar', { p_dados: { id: raia.id, nome: raia.nome, setor_id: raia.setor_id, direcao: raia.direcao, ...campo } })
    if (!e) await carregar()
    return e
  }, [chamar, carregar])

  const novaRaia = useCallback(async () => {
    if (!companyId || !plantId) return
    const setor = setores[0]?.id
    if (!setor) { aviso('erro', 'Cadastre um setor antes de criar a raia.'); return }
    const e = await chamar('fn_prod_fluxo_salvar', { p_dados: { company_id: companyId, plant_id: plantId, setor_id: setor, nome: 'Nova raia', direcao: 'desmontagem' } })
    if (e) aviso('erro', e); else { aviso('ok', 'Raia criada.'); await carregar() }
  }, [companyId, plantId, setores, chamar, carregar, aviso])

  const excluirRaia = useCallback((raia: Raia) => { setMotivoRaia(''); setRaiaExcluir(raia) }, [])
  const confirmarExcluirRaia = useCallback(async () => {
    if (!raiaExcluir) return
    setExcluindoRaia(true)
    const e = await chamar('fn_prod_fluxo_excluir', { p_fluxo_id: raiaExcluir.id, p_motivo: motivoRaia })
    setExcluindoRaia(false)
    if (e) aviso('erro', e); else { aviso('ok', 'Raia excluída.'); await carregar() }
    setRaiaExcluir(null)
  }, [raiaExcluir, motivoRaia, chamar, carregar, aviso])

  const moverRaia = useCallback(async (raia: Raia, direcao: 'cima' | 'baixo') => {
    const e = await chamar('fn_prod_fluxo_mover', { p_fluxo_id: raia.id, p_direcao: direcao })
    if (e) aviso('erro', e); else await carregar()
  }, [chamar, carregar, aviso])

  // ações de atividade
  const salvarAtivCampo = useCallback(async (raia: Raia, at: Atividade, campo: Partial<Atividade>): Promise<string | null> => {
    const e = await chamar('fn_prod_etapa_salvar', {
      p_dados: {
        id: at.id, nome: at.nome, tipo: at.tipo, tempo_ciclo_seg: at.tempo_ciclo_seg,
        pessoas: at.pessoas, unidade: at.unidade, ...campo,
      },
    })
    if (!e) await carregar()
    return e
  }, [chamar, carregar])

  const novaAtividade = useCallback(async (raia: Raia) => {
    const e = await chamar('fn_prod_etapa_salvar', { p_dados: { fluxo_id: raia.id, nome: 'Nova atividade', tipo: 'manual' } })
    if (e) aviso('erro', e); else { aviso('ok', 'Atividade criada.'); await carregar() }
  }, [chamar, carregar, aviso])

  const excluirAtividade = useCallback((at: Atividade) => { setMotivoAtiv(''); setAtivExcluir(at) }, [])
  const confirmarExcluirAtiv = useCallback(async () => {
    if (!ativExcluir) return
    setExcluindoAtiv(true)
    const e = await chamar('fn_prod_etapa_excluir', { p_etapa_id: ativExcluir.id, p_motivo: motivoAtiv })
    setExcluindoAtiv(false)
    if (e) aviso('erro', e); else { aviso('ok', 'Atividade excluída.'); await carregar() }
    setAtivExcluir(null)
  }, [ativExcluir, motivoAtiv, chamar, carregar, aviso])

  const moverAtividade = useCallback(async (at: Atividade, direcao: 'cima' | 'baixo') => {
    const e = await chamar('fn_prod_etapa_mover', { p_etapa_id: at.id, p_direcao: direcao })
    if (e) aviso('erro', e); else await carregar()
  }, [chamar, carregar, aviso])

  const aplicarModelo = useCallback(async (forcar: boolean) => {
    if (!companyId || !plantId || !modeloSel) return
    const setor = setores[0]?.id ?? null
    const args: Record<string, unknown> = { p_company_id: companyId, p_plant_id: plantId, p_modelo: modeloSel, p_setor_id: setor }
    if (forcar) args.p_forcar = true
    setAplicandoModelo(true)
    const e = await chamar('fn_prod_modelo_aplicar', args)
    setAplicandoModelo(false)
    if (e === 'modelo_ja_aplicado' && !forcar) { setModeloConfirmar(true); return }
    setModeloConfirmar(false)
    if (e) aviso('erro', e); else { aviso('ok', 'Modelo aplicado — edite as raias e atividades à vontade.'); setModeloSel(''); await carregar() }
  }, [companyId, plantId, modeloSel, setores, chamar, carregar, aviso])

  const raias = useMemo(() => (mapa?.raias ?? []).slice().sort((a, b) => a.ordem - b.ordem), [mapa])

  if (!companyId) {
    return <div style={{ padding: 40, color: C.espM, background: C.bg, minHeight: '100vh' }}>Selecione uma empresa para ver o mapa do fluxo.</div>
  }

  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '20px 16px 60px' }} data-testid="prod-mapa">
      <div style={{ maxWidth: 1000, margin: '0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: C.esp, margin: 0 }}>Mapa do fluxo</h1>
          <label style={{ fontSize: 12, color: C.espM, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            Planta <Aj k="prod.mapa.planta" />
            <select aria-label="Planta" value={plantId ?? ''} onChange={(e) => setPlantId(e.target.value)} style={inp}>
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </label>
        </div>
        <p style={{ fontSize: 13, color: C.espM, marginTop: 0, marginBottom: 16 }}>
          Da recepção à câmara final, em raias: o que sai de uma raia entra na próxima. Toque para editar; tudo é seu para ajustar.
        </p>

        {msg && (
          <div style={{ marginBottom: 14, padding: '8px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600,
            background: msg.t === 'ok' ? C.greenBg : C.redBg, color: msg.t === 'ok' ? C.green : C.red }} data-testid="prod-mapa-msg">{msg.v}</div>
        )}

        {carregando && <div style={{ color: C.espM, fontSize: 13 }}>Carregando o mapa…</div>}

        {!carregando && raias.length === 0 && (
          <div style={{ background: C.white, border: `1px dashed ${C.border}`, borderRadius: 12, padding: 24, textAlign: 'center' }} data-testid="prod-mapa-vazio">
            <div style={{ fontSize: 15, fontWeight: 700, color: C.esp }}>Nenhuma raia ainda</div>
            <div style={{ fontSize: 13, color: C.espM, margin: '6px 0 16px' }}>Comece por um modelo pronto (depois edite tudo) ou crie a primeira raia do zero.</div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', alignItems: 'center' }}>
              <label style={{ fontSize: 12, color: C.espM, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                Modelo <Aj k="prod.mapa.modelo" />
                <select aria-label="Modelo" value={modeloSel} onChange={(e) => setModeloSel(e.target.value)} style={inp}>
                  <option value="">Escolha um modelo…</option>
                  {(mapa?.modelos ?? []).map((m) => <option key={m.modelo} value={m.modelo}>{m.modelo_nome}</option>)}
                </select>
              </label>
              <button type="button" style={btn(!!modeloSel && !aplicandoModelo)} disabled={!modeloSel || aplicandoModelo} onClick={() => void aplicarModelo(false)} data-testid="prod-mapa-aplicar-modelo">{aplicandoModelo ? 'Aplicando…' : 'Começar pelo modelo'}</button>
              <button type="button" style={btnGhost} onClick={() => void novaRaia()} data-testid="prod-mapa-nova-raia-vazio">+ Nova raia</button>
            </div>
          </div>
        )}

        {!carregando && raias.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: 10, marginBottom: 14, alignItems: 'center' }}>
              <button type="button" style={btn()} onClick={() => void novaRaia()} data-testid="prod-mapa-nova-raia">+ Nova raia</button>
              <Aj k="prod.mapa.nova_raia" />
            </div>
            <div style={{ display: 'grid', gap: 14 }}>
              {raias.map((r, i) => (
                <RaiaCard key={r.id} raia={r} primeira={i === 0} ultima={i === raias.length - 1}
                  companyId={companyId} plantId={plantId} produtos={produtos} onRecarregar={carregar}
                  onNome={(v) => salvarRaiaCampo(r, { nome: v })}
                  onDirecao={(v) => salvarRaiaCampo(r, { direcao: v })}
                  onMover={(d) => void moverRaia(r, d)}
                  onExcluir={() => void excluirRaia(r)}
                  onNovaAtiv={() => void novaAtividade(r)}
                  onAtivCampo={(at, campo) => salvarAtivCampo(r, at, campo)}
                  onAtivMover={(at, d) => void moverAtividade(at, d)}
                  onAtivExcluir={(at) => void excluirAtividade(at)} />
              ))}
            </div>
          </>
        )}

        <div style={{ marginTop: 24, fontSize: 12, color: C.espL }}>
          <Link href="/dashboard/produtividade" style={{ color: C.blue, textDecoration: 'none' }}>← Produtividade</Link>
        </div>
      </div>

      <Modal
        open={!!raiaExcluir}
        onClose={() => { if (!excluindoRaia) setRaiaExcluir(null) }}
        title="Excluir raia"
        subtitle={raiaExcluir ? raiaExcluir.nome : undefined}
        footer={
          <>
            <button type="button" style={btnGhost} disabled={excluindoRaia} onClick={() => setRaiaExcluir(null)} data-testid="prod-raia-excluir-voltar">Voltar</button>
            <button type="button" disabled={excluindoRaia} onClick={() => void confirmarExcluirRaia()} data-testid="prod-raia-excluir-confirmar"
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 700, borderRadius: 8, border: 'none', cursor: excluindoRaia ? 'default' : 'pointer', background: C.red, color: C.white, opacity: excluindoRaia ? 0.6 : 1 }}>
              {excluindoRaia ? 'Excluindo…' : 'Excluir raia'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: C.esp, margin: '0 0 10px', lineHeight: 1.5 }}>A raia e suas atividades saem do fluxo. Diga o motivo (fica registrado):</p>
        <textarea value={motivoRaia} onChange={(e) => setMotivoRaia(e.target.value)} rows={3} placeholder="Motivo da exclusão"
          data-testid="prod-raia-excluir-motivo" style={{ ...inp, width: '100%', resize: 'vertical' }} />
      </Modal>

      <Modal
        open={!!ativExcluir}
        onClose={() => { if (!excluindoAtiv) setAtivExcluir(null) }}
        title="Excluir atividade"
        subtitle={ativExcluir ? (ativExcluir.nome ?? ativExcluir.posto_atividade ?? undefined) : undefined}
        footer={
          <>
            <button type="button" style={btnGhost} disabled={excluindoAtiv} onClick={() => setAtivExcluir(null)} data-testid="prod-ativ-excluir-voltar">Voltar</button>
            <button type="button" disabled={excluindoAtiv} onClick={() => void confirmarExcluirAtiv()} data-testid="prod-ativ-excluir-confirmar"
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 700, borderRadius: 8, border: 'none', cursor: excluindoAtiv ? 'default' : 'pointer', background: C.red, color: C.white, opacity: excluindoAtiv ? 0.6 : 1 }}>
              {excluindoAtiv ? 'Excluindo…' : 'Excluir atividade'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: C.esp, margin: '0 0 10px', lineHeight: 1.5 }}>A atividade sai desta raia. Diga o motivo (fica registrado):</p>
        <textarea value={motivoAtiv} onChange={(e) => setMotivoAtiv(e.target.value)} rows={3} placeholder="Motivo da exclusão"
          data-testid="prod-ativ-excluir-motivo" style={{ ...inp, width: '100%', resize: 'vertical' }} />
      </Modal>

      <Modal
        open={modeloConfirmar}
        onClose={() => { if (!aplicandoModelo) setModeloConfirmar(false) }}
        title="Aplicar o modelo mesmo assim?"
        footer={
          <>
            <button type="button" style={btnGhost} disabled={aplicandoModelo} onClick={() => setModeloConfirmar(false)} data-testid="prod-mapa-modelo-voltar">Voltar</button>
            <button type="button" disabled={aplicandoModelo} onClick={() => void aplicarModelo(true)} data-testid="prod-mapa-modelo-confirmar"
              style={{ ...btn(!aplicandoModelo), padding: '8px 16px' }}>
              {aplicandoModelo ? 'Aplicando…' : 'Aplicar mesmo assim'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: C.esp, margin: 0, lineHeight: 1.5 }}>Já existem raias nesta planta. Aplicar o modelo vai acrescentar novas raias (pode duplicar). Deseja continuar?</p>
      </Modal>
    </div>
  )
}

function RaiaCard({ raia, primeira, ultima, companyId, plantId, produtos, onRecarregar, onNome, onDirecao, onMover, onExcluir, onNovaAtiv, onAtivCampo, onAtivMover, onAtivExcluir }: {
  raia: Raia; primeira: boolean; ultima: boolean
  companyId: string | null; plantId: string | null; produtos: Produto[]; onRecarregar: () => Promise<void>
  onNome: (v: string) => Promise<string | null>
  onDirecao: (v: string) => Promise<string | null>
  onMover: (d: 'cima' | 'baixo') => void
  onExcluir: () => void
  onNovaAtiv: () => void
  onAtivCampo: (at: Atividade, campo: Partial<Atividade>) => Promise<string | null>
  onAtivMover: (at: Atividade, d: 'cima' | 'baixo') => void
  onAtivExcluir: (at: Atividade) => void
}) {
  const [editandoES, setEditandoES] = useState(false)
  const ladoTexto = (p: ProdLado) => `${p.codigo ? p.codigo + ' · ' : ''}${p.nome ?? 'produto'}${p.rendimento_padrao_pct != null ? ` (${p.rendimento_padrao_pct}%)` : ''}`
  const ativ = raia.atividades.slice().sort((a, b) => a.ordem - b.ordem)
  return (
    <section style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px' }} data-testid="prod-raia">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 220, flex: 1 }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: C.gold }}>#{raia.ordem}</span>
          <div style={{ fontWeight: 800, fontSize: 16, color: C.esp }}>
            <CelulaEditavel testid="prod-raia-nome" valor={raia.nome} obrigatorio onSalvar={onNome} />
          </div>
          <Aj k="prod.mapa.raia_nome" />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: C.espM }}>Direção <Aj k="prod.mapa.raia_direcao" /></span>
          <CelulaEditavel testid="prod-raia-direcao" valor={raia.direcao} tipo="lista"
            opcoes={[{ value: 'desmontagem', label: 'Desmontagem' }, { value: 'montagem', label: 'Montagem' }]}
            rotuloValor={(v) => (v === 'montagem' ? 'Montagem' : 'Desmontagem')} onSalvar={onDirecao} />
          <button type="button" style={btnGhost} disabled={primeira} onClick={() => onMover('cima')} aria-label="Mover raia para cima" data-testid="prod-raia-cima">↑</button>
          <button type="button" style={btnGhost} disabled={ultima} onClick={() => onMover('baixo')} aria-label="Mover raia para baixo" data-testid="prod-raia-baixo">↓</button>
          <Aj k="prod.mapa.raia_mover" />
          <button type="button" style={{ ...btnGhost, color: C.red }} onClick={onExcluir} data-testid="prod-raia-excluir">Excluir</button>
          <Aj k="prod.mapa.raia_excluir" />
        </div>
      </div>

      <div style={{ fontSize: 12, color: C.espM, margin: '8px 0', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} data-testid="prod-raia-entra-sai">
        <span style={{ fontWeight: 700, color: C.esp }}>Entra:</span> {raia.entra.length ? raia.entra.map(ladoTexto).join(', ') : '—'}
        <span style={{ color: C.espL }}>→</span>
        <span style={{ fontWeight: 700, color: C.esp }}>Sai:</span> {raia.sai.length ? raia.sai.map(ladoTexto).join(', ') : '—'}
        <Aj k="prod.mapa.entra_sai" />
        <button type="button" style={{ ...btnGhost, padding: '3px 9px' }} onClick={() => setEditandoES((v) => !v)} data-testid="prod-raia-entra-sai-editar">
          {editandoES ? 'Fechar' : 'Entra / Sai'}
        </button>
        <Aj k="prod.mapa.entra_sai_editar" />
      </div>
      {editandoES && <EntraSaiEditor companyId={companyId} plantId={plantId} raia={raia} produtos={produtos} onRecarregar={onRecarregar} />}

      <div style={{ borderTop: `1px solid ${C.cream}`, paddingTop: 8 }}>
        {ativ.length === 0 && <div style={{ fontSize: 12, color: C.espL, marginBottom: 6 }}>Sem atividades nesta raia ainda.</div>}
        <div style={{ display: 'grid', gap: 8 }}>
          {ativ.map((at, j) => (
            <div key={at.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 8, alignItems: 'center',
              background: C.bg, border: `1px solid ${C.cream}`, borderRadius: 8, padding: '8px 10px' }} data-testid="prod-atividade">
              <Campo rotulo="Atividade" ajuda="prod.mapa.atividade_nome">
                <CelulaEditavel testid="prod-ativ-nome" valor={at.nome ?? at.posto_atividade ?? ''} obrigatorio onSalvar={(v) => onAtivCampo(at, { nome: v })} />
              </Campo>
              <Campo rotulo="Tipo" ajuda="prod.mapa.atividade_tipo">
                <CelulaEditavel testid="prod-ativ-tipo" valor={at.tipo ?? ''} tipo="lista" opcoes={TIPOS} vazio="—" rotuloValor={rotuloTipo} onSalvar={(v) => onAtivCampo(at, { tipo: v })} />
              </Campo>
              <Campo rotulo="Tempo/ciclo (s)" ajuda="prod.mapa.atividade_tempo">
                <CelulaEditavel testid="prod-ativ-tempo" valor={seg(at.tempo_ciclo_seg)} tipo="numero" vazio="a medir" onSalvar={(v) => onAtivCampo(at, { tempo_ciclo_seg: v === '' ? null : Number(v) })} />
              </Campo>
              <Campo rotulo="Pessoas" ajuda="prod.mapa.atividade_pessoas">
                <CelulaEditavel testid="prod-ativ-pessoas" valor={seg(at.pessoas)} tipo="numero" vazio="—" onSalvar={(v) => onAtivCampo(at, { pessoas: v === '' ? null : Number(v) })} />
              </Campo>
              <Campo rotulo="Unidade" ajuda="prod.mapa.atividade_unidade">
                <CelulaEditavel testid="prod-ativ-unidade" valor={at.unidade ?? ''} vazio="—" onSalvar={(v) => onAtivCampo(at, { unidade: v || null })} />
              </Campo>
              <Campo rotulo="Posto" ajuda="prod.mapa.atividade_posto">
                <span style={{ fontSize: 13, color: C.esp }}>{at.posto_numero ?? '—'}</span>
              </Campo>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', justifyContent: 'flex-end' }}>
                <button type="button" style={btnGhost} disabled={j === 0} onClick={() => onAtivMover(at, 'cima')} aria-label="Subir atividade" data-testid="prod-ativ-cima">↑</button>
                <button type="button" style={btnGhost} disabled={j === ativ.length - 1} onClick={() => onAtivMover(at, 'baixo')} aria-label="Descer atividade" data-testid="prod-ativ-baixo">↓</button>
                <Aj k="prod.mapa.atividade_mover" />
                <button type="button" style={{ ...btnGhost, color: C.red }} onClick={() => onAtivExcluir(at)} data-testid="prod-ativ-excluir">×</button>
                <Aj k="prod.mapa.atividade_excluir" />
              </div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" style={btnGhost} onClick={onNovaAtiv} data-testid="prod-nova-atividade">+ Atividade</button>
          <Aj k="prod.mapa.nova_atividade" />
        </div>
      </div>
    </section>
  )
}

// Editor Entra/Sai da raia (CEO 11/11 · Frioeste): monta prod_estrutura (origem → saída + rendimento padrão %)
// pela raia (fluxo_id). Várias origens para a mesma saída e vários produtos de saída por origem. Editar o
// rendimento e excluir (soft delete via fn_prod_estrutura_arquivar). Lê prod_estrutura direto (RLS por empresa).
function mensagemErroES(msg: string | null | undefined): string {
  const m = (msg ?? '').toLowerCase()
  if (m.includes('ligacao_ja_existe')) return 'Essa ligação já existe nesta raia.'
  if (m.includes('ciclo_na_estrutura')) return 'Isso criaria um ciclo (a saída voltaria à origem).'
  if (m.includes('rendimento_invalido')) return 'O rendimento deve ser maior que 0 e até 100%.'
  if (m.includes('produto_invalido')) return 'Escolha produtos desta planta.'
  if (m.includes('produto_obrigatorio')) return 'Informe o produto que entra e o que sai.'
  if (m.includes('fluxo_invalido')) return 'Raia inválida — recarregue a página.'
  return 'Não foi possível salvar agora. Tente de novo.'
}

function EntraSaiEditor({ companyId, plantId, raia, produtos, onRecarregar }: {
  companyId: string | null; plantId: string | null; raia: Raia; produtos: Produto[]; onRecarregar: () => Promise<void>
}) {
  const [ligacoes, setLigacoes] = useState<Ligacao[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [origem, setOrigem] = useState('')
  const [saida, setSaida] = useState('')
  const [tipo, setTipo] = useState('principal')
  const [rend, setRend] = useState('')
  const [resetBusca, setResetBusca] = useState(0)
  const [ligExcluir, setLigExcluir] = useState<Ligacao | null>(null)

  const nomeProd = useCallback((pid: string) => {
    const p = produtos.find((x) => x.id === pid)
    return p ? `${p.codigo ? p.codigo + ' · ' : ''}${p.nome ?? 'produto'}` : 'produto'
  }, [produtos])

  const carregar = useCallback(async () => {
    if (!companyId || !plantId) return
    const { data } = await supabase.from('prod_estrutura')
      .select('id, origem_produto_id, produto_id, tipo_saida, rendimento_padrao_pct')
      .eq('company_id', companyId).eq('plant_id', plantId).eq('fluxo_id', raia.id).eq('ativo', true)
      .order('origem_produto_id')
    setLigacoes((data ?? []) as Ligacao[])
  }, [companyId, plantId, raia.id])
  useEffect(() => { void carregar() }, [carregar])

  async function adicionar() {
    setErro(null); setAviso(null)
    if (!origem || !saida) { setErro('Escolha o produto que ENTRA e o que SAI.'); return }
    if (origem === saida) { setErro('Entra e sai não podem ser o mesmo produto.'); return }
    const pct = rend.trim() ? parseNumBR(rend) : null
    if (pct != null && (!(pct > 0) || pct > 100)) { setErro('O rendimento deve ser maior que 0 e até 100%.'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_prod_estrutura_salvar', {
      p_company_id: companyId, p_plant_id: plantId, p_id: null,
      p_origem_produto_id: origem, p_produto_id: saida, p_fluxo_id: raia.id,
      p_tipo_saida: tipo, p_rendimento_pct: pct, p_status: 'validado',
    })
    setBusy(false)
    const r = data as { ok?: boolean; avisos?: { tipo: string; soma_pct?: number }[] } | null
    if (error || !r?.ok) { setErro(mensagemErroES(error?.message)); return }
    if (r.avisos?.some((a) => a.tipo === 'soma_acima_100')) setAviso('Atenção: a soma dos rendimentos desta origem passou de 100%.')
    setOrigem(''); setSaida(''); setRend(''); setResetBusca((k) => k + 1)
    await carregar(); await onRecarregar()
  }

  async function editarRend(l: Ligacao, valor: string) {
    setErro(null); setAviso(null)
    const pct = valor.trim() ? parseNumBR(valor) : null
    if (pct != null && (!(pct > 0) || pct > 100)) { setErro('O rendimento deve ser maior que 0 e até 100%.'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_prod_estrutura_salvar', {
      p_company_id: companyId, p_plant_id: plantId, p_id: l.id,
      p_origem_produto_id: l.origem_produto_id, p_produto_id: l.produto_id, p_fluxo_id: raia.id,
      p_tipo_saida: l.tipo_saida, p_rendimento_pct: pct, p_status: 'validado',
    })
    setBusy(false)
    const r = data as { ok?: boolean; avisos?: { tipo: string }[] } | null
    if (error || !r?.ok) { setErro(mensagemErroES(error?.message)); return }
    if (r.avisos?.some((a) => a.tipo === 'soma_acima_100')) setAviso('Atenção: a soma dos rendimentos desta origem passou de 100%.')
    await carregar(); await onRecarregar()
  }

  async function confirmarExcluirLig() {
    const l = ligExcluir
    if (!l) return
    setErro(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_prod_estrutura_arquivar', { p_company_id: companyId, p_id: l.id, p_ativo: false })
    setBusy(false)
    const r = data as { ok?: boolean } | null
    if (error || !r?.ok) { setErro('Não foi possível remover agora.'); return }
    setLigExcluir(null)
    await carregar(); await onRecarregar()
  }

  return (
    <div style={{ background: C.bg, border: `1px solid ${C.cream}`, borderRadius: 10, padding: '10px 12px', marginBottom: 8 }} data-testid="prod-entra-sai-editor">
      <div style={{ fontSize: 11, fontWeight: 800, color: C.espM, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>
        O que entra e o que sai nesta raia
      </div>
      {produtos.length === 0
        ? <div style={{ fontSize: 12.5, color: C.espM }}>Cadastre os produtos da planta (em <b>Produtos</b>) para ligar origem e saída aqui.</div>
        : (
          <>
            {ligacoes.length === 0 && <div style={{ fontSize: 12.5, color: C.espL, marginBottom: 8 }}>Nenhuma ligação ainda. Diga o que entra, o que sai e o rendimento abaixo.</div>}
            {ligacoes.length > 0 && (
              <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
                {ligacoes.map((l) => (
                  <div key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: C.white, border: `1px solid ${C.cream}`, borderRadius: 8, padding: '6px 10px' }} data-testid="prod-es-ligacao">
                    <span style={{ fontSize: 12.5, color: C.esp }}><b>{nomeProd(l.origem_produto_id)}</b> <span style={{ color: C.espL }}>→</span> <b>{nomeProd(l.produto_id)}</b></span>
                    <span style={{ fontSize: 11, color: C.espM }}>rendimento</span>
                    <CelulaEditavel testid="prod-es-rendimento" valor={l.rendimento_padrao_pct != null ? String(l.rendimento_padrao_pct) : ''} tipo="numero" vazio="a medir %"
                      onSalvar={async (v) => { await editarRend(l, v); return null }} />
                    <span style={{ fontSize: 12, color: C.espL }}>%</span>
                    <button type="button" style={{ ...btnGhost, color: C.red, marginLeft: 'auto' }} disabled={busy} onClick={() => setLigExcluir(l)} data-testid="prod-es-excluir">Remover</button>
                  </div>
                ))}
              </div>
            )}

            <div data-ajuda="prod.mapa.entra_sai_editar" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, alignItems: 'start' }}>
              <Campo rotulo="Entra (origem)" ajuda="prod.mapa.es_origem">
                <BuscaProduto key={`o${resetBusca}`} produtos={produtos} valor={origem} onEscolher={setOrigem} ajuda="prod.mapa.es_origem" testid="prod-es-origem" />
              </Campo>
              <Campo rotulo="Sai (saída)" ajuda="prod.mapa.es_saida">
                <BuscaProduto key={`s${resetBusca}`} produtos={produtos} valor={saida} onEscolher={setSaida} ajuda="prod.mapa.es_saida" testid="prod-es-saida" />
              </Campo>
              <Campo rotulo="Tipo de saída" ajuda="prod.mapa.es_tipo">
                <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={{ ...inp, width: '100%' }} data-testid="prod-es-tipo">
                  <option value="principal">Principal</option>
                  <option value="coproduto">Coproduto</option>
                  <option value="subproduto">Subproduto</option>
                </select>
              </Campo>
              <Campo rotulo="Rendimento padrão (%)" ajuda="prod.mapa.es_rendimento">
                <input value={rend} onChange={(e) => setRend(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="ex.: 47" inputMode="decimal" style={{ ...inp, width: '100%' }} data-testid="prod-es-rend" />
              </Campo>
            </div>
            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" style={btn(!busy)} disabled={busy} onClick={() => void adicionar()} data-testid="prod-es-adicionar">{busy ? 'Salvando…' : '+ Ligar entra → sai'}</button>
              <span style={{ fontSize: 11, color: C.espL }}>Várias origens podem gerar a mesma saída (rendimentos diferentes).</span>
            </div>
            {erro && <div style={{ marginTop: 8, fontSize: 12.5, color: C.red, background: C.redBg, borderRadius: 7, padding: '6px 10px' }}>{erro}</div>}
            {aviso && <div style={{ marginTop: 8, fontSize: 12.5, color: C.amber, background: C.amberBg, borderRadius: 7, padding: '6px 10px' }}>{aviso}</div>}
          </>
        )}

      <Modal
        open={!!ligExcluir}
        onClose={() => { if (!busy) setLigExcluir(null) }}
        title="Remover ligação"
        subtitle={ligExcluir ? `${nomeProd(ligExcluir.origem_produto_id)} → ${nomeProd(ligExcluir.produto_id)}` : undefined}
        footer={
          <>
            <button type="button" style={btnGhost} disabled={busy} onClick={() => setLigExcluir(null)} data-testid="prod-es-excluir-voltar">Voltar</button>
            <button type="button" disabled={busy} onClick={() => void confirmarExcluirLig()} data-testid="prod-es-excluir-confirmar"
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 700, borderRadius: 8, border: 'none', cursor: busy ? 'default' : 'pointer', background: C.red, color: C.white, opacity: busy ? 0.6 : 1 }}>
              {busy ? 'Removendo…' : 'Remover ligação'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: C.esp, margin: 0, lineHeight: 1.5 }}>A ligação entra → sai é arquivada nesta raia. Deseja continuar?</p>
      </Modal>
    </div>
  )
}

// Busca de produto com sugestões (chão de fábrica): digita código ou nome, aparece a lista; 1 resultado já seleciona.
// Carrega o próprio "?" (data-ajuda) porque fica num componente à parte (o invólucro Campo não alcança daqui).
function BuscaProduto({ produtos, valor, onEscolher, ajuda, testid }: {
  produtos: Produto[]; valor: string; onEscolher: (id: string) => void; ajuda: string; testid: string
}) {
  const [q, setQ] = useState('')
  const sel = produtos.find((p) => p.id === valor) ?? null
  const matches = useMemo(() => {
    const b = q.trim().toLowerCase()
    if (!b) return [] as Produto[]
    return produtos.filter((p) => (p.codigo ?? '').toLowerCase().includes(b) || (p.nome ?? '').toLowerCase().includes(b)).slice(0, 8)
  }, [q, produtos])
  // 1 resultado = seleciona sozinho (digita o código e pronto)
  useEffect(() => { if (matches.length === 1 && matches[0].id !== valor) onEscolher(matches[0].id) }, [matches, valor, onEscolher])
  if (sel) {
    return (
      <div data-ajuda={ajuda} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, color: C.esp }}><b style={{ fontFamily: 'monospace', color: C.gold }}>{sel.codigo}</b> {sel.nome ?? 'produto'}</span>
        <button type="button" style={{ ...btnGhost, padding: '3px 8px' }} onClick={() => { onEscolher(''); setQ('') }} data-testid={`${testid}-trocar`}>trocar</button>
      </div>
    )
  }
  return (
    <div data-ajuda={ajuda}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="código ou nome…" style={{ ...inp, width: '100%' }} data-testid={`${testid}-busca`} />
      {q.trim() !== '' && matches.length === 0 && <div style={{ fontSize: 11, color: C.espL, marginTop: 4 }}>Nenhum produto encontrado.</div>}
      {matches.length > 1 && (
        <div style={{ display: 'grid', gap: 2, marginTop: 4, maxHeight: 160, overflowY: 'auto' }} data-testid={`${testid}-sugestoes`}>
          {matches.map((p) => (
            <button key={p.id} type="button" onClick={() => onEscolher(p.id)} data-testid={`${testid}-opcao`}
              style={{ ...btnGhost, textAlign: 'left', display: 'block', width: '100%' }}>
              <b style={{ fontFamily: 'monospace', color: C.gold }}>{p.codigo}</b> {p.nome ?? 'produto'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Campo({ rotulo, ajuda, children }: { rotulo: string; ajuda: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 10.5, color: C.espM, marginBottom: 2 }}>{rotulo} <AjudaCampo chave={ajuda} rota={ROTA} /></div>
      {children}
    </div>
  )
}
