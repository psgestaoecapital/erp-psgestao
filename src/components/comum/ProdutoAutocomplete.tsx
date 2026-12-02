'use client'

// FIX-PRODUTO-AUTOCOMPLETE-REUSE-262-v1
// Componente unico de autocomplete de produto · extrai pattern do PR #262.
// Server-side 100% · 2 queries paralelas (starts-with + contains) · debounce
// 250ms · min 1 char · limit 50. Anti-reinvencao.

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { TIPOS_ITEM_SPED } from '@/lib/produtos/fiscalMassa'

// #jordana · rótulo "código - nome" do Tipo de item (SPED); desconhecido volta como está.
const rotuloSped = (cod: string | null | undefined): string | null => {
  if (!cod) return null
  const o = TIPOS_ITEM_SPED.find((t) => t.codigo === cod)
  return o ? `${o.codigo} - ${o.rotulo}` : cod
}

// #oficina (pedido Jordana): modo de busca "Contendo" (tudo que tenha o número) ou "Exato" (só o número isolado).
// Lembrado por usuário no navegador (conveniência; try/catch).
type ModoBusca = 'contendo' | 'exato'
const MODO_KEY = 'ps_oficina_busca_modo'
const lerModo = (): ModoBusca => { try { return localStorage.getItem(MODO_KEY) === 'exato' ? 'exato' : 'contendo' } catch { return 'contendo' } }
const gravarModo = (m: ModoBusca) => { try { localStorage.setItem(MODO_KEY, m) } catch { /* conveniência */ } }

export interface ProdutoSelecionado {
  id: string
  codigo: string | null
  nome: string
  unidade: string | null
  preco_custo?: number | null
  preco_custo_medio?: number | null
  estoque_atual?: number | null
  // #oficina: busca de peça por RPC (v2) traz também preço de venda, marca e status do estoque
  preco_venda?: number | null
  marca?: string | null
  status_estoque?: string | null
  // #jordana · tipo do item no SPED (00, 07, 08, 99…) — mostrado junto do custo na busca de peças da OS
  tipo_item_sped?: string | null
}

interface Props {
  companyId: string
  /** Produto ja selecionado (mostra chip · botao limpar) */
  selecionado: ProdutoSelecionado | null
  onSelect: (p: ProdutoSelecionado) => void
  onClear?: () => void
  placeholder?: string
  autoFocus?: boolean
  /** Renderiza linha extra quando o produto e selecionado · ex: "Saldo X · Custo Y" */
  detalheSelecionado?: (p: ProdutoSelecionado) => React.ReactNode
  /** data-testid prefix · cada candidato vira <id>-opt-<produto_id> */
  testId?: string
  /** Estilos opcionais pra encaixar no contexto */
  inputStyle?: React.CSSProperties
  chipStyle?: React.CSSProperties
  dropdownStyle?: React.CSSProperties
  colorAccent?: string
  colorDanger?: string
  colorMuted?: string
  colorBorder?: string
  /** Contexto de uso: filtra a busca pelos produtos que fazem sentido ali (tela 143 · releitura 21/11).
   *  'venda' → só produtos marcados como "é vendido"; 'compra' → só "é comprado". Sem contexto = todos. */
  contexto?: 'venda' | 'compra'
  /** #oficina: quando setado, busca pela RPC dada (ex.: 'fn_oficina_pecas_buscar_v2' — acento + descrição + preço de
   *  venda), em vez da consulta direta a erp_produtos. A RPC recebe { p_company_id, p_termo } e devolve o array de peças. */
  rpcBusca?: string
  /** Mínimo de caracteres para disparar a busca (default 1). */
  minChars?: number
  /** #oficina: mostra o custo (interno) ao lado de cada resultado — só onde o custo pode aparecer (OS, gestão). */
  mostrarCusto?: boolean
  /** #oficina (pedido Jordana): mostra o seletor "Contendo/Exato" e envia p_modo à RPC de busca. Só com rpcBusca. */
  modoBusca?: boolean
  /** Rota da ajuda ("?") do seletor de modo (RD-95). */
  rotaAjuda?: string
}

const BORDER = '#E0D8CC'
const GOLD = '#C8941A'
const GOLD_BG = '#FDF7E8'
const ESPRESSO = '#3D2314'
const ESPRESSO_M = '#6B5D4F'
const RED = '#EF4444'

export default function ProdutoAutocomplete({
  companyId,
  selecionado,
  onSelect,
  onClear,
  placeholder = 'Buscar produto (nome ou código) · escolha da lista',
  autoFocus = false,
  detalheSelecionado,
  testId = 'produto-autocomplete',
  inputStyle,
  chipStyle,
  dropdownStyle,
  colorAccent = GOLD,
  colorDanger = RED,
  colorMuted = ESPRESSO_M,
  colorBorder = BORDER,
  contexto,
  rpcBusca,
  minChars = 1,
  mostrarCusto = false,
  modoBusca = false,
  rotaAjuda = '/dashboard/oficina/consulta-estoque',
}: Props) {
  const brlCusto = (n: number | null | undefined) => (n != null ? Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null)
  const [busca, setBusca] = useState('')
  const [candidatos, setCandidatos] = useState<ProdutoSelecionado[]>([])
  const [buscando, setBuscando] = useState(false)
  const [modo, setModo] = useState<ModoBusca>('contendo')
  useEffect(() => { if (modoBusca) setModo(lerModo()) }, [modoBusca])
  const escolherModo = (m: ModoBusca) => { setModo(m); gravarModo(m) }
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (autoFocus && !selecionado) ref.current?.focus()
  }, [autoFocus, selecionado])

  // Debounce 250ms · server-side · 2 queries paralelas (starts-with + contains) + dedup
  useEffect(() => {
    if (selecionado) { setCandidatos([]); return }
    if (busca.trim().length < minChars) { setCandidatos([]); setBuscando(false); return }
    setBuscando(true)
    // não-RPC (PostgREST .or): tira %,(), p/ não quebrar o filtro. RPC: parâmetros são seguros e o backend ESCAPA
    // o termo no regex do "exato" — só tiramos o curinga % do LIKE do "contendo"; ( ) . + passam (critério Jordana).
    const t = busca.trim().replace(/[%,()]/g, '')
    const tRpc = busca.trim().replace(/%/g, '')
    const handle = window.setTimeout(async () => {
      try {
        // #oficina: caminho por RPC (v2 — acento + descrição + preço de venda). Mapeia o jsonb no mesmo shape.
        if (rpcBusca) {
          const args: Record<string, unknown> = { p_company_id: companyId, p_termo: tRpc }
          if (modoBusca) args.p_modo = modo   // seletor Contendo/Exato (pedido Jordana)
          const { data } = await supabase.rpc(rpcBusca, args)
          const arr = (Array.isArray(data) ? data : []) as ProdutoSelecionado[]
          setCandidatos(arr.slice(0, 50))
          return
        }
        const cols = 'id, codigo, nome, unidade, preco_custo, preco_custo_medio, estoque_atual'
        // Tela 143 · releitura 21/11: no contexto de venda/compra, só os produtos que fazem sentido ali.
        const usoCol = contexto === 'venda' ? 'uso_venda' : contexto === 'compra' ? 'uso_compra' : null
        let fIni = supabase
          .from('erp_produtos').select(cols)
          .eq('company_id', companyId).eq('ativo', true)
          .or(`nome.ilike.${t}%,codigo.ilike.${t}%`)
        let fCon = supabase
          .from('erp_produtos').select(cols)
          .eq('company_id', companyId).eq('ativo', true)
          .ilike('nome', `%${t}%`)
        if (usoCol) { fIni = fIni.eq(usoCol, true); fCon = fCon.eq(usoCol, true) }
        const inicia = fIni.order('nome').limit(50)
        const contem = fCon.order('nome').limit(50)
        const [resIni, resCon] = await Promise.all([inicia, contem])
        const map = new Map<string, ProdutoSelecionado>()
        for (const p of (resIni.data ?? []) as ProdutoSelecionado[]) map.set(p.id, p)
        for (const p of (resCon.data ?? []) as ProdutoSelecionado[]) if (!map.has(p.id)) map.set(p.id, p)
        setCandidatos(Array.from(map.values()).slice(0, 50))
      } finally {
        setBuscando(false)
      }
    }, 250)
    return () => window.clearTimeout(handle)
  }, [busca, selecionado, companyId, rpcBusca, minChars, contexto, modoBusca, modo])

  if (selecionado) {
    return (
      <div
        data-testid={`${testId}-chip`}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, padding: 10,
          background: GOLD_BG, borderRadius: 8, border: `1px solid ${colorBorder}`,
          ...chipStyle,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13, color: ESPRESSO }}>{selecionado.nome}</div>
          {selecionado.codigo && (
            <div style={{ fontSize: 10, color: colorMuted, fontFamily: 'monospace' }}>{selecionado.codigo}</div>
          )}
          {detalheSelecionado && (
            <div style={{ fontSize: 11, color: ESPRESSO, marginTop: 2 }}>
              {detalheSelecionado(selecionado)}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => { onClear?.(); setBusca('') }}
          data-testid={`${testId}-clear`}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: colorDanger, padding: 4 }}
          aria-label="Trocar produto"
        >
          ✕
        </button>
      </div>
    )
  }

  return (
    <div style={{ position: 'relative' }}>
      {/* #oficina (pedido Jordana): seletor Contendo/Exato · lembrado por usuário */}
      {modoBusca && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: ESPRESSO_M, fontWeight: 600 }}>
            Busca<AjudaCampo chave="oficina.busca.modo" rota={rotaAjuda} />
          </span>
          <div role="group" aria-label="Tipo de busca" style={{ display: 'inline-flex', border: `1px solid ${colorBorder}`, borderRadius: 8, overflow: 'hidden' }}>
            {(['contendo', 'exato'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => escolherModo(m)}
                data-testid={`${testId}-modo-${m}`}
                aria-pressed={modo === m}
                style={{
                  border: 'none', cursor: 'pointer', padding: '6px 12px', minHeight: 36, fontSize: 12, fontWeight: 600,
                  background: modo === m ? colorAccent : '#fff', color: modo === m ? '#fff' : ESPRESSO,
                }}
              >
                {m === 'contendo' ? 'Contendo' : 'Exato'}
              </button>
            ))}
          </div>
          {/* #jordana · "?" do Tipo de item (SPED) que aparece em cada resultado (mesma regra do custo) */}
          {mostrarCusto && (
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: ESPRESSO_M, fontWeight: 600 }}>
              Tipo Sped<AjudaCampo chave="oficina.os.item_tipo_sped" rota={rotaAjuda} />
            </span>
          )}
        </div>
      )}
      <input
        ref={ref}
        type="text"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder={placeholder}
        data-testid={`${testId}-input`}
        style={{
          width: '100%',
          padding: '10px 12px',
          minHeight: 44,
          border: `1px solid ${colorBorder}`,
          borderRadius: 8,
          fontSize: 13,
          color: ESPRESSO,
          outline: 'none',
          ...inputStyle,
        }}
      />
      {busca.trim().length >= minChars && (
        <div
          style={{
            marginTop: 6,
            maxHeight: 220,
            overflowY: 'auto',
            border: `1px solid ${colorBorder}`,
            borderRadius: 8,
            background: '#fff',
            ...dropdownStyle,
          }}
        >
          {buscando ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: colorAccent }}>Buscando…</div>
          ) : candidatos.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: colorMuted, fontStyle: 'italic' }}>
              Nenhum produto encontrado.
            </div>
          ) : (
            candidatos.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => { onSelect(p); setBusca('') }}
                data-testid={`${testId}-opt-${p.id}`}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  padding: '8px 12px', border: 'none', background: 'none',
                  borderBottom: `1px solid ${colorBorder}55`, cursor: 'pointer', fontSize: 12,
                }}
              >
                <strong style={{ color: ESPRESSO }}>{p.nome}</strong>
                {p.codigo && (
                  <span style={{ marginLeft: 8, fontSize: 10, color: colorMuted, fontFamily: 'monospace' }}>{p.codigo}</span>
                )}
                {/* #ajuste-custo-edicao · custo interno ao lado, só quando o contexto permite (mostrarCusto) */}
                {mostrarCusto && (() => { const c = brlCusto(p.preco_custo_medio ?? p.preco_custo); return c ? <span style={{ marginLeft: 8, fontSize: 10, color: colorMuted }}>custo {c}</span> : null })()}
                {/* #jordana · tipo Sped na mesma linha do custo (mesma regra de visibilidade). "?" fica fora do botão. */}
                {mostrarCusto && rotuloSped(p.tipo_item_sped) && (
                  <span style={{ marginLeft: 8, fontSize: 10, color: colorMuted }} data-testid={`${testId}-sped-${p.id}`}>
                    Sped {rotuloSped(p.tipo_item_sped)}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
