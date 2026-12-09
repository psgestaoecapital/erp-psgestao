'use client'

// RD-107 · dossiê NF-e/NFC-e SC-PR, item 1 · INUTILIZAÇÃO de faixa de numeração (Ajuste SINIEF 07/2005, cláusula 14ª).
// Ação na lista de notas emitidas, só para a gerência da empresa: série, faixa, ambiente (padrão = o configurado) e
// justificativa (15–255); prévia no banco (nota registrada, nota em processamento sem número, número acima do último
// emitido, faixa acima do limite); envio SÓ com a prévia liberada e depois de um resumo de confirmação na própria tela;
// lista dos pedidos com situação, protocolo e motivo; conferir/reenviar no emissor. Nunca mostra "inutilizada" sem
// protocolo da SEFAZ e nunca afirma mais do que o banco sabe ("neste sistema").

import { useCallback, useEffect, useState } from 'react'
import { Ban, Loader2, X, CheckCircle2, AlertCircle, RefreshCw, Trash2, Send, RotateCcw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import {
  JUSTIFICATIVA_MAX, JUSTIFICATIVA_MIN, mensagemErroInutilizacao, resumoConfirmacao, caminhoConsultaInutilizacoes,
  MSG_CONFERIR_PAINEL_NFCE, MSG_SERIE_SEM_NOTA_NO_SISTEMA,
} from '@/lib/fiscal/inutilizacao'

type Previa = { ok: boolean; erro?: string; livre?: boolean; motivos?: string[]; quantidade?: number; usados?: Array<{ numero: number; status: string; serie_desconhecida?: boolean }>; faixa_ja_enviada?: boolean }
type Pedido = {
  id: string; modelo: number; serie: number; ano: number; numero_inicial: number; numero_final: number; ambiente: number
  justificativa: string; status: 'rascunho' | 'enviada' | 'inutilizada' | 'rejeitada'; protocolo: string | null
  codigo_status: number | null; motivo_status: string | null; conferir_no_emissor: boolean; criado_em: string; atualizado_em: string | null
}
type Permissao = { ok: boolean; pode?: boolean; motivo?: string | null; ambiente_nfe?: number | null; ambiente_nfce?: number | null }
type Confirmacao = { tipo: 'novo' | 'rascunho' | 'reenviar' | 'excluir'; id?: string; resumo: string }

const anoCorrente = () => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()))
const fmtDataHora = (iso: string | null) => { if (!iso) return '—'; try { return new Date(iso).toLocaleString('pt-BR') } catch { return '—' } }

// Situação: semáforo só aqui (verde concluída, amarelo aguardando/conferir, vermelho recusada).
function Situacao({ p }: { p: Pedido }) {
  const map: Record<Pedido['status'], { t: string; cor: string }> = {
    rascunho: { t: 'Rascunho', cor: 'var(--ps-texto-suave)' },
    enviada: { t: p.conferir_no_emissor ? 'Enviada — conferir no emissor' : 'Enviada', cor: 'var(--ps-amarelo)' },
    inutilizada: { t: 'Inutilizada', cor: 'var(--ps-verde)' },
    rejeitada: { t: 'Rejeitada', cor: 'var(--ps-vermelho)' },
  }
  const s = map[p.status] ?? map.rascunho
  return <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold" style={{ color: s.cor }} data-testid="inut-situacao">● {s.t}</span>
}

export default function InutilizarNumeracao({ companyId }: { companyId: string | null }) {
  const [perm, setPerm] = useState<Permissao | null>(null)
  const [aberto, setAberto] = useState(false)
  const [modelo, setModelo] = useState<55 | 65>(55)
  const [serie, setSerie] = useState('1')
  const [ini, setIni] = useState('')
  const [fim, setFim] = useState('')
  const [ambiente, setAmbiente] = useState<1 | 2>(2)
  const [justificativa, setJustificativa] = useState('')
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [confirmar, setConfirmar] = useState<Confirmacao | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro' | 'atencao'; texto: string } | null>(null)
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const ano = anoCorrente()

  // M2 + M1: quem pode (gerência) e o ambiente configurado na empresa
  useEffect(() => {
    if (!companyId) return
    let vivo = true
    void (async () => {
      const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_permissao', { p_company_id: companyId })
      if (!vivo) return
      setPerm(error ? { ok: false } : ((data ?? { ok: false }) as Permissao))
    })()
    return () => { vivo = false }
  }, [companyId])
  useEffect(() => {
    const amb = modelo === 65 ? perm?.ambiente_nfce : perm?.ambiente_nfe
    if (amb === 1 || amb === 2) setAmbiente(amb)
  }, [modelo, perm])

  const carregar = useCallback(async () => {
    if (!companyId) return
    const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_listar', { p_company_id: companyId })
    const r = (data ?? {}) as { ok?: boolean; itens?: Pedido[]; erro?: string }
    if (error || r.ok === false) { setAviso({ tipo: 'erro', texto: mensagemErroInutilizacao(error?.message ?? r.erro) }); return }
    setPedidos(r.itens ?? [])
  }, [companyId])

  useEffect(() => { if (aberto) void carregar() }, [aberto, carregar])
  // N1: ao abrir (e a cada troca de modelo/série/ambiente), avisa se o ERP não tem NENHUMA nota emitida nessa série —
  // aí o sistema não consegue conferir o que aconteceu fora dele (mesma regra do banco: maior número emitido = nulo).
  const [semNotaNaSerie, setSemNotaNaSerie] = useState(false)
  useEffect(() => {
    const ser = Number(serie)
    if (!aberto || !companyId || serie.trim() === '' || !Number.isInteger(ser) || ser < 0 || ser > 999) { setSemNotaNaSerie(false); return }
    let vivo = true
    void (async () => {
      const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_previa', {
        p_company_id: companyId, p_modelo: modelo, p_serie: ser, p_numero_inicial: 1, p_numero_final: 1, p_ambiente: ambiente,
      })
      const r = (data ?? {}) as { ok?: boolean; maior_numero_emitido?: number | null }
      if (vivo) setSemNotaNaSerie(!error && r.ok === true && r.maior_numero_emitido == null)
    })()
    return () => { vivo = false }
  }, [aberto, companyId, modelo, serie, ambiente])
  // mudar a faixa invalida a prévia e a confirmação anteriores
  useEffect(() => { setPrevia(null); setConfirmar(null) }, [modelo, serie, ini, fim, ambiente])

  const nIni = Number(ini), nFim = Number(fim), nSerie = Number(serie)
  const faixaOk = serie.trim() !== '' && Number.isInteger(nSerie) && nSerie >= 0 && nSerie <= 999
    && Number.isInteger(nIni) && Number.isInteger(nFim) && nIni >= 1 && nFim >= nIni && nFim <= 999_999_999
  const justOk = justificativa.trim().length >= JUSTIFICATIVA_MIN && justificativa.trim().length <= JUSTIFICATIVA_MAX
  // B3: só envia com a prévia exibida e liberada
  const podeEnviarNovo = !ocupado && faixaOk && justOk && previa?.livre === true

  async function rodarPrevia(f: { modelo: number; serie: number; ini: number; fim: number; ambiente: number }): Promise<Previa | null> {
    if (!companyId) return null
    const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_previa', {
      p_company_id: companyId, p_modelo: f.modelo, p_serie: f.serie, p_numero_inicial: f.ini, p_numero_final: f.fim, p_ambiente: f.ambiente,
    })
    const r = (data ?? { ok: false }) as Previa
    if (error || !r.ok) { setAviso({ tipo: 'erro', texto: mensagemErroInutilizacao(error?.message ?? r.erro) }); return null }
    return r
  }

  async function conferirFaixa() {
    if (!faixaOk) { setAviso({ tipo: 'erro', texto: 'Preencha a série (0 a 999) e a faixa: número inicial 1 ou mais e final igual ou maior que o inicial.' }); return }
    setOcupado('previa'); setAviso(null)
    try { setPrevia(await rodarPrevia({ modelo, serie: nSerie, ini: nIni, fim: nFim, ambiente })) } finally { setOcupado(null) }
  }

  async function postar(id: string, acao: 'enviar' | 'conferir' | 'reenviar') {
    setOcupado(id); setAviso(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/inutilizar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, acao }) })
      const j = (await resp.json().catch(() => ({}))) as { ok?: boolean; status?: string; protocolo?: string | null; mensagem?: string }
      if (j.status === 'inutilizada' && j.protocolo) setAviso({ tipo: 'ok', texto: `Faixa inutilizada pela SEFAZ. Protocolo ${j.protocolo}.` })
      else if (j.status === 'enviada') setAviso({ tipo: 'atencao', texto: j.mensagem ?? 'Pedido sem protocolo — use "Conferir no emissor".' })
      else setAviso({ tipo: 'erro', texto: j.mensagem ?? 'O pedido não foi concluído. Veja o motivo na lista de pedidos.' })
    } catch {
      setAviso({ tipo: 'atencao', texto: 'A conexão caiu. O pedido pode ter chegado ao emissor — use "Conferir no emissor" antes de tentar de novo.' })
    } finally { setOcupado(null); await carregar() }
  }

  async function criarEEnviar() {
    if (!companyId || !podeEnviarNovo) return
    setOcupado('criar'); setAviso(null)
    const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_registrar', {
      p_company_id: companyId, p_modelo: modelo, p_serie: nSerie, p_ano: ano,
      p_numero_inicial: nIni, p_numero_final: nFim, p_ambiente: ambiente, p_justificativa: justificativa.trim(),
    })
    const r = (data ?? {}) as { ok?: boolean; id?: string; erro?: string }
    setOcupado(null)
    if (error || !r.ok || !r.id) { setAviso({ tipo: 'erro', texto: mensagemErroInutilizacao(error?.message ?? r.erro) }); return }
    setIni(''); setFim(''); setJustificativa(''); setPrevia(null)
    await postar(r.id, 'enviar')
  }

  // "Enviar" de um rascunho da lista: confere a faixa de novo e só então mostra o resumo
  async function prepararRascunho(p: Pedido) {
    setOcupado(p.id); setAviso(null)
    try {
      const pv = await rodarPrevia({ modelo: p.modelo, serie: p.serie, ini: p.numero_inicial, fim: p.numero_final, ambiente: p.ambiente })
      if (!pv) return
      if (!pv.livre) { setAviso({ tipo: 'erro', texto: mensagemErroInutilizacao('faixa bloqueada', pv) }); return }
      setConfirmar({ tipo: 'rascunho', id: p.id, resumo: resumoConfirmacao({ modelo: p.modelo, serie: p.serie, numeroInicial: p.numero_inicial, numeroFinal: p.numero_final, ambiente: p.ambiente }) })
    } finally { setOcupado(null) }
  }

  async function excluirRascunho(id: string) {
    setOcupado(id)
    const { data, error } = await supabase.rpc('fn_fiscal_inutilizacao_remover_rascunho', { p_id: id })
    const r = (data ?? {}) as { ok?: boolean; erro?: string }
    setOcupado(null)
    if (error || !r.ok) { setAviso({ tipo: 'erro', texto: mensagemErroInutilizacao(error?.message ?? r.erro) }); return }
    setAviso({ tipo: 'ok', texto: 'EXCLUIU o rascunho.' })
    await carregar()
  }

  async function confirmarAcao() {
    const c = confirmar
    setConfirmar(null)
    if (!c) return
    if (c.tipo === 'novo') await criarEEnviar()
    else if (c.tipo === 'rascunho' && c.id) await postar(c.id, 'enviar')
    else if (c.tipo === 'reenviar' && c.id) await postar(c.id, 'reenviar')
    else if (c.tipo === 'excluir' && c.id) await excluirRascunho(c.id)
  }

  const campo = 'w-full px-3 py-2 text-[13px] rounded-lg border bg-[var(--ps-superficie)] text-[var(--ps-texto)] border-[var(--ps-borda)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-destaque)]'
  const rotulo = 'text-[11.5px] font-medium mb-1 flex items-center gap-1 text-[var(--ps-texto-suave)]'

  if (!companyId || !perm) return null
  if (!perm.pode) {
    // M2: membro comum não vê o botão — vê o motivo
    return (
      <div className="flex items-start gap-1.5 max-w-xs text-[11.5px] text-[var(--ps-texto-suave)]" data-testid="nfe-inutilizar-sem-permissao">
        <Ban size={13} className="mt-0.5 flex-shrink-0" />
        <span>{perm.motivo ?? 'Inutilizar numeração é restrito à gerência da empresa.'}</span>
        <AjudaCampo chave="fiscal.nfe.inutilizar_acao" />
      </div>
    )
  }

  return (
    <>
      <div className="flex items-center gap-1.5">
        <button type="button" data-testid="nfe-inutilizar-abrir" onClick={() => setAberto(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg border border-[var(--ps-borda)] bg-[var(--ps-superficie)] text-[var(--ps-estrutura)]">
          <Ban size={13} /> Inutilizar numeração
        </button>
        <AjudaCampo chave="fiscal.nfe.inutilizar_acao" />
      </div>

      {aberto && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" role="dialog" aria-modal="true" aria-label="Inutilizar numeração">
          <div className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--ps-fundo)] p-4 sm:p-6" data-testid="nfe-inutilizar-painel">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h2 className="text-[18px] font-semibold text-[var(--ps-estrutura)]">Inutilizar numeração</h2>
                <p className="text-[12.5px] text-[var(--ps-texto-suave)] mt-0.5">Para números da série que ficaram sem nota (pulados). A inutilização aceita pela SEFAZ não se desfaz.</p>
              </div>
              <button type="button" onClick={() => setAberto(false)} aria-label="Fechar" className="p-1.5 rounded-lg text-[var(--ps-texto-suave)]"><X size={18} /></button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className={rotulo}>Modelo <AjudaCampo chave="fiscal.nfe.inutilizar_modelo" /></span>
                <select value={modelo} onChange={(e) => setModelo(Number(e.target.value) === 65 ? 65 : 55)} className={campo} data-testid="inut-modelo">
                  <option value={55}>NF-e (55)</option>
                  <option value={65}>NFC-e (65)</option>
                </select>
              </label>
              <label className="block">
                <span className={rotulo}>Série <AjudaCampo chave="fiscal.nfe.inutilizar_serie" /></span>
                <input inputMode="numeric" value={serie} onChange={(e) => setSerie(e.target.value.replace(/\D/g, '').slice(0, 3))} className={campo} data-testid="inut-serie" />
              </label>
              <div className="block">
                <span className={rotulo}>Ano <AjudaCampo chave="fiscal.nfe.inutilizar_ano" /></span>
                <div className="px-3 py-2 text-[13px] rounded-lg border border-[var(--ps-borda)] text-[var(--ps-texto-suave)]">{ano}</div>
              </div>
              <label className="block">
                <span className={rotulo}>Número inicial <AjudaCampo chave="fiscal.nfe.inutilizar_numero_inicial" /></span>
                <input inputMode="numeric" value={ini} onChange={(e) => setIni(e.target.value.replace(/\D/g, '').slice(0, 9))} placeholder="120" className={campo} data-testid="inut-inicial" />
              </label>
              <label className="block">
                <span className={rotulo}>Número final <AjudaCampo chave="fiscal.nfe.inutilizar_numero_final" /></span>
                <input inputMode="numeric" value={fim} onChange={(e) => setFim(e.target.value.replace(/\D/g, '').slice(0, 9))} placeholder="122" className={campo} data-testid="inut-final" />
              </label>
              <label className="block">
                <span className={rotulo}>Ambiente <AjudaCampo chave="fiscal.nfe.inutilizar_ambiente" /></span>
                <select value={ambiente} onChange={(e) => setAmbiente(Number(e.target.value) === 1 ? 1 : 2)} className={campo} data-testid="inut-ambiente">
                  <option value={1}>Produção</option>
                  <option value={2}>Homologação (teste)</option>
                </select>
              </label>
              <label className="block col-span-2 sm:col-span-3">
                <span className={rotulo}>Justificativa <AjudaCampo chave="fiscal.nfe.inutilizar_justificativa" /></span>
                <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value.slice(0, JUSTIFICATIVA_MAX))} rows={2}
                  placeholder="Números pulados por rejeição da SEFAZ na emissão; nenhuma nota foi autorizada com eles."
                  className={campo} data-testid="inut-justificativa" />
                <span className="text-[11px]" style={{ color: justOk || !justificativa ? 'var(--ps-texto-suave)' : 'var(--ps-vermelho)' }}>
                  {justificativa.trim().length}/{JUSTIFICATIVA_MAX} — mínimo {JUSTIFICATIVA_MIN}
                </span>
              </label>
            </div>

            {semNotaNaSerie && (
              <div className="mt-3 rounded-lg border p-3 text-[12.5px] border-[var(--ps-borda)] bg-[var(--ps-superficie)] text-[var(--ps-texto)] flex items-start gap-1.5" data-testid="inut-serie-sem-nota">
                <AlertCircle size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--ps-amarelo)' }} />
                <span>{MSG_SERIE_SEM_NOTA_NO_SISTEMA}</span>
              </div>
            )}

            {previa && (
              <div className="mt-3 rounded-lg border p-3 text-[12.5px] border-[var(--ps-borda)] bg-[var(--ps-superficie)]" data-testid="inut-previa">
                {previa.livre ? (
                  <span className="inline-flex items-start gap-1.5" style={{ color: 'var(--ps-verde)' }}>
                    <CheckCircle2 size={14} className="mt-0.5 flex-shrink-0" />
                    Nenhuma nota registrada neste sistema usa estes números ({resumoConfirmacao({ modelo, serie: nSerie, numeroInicial: nIni, numeroFinal: nFim, ambiente })})
                  </span>
                ) : (
                  <ul className="space-y-1" style={{ color: 'var(--ps-vermelho)' }}>
                    {(previa.motivos ?? []).map((m, i) => (
                      <li key={i} className="flex items-start gap-1.5"><AlertCircle size={14} className="mt-0.5 flex-shrink-0" />{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {aviso && (
              <div className="mt-3 rounded-lg border p-3 text-[12.5px] border-[var(--ps-borda)] bg-[var(--ps-superficie)]" data-testid="inut-aviso"
                style={{ color: aviso.tipo === 'ok' ? 'var(--ps-verde)' : aviso.tipo === 'erro' ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>
                {aviso.texto}
              </div>
            )}

            {/* B3: resumo de confirmação NA TELA (sem caixa de diálogo do navegador) antes de qualquer envio, reenvio ou exclusão */}
            {confirmar && (
              <div className="mt-3 rounded-lg border-2 p-3 text-[13px] border-[var(--ps-estrutura)] bg-[var(--ps-superficie)]" data-testid="inut-confirmacao">
                <div className="flex items-center gap-1 font-semibold text-[var(--ps-estrutura)]">
                  {confirmar.tipo === 'excluir' ? 'Excluir este rascunho?' : confirmar.tipo === 'reenviar' ? 'Reenviar à SEFAZ?' : 'Enviar à SEFAZ?'}
                  <AjudaCampo chave="fiscal.nfe.inutilizar_confirmar" />
                </div>
                <p className="mt-1 text-[var(--ps-texto)]" data-testid="inut-confirmacao-resumo">{confirmar.resumo}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void confirmarAcao()} disabled={!!ocupado} data-testid="inut-confirmar"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg bg-[var(--ps-estrutura)] text-[var(--ps-contraste)] disabled:opacity-50">
                    {confirmar.tipo === 'excluir' ? <Trash2 size={13} /> : <Send size={13} />} Confirmar
                  </button>
                  <button type="button" onClick={() => setConfirmar(null)} data-testid="inut-voltar"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] rounded-lg border border-[var(--ps-borda)] text-[var(--ps-texto)]">
                    Voltar
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void conferirFaixa()} disabled={!!ocupado || !faixaOk} data-testid="inut-conferir-faixa"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg border border-[var(--ps-borda)] bg-[var(--ps-superficie)] text-[var(--ps-estrutura)] disabled:opacity-50">
                {ocupado === 'previa' ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Conferir faixa
              </button>
              <AjudaCampo chave="fiscal.nfe.inutilizar_previa" />
              <button type="button" data-testid="inut-enviar" disabled={!podeEnviarNovo}
                onClick={() => setConfirmar({ tipo: 'novo', resumo: resumoConfirmacao({ modelo, serie: nSerie, numeroInicial: nIni, numeroFinal: nFim, ambiente }) })}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg bg-[var(--ps-estrutura)] text-[var(--ps-contraste)] disabled:opacity-50">
                {ocupado === 'criar' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Enviar à SEFAZ
              </button>
              <AjudaCampo chave="fiscal.nfe.inutilizar_enviar" />
              {!previa?.livre && <span className="text-[11.5px] text-[var(--ps-texto-suave)]">Confira a faixa para liberar o envio.</span>}
            </div>

            <div className="mt-6">
              <h3 className="text-[13px] font-semibold text-[var(--ps-estrutura)] flex items-center gap-1">Pedidos de inutilização <AjudaCampo chave="fiscal.nfe.inutilizar_historico" /></h3>
              {pedidos.length === 0 ? (
                <p className="mt-2 text-[12.5px] text-[var(--ps-texto-suave)]" data-testid="inut-vazio">Nenhum pedido ainda. Preencha a faixa acima, confira e envie.</p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--ps-borda)] rounded-lg border border-[var(--ps-borda)] bg-[var(--ps-superficie)]">
                  {pedidos.map((p) => {
                    const temConsulta = caminhoConsultaInutilizacoes(p.modelo === 65 ? 65 : 55) != null
                    const resumo = resumoConfirmacao({ modelo: p.modelo, serie: p.serie, numeroInicial: p.numero_inicial, numeroFinal: p.numero_final, ambiente: p.ambiente })
                    return (
                      <li key={p.id} className="p-3 text-[12.5px]" data-testid="inut-item">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[var(--ps-texto)]">
                            {p.modelo === 65 ? 'NFC-e' : 'NF-e'} · série {p.serie} · {p.numero_inicial === p.numero_final ? `nº ${p.numero_inicial}` : `nº ${p.numero_inicial} a ${p.numero_final}`} · {p.ano} · {p.ambiente === 1 ? 'produção' : 'homologação'}
                          </span>
                          <span className="inline-flex items-center gap-1"><Situacao p={p} /><AjudaCampo chave="fiscal.nfe.inutilizar_situacao" /></span>
                        </div>
                        {p.protocolo && <div className="mt-1 text-[var(--ps-texto-suave)]">Protocolo SEFAZ: <b className="text-[var(--ps-texto)]">{p.protocolo}</b></div>}
                        {p.motivo_status && <div className="mt-1 text-[var(--ps-texto-suave)]">{p.motivo_status}</div>}
                        <div className="mt-1 text-[11px] text-[var(--ps-texto-suave)]">Justificativa: {p.justificativa} · {fmtDataHora(p.atualizado_em ?? p.criado_em)}</div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {p.status === 'rascunho' && (
                            <>
                              <button type="button" onClick={() => void prepararRascunho(p)} disabled={!!ocupado} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-semibold bg-[var(--ps-estrutura)] text-[var(--ps-contraste)] disabled:opacity-50">
                                {ocupado === p.id ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Enviar à SEFAZ
                              </button>
                              <AjudaCampo chave="fiscal.nfe.inutilizar_enviar" />
                              <button type="button" onClick={() => setConfirmar({ tipo: 'excluir', id: p.id, resumo: `Rascunho: ${resumo.replace(' — não se desfaz.', '')}. Ainda não foi enviado à SEFAZ.` })} disabled={!!ocupado} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--ps-borda)] text-[var(--ps-texto)] disabled:opacity-50">
                                <Trash2 size={12} /> Excluir rascunho
                              </button>
                              <AjudaCampo chave="fiscal.nfe.inutilizar_remover" />
                            </>
                          )}
                          {p.status === 'enviada' && temConsulta && (
                            <>
                              <button type="button" onClick={() => void postar(p.id, 'conferir')} disabled={!!ocupado} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-semibold border border-[var(--ps-borda)] text-[var(--ps-estrutura)] disabled:opacity-50">
                                {ocupado === p.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Conferir no emissor
                              </button>
                              <AjudaCampo chave="fiscal.nfe.inutilizar_conferir" />
                              <button type="button" onClick={() => setConfirmar({ tipo: 'reenviar', id: p.id, resumo: `${resumo} O sistema consulta o emissor antes e só reenvia se ele não tiver registro desta faixa.` })} disabled={!!ocupado} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] border border-[var(--ps-borda)] text-[var(--ps-texto)] disabled:opacity-50">
                                <RotateCcw size={12} /> Reenviar
                              </button>
                              <AjudaCampo chave="fiscal.nfe.inutilizar_reenviar" />
                            </>
                          )}
                          {p.status === 'enviada' && !temConsulta && (
                            <span className="text-[11.5px] text-[var(--ps-texto-suave)]">{MSG_CONFERIR_PAINEL_NFCE}</span>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
