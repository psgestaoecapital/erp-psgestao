'use client'

// P&M · Kit da marca do cliente (PRIORIDADE 01/07 · fatia 2 — UI). Aba "Marca" no cadastro do cliente da P&M
// (tela de Produção). Fonte única de identidade da marca usada por criação, legenda e revisão das peças:
// tom de voz, cores, fontes, termos proibidos/obrigatórios e exemplos aprovados (links).
// Dados pela fundação (migration 20261201160145): fn_agency_marca_ler / fn_agency_marca_salvar (SECURITY DEFINER,
// RLS por company_id). Logos entram como lista {nome, url} (referência ao arquivo na nuvem do cliente); o upload
// do arquivo em si fica para uma fatia seguinte. RD-95 ("?" por campo) / RD-106 (tokens).

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ESP = 'var(--ps-estrutura)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)'
const MUT = 'var(--ps-texto-suave)', VERDE = 'var(--ps-verde)', VERM = 'var(--ps-vermelho)'

type Cor = { nome: string; hex: string }
type Fonte = { nome: string; uso: string }
type Logo = { nome: string; url: string }
type Exemplo = { titulo: string; url: string }

const ROTA = '/dashboard/producao'

export function MarcaDoCliente({ clienteId }: { clienteId: string }) {
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  const [tomDeVoz, setTomDeVoz] = useState('')
  const [cores, setCores] = useState<Cor[]>([])
  const [fontes, setFontes] = useState<Fonte[]>([])
  const [logos, setLogos] = useState<Logo[]>([])
  const [proibidos, setProibidos] = useState('')   // um termo por linha
  const [obrigatorios, setObrigatorios] = useState('')
  const [exemplos, setExemplos] = useState<Exemplo[]>([])
  const [observacoes, setObservacoes] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_marca_ler', { p_cliente_id: clienteId })
    if (error || !data || (data as { ok?: boolean }).ok === false) {
      setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error) : ((data as { erro?: string })?.erro || 'Não foi possível carregar o kit da marca.') })
      setCarregando(false); return
    }
    const d = data as Record<string, unknown>
    setTomDeVoz((d.tom_de_voz as string) || '')
    setCores(Array.isArray(d.cores) ? (d.cores as Cor[]) : [])
    setFontes(Array.isArray(d.fontes) ? (d.fontes as Fonte[]) : [])
    setLogos(Array.isArray(d.logos) ? (d.logos as Logo[]) : [])
    setProibidos(Array.isArray(d.termos_proibidos) ? (d.termos_proibidos as string[]).join('\n') : '')
    setObrigatorios(Array.isArray(d.termos_obrigatorios) ? (d.termos_obrigatorios as string[]).join('\n') : '')
    setExemplos(Array.isArray(d.exemplos_aprovados) ? (d.exemplos_aprovados as Exemplo[]) : [])
    setObservacoes((d.observacoes as string) || '')
    setCarregando(false)
  }, [clienteId])

  useEffect(() => { void carregar() }, [carregar])

  const linhasParaLista = (s: string) => s.split('\n').map((t) => t.trim()).filter(Boolean)

  async function salvar() {
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_marca_salvar', {
      p_cliente_id: clienteId,
      p_tom_de_voz: tomDeVoz,
      p_cores: cores.filter((c) => (c.nome || c.hex)),
      p_fontes: fontes.filter((f) => (f.nome || f.uso)),
      p_logos: logos.filter((l) => (l.nome || l.url)),
      p_termos_proibidos: linhasParaLista(proibidos),
      p_termos_obrigatorios: linhasParaLista(obrigatorios),
      p_exemplos_aprovados: exemplos.filter((e) => (e.titulo || e.url)),
      p_observacoes: observacoes,
    })
    if (error || !data || (data as { ok?: boolean }).ok === false) {
      setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error) : ((data as { erro?: string })?.erro || 'Não foi possível salvar.') })
    } else {
      setMsg({ tipo: 'ok', texto: 'Kit da marca salvo.' })
    }
    setSalvando(false)
  }

  if (carregando) return <div style={{ padding: 14, color: MUT, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando o kit da marca…</div>

  return (
    <div style={{ display: 'grid', gap: 16, marginTop: 6 }}>
      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: MUT, margin: 0 }}>
        O kit da marca é a fonte única de identidade deste cliente — ele orienta a criação, as legendas e a revisão das peças antes de ir ao cliente.
      </p>

      {/* Tom de voz */}
      <label style={bloco}>
        <span style={lbl}>Tom de voz<AjudaCampo chave="pm.marca.tom_de_voz" rota={ROTA} /></span>
        <textarea value={tomDeVoz} onChange={(e) => setTomDeVoz(e.target.value)} rows={3} style={area}
          placeholder="Como a marca fala (ex.: acolhedor, próximo, frases curtas)." />
      </label>

      {/* Cores */}
      <div style={bloco} data-ajuda="pm.marca.cores">
        <span style={lbl}>Cores da marca<AjudaCampo chave="pm.marca.cores" rota={ROTA} /></span>
        <div style={{ display: 'grid', gap: 8 }}>
          {cores.map((c, i) => (
            <div key={i} style={linha}>
              <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(c.hex) ? c.hex : '#000000'} aria-label="Cor"
                onChange={(e) => setCores(cores.map((x, j) => j === i ? { ...x, hex: e.target.value } : x))}
                style={{ width: 40, height: 34, border: `1px solid ${LINE}`, borderRadius: 8, padding: 2, background: 'transparent' }} />
              <input value={c.nome} onChange={(e) => setCores(cores.map((x, j) => j === i ? { ...x, nome: e.target.value } : x))}
                placeholder="Nome (ex.: Verde serra)" style={inp} />
              <input value={c.hex} onChange={(e) => setCores(cores.map((x, j) => j === i ? { ...x, hex: e.target.value } : x))}
                placeholder="#1B7A4B" style={{ ...inp, maxWidth: 120 }} />
              <button type="button" onClick={() => setCores(cores.filter((_, j) => j !== i))} style={btnRemover} aria-label="Remover cor">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setCores([...cores, { nome: '', hex: '#000000' }])} style={btnAdd}>+ Adicionar cor</button>
        </div>
      </div>

      {/* Fontes */}
      <div style={bloco} data-ajuda="pm.marca.fontes">
        <span style={lbl}>Fontes<AjudaCampo chave="pm.marca.fontes" rota={ROTA} /></span>
        <div style={{ display: 'grid', gap: 8 }}>
          {fontes.map((f, i) => (
            <div key={i} style={linha}>
              <input value={f.nome} onChange={(e) => setFontes(fontes.map((x, j) => j === i ? { ...x, nome: e.target.value } : x))}
                placeholder="Fonte (ex.: Poppins)" style={inp} />
              <input value={f.uso} onChange={(e) => setFontes(fontes.map((x, j) => j === i ? { ...x, uso: e.target.value } : x))}
                placeholder="Uso (ex.: títulos)" style={inp} />
              <button type="button" onClick={() => setFontes(fontes.filter((_, j) => j !== i))} style={btnRemover} aria-label="Remover fonte">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setFontes([...fontes, { nome: '', uso: '' }])} style={btnAdd}>+ Adicionar fonte</button>
        </div>
      </div>

      {/* Logos (req 4b6149b2): lista de {nome, url} — o arquivo vive na nuvem do cliente, aqui fica a referência */}
      <div style={bloco} data-ajuda="pm.marca.logos">
        <span style={lbl}>Logos<AjudaCampo chave="pm.marca.logos" rota={ROTA} /></span>
        <div style={{ display: 'grid', gap: 8 }}>
          {logos.map((l, i) => (
            <div key={i} style={linha}>
              <input value={l.nome} onChange={(e) => setLogos(logos.map((x, j) => j === i ? { ...x, nome: e.target.value } : x))}
                placeholder="Nome (ex.: Logo principal)" style={inp} />
              <input value={l.url} onChange={(e) => setLogos(logos.map((x, j) => j === i ? { ...x, url: e.target.value } : x))}
                placeholder="https://…" style={inp} />
              <button type="button" onClick={() => setLogos(logos.filter((_, j) => j !== i))} style={btnRemover} aria-label="Remover logo">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setLogos([...logos, { nome: '', url: '' }])} style={btnAdd}>+ Adicionar logo</button>
        </div>
      </div>

      {/* Termos */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        <label style={bloco}>
          <span style={lbl}>Termos proibidos<AjudaCampo chave="pm.marca.termos_proibidos" rota={ROTA} /></span>
          <textarea value={proibidos} onChange={(e) => setProibidos(e.target.value)} rows={4} style={area} placeholder="Um termo por linha" />
        </label>
        <label style={bloco}>
          <span style={lbl}>Termos obrigatórios<AjudaCampo chave="pm.marca.termos_obrigatorios" rota={ROTA} /></span>
          <textarea value={obrigatorios} onChange={(e) => setObrigatorios(e.target.value)} rows={4} style={area} placeholder="Um termo por linha" />
        </label>
      </div>

      {/* Exemplos aprovados */}
      <div style={bloco} data-ajuda="pm.marca.exemplos">
        <span style={lbl}>Exemplos aprovados (links)<AjudaCampo chave="pm.marca.exemplos" rota={ROTA} /></span>
        <div style={{ display: 'grid', gap: 8 }}>
          {exemplos.map((e, i) => (
            <div key={i} style={linha}>
              <input value={e.titulo} onChange={(ev) => setExemplos(exemplos.map((x, j) => j === i ? { ...x, titulo: ev.target.value } : x))}
                placeholder="Título (ex.: Post de inverno)" style={inp} />
              <input value={e.url} onChange={(ev) => setExemplos(exemplos.map((x, j) => j === i ? { ...x, url: ev.target.value } : x))}
                placeholder="https://…" style={inp} />
              <button type="button" onClick={() => setExemplos(exemplos.filter((_, j) => j !== i))} style={btnRemover} aria-label="Remover exemplo">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setExemplos([...exemplos, { titulo: '', url: '' }])} style={btnAdd}>+ Adicionar exemplo</button>
        </div>
      </div>

      {/* Observações */}
      <label style={bloco}>
        <span style={lbl}>Observações da marca<AjudaCampo chave="pm.marca.observacoes" rota={ROTA} /></span>
        <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={2} style={area} />
      </label>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={salvar} disabled={salvando} style={{ ...btnAdd, background: GOLD, color: 'var(--ps-estrutura)', borderColor: GOLD, fontWeight: 700, opacity: salvando ? 0.6 : 1 }}>
          <AjudaCampo chave="pm.marca.salvar" rota={ROTA} />{salvando ? 'Salvando…' : 'Salvar kit da marca'}
        </button>
        {msg && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: msg.tipo === 'ok' ? VERDE : VERM }}>{msg.texto}</span>}
      </div>
    </div>
  )
}

const bloco: React.CSSProperties = { display: 'grid', gap: 6 }
const lbl: React.CSSProperties = { fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, color: ESP, display: 'inline-flex', alignItems: 'center', gap: 4 }
const inp: React.CSSProperties = { flex: 1, minWidth: 0, fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 10px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP }
const area: React.CSSProperties = { ...inp, resize: 'vertical', fontFamily: 'inherit' }
const linha: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center' }
const btnAdd: React.CSSProperties = { alignSelf: 'start', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, padding: '7px 12px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP }
const btnRemover: React.CSSProperties = { width: 30, height: 30, flex: '0 0 auto', borderRadius: 8, cursor: 'pointer', border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: MUT, fontSize: 'var(--ps-fs-lg, 20px)', lineHeight: 1 }
