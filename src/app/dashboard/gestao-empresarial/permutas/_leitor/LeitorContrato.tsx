'use client'
// "+ Nova permuta pelo contrato": envia o(s) arquivo(s) → lê com IA → "O que o contrato diz" → "Conferir e preencher"
// → Confirmar (fn_permuta_aplicar_leitura) → abre a ficha. Nada grava antes do Confirmar (a leitura fica no documento).
import { useRef, useState, type DragEvent } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto } from '@/components/comum/EstadosTela'
import { leituraParaPayload, normalizarLeitura, TIPOS_DOC, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { T, cartao, campo, btnPrimario, btnSecundario, selo, tom } from './tokens'
import { PainelContrato, ROTA } from './PainelContrato'
import { PreviaAplicar } from './PreviaAplicar'
import { ACEITOS, enviarArquivo, lerContrato } from './api'

type Empresa = { id: string; nome: string }
type Item = { f: File; tipo: string; estado: 'fila' | 'enviando' | 'enviado' | 'repetido' | 'erro'; msg?: string; docId?: string }
type Etapa = 'enviar' | 'lendo' | 'painel' | 'previa' | 'pronto'
const ROT_TIPO: Record<string, string> = { contrato: 'Contrato', aditivo: 'Aditivo', orcamento_anexo: 'Orçamento / anexo', notificacao: 'Notificação', fichario: 'Fichário', outro: 'Outro' }
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

export function LeitorContrato({ empresas, empresaInicial, empresaTopo, onFechar, onAbrirPermuta, onCriou }: {
  empresas: Empresa[]; empresaInicial: string; onFechar: () => void; onAbrirPermuta: (permutaId: string) => void
  /** empresa selecionada no topo da tela (vazio em "Todas"/"Consolidado"); usada só para avisar quando difere da empresa dona escolhida */
  empresaTopo?: string
  /** chamado assim que a permuta é criada, para a tela de trás recarregar já (antes de fechar o painel) */
  onCriou?: (permutaId: string) => void
}) {
  const [empresa, setEmpresa] = useState(empresaInicial || empresas[0]?.id || '')
  const [itens, setItens] = useState<Item[]>([])
  const [etapa, setEtapa] = useState<Etapa>('enviar')
  const [erro, setErro] = useState<string | null>(null)
  const [arrastando, setArrastando] = useState(false)
  const [doc, setDoc] = useState<{ id: string; anexos: string[] } | null>(null)
  const [lido, setLido] = useState<{ leitura: PermutaLeituraV1; demo: boolean } | null>(null)
  const [progresso, setProgresso] = useState<string | null>(null)   // leitura em duas partes: o que está lendo agora
  const [feito, setFeito] = useState<{ permutaId: string; financeiroPendente: number; criados: Record<string, number> } | null>(null)
  const inp = useRef<HTMLInputElement>(null)

  const somar = (lista: FileList | null) => {
    if (!lista?.length) return
    setItens((x) => {
      const novos = [...lista].filter((f) => !x.some((i) => i.f.name === f.name && i.f.size === f.size))
        .map((f, k) => ({ f, tipo: x.length === 0 && k === 0 ? 'contrato' : 'orcamento_anexo', estado: 'fila' as const }))
      return [...x, ...novos]
    })
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); setArrastando(false); somar(e.dataTransfer.files) }
  const patch = (i: number, p: Partial<Item>) => setItens((x) => x.map((it, j) => (j === i ? { ...it, ...p } : it)))

  /** abre uma leitura que já existe (arquivo repetido) sem gastar de novo */
  async function abrirExistente(docId: string) {
    const { data } = await supabase.from('hub_permuta_documento').select('leitura, status').eq('id', docId).maybeSingle()
    const d = data as { leitura: unknown; status: string } | null
    if (!d?.leitura) { setErro('A leitura anterior não terminou. Descarte o arquivo antigo na ficha ou espere alguns minutos e tente de novo.'); return }
    setDoc({ id: docId, anexos: [] }); setLido({ leitura: normalizarLeitura(d.leitura), demo: false }); setEtapa('painel')
  }

  async function enviarELer() {
    if (!empresa) { setErro('Escolha a empresa dona do contrato antes de ler.'); return }
    if (!itens.length) { setErro('Escolha pelo menos o arquivo do contrato.'); return }
    setErro(null)
    let principal = doc?.id ?? null
    const anexos: string[] = doc?.anexos ?? []
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i]
      if (it.estado === 'enviado' || it.estado === 'repetido') continue
      patch(i, { estado: 'enviando', msg: undefined })
      const r = await enviarArquivo(empresa, it.f, it.tipo, { principalId: principal })
      if (r.ok) {
        patch(i, { estado: 'enviado', docId: r.documentoId })
        if (!principal) principal = r.documentoId; else anexos.push(r.documentoId)
      } else {
        patch(i, { estado: r.repetido ? 'repetido' : 'erro', msg: r.mensagem, docId: r.repetido?.documento_id })
        if (i === 0 && r.repetido) {
          if (r.repetido.status === 'aplicado' && r.repetido.permuta_id) { setErro(`${r.mensagem} Este contrato já virou permuta: abra a ficha dela.`); return }
          if (r.repetido.status === 'lido') { await abrirExistente(r.repetido.documento_id); return }
          principal = r.repetido.documento_id   // enviado/erro: lê o que já está guardado
        } else if (i === 0) { setErro(r.mensagem); return }
      }
    }
    if (!principal) return
    setDoc({ id: principal, anexos }); setEtapa('lendo')
    setProgresso(null)
    const l = await lerContrato(empresa, principal, anexos, setProgresso)
    if (!l.ok) { setErro(l.mensagem); setEtapa('enviar'); return }
    setLido({ leitura: l.leitura, demo: l.demo }); setEtapa('painel')
  }

  const titulo = etapa === 'previa' ? 'Conferir e preencher' : etapa === 'pronto' ? 'Permuta criada' : etapa === 'painel' ? 'O que o contrato diz' : 'Nova permuta pelo contrato'
  const ajuda = etapa === 'previa' ? 'ge.permutas.leitor.previa' : etapa === 'painel' ? 'ge.permutas.leitor.painel' : 'ge.permutas.leitor.abrir'

  return (
    <FormularioLateral aberto aoFechar={onFechar} titulo={titulo} ajudaChave={ajuda}
      subtitulo={etapa === 'enviar' ? 'Suba o contrato e os anexos: o sistema lê e preenche tudo para você conferir.' : undefined}>
      {erro && <div role="alert" style={{ ...cartao, background: tom(T.vermelho, 12), fontSize: T.sm, color: T.texto, marginBottom: T.s3 }}>{erro}</div>}

      {etapa === 'enviar' && (
        <div style={{ display: 'grid', gap: T.s3 }}>
          {empresas.length > 1 && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: T.s1, fontSize: T.xs, color: T.suave }}>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>Empresa dona do contrato<AjudaCampo chave="hub.permutas.empresa" rota={ROTA} /></span>
              <select value={empresa} onChange={(e) => setEmpresa(e.target.value)} style={campo}>{empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
            </label>
          )}
          {empresaTopo && empresa && empresa !== empresaTopo && (
            <div role="alert" style={{ ...cartao, background: tom(T.amarelo, 12), fontSize: T.sm, color: T.texto, display: 'flex', flexDirection: 'column', gap: T.s1 }}>
              <span>No topo você está vendo <b>{empresas.find((e) => e.id === empresaTopo)?.nome ?? 'outra empresa'}</b>, mas o contrato vai ser lido e gravado em <b>{empresas.find((e) => e.id === empresa)?.nome ?? 'a empresa escolhida'}</b>.</span>
              <span style={{ color: T.suave, fontSize: T.xs }}>Troque a empresa dona acima se não for o que você quer.</span>
            </div>
          )}
          <label onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)} onDrop={onDrop}
            style={{ border: `2px dashed ${arrastando ? T.destaque : T.borda}`, background: arrastando ? tom(T.destaque, 8) : T.sup, borderRadius: T.raioCartao, padding: T.s5, textAlign: 'center', cursor: 'pointer', display: 'block' }}>
            <input ref={inp} type="file" multiple accept={ACEITOS} onChange={(e) => { somar(e.target.files); e.target.value = '' }} style={{ display: 'none' }} />
            <strong style={{ fontSize: T.md, color: T.texto, display: 'inline-flex', alignItems: 'center' }}>Arraste o contrato aqui ou toque para escolher<AjudaCampo chave="ge.permutas.leitor.arquivos" rota={ROTA} /></strong>
            <div style={{ fontSize: T.xs, color: T.suave, marginTop: T.s1 }}>PDF, foto (JPG/PNG) ou planilha (XLSX/CSV), até 30 MB cada. Word: salve como PDF antes.</div>
          </label>

          {itens.map((it, i) => (
            <div key={`${it.f.name}-${i}`} style={{ ...cartao, display: 'grid', gridTemplateColumns: '1fr auto', gap: T.s2, alignItems: 'center' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: T.sm, color: T.texto, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.f.name}</div>
                <div style={{ fontSize: T.xs, color: T.suave }}>{kb(it.f.size)}</div>
                {it.msg && <div style={{ fontSize: T.xs, color: T.texto, marginTop: T.s1, display: 'flex', alignItems: 'center' }}>{it.msg}{it.estado === 'repetido' && <AjudaCampo chave="ge.permutas.leitor.repetido" rota={ROTA} />}</div>}
              </div>
              <div style={{ display: 'flex', gap: T.s2, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1, fontSize: T.xs, color: T.suave }}>
                  <select value={it.tipo} disabled={it.estado !== 'fila'} onChange={(e) => patch(i, { tipo: e.target.value })} style={{ ...campo, width: 'auto', minHeight: 32 }}>
                    {TIPOS_DOC.map((t) => <option key={t} value={t}>{ROT_TIPO[t]}</option>)}
                  </select>
                  <AjudaCampo chave="ge.permutas.leitor.tipo_doc" rota={ROTA} />
                </label>
                <span style={selo(it.estado === 'erro' ? T.vermelho : it.estado === 'repetido' ? T.amarelo : it.estado === 'enviado' ? T.verde : T.suave)}>
                  {{ fila: 'Na fila', enviando: 'Enviando…', enviado: 'Enviado', repetido: 'Já enviado', erro: 'Erro' }[it.estado]}
                </span>
                {it.estado === 'fila' && <button type="button" onClick={() => setItens((x) => x.filter((_, j) => j !== i))} style={{ ...btnSecundario, minHeight: 32 }}>Tirar</button>}
              </div>
            </div>
          ))}

          <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap' }}>
            <span style={{ flex: 1 }} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" onClick={enviarELer} disabled={!itens.length || itens.some((i) => i.estado === 'enviando')} style={{ ...btnPrimario, opacity: itens.length ? 1 : 0.5 }}>
                {doc ? 'Ler de novo' : 'Ler o contrato'}
              </button>
              <AjudaCampo chave="ge.permutas.leitor.ler" rota={ROTA} />
            </span>
          </div>
        </div>
      )}

      {etapa === 'lendo' && (
        <div style={{ display: 'grid', gap: T.s3 }} aria-live="polite">
          <strong style={{ fontSize: T.md, color: T.texto, display: 'inline-flex', alignItems: 'center' }}>Lendo o contrato…<AjudaCampo chave="ge.permutas.leitor.status" rota={ROTA} /></strong>
          {progresso && <span data-testid="permutas-leitor-progresso" style={{ fontSize: T.sm, color: T.texto, fontWeight: 600 }}>{progresso}</span>}
          <span style={{ fontSize: T.sm, color: T.suave }}>{progresso ? 'Contrato longo: cada parte leva até 4 minutos.' : 'Leva de 30 segundos a 3 minutos.'} Pode continuar aqui; nada é gravado na permuta antes de você conferir.</span>
          <Esqueleto linhas={8} />
        </div>
      )}

      {etapa === 'painel' && lido && (
        <div>
          <PainelContrato l={lido.leitura} demo={lido.demo} />
          <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', position: 'sticky', bottom: 0, background: T.sup, padding: `${T.s3} 0` }}>
            <button type="button" onClick={() => { setEtapa('enviar') }} style={btnSecundario}>Voltar aos arquivos</button>
            <span style={{ flex: 1 }} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" onClick={() => setEtapa('previa')} style={btnPrimario}>Conferir e preencher</button>
              <AjudaCampo chave="ge.permutas.leitor.conferir" rota={ROTA} />
            </span>
          </div>
        </div>
      )}

      {etapa === 'previa' && lido && doc && (
        <PreviaAplicar documentoId={doc.id} leitura={lido.leitura} payloadInicial={leituraParaPayload(lido.leitura)}
          onVoltar={() => setEtapa('painel')} onAplicado={(r) => { setFeito(r); setEtapa('pronto'); onCriou?.(r.permutaId) }} />
      )}

      {etapa === 'pronto' && feito && (
        <div style={{ display: 'grid', gap: T.s3 }}>
          <div style={{ ...cartao, background: tom(T.verde, 12) }}>
            <strong style={{ fontSize: T.md, color: T.texto }}>Permuta criada a partir do contrato.</strong>
            <div style={{ fontSize: T.sm, color: T.texto, marginTop: T.s2 }}>
              {[`${feito.criados?.parcelas ?? 0} parcela(s)`, `${feito.criados?.unidades ?? 0} imóvel(is)`, `${feito.criados?.partes ?? 0} parte(s)`, `${feito.criados?.obrigacoes ?? 0} obrigação(ões)`, `${feito.criados?.alertas ?? 0} alerta(s)`].join(' · ')}
            </div>
            <div style={{ fontSize: T.sm, color: T.texto, marginTop: T.s1 }}>
              {feito.financeiroPendente > 0
                ? `${feito.financeiroPendente} item(ns) foram para "Aguardando o financeiro": o financeiro decide se vira título a receber.`
                : 'Os itens financeiros vão para "Aguardando o financeiro" assim que a integração com o financeiro estiver ligada.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: T.s2 }}>
            <span style={{ flex: 1 }} />
            <button type="button" onClick={() => onAbrirPermuta(feito.permutaId)} style={btnPrimario}>Abrir a ficha</button>
          </div>
        </div>
      )}
    </FormularioLateral>
  )
}
