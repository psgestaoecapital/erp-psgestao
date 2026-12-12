'use client'

// P&M · Campos adicionais do cliente (tela 17 · req 01cb4f46 · fatia ficha).
// "ref. mercado: Campos adicionais, datas personalizadas e grupos/segmentação no cadastro de pessoa."
// A aba "Campos do cliente" das Configurações DEFINE os campos (fn_agency_cliente_campo_def_*).
// Aqui, na ficha do cliente (tela de Produção), o usuário PREENCHE o valor de cada campo definido,
// no tipo certo (texto, número, data, booleano, lista). Dados pela fundação já na main:
// fn_agency_cliente_campos (lê def + valor) e fn_agency_cliente_campo_valor_salvar (grava por campo,
// valor vazio limpa). Ambas SECURITY DEFINER, guardadas por company_id. RD-95 ("?") / RD-106 (tokens).

import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)', MUT = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)', VERM = 'var(--ps-vermelho)', ESP = 'var(--ps-texto)'
const ROTA = '/dashboard/producao'

type Campo = {
  campo_id: string; chave: string; rotulo: string; tipo: string
  opcoes: string[]; obrigatorio: boolean; ordem: number
  valor_texto: string | null; valor_num: number | null
  valor_data: string | null; valor_bool: boolean | null
}

// valor atual do campo como string (o backend recebe texto e converte pelo tipo)
function valorAtual(c: Campo): string {
  if (c.tipo === 'numero') return c.valor_num == null ? '' : String(c.valor_num)
  if (c.tipo === 'data') return c.valor_data ?? ''
  if (c.tipo === 'booleano') return c.valor_bool ? 'true' : (c.valor_bool === false ? 'false' : '')
  return c.valor_texto ?? ''
}

const inp: CSSProperties = {
  width: '100%', padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8,
  background: 'var(--ps-superficie)', color: ESP, fontSize: 'var(--ps-fs-sm, 14px)', fontFamily: 'inherit',
}
const lblSpan: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, marginBottom: 4 }

export function CamposDoCliente({ clienteId }: { clienteId: string }) {
  const [carregando, setCarregando] = useState(true)
  const [campos, setCampos] = useState<Campo[]>([])
  const [valores, setValores] = useState<Record<string, string>>({})
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  const carregar = useCallback(async () => {
    setCarregando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_cliente_campos', { p_cliente_id: clienteId })
    if (error || !data || (data as { ok?: boolean }).ok === false) {
      setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error) : ((data as { erro?: string })?.erro || 'Não foi possível carregar os campos do cliente.') })
      setCarregando(false); return
    }
    const itens = Array.isArray((data as { itens?: Campo[] }).itens) ? (data as { itens: Campo[] }).itens : []
    setCampos(itens)
    const v: Record<string, string> = {}
    for (const c of itens) v[c.campo_id] = valorAtual(c)
    setValores(v)
    setCarregando(false)
  }, [clienteId])

  useEffect(() => { void carregar() }, [carregar])

  async function salvar(campoId: string, valor: string) {
    setSalvandoId(campoId); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_cliente_campo_valor_salvar', {
      p_cliente_id: clienteId, p_campo_id: campoId, p_valor: valor,
    })
    setSalvandoId(null)
    if (error || !data || (data as { ok?: boolean }).ok === false) {
      setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error) : ((data as { erro?: string })?.erro || 'Não foi possível salvar o campo. Confira o valor e tente de novo.') })
      return
    }
    setMsg({ tipo: 'ok', texto: 'Campo salvo.' })
  }

  if (carregando) return <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, padding: '8px 0' }}>Carregando campos…</div>

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {campos.length === 0 ? (
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT }}>
          Nenhum campo adicional definido ainda. Crie os campos em <b>Configurações › Campos do cliente</b> e eles
          aparecem aqui para preencher na ficha de cada cliente.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          {campos.map((c) => (
            <label key={c.campo_id} style={{ display: 'block', minWidth: 0 }}>
              <span style={lblSpan}>
                {c.rotulo}{c.obrigatorio ? ' *' : ''}
                <AjudaCampo chave="pm.cliente.campo_adicional" rota={ROTA} />
              </span>
              {c.tipo === 'lista' ? (
                <select value={valores[c.campo_id] ?? ''} onChange={(e) => { setValores({ ...valores, [c.campo_id]: e.target.value }); void salvar(c.campo_id, e.target.value) }} style={inp}>
                  <option value="">— selecione —</option>
                  {c.opcoes.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : c.tipo === 'booleano' ? (
                <select value={valores[c.campo_id] ?? ''} onChange={(e) => { setValores({ ...valores, [c.campo_id]: e.target.value }); void salvar(c.campo_id, e.target.value) }} style={inp}>
                  <option value="">— não informado —</option>
                  <option value="true">Sim</option>
                  <option value="false">Não</option>
                </select>
              ) : (
                <input
                  type={c.tipo === 'data' ? 'date' : c.tipo === 'numero' ? 'number' : 'text'}
                  value={valores[c.campo_id] ?? ''}
                  onChange={(e) => setValores({ ...valores, [c.campo_id]: e.target.value })}
                  onBlur={(e) => { if ((e.target.value ?? '') !== valorAtual(c)) void salvar(c.campo_id, e.target.value) }}
                  style={inp}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {salvandoId && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT }}>Salvando…</div>}
      {msg && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: msg.tipo === 'ok' ? VERDE : VERM }}>{msg.texto}</div>}
      {campos.length > 0 && (
        <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, borderTop: `1px solid ${LINE}`, paddingTop: 6 }}>
          Cada campo é salvo sozinho ao sair dele. Deixe em branco para limpar.
        </div>
      )}
    </div>
  )
}
