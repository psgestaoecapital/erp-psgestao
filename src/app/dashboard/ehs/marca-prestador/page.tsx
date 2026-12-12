'use client'

// PS EHS · Marca do prestador — req 6d721ebe (M18 · modelos próprios) + req 6962197d (M21 · marca do prestador).
// O prestador de EHS define a SUA marca uma vez (nome, logo, cor, responsável técnico e rodapé); a prévia
// mostra como fica no cabeçalho do documento. Fonte única dos modelos próprios (M18) e do portal (M21).
// Kit RD-106 (PaginaPremium/EstadosTela) + tokens --ps-*; "?" RD-95 em todo campo. A cor da marca é DADO do
// cliente (aplicada na prévia/documento), não token de tema. Code: desenvolvedor_5_g

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { ShieldCheck, Save } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { Esqueleto, ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'

type Marca = {
  nome_exibicao: string | null
  logo_url: string | null
  cor_primaria: string | null
  responsavel_tecnico: string | null
  rt_registro: string | null
  rodape_documento: string | null
  atualizado_em: string | null
}

const VAZIA: Marca = {
  nome_exibicao: '', logo_url: '', cor_primaria: '', responsavel_tecnico: '',
  rt_registro: '', rodape_documento: '', atualizado_em: null,
}

const HEX_OK = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

const campoStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--ps-borda, #E5DFD6)',
  background: 'var(--ps-superficie, #fff)',
  color: 'var(--ps-texto, #2B2015)',
  fontFamily: 'var(--ps-font-body, system-ui), sans-serif',
  fontSize: 14,
}
const labelLinha: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6,
  fontWeight: 600, color: 'var(--ps-texto, #2B2015)', fontSize: 14,
}

export default function MarcaPrestadorPage() {
  const { sel, selInfo, loading: loadingSel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' ? sel : null

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [marca, setMarca] = useState<Marca>(VAZIA)
  const [salvando, setSalvando] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_prestador_marca_obter', { p_company_id: companyId })
    if (error || !data?.ok) {
      setErro(error?.message || data?.erro || 'Não foi possível carregar a marca agora.')
    } else {
      const m = (data.marca ?? {}) as Partial<Marca>
      setMarca({
        nome_exibicao: m.nome_exibicao ?? '',
        logo_url: m.logo_url ?? '',
        cor_primaria: m.cor_primaria ?? '',
        responsavel_tecnico: m.responsavel_tecnico ?? '',
        rt_registro: m.rt_registro ?? '',
        rodape_documento: m.rodape_documento ?? '',
        atualizado_em: m.atualizado_em ?? null,
      })
    }
    setLoading(false)
  }, [companyId])

  useEffect(() => { void carregar() }, [carregar])

  const set = (campo: keyof Marca, valor: string) => {
    setMarca((m) => ({ ...m, [campo]: valor }))
    setAviso(null)
  }

  const salvar = async () => {
    if (!companyId) return
    const cor = (marca.cor_primaria ?? '').trim()
    if (cor && !HEX_OK.test(cor)) {
      setAviso({ tipo: 'erro', texto: 'A cor da marca precisa estar no formato hexadecimal, ex.: #1F6B3B.' })
      return
    }
    setSalvando(true); setAviso(null)
    const { data, error } = await supabase.rpc('fn_ehs_prestador_marca_salvar', {
      p_company_id: companyId,
      p_payload: {
        nome_exibicao: marca.nome_exibicao,
        logo_url: marca.logo_url,
        cor_primaria: cor,
        responsavel_tecnico: marca.responsavel_tecnico,
        rt_registro: marca.rt_registro,
        rodape_documento: marca.rodape_documento,
      },
    })
    setSalvando(false)
    if (error || !data?.ok) {
      // Regra do CEO 01/12: o aviso diz POR QUE não salvou.
      setAviso({ tipo: 'erro', texto: data?.erro || error?.message || 'Não foi possível salvar a marca agora.' })
      return
    }
    setAviso({ tipo: 'ok', texto: 'Marca salva. Agora ela aparece nos seus documentos e no portal do cliente.' })
    const m = (data.marca ?? {}) as Partial<Marca>
    setMarca((prev) => ({ ...prev, atualizado_em: m.atualizado_em ?? prev.atualizado_em }))
  }

  if (loadingSel || loading) {
    return <PaginaPremium titulo="Marca do prestador" ajudaChave="ehs.marca.painel" estreito><Esqueleto linhas={6} /></PaginaPremium>
  }
  if (!companyId) {
    return (
      <PaginaPremium titulo="Marca do prestador" ajudaChave="ehs.marca.painel" estreito>
        <EstadoVazio titulo="Escolha uma empresa"
          descricao="A marca é definida por empresa. Selecione a empresa no topo para configurar a marca do prestador." />
      </PaginaPremium>
    )
  }
  if (erro) {
    return <PaginaPremium titulo="Marca do prestador" ajudaChave="ehs.marca.painel" estreito><ErroAmigavel descricao={erro} aoTentar={() => void carregar()} /></PaginaPremium>
  }

  const corPreview = (marca.cor_primaria ?? '').trim()
  const corValida = corPreview && HEX_OK.test(corPreview) ? corPreview : 'var(--ps-estrutura, #1F6B3B)'

  return (
    <PaginaPremium
      titulo="Marca do prestador"
      subtitulo="A sua identidade nos documentos que você emite e no portal do cliente."
      ajudaChave="ehs.marca.painel"
      estreito
      acaoPrincipal={
        <button
          type="button"
          onClick={() => void salvar()}
          disabled={salvando}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 8,
            padding: '10px 16px', borderRadius: 10, border: 'none',
            background: 'var(--ps-estrutura, #1F6B3B)', color: 'var(--ps-sobre-estrutura, #fff)',
            fontWeight: 700, fontSize: 14, cursor: salvando ? 'wait' : 'pointer', opacity: salvando ? 0.7 : 1,
          }}
        >
          <Save size={16} aria-hidden /> {salvando ? 'Salvando…' : 'Salvar marca'}
        </button>
      }
    >
      {aviso && (
        <div role="status" style={{
          marginBottom: 16, padding: '10px 14px', borderRadius: 10, fontSize: 14,
          background: aviso.tipo === 'ok' ? 'var(--ps-verde-suave, #E8F3EC)' : 'var(--ps-vermelho-suave, #FBEAEA)',
          color: aviso.tipo === 'ok' ? 'var(--ps-verde, #1F6B3B)' : 'var(--ps-vermelho, #B42318)',
          border: `1px solid ${aviso.tipo === 'ok' ? 'var(--ps-verde, #1F6B3B)' : 'var(--ps-vermelho, #B42318)'}`,
        }}>
          {aviso.texto}
        </div>
      )}

      {/* Prévia do cabeçalho do documento com a marca aplicada */}
      <section aria-label="Prévia do documento" style={{
        marginBottom: 20, borderRadius: 14, overflow: 'hidden',
        border: '1px solid var(--ps-borda, #E5DFD6)', background: 'var(--ps-superficie, #fff)',
      }}>
        <div style={{ height: 6, background: corValida }} aria-hidden />
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 18px' }}>
          {marca.logo_url
            ? (/* eslint-disable-next-line @next/next/no-img-element */
               <img src={marca.logo_url} alt="Logo da marca" style={{ height: 44, width: 'auto', objectFit: 'contain' }} />)
            : (<span style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                height: 44, width: 44, borderRadius: 10, background: corValida, color: '#fff',
              }} aria-hidden><ShieldCheck size={24} /></span>)}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--ps-texto, #2B2015)' }}>
              {marca.nome_exibicao || 'Nome do prestador'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ps-texto-suave, #6B5D50)' }}>
              {marca.responsavel_tecnico
                ? `Responsável técnico: ${marca.responsavel_tecnico}${marca.rt_registro ? ` — ${marca.rt_registro}` : ''}`
                : 'Responsável técnico a definir'}
            </div>
          </div>
        </div>
        <div style={{
          padding: '8px 18px', fontSize: 12, color: 'var(--ps-texto-suave, #6B5D50)',
          borderTop: '1px solid var(--ps-borda, #E5DFD6)',
        }}>
          {marca.rodape_documento || 'Rodapé do documento (endereço, contato, aviso legal).'}
        </div>
      </section>

      <div style={{ display: 'grid', gap: 16 }}>
        <div>
          <label style={labelLinha} htmlFor="mp-nome">Nome de exibição <AjudaCampo chave="ehs.marca.nome_exibicao" /></label>
          <input id="mp-nome" style={campoStyle} value={marca.nome_exibicao ?? ''}
            onChange={(e) => set('nome_exibicao', e.target.value)} placeholder="Como o prestador aparece nos documentos" />
        </div>

        <div>
          <label style={labelLinha} htmlFor="mp-logo">Logo <AjudaCampo chave="ehs.marca.logo_url" /></label>
          <input id="mp-logo" style={campoStyle} value={marca.logo_url ?? ''}
            onChange={(e) => set('logo_url', e.target.value)} placeholder="https://… (endereço da imagem do logo)" />
        </div>

        <div>
          <label style={labelLinha} htmlFor="mp-cor">Cor da marca <AjudaCampo chave="ehs.marca.cor_primaria" /></label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input id="mp-cor" style={{ ...campoStyle, flex: 1 }} value={marca.cor_primaria ?? ''}
              onChange={(e) => set('cor_primaria', e.target.value)} placeholder="#1F6B3B" />
            <span aria-hidden title="Prévia da cor" style={{
              height: 38, width: 38, borderRadius: 10, flex: '0 0 auto',
              background: corValida, border: '1px solid var(--ps-borda, #E5DFD6)',
            }} />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div>
            <label style={labelLinha} htmlFor="mp-rt">Responsável técnico <AjudaCampo chave="ehs.marca.responsavel_tecnico" /></label>
            <input id="mp-rt" style={campoStyle} value={marca.responsavel_tecnico ?? ''}
              onChange={(e) => set('responsavel_tecnico', e.target.value)} placeholder="Nome de quem assina os laudos" />
          </div>
          <div>
            <label style={labelLinha} htmlFor="mp-rtreg">Registro do responsável <AjudaCampo chave="ehs.marca.rt_registro" /></label>
            <input id="mp-rtreg" style={campoStyle} value={marca.rt_registro ?? ''}
              onChange={(e) => set('rt_registro', e.target.value)} placeholder="CRM / CREA / CRMV…" />
          </div>
        </div>

        <div>
          <label style={labelLinha} htmlFor="mp-rodape">Rodapé do documento <AjudaCampo chave="ehs.marca.rodape_documento" /></label>
          <textarea id="mp-rodape" style={{ ...campoStyle, minHeight: 72, resize: 'vertical' }}
            value={marca.rodape_documento ?? ''} onChange={(e) => set('rodape_documento', e.target.value)}
            placeholder="Endereço, contato e aviso legal que aparecem no rodapé dos documentos" />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
          <button type="button" onClick={() => void salvar()} disabled={salvando}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '10px 16px', borderRadius: 10, border: 'none',
              background: 'var(--ps-estrutura, #1F6B3B)', color: 'var(--ps-sobre-estrutura, #fff)',
              fontWeight: 700, fontSize: 14, cursor: salvando ? 'wait' : 'pointer', opacity: salvando ? 0.7 : 1,
            }}>
            <Save size={16} aria-hidden /> {salvando ? 'Salvando…' : 'Salvar marca'}
            <AjudaCampo chave="ehs.marca.salvar" />
          </button>
          {marca.atualizado_em && (
            <span style={{ fontSize: 13, color: 'var(--ps-texto-suave, #6B5D50)' }}>
              Última atualização: {new Date(marca.atualizado_em).toLocaleString('pt-BR')}
            </span>
          )}
        </div>
      </div>
    </PaginaPremium>
  )
}
