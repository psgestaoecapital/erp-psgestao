'use client'
// ANEXOS DO REDUTOR DE AJUSTE DO IMÓVEL (fatia 4 · UI) — RD-107 · Ato Conjunto RFB/CGIBS nº 11/2026.
// A norma exige GUARDAR a comprovação do valor inicial do redutor (laudo NBR 14653 + ART/RRT, IPTU, ITBI/ITCMD + IPCA,
// referência do ITBI, VTN do ITR, transações equivalentes) até a prescrição; na COMPRA, o adquirente deve EXIGIR e
// ARQUIVAR a documentação do vendedor pelo mesmo prazo (checklist de compra = anexos com origem "do vendedor").
// Esta UI consome a camada da fatia 3 já na main: tabela fiscal_imovel_redutor_anexo, bucket privado
// fiscal-redutor-anexos e RPCs guardadas fn_fiscal_imovel_redutor_anexo_listar/_registrar/_excluir. O arquivo sobe
// para <company_id>/<redutor_id>/<uuid>.<ext> (1º segmento = company_id, mesma trava da policy do storage); abrir usa
// link assinado de curta duração. RD-107 "não induzir a erro": o prazo de guarda "até a prescrição" NÃO é cravado em
// número — enquanto o usuário não confirmar, fica "a confirmar". RD-95: "?" em todo campo; RD-98: excluir com rastro.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/fiscal/redutor-imovel'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

export type TipoAnexo =
  | 'laudo_nbr14653' | 'iptu' | 'itbi_itcmd_ipca' | 'referencia_itbi' | 'vtn_itr' | 'transacoes_equivalentes'
  | 'documento_vendedor' | 'outro'
type OrigemAnexo = 'proprio' | 'vendedor'

const TIPO_ROTULO: Record<TipoAnexo, string> = {
  laudo_nbr14653: 'Laudo NBR 14653 (ART/RRT)',
  iptu: 'Valor venal do IPTU (01/01/2027)',
  itbi_itcmd_ipca: 'ITBI/ITCMD mais recente + IPCA',
  referencia_itbi: 'Valor de referência do ITBI',
  vtn_itr: 'VTN do ITR (rural)',
  transacoes_equivalentes: 'Transações equivalentes (01/07–31/12/2026)',
  documento_vendedor: 'Documento exigido do vendedor',
  outro: 'Outro',
}
const ORIGEM_ROTULO: Record<OrigemAnexo, string> = {
  proprio: 'Próprio imóvel (venda)',
  vendedor: 'Do vendedor (compra)',
}

type Anexo = {
  id: string
  tipo: TipoAnexo
  origem: OrigemAnexo
  anexo_path: string
  anexo_nome: string
  prazo_guarda_ate: string | null
  guarda_confirmada: boolean
  pendente_prazo: boolean
  observacao: string | null
  created_at: string
}
type RespAnexo = { ok?: boolean; erro?: string; itens?: Anexo[]; id?: string }

const MAX_BYTES = 20 * 1024 * 1024
const MIME_OK = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']

const dataBR = (s: string | null) =>
  s ? new Date(`${s}T00:00:00`).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'
const extDe = (nome: string) => {
  const p = nome.split('.')
  return p.length > 1 ? p.pop()!.toLowerCase().replace(/[^a-z0-9]/g, '') : 'bin'
}

function Selo({ texto, tom }: { texto: string; tom: 'alerta' | 'pendente' | 'ok' | 'neutro' }) {
  const cor =
    tom === 'alerta' ? 'var(--ps-vermelho, #DC2626)'
      : tom === 'pendente' ? 'var(--ps-ambar, #C8941A)'
        : tom === 'ok' ? 'var(--ps-verde, #047857)'
          : 'var(--ps-texto-suave)'
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600,
        color: cor, border: `1px solid color-mix(in srgb, ${cor} 40%, transparent)`,
        background: `color-mix(in srgb, ${cor} 8%, transparent)`,
        borderRadius: 'var(--ps-raio-campo, 8px)', padding: '2px 8px', whiteSpace: 'nowrap',
      }}
    >
      {texto}
    </span>
  )
}

export function AnexosRedutor({
  redutorId,
  redutorDescricao,
  aberto,
  aoFechar,
}: {
  redutorId: string | null
  redutorDescricao: string
  aberto: boolean
  aoFechar: () => void
}) {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [itens, setItens] = useState<Anexo[]>([])
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  // formulário de envio
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [tipo, setTipo] = useState<TipoAnexo>('laudo_nbr14653')
  const [origem, setOrigem] = useState<OrigemAnexo>('proprio')
  const [guardaConfirmada, setGuardaConfirmada] = useState(false)
  const [prazoGuarda, setPrazoGuarda] = useState('')
  const [observacao, setObservacao] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroEnvio, setErroEnvio] = useState<string | null>(null)

  // exclusão
  const [excluir, setExcluir] = useState<Anexo | null>(null)
  const [motivoExcluir, setMotivoExcluir] = useState('')
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)
  const [abrindoId, setAbrindoId] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa || !redutorId) { setItens([]); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_anexo_listar', {
      p_company_id: empresa, p_redutor_id: redutorId,
    })
    setLoading(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar os anexos agora; tente de novo.')); setItens([]); return }
    const r = (data ?? {}) as RespAnexo
    if (r.ok === false) { setErro(erroAmigavel(r.erro, 'Não foi possível carregar os anexos.')); setItens([]); return }
    setItens((r.itens ?? []) as Anexo[])
  }, [empresa, redutorId])

  useEffect(() => {
    if (aberto && redutorId) {
      setArquivo(null); setTipo('laudo_nbr14653'); setOrigem('proprio')
      setGuardaConfirmada(false); setPrazoGuarda(''); setObservacao(''); setErroEnvio(null)
      void carregar()
    }
  }, [aberto, redutorId, carregar])

  const vendedor = useMemo(() => itens.filter((a) => a.origem === 'vendedor'), [itens])
  const proprio = useMemo(() => itens.filter((a) => a.origem !== 'vendedor'), [itens])

  async function enviar() {
    setErroEnvio(null)
    if (!empresa || !redutorId) { setErroEnvio('Selecione uma empresa e um imóvel para anexar o documento.'); return }
    if (!arquivo) { setErroEnvio('Escolha o arquivo do documento para anexar.'); return }
    if (arquivo.size > MAX_BYTES) { setErroEnvio('O arquivo passa de 20 MB. Envie um arquivo menor (imagem ou PDF).'); return }
    if (arquivo.type && !MIME_OK.includes(arquivo.type)) {
      setErroEnvio('Formato não aceito. Envie imagem (JPG, PNG, WEBP, HEIC) ou PDF.'); return
    }
    if (guardaConfirmada && !prazoGuarda) {
      setErroEnvio('Para confirmar a guarda, informe até quando guardar. Sem data, deixe "a confirmar".'); return
    }
    setEnviando(true)
    const path = `${empresa}/${redutorId}/${crypto.randomUUID()}.${extDe(arquivo.name)}`
    const up = await supabase.storage.from('fiscal-redutor-anexos').upload(path, arquivo, {
      upsert: false, contentType: arquivo.type || 'application/octet-stream',
    })
    if (up.error) {
      setEnviando(false)
      setErroEnvio(erroAmigavel(up.error, 'Não foi possível enviar o arquivo agora; tente de novo.'))
      return
    }
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_anexo_registrar', {
      p_dados: {
        company_id: empresa,
        redutor_id: redutorId,
        tipo,
        origem,
        anexo_path: path,
        anexo_nome: arquivo.name,
        prazo_guarda_ate: guardaConfirmada && prazoGuarda ? prazoGuarda : null,
        guarda_confirmada: guardaConfirmada,
        observacao: observacao.trim() || null,
      },
    })
    setEnviando(false)
    if (error || (data as RespAnexo)?.ok === false) {
      // órfão no bucket (sem DELETE no storage): tenta limpar; se negado, fica sem registro
      await supabase.storage.from('fiscal-redutor-anexos').remove([path]).catch(() => {})
      setErroEnvio(erroAmigavel(error ?? (data as RespAnexo)?.erro, 'Não foi possível registrar o anexo.'))
      return
    }
    setArquivo(null); setObservacao(''); setGuardaConfirmada(false); setPrazoGuarda('')
    await carregar()
  }

  async function abrir(a: Anexo) {
    setAbrindoId(a.id); setErro(null)
    const { data, error } = await supabase.storage.from('fiscal-redutor-anexos').createSignedUrl(a.anexo_path, 60)
    setAbrindoId(null)
    if (error || !data?.signedUrl) { setErro(erroAmigavel(error, 'Não foi possível abrir o anexo agora; tente de novo.')); return }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function confirmarExclusao() {
    if (!excluir) return
    const motivo = motivoExcluir.trim()
    if (!motivo) { setErroExcluir('Informe o motivo da exclusão (fica registrado no histórico).'); return }
    setErroExcluir(null); setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_anexo_excluir', { p_id: excluir.id, p_motivo: motivo })
    setExcluindo(false)
    if (error || (data as RespAnexo)?.ok === false) {
      setErroExcluir(erroAmigavel(error ?? (data as RespAnexo)?.erro, 'Não foi possível excluir o anexo.')); return
    }
    setExcluir(null); setMotivoExcluir('')
    await carregar()
  }

  function Lista({ titulo, lista, ajudaOrigem }: { titulo: string; lista: Anexo[]; ajudaOrigem: boolean }) {
    if (lista.length === 0) return null
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: TEXTO }}>
          {titulo}
          {ajudaOrigem ? <AjudaCampo chave="fiscal.redutor_imovel.anexo_origem" rota={ROTA} /> : null}
        </div>
        {lista.map((a) => (
          <div key={a.id} style={linhaAnexo} data-testid="redutor-anexo-item">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              <span style={{ fontWeight: 600, color: TEXTO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.anexo_nome}</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <Selo texto={TIPO_ROTULO[a.tipo]} tom="neutro" />
                {a.pendente_prazo
                  ? <Selo texto="Prazo a confirmar" tom="pendente" />
                  : <Selo texto={`Guardar até ${dataBR(a.prazo_guarda_ate)}`} tom="ok" />}
              </div>
              {a.observacao ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{a.observacao}</span> : null}
            </div>
            <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', flexShrink: 0 }}>
              <button type="button" onClick={() => void abrir(a)} style={botaoSecundario} disabled={abrindoId === a.id} data-testid="redutor-anexo-abrir">
                {abrindoId === a.id ? 'Abrindo…' : 'Abrir'}
              </button>
              <button type="button" onClick={() => { setErroExcluir(null); setMotivoExcluir(''); setExcluir(a) }} style={botaoLinkDestrutivo} data-testid="redutor-anexo-excluir">
                Excluir
              </button>
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <FormularioLateral
      aberto={aberto}
      aoFechar={aoFechar}
      titulo="Anexos do redutor"
      subtitulo={redutorDescricao ? `Comprovação e documentos de ${redutorDescricao}` : 'Comprovação do valor inicial do redutor e documentos do vendedor'}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
        <div role="note" style={aviso}>
          Guarde aqui a comprovação do valor do redutor (laudo NBR 14653, IPTU, ITBI/ITCMD, VTN do ITR, transações
          equivalentes). Na <strong>compra</strong>, marque a origem “do vendedor” para a documentação que você exigiu
          dele — a norma pede guardar <strong>até a prescrição</strong>; enquanto o prazo não for definido, fica
          “a confirmar”.
        </div>

        {erro ? <div role="alert" style={alertaErro}>{erro}</div> : null}

        {/* Envio de novo anexo */}
        <div style={cartaoEnvio}>
          {erroEnvio ? <div role="alert" style={alertaErro}>{erroEnvio}</div> : null}

          <label style={campoBox}>
            <span style={campoRotulo}>
              Anexar comprovante <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.redutor_imovel.anexo" rota={ROTA} />
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
              onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
              style={inp}
              data-testid="redutor-anexo-arquivo"
            />
          </label>

          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap' }}>
            <label style={{ ...campoBox, flex: 1, minWidth: 180 }}>
              <span style={campoRotulo}>
                Tipo do documento
                <AjudaCampo chave="fiscal.redutor_imovel.anexo_tipo" rota={ROTA} />
              </span>
              <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoAnexo)} style={inp} data-testid="redutor-anexo-tipo">
                {(Object.keys(TIPO_ROTULO) as TipoAnexo[]).map((t) => (
                  <option key={t} value={t}>{TIPO_ROTULO[t]}</option>
                ))}
              </select>
            </label>
            <label style={{ ...campoBox, flex: 1, minWidth: 180 }}>
              <span style={campoRotulo}>
                Origem
                <AjudaCampo chave="fiscal.redutor_imovel.anexo_origem" rota={ROTA} />
              </span>
              <select value={origem} onChange={(e) => setOrigem(e.target.value as OrigemAnexo)} style={inp} data-testid="redutor-anexo-origem">
                <option value="proprio">{ORIGEM_ROTULO.proprio}</option>
                <option value="vendedor">{ORIGEM_ROTULO.vendedor}</option>
              </select>
            </label>
          </div>

          <label style={checkboxBox}>
            <input type="checkbox" checked={guardaConfirmada} onChange={(e) => setGuardaConfirmada(e.target.checked)} data-testid="redutor-anexo-guarda-confirmada" />
            <span style={campoRotulo}>
              Confirmar o prazo de guarda
              <AjudaCampo chave="fiscal.redutor_imovel.anexo_prazo" rota={ROTA} />
            </span>
          </label>
          {guardaConfirmada ? (
            <label style={campoBox}>
              <span style={campoRotulo}>
                Guardar até
                <AjudaCampo chave="fiscal.redutor_imovel.anexo_guardar_ate" rota={ROTA} />
              </span>
              <input type="date" value={prazoGuarda} onChange={(e) => setPrazoGuarda(e.target.value)} style={inp} data-testid="redutor-anexo-prazo" />
            </label>
          ) : (
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Sem confirmar, o prazo fica “a confirmar” (a norma diz “até a prescrição”).</span>
          )}

          <label style={campoBox}>
            <span style={campoRotulo}>
              Observação
              <AjudaCampo chave="fiscal.redutor_imovel.anexo_observacao" rota={ROTA} />
            </span>
            <input value={observacao} onChange={(e) => setObservacao(e.target.value)} style={inp} placeholder="Opcional" data-testid="redutor-anexo-observacao" />
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => void enviar()} style={botaoPrincipal} disabled={enviando || !arquivo} data-testid="redutor-anexo-enviar">
              {enviando ? 'Enviando…' : 'Anexar documento'}
            </button>
          </div>
        </div>

        {/* Lista dos anexos */}
        {loading ? (
          <div style={{ padding: 'var(--ps-space-5, 24px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        ) : itens.length === 0 ? (
          <EstadoVazio
            titulo="Nenhum documento anexado"
            descricao="Anexe acima a comprovação do valor do redutor e, na compra, os documentos exigidos do vendedor."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
            <Lista titulo="Comprovação do próprio imóvel" lista={proprio} ajudaOrigem={false} />
            <Lista titulo="Documentos do vendedor (checklist da compra)" lista={vendedor} ajudaOrigem />
          </div>
        )}
      </div>

      {excluir ? (
        <div
          role="dialog" aria-modal="true" aria-label={`Excluir o anexo ${excluir.anexo_nome}`}
          onClick={() => !excluindo && setExcluir(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 35%, transparent)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-cartao, 14px)', width: '100%', maxWidth: 440, padding: 'var(--ps-space-5, 24px)', border: `1px solid ${BORDA}`, fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}
            data-testid="redutor-anexo-excluir-modal"
          >
            <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, marginBottom: 'var(--ps-space-2, 8px)' }}>Excluir este anexo?</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, lineHeight: 1.5, marginBottom: 'var(--ps-space-4, 16px)' }}>
              O anexo “{excluir.anexo_nome}” sai da lista (exclusão com rastro; o arquivo fica guardado como trilha).
            </div>
            <label style={campoBox}>
              <span style={campoRotulo}>
                Motivo da exclusão <span style={asteriscoCor} aria-hidden>*</span>
                <AjudaCampo chave="fiscal.redutor_imovel.anexo_excluir" rota={ROTA} />
              </span>
              <input value={motivoExcluir} onChange={(e) => setMotivoExcluir(e.target.value)} style={inp} placeholder="Ex.: arquivo em duplicidade" data-testid="redutor-anexo-excluir-motivo" />
            </label>
            {erroExcluir ? <div role="alert" style={{ ...alertaErro, marginTop: 'var(--ps-space-3, 12px)' }}>{erroExcluir}</div> : null}
            <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button type="button" onClick={() => setExcluir(null)} style={botaoSecundario} disabled={excluindo}>Cancelar</button>
              <button type="button" onClick={() => void confirmarExclusao()} style={botaoDestrutivo} disabled={excluindo} data-testid="redutor-anexo-excluir-confirmar">
                {excluindo ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </FormularioLateral>
  )
}

const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF, marginTop: 4 }
const campoBox: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }
const checkboxBox: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', cursor: 'pointer' }
const campoRotulo: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }
const asteriscoCor: CSSProperties = { color: 'var(--ps-vermelho, #DC2626)' }
const linhaAnexo: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)', padding: '10px 12px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF }
const cartaoEnvio: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)', padding: 'var(--ps-space-4, 16px)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 14px)', background: 'color-mix(in srgb, var(--ps-destaque) 4%, transparent)' }
const aviso: CSSProperties = { padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-destaque) 6%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)', lineHeight: 1.5 }
const botaoPrincipal: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-destaque)' }
const botaoSecundario: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '7px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: TEXTO, background: SUPERF }
const botaoLinkDestrutivo: CSSProperties = { border: 'none', background: 'transparent', color: 'var(--ps-vermelho, #DC2626)', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', padding: '7px 8px' }
const botaoDestrutivo: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-vermelho, #DC2626)' }
const alertaErro: CSSProperties = { padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }
