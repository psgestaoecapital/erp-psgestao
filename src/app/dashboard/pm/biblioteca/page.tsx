'use client'
// P&M · Biblioteca de ativos (tela 133) — acervo de peças finais de TODOS os jobs, com filtro por cliente
// (PRIORIDADE 08/12 · f2887e33 · fatia 08-C). A fundação (tabela agency_job_peca_final + RPCs por job) já está em
// produção; aqui a página passa de "em breve" a listar as peças finais aprovadas, todas as versões (v1, v2, …),
// com o cliente e o job de origem e o link de nuvem como fonte. Busca por texto e marcação por IA vêm na fatia 09.
// RD-106: casco PaginaPremium + kit (TabelaPremium, EstadoVazio, Esqueleto) + tokens --ps-*. RD-95: "?" nos campos.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Images, ExternalLink, CheckCircle2, Tag, Sparkles, Film, FileText, Palette } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Peca = {
  id: string
  job_id: string
  job_titulo: string
  cliente_id: string | null
  cliente_nome: string
  versao: number
  titulo: string
  descricao: string
  link_nuvem: string
  arquivo_nome: string
  aprovado_por: string
  aprovado_em: string
  tags: string[]
}
type Cliente = { id: string; nome: string }

function dataCurta(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR')
}

// busca sem diferenciar acento nem caixa ("promocao" acha "Promoção")
function normaliza(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

// Biblioteca de ATIVOS (req 34215aaf): o acervo é de fotos, vídeos e artes — então cada peça mostra o TIPO de
// mídia (lido pela extensão do arquivo ou do link), e a foto ganha uma miniatura de verdade. Sem rede extra e
// sem campo novo: usa o arquivo/link que já vêm da RPC. Link quebrado ou não-imagem cai no ícone do tipo.
type Midia = { rotulo: string; tipo: 'foto' | 'video' | 'documento' | 'arte' | 'arquivo' }
function tipoMidia(arquivo: string, link: string): Midia {
  const base = (arquivo || link || '').toLowerCase()
  const ext = base.split('?')[0].split('#')[0].match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp'].includes(ext)) return { rotulo: 'Foto', tipo: 'foto' }
  if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'].includes(ext)) return { rotulo: 'Vídeo', tipo: 'video' }
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt'].includes(ext)) return { rotulo: 'Documento', tipo: 'documento' }
  if (['ai', 'psd', 'fig', 'sketch', 'xd', 'eps', 'indd', 'cdr'].includes(ext)) return { rotulo: 'Arte', tipo: 'arte' }
  return { rotulo: 'Arquivo', tipo: 'arquivo' }
}

// Miniatura da peça: foto com link válido vira preview de verdade; o resto (e foto com link quebrado) mostra o
// ícone do tipo, para a biblioteca ficar visual (fotos/vídeos/artes) sem depender da rede.
function MidiaThumb({ peca }: { peca: Peca }) {
  const midia = tipoMidia(peca.arquivo_nome, peca.link_nuvem)
  const [falhou, setFalhou] = useState(false)
  const Icone = midia.tipo === 'video' ? Film : midia.tipo === 'documento' ? FileText : midia.tipo === 'arte' ? Palette : Images
  const mostrarFoto = midia.tipo === 'foto' && !!peca.link_nuvem && !falhou
  return (
    <div style={thumbTile} aria-hidden="true">
      {mostrarFoto ? (
        <img
          src={peca.link_nuvem}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFalhou(true)}
          style={thumbImg}
        />
      ) : (
        <Icone size={18} strokeWidth={1.75} style={{ color: 'var(--ps-icone)' }} />
      )}
    </div>
  )
}

export default function BibliotecaPage() {
  // Escopo por empresa SELECIONADA (F1 02/12): a RPC exige p_company_id e valida a empresa,
  // para a Biblioteca nunca somar peças de outras empresas do usuário (vazava clientes reais na DEMO).
  const { companyIds } = useCompanyIds()
  const empresa = companyIds[0] ?? null
  const [pecas, setPecas] = useState<Peca[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteSel, setClienteSel] = useState<string>('')
  const [busca, setBusca] = useState<string>('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(false)
  // Marcação manual (req 34215aaf): modal para incluir/trocar as palavras-chave da peça (fn_agency_peca_tags_gravar).
  const [marcando, setMarcando] = useState<Peca | null>(null)
  const [tagsInput, setTagsInput] = useState('')
  const [salvandoTags, setSalvandoTags] = useState(false)
  const [sugerindo, setSugerindo] = useState(false)
  const [msgTags, setMsgTags] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  useEffect(() => {
    let vivo = true
    setCarregando(true)
    setErro(false)
    if (!empresa) { setPecas([]); setClientes([]); setCarregando(false); return }
    supabase
      .rpc('fn_agency_biblioteca_pecas_listar', { p_company_id: empresa, p_cliente_id: null })
      .then(({ data, error }) => {
        if (!vivo) return
        if (error || !data || (data as { ok?: boolean }).ok === false) {
          setErro(true)
          setPecas([])
          setClientes([])
        } else {
          const d = data as { pecas: Peca[]; clientes: Cliente[] }
          setPecas(Array.isArray(d.pecas) ? d.pecas.map((p) => ({ ...p, tags: Array.isArray(p.tags) ? p.tags : [] })) : [])
          setClientes(Array.isArray(d.clientes) ? d.clientes : [])
        }
        setCarregando(false)
      })
    return () => {
      vivo = false
    }
  }, [empresa])

  const visiveis = useMemo(() => {
    const porCliente = clienteSel ? pecas.filter((p) => p.cliente_id === clienteSel) : pecas
    const termo = normaliza(busca)
    if (!termo) return porCliente
    return porCliente.filter((p) => {
      const alvo = normaliza(
        [p.titulo, p.descricao, p.cliente_nome, p.job_titulo, p.arquivo_nome, ...(p.tags ?? [])].filter(Boolean).join(' '),
      )
      return alvo.includes(termo)
    })
  }, [pecas, clienteSel, busca])

  function abrirMarcar(p: Peca) {
    setMarcando(p)
    setTagsInput((p.tags ?? []).join(', '))
    setMsgTags(null)
  }

  async function salvarMarcacoes() {
    if (!marcando) return
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 5)
    setSalvandoTags(true)
    setMsgTags(null)
    const { data, error } = await supabase.rpc('fn_agency_peca_tags_gravar', {
      p_peca_id: marcando.id,
      p_tags: tags,
    })
    setSalvandoTags(false)
    const j = data as { ok?: boolean; tags?: string[]; erro?: string } | null
    if (error || !j?.ok) {
      setMsgTags({ tipo: 'erro', texto: j?.erro ?? 'Não foi possível salvar as marcações. Confira e tente de novo.' })
      return
    }
    const novas = Array.isArray(j.tags) ? j.tags : tags
    setPecas((lista) => lista.map((p) => (p.id === marcando.id ? { ...p, tags: novas } : p)))
    setMarcando(null)
  }

  // Marcação automática (req 34215aaf · sem custo): o sistema lê título, descrição, job e cliente da peça e
  // propõe palavras-chave; o usuário revisa antes de salvar. Mescla com o que já está no campo, limita a 5.
  async function sugerirMarcacoes() {
    if (!marcando) return
    setSugerindo(true)
    setMsgTags(null)
    const { data, error } = await supabase.rpc('fn_agency_peca_tags_sugerir', { p_peca_id: marcando.id })
    setSugerindo(false)
    const j = data as { ok?: boolean; sugestoes?: string[]; erro?: string } | null
    if (error || !j?.ok) {
      setMsgTags({ tipo: 'erro', texto: j?.erro ?? 'Não foi possível sugerir marcações agora. Tente de novo em instantes.' })
      return
    }
    const sugestoes = Array.isArray(j.sugestoes) ? j.sugestoes : []
    if (sugestoes.length === 0) {
      setMsgTags({ tipo: 'ok', texto: 'Esta peça não tem texto suficiente para sugerir marcações — digite as suas abaixo.' })
      return
    }
    const atuais = tagsInput.split(',').map((t) => t.trim()).filter(Boolean)
    const mescladas: string[] = []
    for (const t of [...atuais, ...sugestoes]) {
      const chave = t.toLowerCase()
      if (!mescladas.some((m) => m.toLowerCase() === chave)) mescladas.push(t)
      if (mescladas.length >= 5) break
    }
    setTagsInput(mescladas.join(', '))
    setMsgTags({ tipo: 'ok', texto: 'Sugestões adicionadas. Revise, tire ou acrescente e salve.' })
  }

  const colunas: ColunaTabela<Peca>[] = [
    {
      chave: 'peca',
      titulo: 'Peça',
      ajudaChave: 'pm.biblioteca.col_peca',
      render: (p) => {
        const midia = tipoMidia(p.arquivo_nome, p.link_nuvem)
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
            <MidiaThumb peca={p} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, color: 'var(--ps-texto)' }}>{p.titulo}</div>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>
                versão {p.versao} · {midia.rotulo}
                {p.arquivo_nome ? ` · ${p.arquivo_nome}` : ''}
              </div>
            </div>
          </div>
        )
      },
      larguraMin: 260,
    },
    {
      chave: 'cliente',
      titulo: 'Cliente / Job',
      ajudaChave: 'pm.biblioteca.col_cliente',
      render: (p) => (
        <div>
          <div style={{ color: 'var(--ps-texto)' }}>{p.cliente_nome}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{p.job_titulo}</div>
        </div>
      ),
      larguraMin: 200,
    },
    {
      chave: 'aprovacao',
      titulo: 'Aprovação',
      ajudaChave: 'pm.biblioteca.col_aprovacao',
      render: (p) => (
        <div>
          <div style={{ color: 'var(--ps-texto)' }}>{p.aprovado_por || '—'}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{dataCurta(p.aprovado_em)}</div>
        </div>
      ),
      larguraMin: 160,
    },
    {
      chave: 'marcacoes',
      titulo: 'Marcações',
      ajudaChave: 'pm.biblioteca.col_marcacoes',
      render: (p) =>
        (p.tags ?? []).length === 0 ? (
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>Sem marcação</span>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {(p.tags ?? []).map((t) => (
              <span key={t} style={chipTag}>{t}</span>
            ))}
          </div>
        ),
      larguraMin: 180,
    },
  ]

  return (
    <PaginaPremium
      titulo="Biblioteca de ativos"
      subtitulo="P&M · peças finais aprovadas, por cliente, para reaproveitar"
      ajudaChave="pm.biblioteca.tela"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 'var(--ps-space-3, 12px)',
          marginBottom: 'var(--ps-space-3, 12px)',
          flexWrap: 'wrap',
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)', flex: '1 1 260px' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              fontSize: 'var(--ps-fs-xs)',
              color: 'var(--ps-texto-suave)',
            }}
          >
            Buscar
            <AjudaCampo chave="pm.biblioteca.busca" />
          </span>
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Peça, cliente, job ou descrição…"
            data-testid="biblioteca-busca"
            style={{
              minWidth: 220,
              padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
              borderRadius: 'var(--ps-raio, 10px)',
              border: '1px solid var(--ps-borda)',
              background: 'var(--ps-superficie)',
              color: 'var(--ps-texto)',
              fontSize: 'var(--ps-fs-sm)',
            }}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              fontSize: 'var(--ps-fs-xs)',
              color: 'var(--ps-texto-suave)',
            }}
          >
            Cliente
            <AjudaCampo chave="pm.biblioteca.filtro_cliente" />
          </span>
          <select
            value={clienteSel}
            onChange={(e) => setClienteSel(e.target.value)}
            style={{
              minWidth: 220,
              padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
              borderRadius: 'var(--ps-raio, 10px)',
              border: '1px solid var(--ps-borda)',
              background: 'var(--ps-superficie)',
              color: 'var(--ps-texto)',
              fontSize: 'var(--ps-fs-sm)',
            }}
          >
            <option value="">Todos os clientes</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
      </div>

      {carregando ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel
          titulo="Não deu para carregar a biblioteca"
          descricao="Tente de novo em instantes. Se continuar, avise o suporte."
        />
      ) : visiveis.length === 0 ? (
        <EstadoVazio
          icone={<Images size={28} strokeWidth={1.75} />}
          titulo={
            busca.trim()
              ? 'Nada encontrado para esta busca'
              : clienteSel
                ? 'Este cliente ainda não tem peça final'
                : 'Nenhuma peça final no acervo ainda'
          }
          descricao={
            busca.trim()
              ? 'Tente outras palavras ou limpe a busca. A busca olha peça, cliente, job e descrição.'
              : 'Quando um job tiver uma peça aprovada marcada como final, ela aparece aqui — com todas as versões — para reaproveitar.'
          }
          /* req 4968ba7f · estado vazio diz o que fazer E tem o botão para fazer: o acervo é alimentado
             pelas peças aprovadas, então o próximo passo é a Aprovação de peças (só quando não é busca). */
          acao={
            !busca.trim() ? (
              <a
                href="/dashboard/pm/aprovacao"
                data-testid="biblioteca-vazio-ir-aprovacao"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
                  padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)',
                  borderRadius: 'var(--ps-raio-botao, 8px)', textDecoration: 'none',
                  background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)',
                  fontSize: 'var(--ps-fs-sm)', fontWeight: 600,
                }}
              >
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden /> Ir para Aprovação de peças
              </a>
            ) : undefined
          }
        />
      ) : (
        <TabelaPremium<Peca>
          colunas={colunas}
          linhas={visiveis}
          chaveLinha={(p) => p.id}
          acoesPrimarias={[
            {
              rotulo: 'Abrir',
              icone: <ExternalLink size={14} />,
              onClick: (p) => {
                if (p.link_nuvem) window.open(p.link_nuvem, '_blank', 'noopener,noreferrer')
              },
            },
            {
              rotulo: 'Marcar',
              icone: <Tag size={14} />,
              onClick: (p) => abrirMarcar(p),
            },
          ]}
        />
      )}

      {marcando && (
        <div role="dialog" aria-modal="true" aria-label="Marcações da peça" style={modalWrap} onClick={() => !salvandoTags && setMarcando(null)}>
          <div style={modalBox} onClick={(e) => e.stopPropagation()} data-testid="biblioteca-marcar-modal">
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 4px', color: 'var(--ps-texto)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Tag size={18} strokeWidth={1.75} aria-hidden style={{ color: 'var(--ps-icone)' }} />
              Marcações de “{marcando.titulo}”
            </h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', margin: '0 0 12px' }}>
              Palavras-chave para achar a peça na busca e reaproveitar. Separe por vírgula, até 5.
            </p>
            <label style={{ display: 'block' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-texto-suave)', marginBottom: 4 }}>
                Marcar
                <AjudaCampo chave="pm.biblioteca.marcar" />
              </span>
              <input
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                autoFocus
                placeholder="Ex.: natal, promoção, feed"
                data-testid="biblioteca-marcar-input"
                style={{
                  width: '100%', boxSizing: 'border-box',
                  padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
                  borderRadius: 'var(--ps-raio, 10px)', border: '1px solid var(--ps-borda)',
                  background: 'var(--ps-superficie)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)',
                }}
              />
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-2, 8px)' }}>
              <button
                type="button"
                disabled={sugerindo || salvandoTags}
                onClick={() => void sugerirMarcacoes()}
                data-testid="biblioteca-marcar-sugerir"
                style={btnSugerir}
              >
                <Sparkles size={14} strokeWidth={2} aria-hidden />
                {sugerindo ? 'Sugerindo…' : 'Sugerir marcações'}
              </button>
              <AjudaCampo chave="pm.biblioteca.sugerir" />
            </div>
            {msgTags && (
              <div style={{ fontSize: 'var(--ps-fs-xs)', marginTop: 8, color: msgTags.tipo === 'ok' ? 'var(--ps-verde)' : 'var(--ps-vermelho)' }}>{msgTags.texto}</div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button disabled={salvandoTags} onClick={() => setMarcando(null)} style={btnGhost}>Cancelar</button>
              <button disabled={salvandoTags} onClick={() => void salvarMarcacoes()} style={btnPri} data-testid="biblioteca-marcar-salvar">
                {salvandoTags ? 'Salvando…' : 'Salvar marcações'}
              </button>
            </div>
          </div>
        </div>
      )}
    </PaginaPremium>
  )
}

const thumbTile: CSSProperties = {
  flexShrink: 0,
  width: 40,
  height: 40,
  borderRadius: 'var(--ps-raio, 10px)',
  border: '1px solid var(--ps-borda)',
  background: 'var(--ps-fundo)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
}
const thumbImg: CSSProperties = { width: '100%', height: '100%', objectFit: 'cover' }
const chipTag: CSSProperties = {
  display: 'inline-flex', alignItems: 'center',
  fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-texto)',
  background: 'color-mix(in srgb, var(--ps-destaque) 12%, transparent)',
  border: '1px solid var(--ps-borda)', borderRadius: 999, padding: '2px 8px',
}
const modalWrap: CSSProperties = {
  position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', zIndex: 70,
}
const modalBox: CSSProperties = {
  background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao, 12px)',
  padding: 'var(--ps-space-5, 20px)', width: '100%', maxWidth: 'var(--ps-formulario-max, 440px)',
  maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)',
}
const btnPri: CSSProperties = {
  border: 'none', background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste, var(--ps-contraste))',
  borderRadius: 'var(--ps-raio-botao, 8px)', padding: '9px 16px', minHeight: 40, fontWeight: 700, cursor: 'pointer',
}
const btnGhost: CSSProperties = {
  border: '1px solid var(--ps-borda)', color: 'var(--ps-texto)', background: 'var(--ps-superficie)',
  borderRadius: 'var(--ps-raio-botao, 8px)', padding: '9px 14px', minHeight: 40, fontWeight: 600, cursor: 'pointer',
}
const btnSugerir: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
  border: '1px solid var(--ps-borda)', color: 'var(--ps-destaque)', background: 'var(--ps-superficie)',
  borderRadius: 'var(--ps-raio-botao, 8px)', padding: '7px 12px', minHeight: 36,
  fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer',
}
