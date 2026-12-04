'use client'
// "Subir aditivo/anexo" na ficha: lê o aditivo, mostra o que muda (antes → depois, com a cláusula) e aplica SÓ as linhas
// aceitas (fn_permuta_aditivo_aplicar guarda o antes/depois no histórico do aditivo).
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto } from '@/components/comum/EstadosTela'
import { diffAditivo, type ContratoVigente, type LinhaDiff, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { T, cartao, btnPrimario, btnSecundario, selo, tom } from './tokens'
import { ROTA } from './PainelContrato'
import { ACEITOS, aplicarAditivo, enviarArquivo, lerContrato } from './api'

const CAMPOS_VIGENTES = 'company_id, documento_id, numero_contrato, data_assinatura, valor_total, valor_permuta, valor_dinheiro, valor_total_em_indice, indice_reajuste, indice_base_mes, indice_base_valor, entrega_imovel_prevista, tolerancia_entrega_dias, prazo_execucao_inicio, prazo_execucao_fim, multa_mora_pct, juros_mora_pct_am, multa_rescisao_pct, pct_permuta_por_nota, pct_dinheiro_por_nota, foro'
const fmt = (v: LinhaDiff['antes']) => (v == null || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : typeof v === 'number' ? v.toLocaleString('pt-BR') : /^\d{4}-\d{2}-\d{2}/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : v)

export function AditivoLeitor({ permutaId, onFechar, onAplicado }: { permutaId: string; onFechar: () => void; onAplicado: () => void }) {
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [etapa, setEtapa] = useState<'escolher' | 'lendo' | 'diff' | 'feito'>('escolher')
  const [erro, setErro] = useState<string | null>(null)
  const [docId, setDocId] = useState<string | null>(null)
  const [leitura, setLeitura] = useState<PermutaLeituraV1 | null>(null)
  const [linhas, setLinhas] = useState<LinhaDiff[]>([])
  const [gravando, setGravando] = useState(false)

  async function ler() {
    if (!arquivo) { setErro('Escolha o arquivo do aditivo ou anexo.'); return }
    setErro(null)
    const { data: vig } = await supabase.from('hub_permuta').select(CAMPOS_VIGENTES).eq('id', permutaId).maybeSingle()
    const v = vig as (ContratoVigente & { company_id: string; documento_id: string | null }) | null
    if (!v) { setErro('Não encontramos a permuta com o seu acesso. Feche a ficha, atualize a lista e tente de novo.'); return }
    const { data: uns } = await supabase.from('hub_permuta_unidade').select('id, unidade, edificio, vagas, valor, entrega_prevista, area_privativa_m2').eq('permuta_id', permutaId).is('deleted_at', null)
    let id = docId
    if (!id) {
      const r = await enviarArquivo(v.company_id, arquivo, 'aditivo', { permutaId, principalId: v.documento_id })
      if (!r.ok) {
        if (r.repetido?.documento_id && r.repetido.status !== 'aplicado') id = r.repetido.documento_id
        else { setErro(r.mensagem); return }
      } else id = r.documentoId
      setDocId(id)
    }
    setEtapa('lendo')
    const l = await lerContrato(v.company_id, id)
    if (!l.ok) { setErro(l.mensagem); setEtapa('escolher'); return }
    setLeitura(l.leitura)
    setLinhas(diffAditivo({ ...v, unidades: (uns as ContratoVigente['unidades']) ?? [] }, l.leitura))
    setEtapa('diff')
  }

  async function aplicar() {
    if (!docId || !leitura) return
    setGravando(true); setErro(null)
    const r = await aplicarAditivo(docId, permutaId, linhas, leitura)
    setGravando(false)
    if (!r.ok) { setErro(r.mensagem); return }
    setEtapa('feito'); onAplicado()
  }

  return (
    <FormularioLateral aberto aoFechar={onFechar} titulo="Aditivo ou anexo" ajudaChave="ge.permutas.leitor.aditivo_subir"
      subtitulo="O sistema lê o aditivo e mostra só o que muda; você aceita ou recusa linha por linha.">
      {erro && <div role="alert" style={{ ...cartao, background: tom(T.vermelho, 12), fontSize: T.sm, color: T.texto, marginBottom: T.s3 }}>{erro}</div>}

      {etapa === 'escolher' && (
        <div style={{ display: 'grid', gap: T.s3 }}>
          <label style={{ ...cartao, borderStyle: 'dashed', textAlign: 'center', cursor: 'pointer', display: 'block' }}>
            <input type="file" accept={ACEITOS} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} style={{ display: 'none' }} />
            <strong style={{ fontSize: T.sm, color: T.texto, display: 'inline-flex', alignItems: 'center' }}>{arquivo ? arquivo.name : 'Toque para escolher o aditivo (PDF, foto ou planilha)'}<AjudaCampo chave="ge.permutas.leitor.aditivo_subir" rota={ROTA} /></strong>
          </label>
          <div style={{ display: 'flex' }}><span style={{ flex: 1 }} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button type="button" disabled={!arquivo} onClick={ler} style={{ ...btnPrimario, opacity: arquivo ? 1 : 0.5 }}>Ler o aditivo</button><AjudaCampo chave="ge.permutas.leitor.ler" rota={ROTA} /></span>
          </div>
        </div>
      )}

      {etapa === 'lendo' && <div style={{ display: 'grid', gap: T.s3 }} aria-live="polite"><strong style={{ fontSize: T.md }}>Lendo o aditivo…</strong><Esqueleto linhas={5} /></div>}

      {etapa === 'diff' && leitura && (
        <div style={{ display: 'grid', gap: T.s3 }}>
          <h3 style={{ margin: 0, fontSize: T.sm, color: T.suave, display: 'inline-flex', alignItems: 'center' }}>O que muda no contrato<AjudaCampo chave="ge.permutas.leitor.aditivo_diff" rota={ROTA} /></h3>
          {linhas.length === 0 && <div style={cartao}>O aditivo não muda nenhum campo cadastrado. Ele fica guardado nos documentos da permuta{leitura.alertas.length ? ' e os alertas dele entram na ficha' : ''}.</div>}
          {linhas.map((l, i) => (
            <label key={i} style={{ ...cartao, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: T.s3, alignItems: 'center', opacity: l.aceitar ? 1 : 0.6 }}>
              <input type="checkbox" checked={l.aceitar} onChange={(e) => setLinhas((x) => x.map((y, j) => (j === i ? { ...y, aceitar: e.target.checked } : y)))} style={{ width: 20, height: 20 }} />
              <span>
                <span style={{ fontSize: T.xs, color: T.suave, display: 'inline-flex', alignItems: 'center' }}>{l.rotulo}{l.alvo === 'unidade' ? ' (imóvel)' : ''}{l.clausula ? ` · cláusula ${l.clausula}` : ''}<AjudaCampo chave="ge.permutas.leitor.aditivo_diff" rota={ROTA} /></span>
                <span style={{ display: 'block', fontSize: T.sm, color: T.texto }}><s style={{ color: T.suave }}>{fmt(l.antes)}</s> → <strong>{fmt(l.depois)}</strong></span>
              </span>
            </label>
          ))}
          {leitura.alertas.map((a, i) => <div key={`a${i}`} style={selo(a.severidade === 'critico' ? T.vermelho : T.amarelo)}>{a.descricao}</div>)}
          <div style={{ display: 'flex', gap: T.s2 }}>
            <button type="button" onClick={onFechar} style={btnSecundario}>Cancelar</button><span style={{ flex: 1 }} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" disabled={gravando} onClick={aplicar} style={btnPrimario}>{gravando ? 'Aplicando…' : `Aplicar ${linhas.filter((l) => l.aceitar).length} mudança(s)`}</button>
              <AjudaCampo chave="ge.permutas.leitor.aditivo_aplicar" rota={ROTA} />
            </span>
          </div>
        </div>
      )}

      {etapa === 'feito' && (
        <div style={{ display: 'grid', gap: T.s3 }}>
          <div style={{ ...cartao, background: tom(T.verde, 12), fontSize: T.sm }}>Aditivo aplicado. O antes e o depois ficaram no histórico de aditivos da ficha.</div>
          <div style={{ display: 'flex' }}><span style={{ flex: 1 }} /><button type="button" onClick={onFechar} style={btnPrimario}>Voltar à ficha</button></div>
        </div>
      )}
    </FormularioLateral>
  )
}
