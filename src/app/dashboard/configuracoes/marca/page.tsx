'use client'
// Configurações › Marca (UP-B2 · CEO 07/12, RD-106) — a equipe PS sobe o logo padrão do PRODUTO (não é logo de
// cliente). O arquivo vai para o bucket público global 'marca' (fundação na migration 20261212150545; RLS:
// escrita só da equipe PS por fn_dev_painel_pode_ver(), leitura pública). Esta fatia entrega a tela de
// envio/prévia/remoção, só para a equipe PS. A aplicação no SidebarHeader e no favicon de TODAS as abas é a
// próxima fatia (lê o mesmo caminho fixo deste bucket; sem upload → logo PS padrão do repo).
import { useCallback, useEffect, useState } from 'react'
import { UploadCloud, Trash2, ShieldAlert, ImageOff } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'

// Caminho fixo do logo do produto no bucket público 'marca'. A próxima fatia (SidebarHeader/favicon) lê daqui.
const BUCKET = 'marca'
const CAMINHO = 'logo-ps'

export default function MarcaPage() {
  const [pode, setPode] = useState<boolean | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [confirmarRemover, setConfirmarRemover] = useState(false)

  const carregarLogo = useCallback(async () => {
    const { data, error } = await supabase.storage.from(BUCKET).list('', { search: CAMINHO })
    if (error) { setLogoUrl(null); return }
    const existe = (data ?? []).some((o) => o.name === CAMINHO)
    const pub = supabase.storage.from(BUCKET).getPublicUrl(CAMINHO).data.publicUrl
    // cache-buster para a prévia refletir a troca na hora (o bucket é público e o caminho é fixo)
    setLogoUrl(existe ? `${pub}?t=${Date.now()}` : null)
  }, [])

  useEffect(() => {
    let vivo = true
    void supabase.rpc('fn_dev_painel_pode_ver').then(async ({ data, error }) => {
      if (!vivo) return
      const ok = !error && data === true
      setPode(ok)
      if (ok) await carregarLogo()
      if (vivo) setCarregando(false)
    })
    return () => { vivo = false }
  }, [carregarLogo])

  async function enviar(file: File) {
    setBusy(true); setMsg(null); setErro(null)
    try {
      const up = await supabase.storage.from(BUCKET).upload(CAMINHO, file, { upsert: true, contentType: file.type })
      if (up.error) throw up.error
      await carregarLogo()
      setMsg('Logo da marca atualizado. Já vale como logo padrão do produto.')
    } catch {
      setErro('Não foi possível enviar o logo. Confirme que você é da equipe PS e use um PNG, SVG ou WEBP de até 2 MB.')
    } finally { setBusy(false) }
  }

  async function remover() {
    setBusy(true); setMsg(null); setErro(null); setConfirmarRemover(false)
    try {
      const del = await supabase.storage.from(BUCKET).remove([CAMINHO])
      if (del.error) throw del.error
      setLogoUrl(null)
      setMsg('Logo removido. O produto volta ao logo padrão do sistema.')
    } catch {
      setErro('Não foi possível remover o logo agora. Tente novamente em instantes.')
    } finally { setBusy(false) }
  }

  const cartao: React.CSSProperties = {
    background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)',
    borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)',
  }
  const btnPrim: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 8, cursor: busy ? 'default' : 'pointer',
    border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px',
    background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque, #FFFFFF)',
    fontSize: 'var(--ps-fs-sm)', fontWeight: 700, opacity: busy ? 0.6 : 1,
  }
  const btnGhost: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, cursor: busy ? 'default' : 'pointer',
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-botao)', padding: '8px 12px',
    background: 'var(--ps-superficie)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)', fontWeight: 600,
  }
  const legenda: React.CSSProperties = { fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', marginTop: 'var(--ps-space-2)' }

  return (
    <PaginaPremium
      titulo="Marca"
      subtitulo="Logo padrão do produto PS, usado no topo e na aba do navegador."
      ajudaChave="configuracoes.marca.cabecalho"
      estreito
    >
      {carregando ? (
        <div style={cartao}><Esqueleto linhas={3} /></div>
      ) : pode !== true ? (
        <EstadoVazio
          titulo="Acesso restrito à equipe PS"
          descricao="O logo do produto é da equipe PS. Para trocar o logo da SUA empresa, use Configurações › Empresa."
          icone={<ShieldAlert size={28} strokeWidth={1.75} />}
        />
      ) : (
        <section style={{ ...cartao, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3)' }}>
          <div
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              height: 120, borderRadius: 'var(--ps-raio-campo)', border: '1px dashed var(--ps-borda)',
              background: 'var(--ps-fundo)',
            }}
          >
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="Logo atual do produto" style={{ maxHeight: 88, maxWidth: '80%', objectFit: 'contain' }} />
            ) : (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ps-texto-suave)', fontSize: 'var(--ps-fs-sm)' }}>
                <ImageOff size={18} strokeWidth={1.75} /> Sem logo enviado — o produto usa o logo PS padrão.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
            {/* O "?" (RD-95) fica no <label> que envolve o campo de arquivo (data-ajuda cobre o input). */}
            <label data-ajuda="configuracoes.marca.logo" style={btnPrim}>
              <UploadCloud size={16} />
              {busy ? 'Enviando…' : logoUrl ? 'Trocar logo' : 'Enviar logo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                style={{ display: 'none' }}
                disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void enviar(f); e.target.value = '' }}
              />
            </label>
            <AjudaCampo chave="configuracoes.marca.logo" />
            {logoUrl && !confirmarRemover && (
              <button type="button" onClick={() => setConfirmarRemover(true)} disabled={busy} style={btnGhost}>
                <Trash2 size={15} /> Remover
              </button>
            )}
            {confirmarRemover && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>Remover o logo do produto?</span>
                <button type="button" onClick={() => void remover()} disabled={busy} style={{ ...btnGhost, color: 'var(--ps-vermelho)', borderColor: 'var(--ps-vermelho)' }}>Sim, remover</button>
                <button type="button" onClick={() => setConfirmarRemover(false)} disabled={busy} style={btnGhost}>Cancelar</button>
              </span>
            )}
          </div>

          <p style={legenda}>PNG, JPG, WEBP ou SVG, até 2 MB. Este é o logo do PRODUTO (PS), não o da sua empresa. Sem envio, o sistema usa o logo PS padrão.</p>

          {msg && <div role="status" style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-verde, #16A34A)', fontWeight: 600 }}>{msg}</div>}
          {erro && <ErroAmigavel titulo="Não deu certo" descricao={erro} aoTentar={() => void carregarLogo()} />}
        </section>
      )}
    </PaginaPremium>
  )
}
