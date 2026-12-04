'use client'

// RD-41 Fase A · Anexar contrato assinado (PDF/JPG/PNG/WebP, ate 10MB).
// Linguagem UX: ANEXOU / BAIXOU / REMOVEU contrato.
// Fase B (IA) preenchera ia_extraido em outra entrega.

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

// Card de anexo exibido nas telas/modais de contrato — rota de ajuda fixa (RD-95).
const ROTA_AJUDA = '/dashboard/contratos'

// RD-106: cor só por token PS (hex apenas como fallback dentro de var()); color-mix preserva o alfa exato.
const ESTRUTURA = 'var(--ps-estrutura, #3D2314)'
const DESTAQUE = 'var(--ps-destaque, #C8941A)'
const DESTAQUE_ESCURO = 'var(--ps-destaque-escuro, #854F0B)'
const VERDE = 'var(--ps-verde, #3B6D11)'
const VERMELHO = 'var(--ps-vermelho, #A32D2D)'
const VERMELHO_SUAVE = 'var(--ps-vermelho-suave, #FCEBEB)'
const AMARELO = 'var(--ps-amarelo, #BA7517)'
const SUPERFICIE = 'var(--ps-superficie, #FFFFFF)'
const FUNDO = 'var(--ps-fundo, #FAF7F2)'
const estruturaAlfa = (p: number) => `color-mix(in srgb, var(--ps-estrutura, #3D2314) ${p}%, transparent)`
const verdeAlfa = (p: number) => `color-mix(in srgb, var(--ps-verde, #3B6D11) ${p}%, transparent)`
const destaqueAlfa = (p: number) => `color-mix(in srgb, var(--ps-destaque, #C8941A) ${p}%, transparent)`
const vermelhoAlfa = (p: number) => `color-mix(in srgb, var(--ps-vermelho, #A32D2D) ${p}%, transparent)`
const amareloAlfa = (p: number) => `color-mix(in srgb, var(--ps-amarelo, #BA7517) ${p}%, transparent)`

interface ArquivoRow {
  id: string
  contrato_id: string
  company_id: string
  tipo: string
  nome_arquivo: string
  storage_path: string
  tamanho_bytes: number | null
  mime_type: string | null
  enviado_em: string
}

interface Props {
  companyId: string
  contratoId: string
  // #59 · na SOLICITAÇÃO o comercial anexa modelos/prints de referência como 'outro' — só 'contrato'/'contrato_assinado'
  // conta para ativar (fn_contrato_mudar_status), então o anexo da solicitação nunca libera a ativação.
  tipo?: 'contrato_assinado' | 'outro'
  titulo?: string
  // P2 (CEO 11/11): informa quantos anexos ASSINADOS ('contrato'/'contrato_assinado') existem,
  // para o modal mostrar/esconder o selo "Contrato não anexado" em tempo real.
  onContagemAssinados?: (n: number) => void
}

// anexos que contam como "contrato assinado" (mesmo critério do fn_contrato_mudar_status)
const TIPOS_ASSINADO = ['contrato', 'contrato_assinado']

const BUCKET = 'contratos-assinados'
const MIME_OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 10 * 1024 * 1024

function fmtTamanho(b: number | null): string {
  if (!b) return '—'
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

function fmtData(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function sanitizar(nome: string): string {
  return nome.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}

export default function ContratoArquivos({ companyId, contratoId, tipo = 'contrato_assinado', titulo, onContagemAssinados }: Props) {
  const [lista, setLista] = useState<ArquivoRow[]>([])
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [progresso, setProgresso] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [arrastando, setArrastando] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const carregar = useCallback(async () => {
    setCarregando(true)
    const { data, error } = await supabase
      .from('erp_contratos_arquivos')
      .select('id, contrato_id, company_id, tipo, nome_arquivo, storage_path, tamanho_bytes, mime_type, enviado_em')
      .eq('contrato_id', contratoId)
      .order('enviado_em', { ascending: false })
    setCarregando(false)
    if (error) { setErro(error.message); return }
    const rows = (data as ArquivoRow[]) ?? []
    setLista(rows)
    onContagemAssinados?.(rows.filter((r) => TIPOS_ASSINADO.includes(r.tipo)).length)
  }, [contratoId, onContagemAssinados])

  useEffect(() => { void carregar() }, [carregar])

  async function anexar(file: File) {
    setErro(null)
    if (!MIME_OK.includes(file.type)) {
      setErro('Aceita só PDF, JPG, PNG ou WebP.')
      return
    }
    if (file.size > MAX_BYTES) {
      setErro(`Arquivo grande demais (${fmtTamanho(file.size)}) — máximo 10 MB.`)
      return
    }
    setEnviando(true)
    setProgresso(`Anexando ${file.name}…`)
    const nomeSeguro = sanitizar(file.name)
    const path = `${companyId}/${contratoId}/${Date.now()}_${nomeSeguro}`
    const up = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
    })
    if (up.error) {
      setEnviando(false); setProgresso(null)
      setErro('Não consegui anexar: ' + up.error.message)
      return
    }
    const ins = await supabase.from('erp_contratos_arquivos').insert({
      contrato_id: contratoId,
      company_id: companyId,
      tipo,
      nome_arquivo: file.name,
      storage_path: path,
      tamanho_bytes: file.size,
      mime_type: file.type,
    })
    setEnviando(false); setProgresso(null)
    if (ins.error) {
      // rollback: remove blob orfao
      await supabase.storage.from(BUCKET).remove([path])
      setErro('Não consegui registrar o anexo: ' + ins.error.message)
      return
    }
    await carregar()
  }

  async function baixar(row: ArquivoRow) {
    setErro(null)
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(row.storage_path, 60)
    if (error || !data?.signedUrl) {
      setErro('Não consegui gerar o link de download: ' + (error?.message ?? 'sem URL'))
      return
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function remover(row: ArquivoRow) {
    if (!confirm(`Remover "${row.nome_arquivo}"? Essa ação não dá pra desfazer.`)) return
    setErro(null)
    const { error: errStorage } = await supabase.storage.from(BUCKET).remove([row.storage_path])
    if (errStorage) {
      setErro('Não consegui remover do storage: ' + errStorage.message)
      return
    }
    const { error: errRow } = await supabase.from('erp_contratos_arquivos').delete().eq('id', row.id)
    if (errRow) {
      setErro('Removi o arquivo mas falhei no registro: ' + errRow.message)
      return
    }
    await carregar()
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setArrastando(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void anexar(f)
  }

  return (
    <div style={{ marginTop: 8 }}>
      <label style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>
        {titulo ?? 'Contrato assinado'}<AjudaCampo chave="ge.contrato.anexo" rota={ROTA_AJUDA} />
      </label>

      <div
        onDragOver={(e) => { e.preventDefault(); setArrastando(true) }}
        onDragLeave={() => setArrastando(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        data-ajuda="ge.contrato.anexo"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click() }}
        style={{
          border: `1.5px dashed ${arrastando ? DESTAQUE : estruturaAlfa(30)}`,
          borderRadius: 8,
          padding: '18px 16px',
          textAlign: 'center',
          background: arrastando ? destaqueAlfa(8) : estruturaAlfa(2),
          cursor: enviando ? 'wait' : 'pointer',
          opacity: enviando ? 0.6 : 1,
          transition: 'all 0.15s',
        }}
      >
        <div style={{ fontSize: 13, color: ESTRUTURA, fontWeight: 500 }}>
          {enviando ? (progresso ?? 'Anexando…') : tipo === 'outro' ? 'Arraste o arquivo aqui ou clique para escolher' : 'Arraste o contrato aqui ou clique para escolher'}
        </div>
        <div style={{ fontSize: 11, color: estruturaAlfa(55), marginTop: 4 }}>
          PDF, JPG, PNG ou WebP — até 10 MB
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void anexar(f)
            e.target.value = ''
          }}
        />
      </div>

      {erro && (
        <div style={{ background: VERMELHO_SUAVE, color: VERMELHO, padding: '8px 12px', borderRadius: 6, marginTop: 10, fontSize: 12 }}>
          {erro}
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        {carregando ? (
          <div style={{ fontSize: 12, color: estruturaAlfa(55), padding: '8px 0' }}>Carregando anexos…</div>
        ) : lista.length === 0 ? (
          <div style={{ fontSize: 12, color: estruturaAlfa(55), padding: '10px 0', fontStyle: 'italic' }}>
            {tipo === 'outro' ? 'Nenhum arquivo anexado ainda.' : 'Nenhum contrato anexado ainda.'}
          </div>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {lista.map((row) => (
              <li
                key={row.id}
                style={{
                  background: SUPERFICIE,
                  border: `0.5px solid ${estruturaAlfa(18)}`,
                  borderRadius: 6,
                  padding: '10px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontSize: 13, color: ESTRUTURA, fontWeight: 500, wordBreak: 'break-word' }}>
                    {row.nome_arquivo}
                  </div>
                  <div style={{ fontSize: 11, color: estruturaAlfa(55), marginTop: 2 }}>
                    {row.tipo !== 'contrato_assinado' ? 'Referência / modelo · ' : ''}{fmtTamanho(row.tamanho_bytes)} · ANEXOU em {fmtData(row.enviado_em)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void baixar(row)}
                  style={{ background: DESTAQUE, color: ESTRUTURA, border: 'none', padding: '6px 14px', borderRadius: 5, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  Baixar
                </button>
                <button
                  type="button"
                  onClick={() => void remover(row)}
                  style={{ background: 'transparent', color: VERMELHO, border: `0.5px solid ${vermelhoAlfa(40)}`, padding: '6px 12px', borderRadius: 5, fontSize: 12, cursor: 'pointer' }}
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
