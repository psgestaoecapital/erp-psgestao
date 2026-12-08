'use client'
// SMARTLINK (link na bio) · P&M · tela 123 (Gestão de social media) · req f556f98f · fatia 2 (TELA).
//
// Liga a tela às RPCs da fatia 1 (banco, migration 20261210100145): lista/cria/edita as PÁGINAS "link na bio"
// (fn_pm_smartlink_listar, fn_pm_smartlink_salvar) e, dentro de cada página, inclui/edita/exclui os BOTÕES de
// link (fn_pm_smartlink_item_salvar, fn_pm_smartlink_item_excluir). Mostra a contagem de cliques por botão
// (preenchida pela página pública, fatia posterior) e o endereço público /p/bio/<slug> com estado honesto de
// que a página pública está em liberação (RD-42).
//
// RD-106: casco do kit premium (PaginaPremium/FormularioLateral/EstadosTela), só tokens --ps-*, sem hex/emoji,
// sem window.alert/confirm. RD-95: "?" (AjudaCampo) em todo campo. RD-98: incluir/editar/excluir visíveis.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import { Link2, Plus, Pencil, Trash2, MousePointerClick, PlayCircle, PauseCircle, Copy, Check } from 'lucide-react'

type Item = {
  id: string
  secao: string | null
  rotulo: string
  url: string
  ordem: number
  ativo: boolean
  cliques: number
}
type Pagina = {
  id: string
  slug: string
  titulo: string
  descricao: string | null
  cor_destaque: string | null
  logo_url: string | null
  ativo: boolean
  criado_em: string
  atualizado_em: string
  itens: Item[]
}

// Invólucro de campo do kit (RD-95): expõe `chave` e renderiza o CampoFormulario com rótulo + "?" (AjudaCampo).
function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

// Erro em linguagem do usuário (CEO 01/12: todo aviso diz POR QUE não salvou). Mapeia os códigos das RPCs.
function msgErro(codigo?: string | null, fallback?: unknown): string {
  switch (codigo) {
    case 'company_obrigatorio': return 'Selecione uma empresa para ver e criar páginas de link na bio.'
    case 'titulo_obrigatorio': return 'Dê um título para a página antes de salvar.'
    case 'slug_invalido': return 'O endereço do link deve ter de 3 a 40 letras minúsculas, números ou hífen (ex.: minha-agencia).'
    case 'cor_invalida': return 'Use uma cor no formato #RRGGBB (seis dígitos).'
    case 'logo_invalido': return 'O endereço da logo precisa começar com http:// ou https://.'
    case 'slug_em_uso': return 'Esse endereço já está em uso. Escolha outro.'
    case 'pagina_nao_encontrada': return 'Esta página não existe mais. Atualize a lista e tente de novo.'
    case 'pagina_obrigatoria': return 'Selecione uma página para adicionar o botão.'
    case 'rotulo_obrigatorio': return 'Dê um nome ao botão antes de salvar.'
    case 'url_invalida': return 'O link precisa começar com http:// ou https://.'
    case 'item_nao_encontrado': return 'Este botão não existe mais. Atualize a página e tente de novo.'
    case 'id_obrigatorio': return 'Não foi possível identificar o botão. Atualize a página e tente de novo.'
    default: return erroAmigavel(fallback, 'Não foi possível salvar. Tente de novo.')
  }
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/

export default function SmartLinkPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [paginas, setPaginas] = useState<Pagina[]>([])
  const [abertaId, setAbertaId] = useState<string | null>(null)
  const [copiado, setCopiado] = useState<string | null>(null)

  // editor de página (drawer)
  const [editarAberto, setEditarAberto] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [fTitulo, setFTitulo] = useState('')
  const [fSlug, setFSlug] = useState('')
  const [fDescricao, setFDescricao] = useState('')
  const [fCor, setFCor] = useState('')
  const [fLogo, setFLogo] = useState('')
  const [fAtivo, setFAtivo] = useState(true)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  // editor de botão (modal)
  const [itemDe, setItemDe] = useState<Pagina | null>(null)
  const [itemAberto, setItemAberto] = useState(false)
  const [itemId, setItemId] = useState<string | null>(null)
  const [iRotulo, setIRotulo] = useState('')
  const [iUrl, setIUrl] = useState('')
  const [iSecao, setISecao] = useState('')
  const [iOrdem, setIOrdem] = useState('0')
  const [iAtivo, setIAtivo] = useState(true)
  const [erroItem, setErroItem] = useState<string | null>(null)
  const [salvandoItem, setSalvandoItem] = useState(false)

  // exclusão de botão (confirmação pelo modal do kit — sem window.confirm)
  const [excluirItem, setExcluirItem] = useState<Item | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) { setCarregando(false); setErro(msgErro('company_obrigatorio')); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_smartlink_listar', { p_company_id: empresa })
    if (error) { setErro(erroAmigavel(error)); setCarregando(false); return }
    if (data && data.ok === false) { setErro(msgErro(data.erro)); setCarregando(false); return }
    setPaginas((data?.paginas ?? []) as Pagina[])
    setCarregando(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const abrirNova = () => {
    setEditId(null); setFTitulo(''); setFSlug(''); setFDescricao(''); setFCor(''); setFLogo('')
    setFAtivo(true); setErroForm(null); setEditarAberto(true)
  }
  const abrirEditar = (p: Pagina) => {
    setEditId(p.id); setFTitulo(p.titulo); setFSlug(p.slug); setFDescricao(p.descricao ?? '')
    setFCor(p.cor_destaque ?? ''); setFLogo(p.logo_url ?? ''); setFAtivo(p.ativo); setErroForm(null); setEditarAberto(true)
  }

  const salvarPagina = async () => {
    if (!empresa) { setErroForm(msgErro('company_obrigatorio')); return }
    if (!fTitulo.trim()) { setErroForm(msgErro('titulo_obrigatorio')); return }
    const cor = fCor.trim()
    if (cor && !HEX_RE.test(cor)) { setErroForm(msgErro('cor_invalida')); return }
    setSalvando(true); setErroForm(null)
    const { data, error } = await supabase.rpc('fn_pm_smartlink_salvar', {
      p_company_id: empresa, p_id: editId, p_titulo: fTitulo.trim(), p_slug: fSlug.trim(),
      p_descricao: fDescricao.trim() || null, p_cor: cor || null, p_logo: fLogo.trim() || null, p_ativo: fAtivo,
    })
    setSalvando(false)
    if (error) { setErroForm(erroAmigavel(error)); return }
    if (data && data.ok === false) { setErroForm(msgErro(data.erro)); return }
    setEditarAberto(false)
    if (data?.id) setAbertaId(data.id as string)
    await carregar()
  }

  const abrirNovoItem = (p: Pagina) => {
    setItemDe(p); setItemId(null); setIRotulo(''); setIUrl(''); setISecao('')
    setIOrdem(String(p.itens.length + 1)); setIAtivo(true); setErroItem(null); setItemAberto(true)
  }
  const abrirEditarItem = (p: Pagina, it: Item) => {
    setItemDe(p); setItemId(it.id); setIRotulo(it.rotulo); setIUrl(it.url); setISecao(it.secao ?? '')
    setIOrdem(String(it.ordem)); setIAtivo(it.ativo); setErroItem(null); setItemAberto(true)
  }
  const salvarItem = async () => {
    if (!itemDe) { setErroItem(msgErro('pagina_obrigatoria')); return }
    if (!iRotulo.trim()) { setErroItem(msgErro('rotulo_obrigatorio')); return }
    setSalvandoItem(true); setErroItem(null)
    const { data, error } = await supabase.rpc('fn_pm_smartlink_item_salvar', {
      p_smartlink_id: itemDe.id, p_id: itemId, p_rotulo: iRotulo.trim(), p_url: iUrl.trim(),
      p_secao: iSecao.trim() || null, p_ordem: Number(iOrdem) || 0, p_ativo: iAtivo,
    })
    setSalvandoItem(false)
    if (error) { setErroItem(erroAmigavel(error)); return }
    if (data && data.ok === false) { setErroItem(msgErro(data.erro)); return }
    setItemAberto(false)
    await carregar()
  }
  const confirmarExcluirItem = async () => {
    if (!excluirItem) return
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_pm_smartlink_item_excluir', { p_id: excluirItem.id })
    setExcluindo(false)
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); setExcluirItem(null); return }
    setExcluirItem(null)
    await carregar()
  }

  const copiarEndereco = async (slug: string) => {
    const endereco = `${typeof window !== 'undefined' ? window.location.origin : ''}/p/bio/${slug}`
    try { await navigator.clipboard.writeText(endereco); setCopiado(slug); setTimeout(() => setCopiado(null), 1800) } catch { /* sem clipboard: ignora */ }
  }

  const inputStyle: CSSProperties = {
    width: '100%', padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 8px)',
    background: 'var(--ps-superficie)', color: 'var(--ps-texto)',
    fontFamily: 'var(--ps-font-body, system-ui), sans-serif', fontSize: 'var(--ps-fs-sm, 14px)',
  }
  const chipStyle: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)',
    padding: '2px var(--ps-space-2, 8px)', borderRadius: 'var(--ps-raio-campo, 8px)',
    fontSize: 'var(--ps-fs-xs, 12px)', border: '1px solid var(--ps-borda)', color: 'var(--ps-texto-suave)',
  }
  const botaoPri: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
    padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
    background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
    fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: 'pointer',
  }

  return (
    <PaginaPremium
      titulo="SmartLink (link na bio)"
      subtitulo="Uma página só com todos os links da marca — para a bio das redes — com seções e cliques por link."
      ajudaChave="pm.smartlink.tela"
      acaoPrincipal={
        <button onClick={abrirNova} style={botaoPri}><Plus size={16} /> Nova página</button>
      }
    >
      {carregando ? (
        <Esqueleto linhas={4} />
      ) : erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : paginas.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma página de link na bio ainda"
          descricao="Crie uma página SmartLink para reunir todos os links da marca num endereço só — ideal para a bio do Instagram, TikTok e afins."
          icone={<Link2 size={28} strokeWidth={1.75} />}
          acao={<button onClick={abrirNova} style={botaoPri}><Plus size={16} /> Criar primeira página</button>}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)' }}>
          {paginas.map((p) => {
            const aberto = abertaId === p.id
            const totalCliques = p.itens.reduce((s, it) => s + (it.cliques || 0), 0)
            return (
              <div key={p.id} style={{
                background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)',
                borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)',
              }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
                      <span style={{ fontFamily: 'var(--ps-font-title, system-ui), sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, color: 'var(--ps-texto)' }}>{p.titulo}</span>
                      <span style={chipStyle}>
                        {p.ativo ? <PlayCircle size={14} color="var(--ps-verde)" /> : <PauseCircle size={14} color="var(--ps-texto-suave)" />}
                        {p.ativo ? 'Ativa' : 'Desativada'}
                      </span>
                    </div>
                    {p.descricao ? <div style={{ marginTop: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>{p.descricao}</div> : null}
                    <div style={{ marginTop: 'var(--ps-space-2, 8px)', display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)', alignItems: 'center' }}>
                      <span style={chipStyle}><Link2 size={14} /> {p.itens.length} {p.itens.length === 1 ? 'botão' : 'botões'}</span>
                      <span style={chipStyle}><MousePointerClick size={14} /> {totalCliques} {totalCliques === 1 ? 'clique' : 'cliques'} <AjudaCampo chave="pm.smartlink.cliques" /></span>
                      <span style={{ ...chipStyle, cursor: 'default' }}>
                        /p/bio/{p.slug}
                        <AjudaCampo chave="pm.smartlink.endereco_publico" />
                      </span>
                      <button onClick={() => void copiarEndereco(p.slug)} aria-label="Copiar endereço público" style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-destaque)' }}>
                        {copiado === p.slug ? <><Check size={14} /> Copiado</> : <><Copy size={14} /> Copiar</>}
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)' }}>
                    <button onClick={() => setAbertaId(aberto ? null : p.id)} style={{ ...chipStyle, cursor: 'pointer', background: aberto ? 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))' : 'var(--ps-superficie)' }}>
                      {aberto ? 'Fechar botões' : 'Ver botões'}
                    </button>
                    <button aria-label="Editar página" onClick={() => abrirEditar(p)} style={{ ...chipStyle, cursor: 'pointer' }}><Pencil size={14} /> Editar</button>
                  </div>
                </div>

                {aberto ? (
                  <div style={{ marginTop: 'var(--ps-space-4, 16px)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-4, 16px)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--ps-space-2, 8px)' }}>
                      <span style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                        Botões da página <AjudaCampo chave="pm.smartlink.item_rotulo" />
                      </span>
                      <button onClick={() => abrirNovoItem(p)} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-destaque)' }}><Plus size={14} /> Novo botão</button>
                    </div>

                    {p.itens.length === 0 ? (
                      <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
                        Nenhum botão ainda. Use “Novo botão” para adicionar o primeiro link desta página.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
                        {p.itens.map((it) => (
                          <div key={it.id} style={{
                            display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between',
                            padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', borderRadius: 'var(--ps-raio-campo, 8px)',
                            border: '1px solid var(--ps-borda)', opacity: it.ativo ? 1 : 0.6,
                          }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.rotulo}</span>
                                {it.secao ? <span style={chipStyle}>{it.secao}</span> : null}
                                {!it.ativo ? <span style={chipStyle}>oculto</span> : null}
                              </div>
                              <div style={{ marginTop: 2, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.url}</div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
                              <span style={chipStyle}><MousePointerClick size={14} /> {it.cliques} <AjudaCampo chave="pm.smartlink.cliques" /></span>
                              <button aria-label="Editar botão" onClick={() => abrirEditarItem(p, it)} style={{ ...chipStyle, cursor: 'pointer' }}><Pencil size={14} /></button>
                              <button aria-label="Excluir botão" onClick={() => setExcluirItem(it)} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-vermelho)' }}><Trash2 size={14} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      {/* DRAWER: criar/editar página */}
      <FormularioLateral
        aberto={editarAberto}
        aoFechar={() => setEditarAberto(false)}
        titulo={editId ? 'Editar página' : 'Nova página'}
        subtitulo="Dê um título e um endereço. Os botões de link você monta depois, dentro da página."
        ajudaChave="pm.smartlink.tela"
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setEditarAberto(false)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void salvarPagina()} disabled={salvando} style={{ ...botaoPri, cursor: salvando ? 'wait' : 'pointer', opacity: salvando ? 0.7 : 1 }}>{salvando ? 'Salvando…' : 'Salvar'}</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {erroForm ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroForm}</div> : null}
          <Campo rotulo="Título da página" chave="pm.smartlink.titulo" obrigatorio>
            <input value={fTitulo} onChange={(e) => setFTitulo(e.target.value)} placeholder="Agência Exemplo" style={inputStyle} />
          </Campo>
          <Campo rotulo="Endereço do link" chave="pm.smartlink.slug" obrigatorio>
            <input value={fSlug} onChange={(e) => setFSlug(e.target.value.toLowerCase())} placeholder="minha-agencia" style={inputStyle} />
          </Campo>
          <Campo rotulo="Descrição" chave="pm.smartlink.descricao">
            <input value={fDescricao} onChange={(e) => setFDescricao(e.target.value)} placeholder="Links oficiais da Agência Exemplo" style={inputStyle} />
          </Campo>
          <Campo rotulo="Cor de destaque" chave="pm.smartlink.cor">
            <input value={fCor} onChange={(e) => setFCor(e.target.value)} placeholder="#1E88E5" style={inputStyle} />
          </Campo>
          <Campo rotulo="Logo (endereço da imagem)" chave="pm.smartlink.logo">
            <input value={fLogo} onChange={(e) => setFLogo(e.target.value)} placeholder="https://exemplo.com/logo.png" style={inputStyle} />
          </Campo>
          <Campo rotulo="Página ativa" chave="pm.smartlink.ativo">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', cursor: 'pointer' }}>
              <input type="checkbox" checked={fAtivo} onChange={(e) => setFAtivo(e.target.checked)} />
              {fAtivo ? 'A página fica disponível quando a área pública for liberada.' : 'Desativada: guarda os botões, mas não vai ao ar.'}
            </span>
          </Campo>
        </div>
      </FormularioLateral>

      {/* MODAL: criar/editar botão (link) */}
      <Modal
        open={itemAberto}
        onClose={() => setItemAberto(false)}
        title={itemId ? 'Editar botão' : 'Novo botão'}
        subtitle={itemDe ? `Botão da página “${itemDe.titulo}”.` : undefined}
        maxWidth={560}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setItemAberto(false)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void salvarItem()} disabled={salvandoItem} style={{ ...botaoPri, cursor: salvandoItem ? 'wait' : 'pointer', opacity: salvandoItem ? 0.7 : 1 }}>{salvandoItem ? 'Salvando…' : 'Salvar botão'}</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {erroItem ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroItem}</div> : null}
          <Campo rotulo="Nome do botão" chave="pm.smartlink.item_rotulo" obrigatorio>
            <input value={iRotulo} onChange={(e) => setIRotulo(e.target.value)} placeholder="Fale com a gente no WhatsApp" style={inputStyle} />
          </Campo>
          <Campo rotulo="Link do botão" chave="pm.smartlink.item_url" obrigatorio>
            <input value={iUrl} onChange={(e) => setIUrl(e.target.value)} placeholder="https://wa.me/5511999999999" style={inputStyle} />
          </Campo>
          <Campo rotulo="Seção" chave="pm.smartlink.item_secao">
            <input value={iSecao} onChange={(e) => setISecao(e.target.value)} placeholder="Contato" style={inputStyle} />
          </Campo>
          <Campo rotulo="Ordem" chave="pm.smartlink.item_ordem">
            <input type="number" min={0} max={999} value={iOrdem} onChange={(e) => setIOrdem(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Botão ativo" chave="pm.smartlink.item_ativo">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', cursor: 'pointer' }}>
              <input type="checkbox" checked={iAtivo} onChange={(e) => setIAtivo(e.target.checked)} />
              {iAtivo ? 'Aparece na página pública.' : 'Oculto: guardado, mas não aparece.'}
            </span>
          </Campo>
        </div>
      </Modal>

      {/* MODAL: confirmar exclusão de botão (sem window.confirm) */}
      <Modal
        open={!!excluirItem}
        onClose={() => setExcluirItem(null)}
        title="Excluir botão"
        subtitle={excluirItem ? `“${excluirItem.rotulo}” será removido da página.` : undefined}
        maxWidth={460}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setExcluirItem(null)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void confirmarExcluirItem()} disabled={excluindo} style={{
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-vermelho)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: excluindo ? 'wait' : 'pointer', opacity: excluindo ? 0.7 : 1,
            }}>{excluindo ? 'Excluindo…' : 'Excluir'}</button>
          </div>
        }
      >
        <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
          A contagem de cliques deste botão também é removida. Para só tirar do ar sem apagar, use Editar e desmarque “Botão ativo”.
        </div>
      </Modal>
    </PaginaPremium>
  )
}
