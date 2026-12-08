'use client'

// FEAT-OS-ONDA1B-EDITOR-NO-OTC-v1
// Editor de itens polimorfico (produto OU servico) reutilizavel · light theme.
// Construido em cima dos autocompletes do #268 (produto) e #273 (servico) ·
// schema polimorfico do #275 (tipo_item, servico_id/codigo/descricao).
// Anti-reinvencao: 1 editor compartilhado pra OTC + outros formularios.
//
// Controlled component: pai mantem `itens` em state · onChange recebe array novo.

import { useEffect, useId, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import ProdutoAutocomplete, { type ProdutoSelecionado } from '@/components/comum/ProdutoAutocomplete'
import ServicoAutocomplete, { type ServicoSelecionado } from '@/components/comum/ServicoAutocomplete'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { TIPOS_ITEM_SPED } from '@/lib/produtos/fiscalMassa'

export type EditorItem = {
  id?: string
  ordem: number
  tipo_item: 'produto' | 'servico'
  produto_id?: string | null
  produto_codigo?: string | null
  produto_nome?: string | null
  produto_descricao?: string | null
  servico_id?: string | null
  servico_codigo?: string | null
  servico_descricao?: string | null
  unidade: string
  quantidade: number
  preco_unitario: number
  preco_custo?: number | null
  desconto_percentual?: number | null
  desconto_valor?: number | null
  /** item sem cadastro (descrição livre, sem produto_id/servico_id) */
  avulso?: boolean | null
  subtotal: number
}

interface Props {
  companyId: string
  itens: EditorItem[]
  onChange: (itens: EditorItem[]) => void
  /** mostra as colunas de desconto (%/R$) e aplica no subtotal. Default: false (ex.: OTC não usa). */
  comDesconto?: boolean
  /** habilita o botão "+ Avulso" (item com descrição livre, sem cadastro). Default: false. */
  comAvulso?: boolean
  /** rota da ajuda ("?") dos campos — passada pela tela que reusa o editor (RD-95). */
  rotaAjuda?: string
}

const C = {
  espresso: '#3D2314',
  espressoM: '#6B5D4F',
  cream: '#F0ECE3',
  border: '#E0D8CC',
  gold: '#C8941A',
  goldD: '#A57A15',
  goldBg: '#FDF7E8',
  purple: '#A855F7',
  purpleBg: '#F3E8FF',
  red: '#EF4444',
  amber: '#BA7517',
  amberBg: '#FAEEDA',
}

const inp: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  fontSize: 12,
  border: `1px solid ${C.border}`,
  borderRadius: 6,
  background: '#fff',
  color: C.espresso,
  outline: 'none',
}

function novoProduto(ordem: number): EditorItem {
  return { ordem, tipo_item: 'produto', unidade: 'un', quantidade: 1, preco_unitario: 0, subtotal: 0 }
}

function novoServico(ordem: number): EditorItem {
  return { ordem, tipo_item: 'servico', unidade: 'SV', quantidade: 1, preco_unitario: 0, subtotal: 0 }
}

function novoAvulso(ordem: number): EditorItem {
  return { ordem, tipo_item: 'produto', avulso: true, unidade: 'UN', quantidade: 1, preco_unitario: 0, desconto_percentual: 0, desconto_valor: 0, subtotal: 0, produto_nome: '' }
}

function recalc(it: EditorItem): EditorItem {
  // desconto ausente = 0 (itens de telas que não usam desconto, como OTC, ficam inalterados)
  const bruto = (Number(it.quantidade) || 0) * (Number(it.preco_unitario) || 0)
  const descPct = bruto * (Number(it.desconto_percentual) || 0) / 100
  const descVal = Number(it.desconto_valor) || 0
  const subtotal = Math.max(bruto - descPct - descVal, 0)
  return { ...it, subtotal }
}

// #OS-163 / #9667 (Canal PS): rótulo do Tipo de item SPED do produto, p/ a operadora reconhecer
// estoque "quente" (00 = mercadoria para revenda, pode faturar) x "frio" (99 = outras, não fatura).
// SPED vazio no cadastro = 00 (revenda), padrão do mesmo lib da importação de estoque.
function spedRotulo(codigo: string | null | undefined): string {
  const c = (codigo ?? '').trim() || '00'
  const op = TIPOS_ITEM_SPED.find((o) => o.codigo === c)
  return op ? `${op.codigo} - ${op.rotulo}` : `${c} - (código SPED não catalogado)`
}

export default function OrcamentoItensEditor({ companyId, itens, onChange, comDesconto = false, comAvulso = false, rotaAjuda }: Props) {
  const tid = useId()

  // Bloco D · AVISO (não bloqueio, decisão do CEO): mostra quantas unidades do produto estão
  // comprometidas em OS pronta/entregue não faturada. Fonte única fn_estoque_reservas (esparso:
  // só produtos com reserva). O operador decide — bloquear com o vínculo ainda incompleto (1 de 414)
  // travaria o produto errado. Bloqueio entra quando o vínculo significar algo.
  const [reservas, setReservas] = useState<Record<string, number>>({})
  useEffect(() => {
    let vivo = true
    if (!companyId) { setReservas({}); return }
    void (async () => {
      const { data, error } = await supabase.rpc('fn_estoque_reservas', { p_company_ids: [companyId] })
      if (!vivo || error) return
      const m: Record<string, number> = {}
      for (const r of ((data ?? []) as { produto_id: string; reservado: number }[])) m[r.produto_id] = Number(r.reservado ?? 0)
      setReservas(m)
    })()
    return () => { vivo = false }
  }, [companyId])

  // #OS-163 / #9667 · Tipo de item SPED por produto da OS (leitura só, erp_produtos.tipo_item_sped).
  // Mostrado abaixo do nome de cada item (letra menor), em TODAS as empresas — independe do modo de
  // baixa de estoque. Busca os tipos dos produtos presentes na OS quando a lista de produto_ids muda.
  const [tipoSped, setTipoSped] = useState<Record<string, string>>({})
  const produtoIdsKey = itens
    .filter((it) => it.tipo_item === 'produto' && it.produto_id)
    .map((it) => it.produto_id as string)
    .sort()
    .join(',')
  useEffect(() => {
    let vivo = true
    const ids = produtoIdsKey ? produtoIdsKey.split(',') : []
    if (!companyId || ids.length === 0) { setTipoSped({}); return }
    void (async () => {
      const { data, error } = await supabase
        .from('erp_produtos')
        .select('id, tipo_item_sped')
        .eq('company_id', companyId)
        .in('id', ids)
      if (!vivo || error) return
      const m: Record<string, string> = {}
      for (const p of ((data ?? []) as { id: string; tipo_item_sped: string | null }[])) {
        m[p.id] = (p.tipo_item_sped ?? '').trim() || '00'
      }
      setTipoSped(m)
    })()
    return () => { vivo = false }
  }, [companyId, produtoIdsKey])

  function atualizar(idx: number, patch: Partial<EditorItem>) {
    const arr = [...itens]
    arr[idx] = recalc({ ...arr[idx], ...patch })
    onChange(arr)
  }

  function selecionarProduto(idx: number, p: ProdutoSelecionado) {
    atualizar(idx, {
      tipo_item: 'produto',
      avulso: false,
      produto_id: p.id,
      produto_codigo: p.codigo,
      produto_nome: p.nome,
      unidade: p.unidade || 'un',
      preco_unitario: 0, // produto nao traz preco_venda no autocomplete · usuario digita
      preco_custo: p.preco_custo_medio ?? p.preco_custo ?? null,
    })
  }

  function limparProduto(idx: number) {
    atualizar(idx, {
      produto_id: null, produto_codigo: null, produto_nome: null,
    })
  }

  function selecionarServico(idx: number, s: ServicoSelecionado) {
    atualizar(idx, {
      tipo_item: 'servico',
      avulso: false,
      servico_id: s.id,
      servico_codigo: s.codigo,
      servico_descricao: s.descricao_resumida,
      unidade: 'SV',
      preco_unitario: Number(s.valor_unitario ?? 0),
    })
  }

  function limparServico(idx: number) {
    atualizar(idx, {
      servico_id: null, servico_codigo: null, servico_descricao: null,
    })
  }

  function addProduto() {
    onChange([...itens, novoProduto(itens.length + 1)])
  }

  function addServico() {
    onChange([...itens, novoServico(itens.length + 1)])
  }

  function addAvulso() {
    onChange([...itens, novoAvulso(itens.length + 1)])
  }

  function remover(idx: number) {
    onChange(itens.filter((_, i) => i !== idx).map((it, i) => ({ ...it, ordem: i + 1 })))
  }

  const subtotalProdutos = itens.filter((i) => i.tipo_item === 'produto').reduce((s, i) => s + (i.subtotal || 0), 0)
  const subtotalServicos = itens.filter((i) => i.tipo_item === 'servico').reduce((s, i) => s + (i.subtotal || 0), 0)
  const total = subtotalProdutos + subtotalServicos
  const fmtBRL = (v: number) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid={`${tid}-editor`}>
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          onClick={addProduto}
          data-testid="orc-add-produto"
          style={{
            padding: '6px 12px', fontSize: 11, fontWeight: 600,
            border: `1px solid ${C.gold}`, borderRadius: 6,
            background: C.goldBg, color: C.goldD, cursor: 'pointer',
          }}
        >
          + Produto
        </button>
        <button
          type="button"
          onClick={addServico}
          data-testid="orc-add-servico"
          style={{
            padding: '6px 12px', fontSize: 11, fontWeight: 600,
            border: `1px solid ${C.purple}`, borderRadius: 6,
            background: C.purpleBg, color: C.purple, cursor: 'pointer',
          }}
        >
          + Serviço
        </button>
        {comAvulso && (
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button
              type="button"
              onClick={addAvulso}
              data-testid="orc-add-avulso"
              style={{
                padding: '6px 12px', fontSize: 11, fontWeight: 600,
                border: `1px solid ${C.amber}`, borderRadius: 6,
                background: C.amberBg, color: C.amber, cursor: 'pointer',
              }}
            >
              + Avulso
            </button>
            {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_tipo" rota={rotaAjuda} />}
          </span>
        )}
      </div>

      {itens.length === 0 ? (
        <p style={{ fontSize: 11, color: C.espressoM, fontStyle: 'italic', margin: '4px 0' }}>
          Nenhum item · adicione um produto ou serviço.
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {itens.map((it, i) => (
            <div
              key={i}
              data-testid={`orc-item-row-${i}`}
              style={{
                background: '#fff',
                border: `1px solid ${C.border}`,
                borderRadius: 8,
                padding: 8,
                display: 'flex', flexDirection: 'column', gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{
                  fontSize: 9, fontWeight: 700,
                  color: it.avulso ? C.amber : it.tipo_item === 'servico' ? C.purple : C.goldD,
                  padding: '2px 6px', borderRadius: 4,
                  background: it.avulso ? C.amberBg : it.tipo_item === 'servico' ? C.purpleBg : C.goldBg,
                }}>
                  {it.avulso ? 'AVU' : it.tipo_item === 'servico' ? 'SRV' : 'PRD'} #{it.ordem}
                </span>
                <div style={{ flex: 1 }} />
                <button
                  type="button"
                  onClick={() => remover(i)}
                  data-testid={`orc-item-remover-${i}`}
                  style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', padding: 2 }}
                  aria-label="Remover"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {it.avulso ? (
                <label style={{ display: 'block' }}>
                  <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                    Descrição (item avulso)
                    {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_busca" rota={rotaAjuda} />}
                  </span>
                  <input
                    value={it.produto_nome ?? ''}
                    onChange={(e) => atualizar(i, { produto_nome: e.target.value })}
                    placeholder="Ex.: Taxa de deslocamento, item sem cadastro…"
                    style={inp}
                    data-testid={`orc-avulso-desc-${i}`}
                  />
                </label>
              ) : it.tipo_item === 'produto' ? (
                <ProdutoAutocomplete
                  companyId={companyId}
                  selecionado={it.produto_id ? {
                    id: it.produto_id,
                    codigo: it.produto_codigo ?? null,
                    nome: it.produto_nome ?? '',
                    unidade: it.unidade,
                    preco_custo: it.preco_custo ?? null,
                  } : null}
                  onSelect={(p) => selecionarProduto(i, p)}
                  onClear={() => limparProduto(i)}
                  testId={`orc-produto-${i}`}
                  contexto="venda"
                />
              ) : null}
              {/* #OS-163 / #9667 · Tipo de item SPED abaixo do nome (letra menor) — quente (00) x frio (99). Leitura só. */}
              {it.tipo_item === 'produto' && it.produto_id && (
                <div
                  data-testid={`orc-produto-sped-${i}`}
                  style={{ fontSize: 10.5, color: C.espressoM, marginTop: -2 }}
                  title="Tipo de item (SPED) cadastrado no produto. Define o controle de estoque: 00 = com nota (revenda, pode faturar); 99 = sem nota (outras, não sai em NF de venda)."
                >
                  Tipo (SPED): {spedRotulo(tipoSped[it.produto_id])}
                </div>
              )}
              {/* Bloco D · aviso de reserva (não bloqueia a venda — só informa; RD-58: só aparece se houver) */}
              {it.tipo_item === 'produto' && it.produto_id && (reservas[it.produto_id] ?? 0) > 0 && (
                <div
                  data-testid={`orc-reserva-aviso-${i}`}
                  style={{
                    fontSize: 10.5, color: C.amber, background: C.amberBg,
                    border: `1px solid ${C.amber}44`, borderRadius: 6, padding: '5px 8px',
                  }}
                >
                  ⚠️ {Number(reservas[it.produto_id]).toLocaleString('pt-BR')} unidade(s) deste produto comprometida(s) em OS pronta/entregue não faturada — confira o disponível antes de vender.
                </div>
              )}
              {!it.avulso && it.tipo_item === 'servico' && (
                <ServicoAutocomplete
                  companyId={companyId}
                  selecionado={it.servico_id ? {
                    id: it.servico_id,
                    codigo: it.servico_codigo ?? null,
                    descricao_resumida: it.servico_descricao || '',
                    valor_unitario: it.preco_unitario,
                  } : null}
                  onSelect={(s) => selecionarServico(i, s)}
                  onClear={() => limparServico(i)}
                  testId={`orc-servico-${i}`}
                />
              )}

              <div style={{
                display: 'grid',
                gridTemplateColumns: comDesconto ? '1fr 1fr 1.2fr 1fr 1.1fr 1.2fr' : '1fr 1fr 1.2fr 1.2fr',
                gap: 6,
              }}>
                <label>
                  <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                    Qtd
                    {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_qtd" rota={rotaAjuda} />}
                  </span>
                  <CampoDecimal
                    step="0.001"
                    value={it.quantidade}
                    onChange={(n) => atualizar(i, { quantidade: n ?? 0 })}
                    style={{ ...inp, textAlign: 'right' }}
                    testId={`orc-qtd-${i}`}
                  />
                </label>
                <label>
                  <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                    Un
                    {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_unidade" rota={rotaAjuda} />}
                  </span>
                  <input
                    value={it.unidade}
                    onChange={(e) => atualizar(i, { unidade: e.target.value })}
                    style={{ ...inp, textAlign: 'center' }}
                  />
                </label>
                <label>
                  <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                    Preço un. (R$)
                    {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_preco" rota={rotaAjuda} />}
                  </span>
                  <CampoDecimal
                    step="0.01"
                    value={it.preco_unitario}
                    onChange={(n) => atualizar(i, { preco_unitario: n ?? 0 })}
                    style={{ ...inp, textAlign: 'right' }}
                    testId={`orc-preco-${i}`}
                  />
                </label>
                {comDesconto && (
                  <>
                    <label>
                      <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                        Desc. %
                        {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_desconto" rota={rotaAjuda} />}
                      </span>
                      <CampoDecimal
                        step="0.01"
                        value={it.desconto_percentual ?? 0}
                        onChange={(n) => atualizar(i, { desconto_percentual: n ?? 0 })}
                        style={{ ...inp, textAlign: 'right' }}
                        testId={`orc-desc-pct-${i}`}
                      />
                    </label>
                    <label>
                      <span style={{ display: 'block', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>Desc. R$</span>
                      <CampoDecimal
                        step="0.01"
                        value={it.desconto_valor ?? 0}
                        onChange={(n) => atualizar(i, { desconto_valor: n ?? 0 })}
                        style={{ ...inp, textAlign: 'right' }}
                        testId={`orc-desc-val-${i}`}
                      />
                    </label>
                  </>
                )}
                <label>
                  <span style={{ display: 'flex', alignItems: 'center', fontSize: 10, color: C.espressoM, marginBottom: 2 }}>
                    Subtotal
                    {rotaAjuda && <AjudaCampo chave="pedidos.editar_item_subtotal" rota={rotaAjuda} />}
                  </span>
                  <div style={{
                    padding: '8px 10px', fontSize: 12, fontWeight: 600,
                    border: `1px solid ${C.border}`, borderRadius: 6,
                    background: C.cream, color: C.espresso, textAlign: 'right',
                  }}>
                    {fmtBRL(it.subtotal)}
                  </div>
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {itens.length > 0 && (
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '8px 10px', background: C.cream, borderRadius: 6,
          fontSize: 11, color: C.espressoM,
        }}>
          <div style={{ display: 'flex', gap: 14 }}>
            <span>Produtos: <strong style={{ color: C.goldD }}>{fmtBRL(subtotalProdutos)}</strong></span>
            <span>Serviços: <strong style={{ color: C.purple }}>{fmtBRL(subtotalServicos)}</strong></span>
          </div>
          <strong style={{ fontSize: 14, color: C.gold }}>{fmtBRL(total)}</strong>
        </div>
      )}
    </div>
  )
}
