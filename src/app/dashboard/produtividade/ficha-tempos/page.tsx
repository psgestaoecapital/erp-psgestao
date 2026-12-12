'use client'

// Produtividade Industrial · Ficha de tempos do produto (Frioeste C, CEO 02/12). Entra-se PELO PRODUTO (não pelo fluxo):
// escolhe o produto final → a origem (bola sem/ com alcatra…) → a rota de postos → em cada posto um ⏱ Medir. A medição
// grava a origem; "Aprovar como tempo padrão" (gestor/MASTER) faz o tempo medido virar padrão (posto × produto × origem),
// e aí o Mapa/Indicadores leem o padrão. Mostra R$/kg (seg/kg × custo/hora do cargo, vindo da ficha do RH). Mobile-first
// (chão de fábrica), tokens (RD-106), "?" em todo campo/ação (RD-95), desenho próprio PS (RD-96).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { Timer, Play, Square, Scale, CheckCircle2, Search, X } from 'lucide-react'

const ROTA = '/dashboard/produtividade/ficha-tempos'
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

const C = {
  esp: 'var(--ps-estrutura)', espM: 'var(--ps-texto-suave)', bg: 'var(--ps-fundo)', white: 'var(--ps-superficie)',
  cream: 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))', border: 'var(--ps-borda)',
  gold: 'var(--ps-destaque)', goldBg: 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))',
  green: 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', greenBg: 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))',
  amber: 'var(--ps-amarelo)', amberBg: 'color-mix(in srgb, var(--ps-amarelo) 20%, var(--ps-superficie))',
  red: 'var(--ps-vermelho)', redBg: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))',
}
const inp: React.CSSProperties = { padding: '9px 11px', fontSize: 'var(--ps-fs-sm)', border: `1px solid ${C.border}`, borderRadius: 8, background: C.white, color: C.esp, outline: 'none', width: '100%' }
const btn = (on = true): React.CSSProperties => ({ padding: '9px 15px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, borderRadius: 9, border: 'none', cursor: on ? 'pointer' : 'not-allowed', background: on ? C.gold : C.border, color: C.white, display: 'inline-flex', alignItems: 'center', gap: 6 })
const btnSec: React.CSSProperties = { padding: '8px 13px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, borderRadius: 9, border: `1px solid ${C.border}`, background: C.white, color: C.esp, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }

type Plant = { id: string; nome_planta: string }
type Produto = { id: string; codigo: string; nome: string; papel: string }
type Origem = { origem_produto_id: string; codigo: string; nome: string; rendimento_pct: number | null; estrutura_id: string }
type Posto = {
  etapa_id: string; ordem: number; posto_id: string; posto_numero: string; posto_nome: string; tarefa_id: string | null;
  cargo_id: string | null; cargo_nome: string | null; amostras: number; media_seg_peca: number | null; media_seg_kg: number | null;
  kg_h_homem: number | null; desvio_seg_kg: number | null; outliers: number; padrao: { tempo: number; unidade: string; origem: string; vigencia_inicio: string } | null;
  custo_hora: number | null; custo_hora_motivo: string | null; custo_kg: number | null
}
type Ficha = { ok: boolean; erro?: string; produto: Produto; origens: Origem[]; fluxo: { id: string; nome: string } | null; postos: Posto[] }
type FluxoLivre = { id: string; nome: string }
type Cargo = { id: string; nome: string; funcao_mao_obra_id: string | null }
type Funcao = { id: string; nome: string }
type CodigoFamilia = { codigo: string; descricao: string | null }
// mensagens do fn_prod_produto_ligar_fluxo traduzidas (a rota é gravada na estrutura; a raia segue compartilhada)
const ERRO_LIGAR: Record<string, string> = {
  sem_origem: 'Este produto ainda não tem origem (bola) cadastrada. Cadastre a origem em Rendimento antes de ligar a rota.',
  produto_invalido: 'Produto inválido — recarregue a tela.',
  fluxo_invalido: 'Fluxo não encontrado — recarregue a tela.',
}
const traduzErroLigar = (e?: string | null) => (e ? (ERRO_LIGAR[e] ?? e) : 'Não foi possível ligar a rota ao produto.')

const brl = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 }))
const n1 = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const n2 = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 2 }))

export default function FichaTemposPage() {
  const { sel } = useCompanyIds()
  const companyId = sel && !sel.startsWith('group_') && sel !== 'consolidado' ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  // picker de produto
  const [termo, setTermo] = useState('')
  const [resultados, setResultados] = useState<Produto[]>([])
  const [produto, setProduto] = useState<Produto | null>(null)
  const [origemSel, setOrigemSel] = useState<string | null>(null)
  const [ficha, setFicha] = useState<Ficha | null>(null)
  const [medirPosto, setMedirPosto] = useState<Posto | null>(null)
  const [fluxoParaLigar, setFluxoParaLigar] = useState('')
  const [fluxosLivres, setFluxosLivres] = useState<FluxoLivre[]>([])
  const [cargos, setCargos] = useState<Cargo[]>([])
  const [funcoes, setFuncoes] = useState<Funcao[]>([])
  const [familia, setFamilia] = useState<CodigoFamilia[]>([])
  const [rendimentoAberto, setRendimentoAberto] = useState(false)
  const rendRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!companyId) return
      const { data } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', companyId).eq('is_active', true).order('nome_planta')
      if (!vivo) return
      const ps = (data as Plant[] | null) ?? []
      setPlants(ps); setPlantId((cur) => cur ?? ps[0]?.id ?? null)
    })()
    return () => { vivo = false }
  }, [companyId])

  // busca de produto (debounce simples)
  const buscaRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!companyId || !plantId) return
    if (buscaRef.current) clearTimeout(buscaRef.current)
    buscaRef.current = setTimeout(async () => {
      const { data, error } = await supabase.rpc('fn_prod_produto_buscar', { p_company_id: companyId, p_plant_id: plantId, p_termo: termo || null })
      if (error) { setErro(erroAmigavel(error, 'Não foi possível buscar o produto.')); return }
      setResultados((data as Produto[] | null) ?? [])
    }, 250)
    return () => { if (buscaRef.current) clearTimeout(buscaRef.current) }
  }, [termo, companyId, plantId])

  const carregarFicha = useCallback(async () => {
    if (!companyId || !plantId || !produto) { setFicha(null); return }
    const { data, error } = await supabase.rpc('fn_prod_ficha_tempos', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produto.id, p_origem_produto_id: origemSel })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar a ficha de tempos.')); return }
    const f = data as Ficha
    if (f && f.ok === false) { setErro(f.erro ?? 'Não foi possível carregar.'); return }
    setErro(null); setFicha(f)
  }, [companyId, plantId, produto, origemSel])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarFicha() }, [carregarFicha])

  // fluxos da planta — oferecer LIGAR (quando o produto ainda não tem) ou TROCAR a rota (quando já tem, por origem;
  // 283 e 284 podem ter rotas diferentes). A raia segue compartilhada com os outros cortes da bola.
  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!companyId || !plantId || !produto) { setFluxosLivres([]); return }
      const { data } = await supabase.from('prod_fluxo').select('id, nome').eq('company_id', companyId).eq('plant_id', plantId).is('deleted_at', null).eq('ativo', true).order('nome')
      if (vivo) setFluxosLivres((data as FluxoLivre[] | null) ?? [])
    })()
    return () => { vivo = false }
  }, [companyId, plantId, produto, ficha?.fluxo])

  // cargos e funções do RH da planta (para escolher o cargo do posto e ligá-lo à função que tem o custo/hora)
  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!companyId || !plantId) { setCargos([]); setFuncoes([]); return }
      const [cg, fn] = await Promise.all([
        supabase.from('prod_cargo').select('id, nome, funcao_mao_obra_id').eq('company_id', companyId).eq('plant_id', plantId).eq('ativo', true).order('nome'),
        supabase.from('erp_funcao_mao_obra').select('id, nome').eq('company_id', companyId).eq('ativo', true).order('nome'),
      ])
      if (!vivo) return
      setCargos((cg.data as Cargo[] | null) ?? [])
      setFuncoes((fn.data as Funcao[] | null) ?? [])
    })()
    return () => { vivo = false }
  }, [companyId, plantId])

  // família de códigos (o mesmo corte com vários códigos do ATAK, ex.: 47 RESF + 79 CONG). Degrada em silêncio
  // enquanto a função das famílias ainda não estiver publicada (PR das famílias).
  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!companyId || !plantId || !produto) { setFamilia([]); return }
      const { data, error } = await supabase.rpc('fn_prod_produto_codigos_listar', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produto.id })
      if (!vivo) return
      // A RPC devolve um OBJETO { ok, primario, codigos:[] } — NÃO um array. Extrair .codigos; tratar a RPC como array
      // casava o objeto inteiro em familia e quebrava a tela em familia.filter (TypeError: es.filter is not a function).
      const r = data as { ok?: boolean; primario?: string | null; codigos?: CodigoFamilia[] } | null
      setFamilia(error || !r || r.ok === false ? [] : (r.codigos ?? []))
    })()
    return () => { vivo = false }
  }, [companyId, plantId, produto])

  async function ligarFluxo() {
    if (!companyId || !plantId || !produto || !fluxoParaLigar) return
    // A ligação produto→rota é gravada na ESTRUTURA (fluxo_id), sem travar a raia: a mesma raia segue cortando os
    // outros produtos da bola. Se o produto ainda não tem origem (nenhuma aresta na estrutura), a função avisa.
    const { data, error } = await supabase.rpc('fn_prod_produto_ligar_fluxo', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produto.id, p_fluxo_id: fluxoParaLigar, p_origem_produto_id: origemSel })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r || r.ok === false) { setErro(error ? erroAmigavel(error, 'Não foi possível ligar a rota ao produto.') : traduzErroLigar(r?.erro)); return }
    setErro(null); setAviso('Rota do produto atualizada (a raia segue compartilhada com os outros cortes da bola).'); setFluxoParaLigar(''); void carregarFicha()
  }

  async function aprovarPadrao(p: Posto) {
    if (!companyId || !plantId || !produto) return
    const { data, error } = await supabase.rpc('fn_prod_tempo_padrao_aprovar', { p_company_id: companyId, p_plant_id: plantId, p_posto_id: p.posto_id, p_produto_id: produto.id, p_origem_produto_id: origemSel })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r || r.ok === false) { setErro(erroAmigavel(error, r?.erro ?? 'Não foi possível aprovar o padrão.')); return }
    setErro(null); setAviso('Tempo padrão aprovado — o Mapa e os Indicadores já leem este tempo.'); void carregarFicha()
  }

  // Rendimento é OPCIONAL (não é preciso para medir o tempo) e MANUAL: grava só o % e a fonte na aresta da estrutura,
  // sem reescrever o tipo de saída nem marcar como "cronometrado" (o tempo é que é cronometrado, não o rendimento).
  async function salvarRendimento(estruturaId: string, pct: number) {
    if (!companyId || !plantId) return
    const { data, error } = await supabase.rpc('fn_prod_estrutura_pct', { p_company_id: companyId, p_plant_id: plantId, p_id: estruturaId, p_rendimento_pct: pct, p_fonte_padrao: 'manual' })
    const r = data as { ok?: boolean } | null
    if (error || (r && r.ok === false)) { setErro(erroAmigavel(error, 'Não foi possível salvar o rendimento.')); return }
    setErro(null); setAviso('Rendimento salvo.'); void carregarFicha()
  }

  if (!companyId) return <div style={{ padding: 24, color: C.espM, fontSize: 'var(--ps-fs-sm)' }}>Escolha uma empresa no seletor para ver a ficha de tempos.</div>

  const origemAtual = ficha?.origens.find((o) => o.origem_produto_id === origemSel) ?? null

  // Tempo total do produto = soma dos tempos das operações (postos), com memória de cálculo visível.
  // Normaliza cada posto para seg/kg: usa o tempo PADRÃO quando aprovado (min_por_kg × 60, ou seg/kg direto),
  // senão a média MEDIDA (que já é seg/kg). Posto sem padrão nem medição não entra na soma (fica marcado).
  const resumoTempos = ficha
    ? (() => {
        const linhas = ficha.postos.map((p) => {
          let segKg: number | null = null
          let fonte: 'padrão' | 'medido' | null = null
          if (p.padrao && p.padrao.tempo != null) {
            const u = (p.padrao.unidade || '').toLowerCase()
            if (u === 'min_por_kg' || u === 'min/kg') { segKg = p.padrao.tempo * 60; fonte = 'padrão' }
            else if (u === 'seg_por_kg' || u === 'seg/kg') { segKg = p.padrao.tempo; fonte = 'padrão' }
          }
          if (segKg == null && p.media_seg_kg != null) { segKg = p.media_seg_kg; fonte = 'medido' }
          return { numero: p.posto_numero, nome: p.posto_nome, segKg, fonte, custoKg: p.custo_kg }
        })
        const comTempo = linhas.filter((l) => l.segKg != null)
        const comCusto = linhas.filter((l) => l.custoKg != null)
        return {
          linhas,
          totalSegKg: comTempo.length ? comTempo.reduce((s, l) => s + (l.segKg as number), 0) : null,
          semTempo: linhas.length - comTempo.length,
          totalCustoKg: comCusto.length ? comCusto.reduce((s, l) => s + (l.custoKg as number), 0) : null,
          semCusto: linhas.length - comCusto.length,
        }
      })()
    : null

  return (
    <div style={{ padding: '16px', maxWidth: 1040, margin: '0 auto', color: C.esp }} data-testid="ficha-tempos-page">
      <header style={{ marginBottom: 14 }}>
        <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}><Timer size={22} /> Ficha de tempos do produto<Aj k="produtividade.ficha_tempos.produto" /></h1>
        <p style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, marginTop: 2 }}>Escolha o produto, a origem e meça o tempo em cada posto. O tempo medido vira o padrão e alimenta o Mapa e o R$/kg.</p>
      </header>

      {plants.length > 1 && (
        <label style={{ marginBottom: 12, display: 'block', fontSize: 'var(--ps-fs-xs)', color: C.espM }}>Planta<AjudaCampo chave="produtividade.ficha_tempos.produto" rota={ROTA} />
          <select style={{ ...inp, maxWidth: 320, marginTop: 4 }} value={plantId ?? ''} onChange={(e) => { setPlantId(e.target.value); setProduto(null); setFicha(null) }} data-testid="ficha-tempos-planta">
            {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
          </select>
        </label>
      )}

      {erro && <div style={{ background: C.redBg, color: C.red, padding: '9px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)', marginBottom: 10 }} data-testid="ficha-tempos-erro">{erro}</div>}
      {aviso && !erro && <div style={{ background: C.greenBg, color: C.green, padding: '9px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)', marginBottom: 10 }} data-testid="ficha-tempos-aviso">{aviso}</div>}

      {/* 1) escolher o produto */}
      <section style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <Search size={15} color={C.espM} />
          <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
            <input style={inp} value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Buscar produto final (código ou nome)…" data-testid="ficha-tempos-busca" />
            <AjudaCampo chave="produtividade.ficha_tempos.produto" rota={ROTA} />
          </label>
          {produto && <button style={btnSec} onClick={() => { setProduto(null); setFicha(null); setOrigemSel(null) }} data-testid="ficha-tempos-trocar"><X size={14} /> Trocar</button>}
        </div>
        {!produto && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }} data-testid="ficha-tempos-resultados">
            {resultados.length === 0 && <span style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM }}>Digite para buscar o produto final (ex.: coxão mole).</span>}
            {resultados.map((p) => (
              <button key={p.id} style={{ ...btnSec, justifyContent: 'flex-start', border: `1px solid ${C.border}` }} onClick={() => { setProduto(p); setOrigemSel(null); setTermo('') }} data-testid={`ficha-tempos-produto-${p.codigo}`}>
                <span style={{ fontFamily: 'monospace', fontSize: 'var(--ps-fs-xs)', color: C.gold }}>{p.codigo}</span> {p.nome}
              </button>
            ))}
          </div>
        )}
        {produto && (
          <>
            <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700 }}><span style={{ fontFamily: 'monospace', fontSize: 'var(--ps-fs-sm)', fontWeight: 800, color: C.gold, marginRight: 6 }}>{produto.codigo}</span>{produto.nome}</div>
            {familia.filter((c) => c.codigo !== produto.codigo).length > 0 && (
              <div style={{ marginTop: 6, fontSize: 'var(--ps-fs-xs)', color: C.espM }} data-testid="ficha-tempos-familia">
                Mesmo corte, também lançado como:{' '}
                {familia.filter((c) => c.codigo !== produto.codigo).map((c, i) => (
                  <span key={c.codigo}>{i > 0 ? ', ' : ''}<b style={{ fontFamily: 'monospace', color: C.gold }}>{c.codigo}</b>{c.descricao ? ` · ${c.descricao}` : ''}</span>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {produto && ficha && (
        <>
          {/* 2) origem */}
          <section style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }}>
            <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center' }}>Origem<Aj k="produtividade.ficha_tempos.origem" /></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} data-testid="ficha-tempos-origens">
              <button style={{ ...btnSec, ...(origemSel === null ? { borderColor: C.gold, color: C.gold, fontWeight: 700 } : {}) }} onClick={() => setOrigemSel(null)} data-testid="ficha-tempos-origem-todas">Sem origem / todas</button>
              {ficha.origens.map((o) => (
                <button key={o.origem_produto_id} style={{ ...btnSec, ...(origemSel === o.origem_produto_id ? { borderColor: C.gold, color: C.gold, fontWeight: 700 } : {}) }} onClick={() => setOrigemSel(o.origem_produto_id)} data-testid={`ficha-tempos-origem-${o.codigo}`}>
                  {o.codigo && <span style={{ fontFamily: 'monospace', fontWeight: 800, color: C.gold, marginRight: 5 }}>{o.codigo}</span>}{o.nome}{o.rendimento_pct != null ? ` · ${n1(o.rendimento_pct)}%` : ''}
                </button>
              ))}
            </div>
            {ficha.origens.length === 0 && <p style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, marginTop: 6 }}>Nenhuma origem cadastrada para este produto. Cadastre em Rendimento (produtividade) a origem (ex.: bola sem alcatra) para separar os tempos.</p>}
            {origemAtual && (
              <div style={{ marginTop: 10 }}>
                <button style={{ ...btnSec, fontSize: 'var(--ps-fs-xs)' }} onClick={() => setRendimentoAberto((v) => !v)} data-testid="ficha-tempos-rendimento-abrir">
                  {rendimentoAberto ? '▾' : '▸'} Rendimento da bola (opcional)
                </button>
                {rendimentoAberto && (
                  <div style={{ marginTop: 8, padding: '10px 12px', background: C.cream, borderRadius: 8 }} data-testid="ficha-tempos-rendimento-bloco">
                    <p style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, marginBottom: 8 }}>De cada 100 kg desta bola, quantos kg viram este corte. Não é necessário para medir o tempo.</p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <label data-ajuda="produtividade.ficha_tempos.rendimento" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center', gap: 6 }}>Rendimento %<AjudaCampo chave="produtividade.ficha_tempos.rendimento" rota={ROTA} />
                        <input key={origemSel ?? 'x'} ref={rendRef} style={{ ...inp, width: 110 }} defaultValue={origemAtual.rendimento_pct ?? ''} inputMode="decimal" data-testid="ficha-tempos-rendimento"
                          onBlur={(e) => { const v = Number(String(e.target.value).replace(',', '.')); if (Number.isFinite(v) && v > 0) void salvarRendimento(origemAtual.estrutura_id, v) }} />
                      </label>
                      {origemAtual.rendimento_pct != null && (
                        <button style={{ ...btnSec, fontSize: 'var(--ps-fs-xs)' }} data-testid="ficha-tempos-rendimento-sugestao"
                          onClick={() => { const s = origemAtual.rendimento_pct as number; if (rendRef.current) rendRef.current.value = String(s); void salvarRendimento(origemAtual.estrutura_id, s) }}>
                          Usar sugestão ({n1(origemAtual.rendimento_pct)}%)
                        </button>
                      )}
                      <span style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>quanto de {produto.nome} sai de 100 kg de {origemAtual.nome}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3) rota de postos */}
          {!ficha.fluxo ? (
            <section style={{ background: C.amberBg, border: `1px solid ${C.amber}`, borderRadius: 12, padding: 14, marginBottom: 12 }} data-testid="ficha-tempos-sem-rota">
              <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, marginBottom: 6 }}>Este produto ainda não tem rota.</div>
              <p style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, marginBottom: 8 }}>Escolha o fluxo onde ele é feito — assim a rota de postos aparece aqui.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select style={{ ...inp, maxWidth: 360 }} value={fluxoParaLigar} onChange={(e) => setFluxoParaLigar(e.target.value)} data-testid="ficha-tempos-fluxo-ligar">
                    <option value="">— escolha o fluxo —</option>
                    {fluxosLivres.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                  </select>
                  <AjudaCampo chave="produtividade.ficha_tempos.ligar_fluxo" rota={ROTA} />
                </label>
                <button style={btn(!!fluxoParaLigar)} disabled={!fluxoParaLigar} onClick={() => void ligarFluxo()} data-testid="ficha-tempos-fluxo-salvar">Ligar rota</button>
              </div>
            </section>
          ) : (
            <section style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, marginBottom: 8 }}>Rota: <b style={{ color: C.esp }}>{ficha.fluxo.nome}</b> · {ficha.postos.length} posto(s)</div>
              {/* trocar a rota: por origem (a bola escolhida acima) — 283 e 284 podem ter rotas diferentes */}
              {fluxosLivres.filter((f) => f.id !== ficha.fluxo!.id).length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }} data-testid="ficha-tempos-trocar-rota">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <select style={{ ...inp, maxWidth: 320 }} value={fluxoParaLigar} onChange={(e) => setFluxoParaLigar(e.target.value)} data-testid="ficha-tempos-fluxo-trocar">
                      <option value="">— trocar por outro fluxo{origemSel ? ' (só a bola escolhida)' : ''} —</option>
                      {fluxosLivres.filter((f) => f.id !== ficha.fluxo!.id).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                    </select>
                    <AjudaCampo chave="produtividade.ficha_tempos.ligar_fluxo" rota={ROTA} />
                  </label>
                  <button style={btn(!!fluxoParaLigar)} disabled={!fluxoParaLigar} onClick={() => void ligarFluxo()} data-testid="ficha-tempos-fluxo-trocar-salvar">Trocar rota</button>
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {ficha.postos.map((p) => (
                  <div key={p.etapa_id} style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14 }} data-testid={`ficha-tempos-posto-${p.posto_numero}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 220, flex: 1 }}>
                        <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700 }}><span style={{ fontFamily: 'monospace', fontWeight: 800, color: C.gold, marginRight: 6 }}>{p.posto_numero}</span>{p.posto_nome}</div>
                        <PostoCargo posto={p} cargos={cargos} funcoes={funcoes} companyId={companyId} plantId={plantId}
                          onSaved={() => void carregarFicha()} onErro={setErro} />
                      </div>
                      <button style={btn()} onClick={() => { if (!origemSel && ficha.origens.length > 0) { setErro('Escolha a bola (origem) antes de medir.'); return } setMedirPosto(p) }} data-testid={`ficha-tempos-medir-${p.posto_numero}`}><Timer size={15} /> Medir<Aj k="produtividade.ficha_tempos.medir" /></button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 10, fontSize: 'var(--ps-fs-sm)' }}>
                      <Ind rot="Amostras" val={String(p.amostras)} alerta={p.amostras < 5 ? 'meça pelo menos 5 ciclos' : undefined} />
                      <Ind rot="seg/peça" val={n1(p.media_seg_peca)} />
                      <Ind rot="seg/kg" val={n2(p.media_seg_kg)} />
                      <Ind rot="kg/h-homem" val={n1(p.kg_h_homem)} />
                      <Ind rot="desvio seg/kg" val={n2(p.desvio_seg_kg)} alerta={p.outliers > 0 ? `${p.outliers} fora de 2 desvios` : undefined} />
                      <Ind rot="R$/kg (mão de obra)" val={p.custo_kg != null ? brl(p.custo_kg) : '—'} ajuda="produtividade.ficha_tempos.custo_kg" motivo={p.custo_kg == null ? (p.custo_hora_motivo ?? undefined) : undefined} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                      <div style={{ fontSize: 'var(--ps-fs-sm)' }}>
                        {p.padrao ? <span style={{ color: C.green, display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={14} /> Padrão: {n2(p.padrao.tempo)} {p.padrao.unidade} (desde {p.padrao.vigencia_inicio})</span>
                          : <span style={{ color: C.espM }}>Sem tempo padrão ainda.</span>}
                      </div>
                      <button style={btn((p.amostras ?? 0) > 0)} disabled={(p.amostras ?? 0) === 0} onClick={() => void aprovarPadrao(p)} data-testid={`ficha-tempos-aprovar-${p.posto_numero}`}>
                        <CheckCircle2 size={14} /> Aprovar como tempo padrão<Aj k="produtividade.ficha_tempos.aprovar_padrao" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Tempo total do produto = soma dos tempos das operações, com a memória de cálculo visível (req 42f91df6) */}
              {resumoTempos && ficha.postos.length > 0 && (
                <div style={{ background: C.cream, border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginTop: 12 }} data-testid="ficha-tempos-total">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, marginBottom: 8 }}>
                    <Timer size={15} color={C.gold} /> Tempo total do produto<Aj k="produtividade.ficha_tempos.tempo_total" />
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, marginBottom: 10 }}>
                    <div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>Tempo total (soma das operações)</div>
                      <div style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 800, color: C.esp }} data-testid="ficha-tempos-total-segkg">
                        {resumoTempos.totalSegKg == null ? '—' : `${n2(resumoTempos.totalSegKg)} seg/kg`}
                      </div>
                      {resumoTempos.totalSegKg != null && <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>= {n2(resumoTempos.totalSegKg / 60)} min/kg</div>}
                    </div>
                    <div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center' }}>R$/kg total (mão de obra)<Aj k="produtividade.ficha_tempos.custo_total" /></div>
                      <div style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 800, color: C.esp }} data-testid="ficha-tempos-total-custokg">
                        {resumoTempos.totalCustoKg == null ? '—' : brl(resumoTempos.totalCustoKg)}
                      </div>
                    </div>
                  </div>
                  {resumoTempos.totalSegKg == null ? (
                    <p style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }} data-testid="ficha-tempos-total-vazio">
                      Nenhum posto tem tempo padrão ou medido ainda. Use o botão Medir em cada posto acima para ver o tempo total do produto.
                    </p>
                  ) : (
                    <>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, fontWeight: 600, marginBottom: 4 }}>Memória de cálculo (por operação)</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="ficha-tempos-total-memoria">
                        {resumoTempos.linhas.map((l) => (
                          <div key={l.numero} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 'var(--ps-fs-xs)', color: l.segKg == null ? C.espM : C.esp }}>
                            <span><b style={{ fontFamily: 'monospace', color: C.gold }}>{l.numero}</b> {l.nome}{l.fonte ? ` · ${l.fonte}` : ''}</span>
                            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                              {l.segKg == null ? 'sem tempo' : `${n2(l.segKg)} seg/kg`}
                              {l.custoKg != null ? ` · ${brl(l.custoKg)}` : ''}
                            </span>
                          </div>
                        ))}
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, borderTop: `1px solid ${C.border}`, marginTop: 4, paddingTop: 4 }}>
                          <span>Soma</span>
                          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {n2(resumoTempos.totalSegKg)} seg/kg{resumoTempos.totalCustoKg != null ? ` · ${brl(resumoTempos.totalCustoKg)}` : ''}
                          </span>
                        </div>
                      </div>
                      {(resumoTempos.semTempo > 0 || resumoTempos.semCusto > 0) && (
                        <p style={{ fontSize: 'var(--ps-fs-xs)', color: C.amber, marginTop: 6 }} data-testid="ficha-tempos-total-parcial">
                          Soma parcial: {resumoTempos.semTempo > 0 ? `${resumoTempos.semTempo} posto(s) sem tempo` : ''}
                          {resumoTempos.semTempo > 0 && resumoTempos.semCusto > 0 ? '; ' : ''}
                          {resumoTempos.semCusto > 0 ? `${resumoTempos.semCusto} posto(s) sem R$/kg (defina cargo/custo)` : ''}.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {medirPosto && produto && companyId && plantId && (
        <CronometroModal companyId={companyId} plantId={plantId} posto={medirPosto} origemSel={origemSel} produtoId={produto.id} produtoNome={produto.nome}
          origemCodigo={origemAtual?.codigo ?? null} origemNome={origemAtual?.nome ?? null}
          onClose={() => setMedirPosto(null)} onSalvo={() => { setMedirPosto(null); setAviso('Amostra registrada.'); void carregarFicha() }} onErro={setErro} />
      )}
    </div>
  )
}

function Ind({ rot, val, alerta, motivo, ajuda }: { rot: string; val: string; alerta?: string; motivo?: string; ajuda?: string }) {
  return (
    <div style={{ minWidth: 92 }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)', display: 'flex', alignItems: 'center' }}>{rot}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA} />}</div>
      <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>{val}</div>
      {alerta && <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-amarelo)' }}>{alerta}</div>}
      {motivo && <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-vermelho)' }}>{motivo}</div>}
    </div>
  )
}

// Cargo do posto (escolhível na própria ficha) e, quando o cargo não tem função do RH, ligar a função que traz o
// custo/hora — fecha o R$/kg sem sair da tela.
function PostoCargo({ posto, cargos, funcoes, companyId, plantId, onSaved, onErro }:
  { posto: Posto; cargos: Cargo[]; funcoes: Funcao[]; companyId: string | null; plantId: string | null; onSaved: () => void; onErro: (m: string) => void }) {
  const [salvando, setSalvando] = useState(false)
  const [funcaoFeita, setFuncaoFeita] = useState(false)
  const cargo = cargos.find((c) => c.id === posto.cargo_id) ?? null
  const precisaFuncao = !!cargo && !cargo.funcao_mao_obra_id && !funcaoFeita

  async function salvarCargo(cargoId: string) {
    if (!companyId || !plantId) return
    setSalvando(true); setFuncaoFeita(false)
    const { data, error } = await supabase.rpc('fn_prod_posto_cargo_salvar', { p_company_id: companyId, p_plant_id: plantId, p_posto_id: posto.posto_id, p_cargo_id: cargoId || null })
    setSalvando(false)
    if (error || (data as { ok?: boolean } | null)?.ok === false) { onErro(erroAmigavel(error, 'Não foi possível salvar o cargo.')); return }
    onSaved()
  }
  async function salvarFuncao(funcaoId: string) {
    if (!companyId || !plantId || !cargo) return
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_prod_cargo_funcao_salvar', { p_company_id: companyId, p_plant_id: plantId, p_cargo_id: cargo.id, p_funcao_mao_obra_id: funcaoId || null })
    setSalvando(false)
    if (error || (data as { ok?: boolean } | null)?.ok === false) { onErro(erroAmigavel(error, 'Não foi possível ligar a função.')); return }
    setFuncaoFeita(true); onSaved()
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
      <label data-ajuda="produtividade.ficha_tempos.cargo_posto" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center', gap: 5 }}>
        Cargo<AjudaCampo chave="produtividade.ficha_tempos.cargo_posto" rota={ROTA} />
        <select style={{ ...inp, width: 'auto', minWidth: 150, padding: '5px 8px' }} value={posto.cargo_id ?? ''} disabled={salvando}
          onChange={(e) => void salvarCargo(e.target.value)} data-testid={`ficha-tempos-cargo-${posto.posto_numero}`}>
          <option value="">— sem cargo —</option>
          {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
      </label>
      {precisaFuncao && (
        <label data-ajuda="produtividade.ficha_tempos.cargo_funcao" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center', gap: 5 }}>
          Função do RH<AjudaCampo chave="produtividade.ficha_tempos.cargo_funcao" rota={ROTA} />
          <select style={{ ...inp, width: 'auto', minWidth: 150, padding: '5px 8px' }} defaultValue="" disabled={salvando}
            onChange={(e) => void salvarFuncao(e.target.value)} data-testid={`ficha-tempos-cargo-funcao-${posto.posto_numero}`}>
            <option value="">— ligar a uma função —</option>
            {funcoes.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
      )}
    </div>
  )
}

function CronometroModal({ companyId, plantId, posto, origemSel, produtoId, produtoNome, origemCodigo, origemNome, onClose, onSalvo, onErro }:
  { companyId: string; plantId: string; posto: Posto; origemSel: string | null; produtoId: string; produtoNome: string; origemCodigo: string | null; origemNome: string | null; onClose: () => void; onSalvo: () => void; onErro: (m: string) => void }) {
  const [rodando, setRodando] = useState(false)
  const [elapsed, setElapsed] = useState(0) // segundos cronometrados
  const [segManual, setSegManual] = useState('')
  const [pecas, setPecas] = useState('1')
  const [peso, setPeso] = useState('')
  const [pesarDepois, setPesarDepois] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const inicioRef = useRef<number | null>(null)
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => () => { if (tickRef.current) clearInterval(tickRef.current) }, [])
  function iniciar() { inicioRef.current = Date.now() - elapsed * 1000; setRodando(true); tickRef.current = setInterval(() => { if (inicioRef.current) setElapsed((Date.now() - inicioRef.current) / 1000) }, 100) }
  function parar() { if (tickRef.current) clearInterval(tickRef.current); setRodando(false) }

  const tempoSeg = segManual.trim() ? Number(segManual.replace(',', '.')) : Math.round(elapsed)
  const num = (s: string) => { const n = Number(String(s).replace(',', '.')); return Number.isFinite(n) ? n : 0 }

  async function salvar() {
    if (!(tempoSeg > 0)) { onErro('Informe o tempo (cronometre ou digite os segundos).'); return }
    if (num(pecas) <= 0) { onErro('Informe o número de peças.'); return }
    if (!pesarDepois && num(peso) <= 0) { onErro('Informe o peso (kg) ou marque "pesar depois".'); return }
    setSalvando(true)
    let tarefaId = posto.tarefa_id
    // posto sem tarefa: cria a tarefa padrão automaticamente (o usuário não precisa saber o que é "tarefa")
    if (!tarefaId) {
      const { data, error } = await supabase.rpc('fn_prod_tarefa_salvar', { p_company_id: companyId, p_plant_id: plantId, p_etapa_id: posto.etapa_id, p_nome: `Produzir ${produtoNome} no posto ${posto.posto_numero}`, p_id: null, p_ordem: 1, p_cargo_id: posto.cargo_id, p_cap_hora: null, p_unidade_cap: null, p_estado: 'em_validacao' })
      const r = data as { ok?: boolean; id?: string; erro?: string } | null
      if (error || !r?.id) { setSalvando(false); onErro(erroAmigavel(error, r?.erro ?? 'Não foi possível criar a tarefa do posto.')); return }
      tarefaId = r.id
    }
    const { data, error } = await supabase.rpc('fn_prod_tarefa_cronometro_salvar', { p_company_id: companyId, p_plant_id: plantId, p_tarefa_id: tarefaId, p_tempo_seg: tempoSeg, p_qtd_pecas: num(pecas), p_observacao: null, p_peso_kg: pesarDepois ? null : num(peso), p_origem_produto_id: origemSel, p_produto_id: produtoId })
    setSalvando(false)
    if (error || (data as { ok?: boolean } | null)?.ok === false) { onErro(erroAmigavel(error, 'Não foi possível salvar a medição.')); return }
    onSalvo()
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 90, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 14, padding: 18, width: '100%', maxWidth: 420, color: C.esp }} data-testid="ficha-tempos-cronometro">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h2 style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700 }}>Medir · {posto.posto_nome}</h2>
          <button style={btnSec} onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, marginBottom: 8 }} data-testid="ficha-tempos-cronometro-origem">
          Medindo: <b style={{ color: C.esp }}>{produtoNome}</b>
          {origemNome && <> · Origem: <span style={{ fontFamily: 'monospace', fontWeight: 800, color: C.gold }}>{origemCodigo}</span> {origemNome}</>}
        </div>
        <div style={{ textAlign: 'center', fontSize: 44, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: C.esp }} data-testid="ficha-tempos-relogio">{elapsed.toFixed(1)}s</div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 8 }}>
          {!rodando ? <button style={btn()} onClick={iniciar} data-testid="ficha-tempos-iniciar"><Play size={15} /> Iniciar</button>
            : <button style={{ ...btn(), background: C.red }} onClick={parar} data-testid="ficha-tempos-parar"><Square size={15} /> Parar</button>}
          <button style={btnSec} onClick={() => { setElapsed(0); setSegManual('') }}>Zerar</button>
        </div>
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>Ou digite os segundos<Aj k="produtividade.ficha_tempos.cronometro" /><input style={inp} value={segManual} onChange={(e) => setSegManual(e.target.value)} inputMode="decimal" placeholder="ex.: 42" data-testid="ficha-tempos-seg-manual" /></label>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>Peças<Aj k="produtividade.ficha_tempos.pecas" /><input style={inp} value={pecas} onChange={(e) => setPecas(e.target.value)} inputMode="numeric" data-testid="ficha-tempos-pecas" /></label>
          <label style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }}>Peso (kg)<Aj k="produtividade.ficha_tempos.peso" /><input style={inp} value={peso} onChange={(e) => setPeso(e.target.value)} inputMode="decimal" disabled={pesarDepois} data-testid="ficha-tempos-peso" /></label>
          <label style={{ fontSize: 'var(--ps-fs-sm)', display: 'flex', alignItems: 'center', gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={pesarDepois} onChange={(e) => setPesarDepois(e.target.checked)} data-testid="ficha-tempos-pesar-depois" /><Scale size={14} /> Pesar depois</label>
        </div>
        <p style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, marginTop: 8 }}>Sem o peso o seg/kg não é calculado (fica só o seg/peça). Meça pelo menos 5 ciclos para um padrão confiável.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button style={btnSec} onClick={onClose}>Voltar</button>
          <button style={btn(!salvando)} disabled={salvando} onClick={() => void salvar()} data-testid="ficha-tempos-salvar-amostra">{salvando ? 'Salvando…' : 'Salvar amostra'}</button>
        </div>
      </div>
    </div>
  )
}
