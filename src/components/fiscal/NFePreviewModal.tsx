'use client'

import { useState, useEffect, useCallback } from 'react'
import { authFetch } from '@/lib/authFetch'
import { calcularImpostos } from '@/lib/fiscal/nfe-calc-impostos'
import { baixarEspelhoNFePdf, type EspelhoNota } from '@/lib/fiscal/espelhoPdf'
import { supabase } from '@/lib/supabase'
import { X, Loader2, Trash2, FileCheck, AlertTriangle, ExternalLink } from 'lucide-react'
import { esperaConsulta } from '@/lib/fiscal/consultaRetorno'
import { traduzirRejeicaoSefaz } from '@/lib/fiscal/rejeicoes-sefaz'

interface Props {
  open: boolean
  onClose: () => void
  companyId: string
  erpReceberId: string
  valor?: number
  onSucesso?: (nfeId: string) => void
}

interface ProdutoOpcao {
  id: string
  codigo: string
  nome: string
  ncm: string | null
  cfop_venda: string | null
  unidade: string | null
  preco_venda: number | null
  aliquota_icms: number | null
  aliquota_ipi: number | null
  aliquota_pis: number | null
  aliquota_cofins: number | null
}

interface ItemSelecionado {
  produtoId: string
  produtoNome: string
  ncm: string
  cfop: string
  unidade: string
  precoVenda: number
  precoUnitario: number
  quantidade: number
  aliquotaIcms?: number
  aliquotaIpi?: number
  aliquotaPis?: number
  aliquotaCofins?: number
}

interface RespostaEmissao {
  ok?: boolean
  nfeId?: string
  status?: string
  numero?: string
  chave?: string
  xmlUrl?: string
  danfeUrl?: string
  motivoRejeicao?: string
  ambiente?: string
  mensagem?: string
  // #11424 (revisão) · alerta VISÍVEL do crédito de ICMS do Simples (mês não lançado → usou o último valor conhecido).
  avisoCreditoSN?: string | null
}

// NFE-EMISSAO: 'processando' é um estado PRÓPRIO (não é rejeição) — a Focus é assíncrona e a nota
// pode ficar autorizando por alguns segundos/minutos. Nunca rotular processando como rejeitada.
type Status = 'preview' | 'enviando' | 'consultando' | 'autorizada' | 'rejeitada' | 'processando'

export default function NFePreviewModal(props: Props) {
  const [status, setStatus] = useState<Status>('preview')
  const [produtos, setProdutos] = useState<ProdutoOpcao[]>([])
  const [itens, setItens] = useState<ItemSelecionado[]>([])
  const [naturezaOp, setNaturezaOp] = useState('Venda de mercadoria')
  // indFinal escolhido NA VENDA · null = automático (o servidor deriva do indIEDest do destinatário).
  // O operador marca/desmarca quando for diferente do padrão (ex.: contribuinte comprando p/ consumo).
  const [consumidorFinal, setConsumidorFinal] = useState<boolean | null>(null)
  const [resposta, setResposta] = useState<RespostaEmissao | null>(null)
  const [nfeId, setNfeId] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  // #9724 (decisão B) · espelho em PDF da nota montada (sob demanda, sem transmitir/numerar)
  const [baixandoEspelho, setBaixandoEspelho] = useState(false)

  const carregarProdutos = useCallback(async () => {
    const { data } = await supabase
      .from('erp_produtos')
      .select(
        'id, codigo, nome, ncm, cfop_venda, unidade, preco_venda, aliquota_icms, aliquota_ipi, aliquota_pis, aliquota_cofins'
      )
      .eq('company_id', props.companyId)
      .eq('ativo', true)
      .order('nome')
    setProdutos((data ?? []) as ProdutoOpcao[])
  }, [props.companyId])

  useEffect(() => {
    if (props.open) {
      setStatus('preview')
      setItens([])
      setResposta(null)
      setNfeId(null)
      setErro(null)
      carregarProdutos()
    }
  }, [props.open, carregarProdutos])

  function adicionarProduto(prodId: string) {
    const prod = produtos.find((p) => p.id === prodId)
    if (!prod) return
    setItens((prev) => [
      ...prev,
      {
        produtoId: prod.id,
        produtoNome: prod.nome,
        ncm: prod.ncm ?? '',
        cfop: prod.cfop_venda ?? '5102',
        unidade: prod.unidade ?? 'UN',
        precoVenda: Number(prod.preco_venda ?? 0),
        precoUnitario: Number(prod.preco_venda ?? 0),
        quantidade: 1,
        aliquotaIcms: prod.aliquota_icms ?? undefined,
        aliquotaIpi: prod.aliquota_ipi ?? undefined,
        aliquotaPis: prod.aliquota_pis ?? undefined,
        aliquotaCofins: prod.aliquota_cofins ?? undefined,
      },
    ])
  }

  const impostos = calcularImpostos(
    itens.map((i) => ({
      codigo: i.produtoId,
      descricao: i.produtoNome,
      ncm: i.ncm,
      cfop: i.cfop,
      unidade: i.unidade,
      quantidade: i.quantidade,
      valorUnitario: i.precoUnitario,
      valorTotal: i.precoUnitario * i.quantidade,
      icms: { aliquota: i.aliquotaIcms },
      ipi: { aliquota: i.aliquotaIpi },
      pis: { aliquota: i.aliquotaPis },
      cofins: { aliquota: i.aliquotaCofins },
    }))
  )

  async function pollStatus(id: string, attempt: number) {
    const espera = esperaConsulta(attempt)
    if (espera === null) {
      // Ainda processando após o polling (~2 min, #2946): NÃO é rejeição (RD-51). Mostra estado "processando"
      // com opção de consultar de novo; o cron também reconsulta em background.
      setStatus('processando')
      return
    }
    await new Promise((r) => setTimeout(r, espera))
    try {
      const r = await authFetch(`/api/fiscal/nfe/consultar/${id}`)
      const json = (await r.json()) as RespostaEmissao
      if (json.status === 'autorizada') {
        setResposta((prev) => ({ ...(prev ?? {}), ...json }))
        setStatus('autorizada')
        props.onSucesso?.(id)
      } else if (json.status === 'rejeitada' || json.status === 'denegada') {
        setResposta((prev) => ({ ...(prev ?? {}), ...json }))
        setErro(traduzirRejeicaoSefaz(json.motivoRejeicao))   // RD-107 SC-PR 2c · o que aconteceu + o que fazer
        setStatus('rejeitada')
      } else {
        pollStatus(id, attempt + 1)
      }
    } catch {
      pollStatus(id, attempt + 1)
    }
  }

  // NFE-EMISSAO: consultar sob demanda (botão no estado "processando"). Reusa a mesma rota de consulta.
  function consultarAgora() {
    const id = nfeId ?? resposta?.nfeId
    if (!id) return
    setStatus('consultando')
    void pollStatus(id, 0)
  }

  // Corpo da emissão — reaproveitado na emissão e no espelho (apenasPrevia), para o PDF refletir
  // exatamente o que seria transmitido (sem cálculo paralelo).
  function corpoEmissao(): Record<string, unknown> {
    return {
      companyId: props.companyId,
      erpReceberId: props.erpReceberId,
      // undefined → servidor deriva do indIEDest; marcado/desmarcado → decisão explícita do operador
      consumidorFinal: consumidorFinal ?? undefined,
      overrides: {
        naturezaOperacao: naturezaOp,
        finalidade: 'normal',
        itens: itens.map((i) => ({
          produtoId: i.produtoId,
          quantidade: i.quantidade,
          valorUnitarioOverride: i.precoUnitario,
        })),
      },
    }
  }

  // #9724 (decisão B) · baixa o PDF da nota MONTADA marcada "PRÉVIA — SEM VALOR FISCAL".
  // Monta a nota no servidor (apenasPrevia=true): não transmite, não consome numeração/série.
  async function baixarEspelho() {
    if (itens.length === 0) { setErro('Adicione pelo menos 1 produto'); return }
    setBaixandoEspelho(true)
    setErro(null)
    try {
      const r = await authFetch('/api/fiscal/nfe/emitir', {
        method: 'POST',
        body: JSON.stringify({ ...corpoEmissao(), apenasPrevia: true }),
      })
      const json = await r.json()
      if (!r.ok || json?.ok === false || !json?.previa?.nota) {
        setErro(json?.mensagem ?? json?.motivoRejeicao ?? 'Não foi possível montar o espelho da nota.')
        return
      }
      await baixarEspelhoNFePdf(json.previa.nota as EspelhoNota, {
        empresa: null,
        emitidoEmISO: new Date().toISOString(),
        modelo: 'nfe55',
        informacoesComplementares: json.previa.informacoesComplementares ?? null,
      })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao gerar o espelho em PDF')
    } finally {
      setBaixandoEspelho(false)
    }
  }

  async function emitir() {
    if (itens.length === 0) {
      setErro('Adicione pelo menos 1 produto')
      return
    }
    setStatus('enviando')
    setErro(null)
    try {
      const r = await authFetch('/api/fiscal/nfe/emitir', {
        method: 'POST',
        body: JSON.stringify(corpoEmissao()),
      })
      const json = (await r.json()) as RespostaEmissao
      // Só falha de verdade (HTTP != 2xx) é erro de emissão. NÃO usar json.ok aqui: a Focus
      // devolve ok=false quando a nota está apenas 'processando' — e isso NÃO é rejeição.
      if (!r.ok) {
        setErro(json.mensagem ?? json.motivoRejeicao ?? 'Falha ao emitir a NFe')
        setStatus('rejeitada')
        return
      }
      setResposta(json)
      if (json.nfeId) setNfeId(json.nfeId)
      if (json.status === 'autorizada') {
        setStatus('autorizada')
        if (json.nfeId) props.onSucesso?.(json.nfeId)
      } else if (json.status === 'rejeitada' || json.status === 'denegada') {
        setErro(traduzirRejeicaoSefaz(json.motivoRejeicao))   // RD-107 SC-PR 2c · o que aconteceu + o que fazer
        setStatus('rejeitada')
      } else if (json.status === 'processando') {
        setStatus('consultando')
        if (json.nfeId) void pollStatus(json.nfeId, 0)
      } else if (json.nfeId) {
        // status desconhecido mas a nota existe → trata como processando (consulta), nunca como rejeição
        setStatus('consultando')
        void pollStatus(json.nfeId, 0)
      } else {
        setErro(json.mensagem ?? 'Resposta inesperada do provedor')
        setStatus('rejeitada')
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro')
      setStatus('rejeitada')
    }
  }

  if (!props.open) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="px-5 py-4 border-b border-[#3D2314]/10 flex items-center justify-between sticky top-0 bg-white z-10">
          <h2 className="text-[15px] font-medium text-[#3D2314]">Emitir NFe Produto</h2>
          <button
            type="button"
            onClick={props.onClose}
            disabled={status === 'enviando' || status === 'consultando'}
            className="text-[#3D2314]/60 hover:text-[#3D2314] disabled:opacity-30"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {status === 'preview' && (
            <>
              {produtos.length === 0 && (
                <div className="bg-[#FCEBEB] border border-[#E8A6A5] rounded-lg p-3 text-[12px] text-[#791F1F]">
                  Nenhum produto cadastrado nesta empresa · cadastre em /dashboard/cadastros/produtos primeiro
                </div>
              )}

              <div>
                <label className="text-[12px] font-medium text-[#3D2314] block mb-1.5">
                  Natureza da operacao
                </label>
                <input
                  type="text"
                  value={naturezaOp}
                  onChange={(e) => setNaturezaOp(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C8941A]/40"
                />
              </div>

              {/* indFinal · Lei 12.741 e ICMS. Default automático pelo cadastro (indIEDest); marque só
                  quando for diferente (ex.: contribuinte comprando para consumo próprio). */}
              <label className="flex items-center gap-2 text-[12.5px] text-[#3D2314] cursor-pointer">
                <input
                  type="checkbox"
                  checked={consumidorFinal === true}
                  onChange={(e) => setConsumidorFinal(e.target.checked ? true : false)}
                  className="accent-[#C8941A]"
                />
                Operação a consumidor final
                <span className="text-[11px] text-[#3D2314]/55">
                  {consumidorFinal === null ? '(automático pelo cadastro)' : 'escolha manual'}
                </span>
              </label>

              <div>
                <label className="text-[12px] font-medium text-[#3D2314] block mb-1.5">
                  Adicionar produto
                </label>
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      adicionarProduto(e.target.value)
                      e.target.value = ''
                    }
                  }}
                  className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg bg-white"
                  defaultValue=""
                >
                  <option value="" disabled>
                    Selecione um produto...
                  </option>
                  {produtos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome} · NCM {p.ncm ?? '—'} · R$ {Number(p.preco_venda ?? 0).toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>

              {itens.length > 0 && (
                <div className="border border-[#3D2314]/10 rounded-lg overflow-hidden">
                  <table className="w-full text-[12px]">
                    <thead className="bg-[#3D2314]/5 text-[11px] text-[#3D2314]/70">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Produto</th>
                        <th className="text-right px-3 py-2 font-medium">Qtd</th>
                        <th className="text-right px-3 py-2 font-medium">Valor unit.</th>
                        <th className="text-right px-3 py-2 font-medium">Total</th>
                        <th className="text-right px-3 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {itens.map((item, idx) => (
                        <tr key={idx} className="border-t border-[#3D2314]/8">
                          <td className="px-3 py-2">{item.produtoNome}</td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={item.quantidade}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value) || 0
                                setItens((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, quantidade: v } : it))
                                )
                              }}
                              className="w-16 px-2 py-1 text-[12px] border border-[#3D2314]/15 rounded text-right"
                            />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={item.precoUnitario}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value) || 0
                                setItens((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, precoUnitario: v } : it))
                                )
                              }}
                              className="w-20 px-2 py-1 text-[12px] border border-[#3D2314]/15 rounded text-right"
                            />
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">
                            R$ {(item.precoUnitario * item.quantidade).toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setItens((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              <Trash2 size={13} className="text-[#C94544]" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {itens.length > 0 && (
                <div className="bg-[#FAEEDA] border border-[#E8C387] rounded-lg p-3 text-[12px] text-[#633806] space-y-0.5">
                  <div className="flex justify-between">
                    <span>Produtos:</span>
                    <span className="tabular-nums font-medium">R$ {impostos.valorProdutos.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>ICMS (por dentro):</span>
                    <span className="tabular-nums">R$ {impostos.valorIcms.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>IPI (por fora):</span>
                    <span className="tabular-nums">R$ {impostos.valorIpi.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[13px] pt-1 border-t border-[#E8C387]">
                    <span>TOTAL NOTA:</span>
                    <span className="tabular-nums">R$ {impostos.valorTotalNota.toFixed(2)}</span>
                  </div>
                </div>
              )}

              {erro && (
                <div className="text-[12px] text-[#791F1F] bg-[#FCEBEB] p-2.5 rounded-lg">{erro}</div>
              )}

              {/* #11424 (revisão) · alerta VISÍVEL do crédito de ICMS do Simples: mês não lançado → nota emitida com o
                  último valor conhecido. O operador vê aqui, na própria tela de emissão (não só nos dados da prévia). */}
              {resposta?.avisoCreditoSN && (
                <div className="text-[12px] text-[#8A5A08] bg-[#FDF6E3] border border-[#C8941A]/40 p-2.5 rounded-lg">⚠️ {resposta.avisoCreditoSN}</div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={props.onClose}
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5"
                >
                  Cancelar
                </button>
                {/* #9724 (decisão B) · espelho/prévia em PDF — não transmite, não numera */}
                <button
                  type="button"
                  onClick={() => void baixarEspelho()}
                  disabled={itens.length === 0 || baixandoEspelho}
                  data-testid="nfe-espelho"
                  title="Baixa um PDF da nota montada marcado como PRÉVIA — SEM VALOR FISCAL. Não transmite nem numera."
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-40"
                >
                  {baixandoEspelho ? 'Gerando…' : 'Baixar espelho (PDF)'}
                </button>
                <button
                  type="button"
                  onClick={emitir}
                  disabled={itens.length === 0}
                  data-testid="nfe-emitir-confirmar"
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] disabled:opacity-40"
                >
                  Emitir NFe
                </button>
              </div>
            </>
          )}

          {(status === 'enviando' || status === 'consultando') && (
            <div className="py-8 text-center">
              <Loader2 className="animate-spin mx-auto text-[#C8941A]" size={32} />
              <p className="mt-3 text-[13px] text-[#3D2314]">
                {status === 'enviando' ? 'Enviando ao provedor de NF-e...' : 'Aguardando autorizacao SEFAZ...'}
              </p>
              <p className="mt-1 text-[11px] text-[#3D2314]/60">Normalmente em segundos; pode levar ate 2 min</p>
            </div>
          )}

          {status === 'autorizada' && resposta && (
            <div className="space-y-3">
              <div className="bg-[#E8F4DC] border border-[#C0DD97] rounded-lg p-3.5 flex items-start gap-2.5">
                <FileCheck className="text-[#3F7012] flex-shrink-0 mt-0.5" size={18} />
                <div className="flex-1 text-[12.5px] text-[#1B3608]">
                  <div className="font-medium">NFe autorizada</div>
                  {resposta.chave && (
                    <div className="font-mono text-[11px] mt-1 break-all">Chave: {resposta.chave}</div>
                  )}
                  {resposta.numero && (
                    <div>
                      Numero: <strong>{resposta.numero}</strong>
                    </div>
                  )}
                  {resposta.ambiente && (
                    <div className="text-[11px] text-[#1B3608]/70">Ambiente: {resposta.ambiente}</div>
                  )}
                </div>
              </div>
              {(resposta.danfeUrl || resposta.xmlUrl) && (
                <div className="flex gap-2">
                  {resposta.danfeUrl && (
                    <a
                      href={resposta.danfeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 px-3 py-2 text-[12px] font-medium text-center rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink size={13} /> Ver DANFE
                    </a>
                  )}
                  {resposta.xmlUrl && (
                    <a
                      href={resposta.xmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 px-3 py-2 text-[12px] font-medium text-center rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink size={13} /> Ver XML
                    </a>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={props.onClose}
                className="w-full px-4 py-2.5 text-[13px] font-medium rounded-lg bg-[#3D2314] text-[#FAF7F2]"
              >
                Fechar
              </button>
            </div>
          )}

          {status === 'processando' && (
            <div className="space-y-3">
              <div className="bg-[#FAEEDA] border border-[#E8C387] rounded-lg p-3.5 flex items-start gap-2.5">
                <Loader2 className="text-[#C8941A] flex-shrink-0 mt-0.5" size={18} />
                <div className="text-[12.5px] text-[#633806]">
                  <div className="font-medium">⏳ Processando autorização na SEFAZ…</div>
                  <div className="mt-1">
                    A nota foi enviada e ainda está sendo autorizada — isso pode levar alguns segundos a
                    minutos. <strong>Não foi rejeitada.</strong> Consulte de novo agora ou acompanhe depois
                    no Hub Fiscal (a consulta automática também roda em segundo plano).
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={consultarAgora}
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810]"
                >
                  Consultar agora
                </button>
                <button
                  type="button"
                  onClick={props.onClose}
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}

          {status === 'rejeitada' && (
            <div className="space-y-3">
              <div className="bg-[#FCEBEB] border border-[#E8A6A5] rounded-lg p-3.5 flex items-start gap-2.5">
                <AlertTriangle className="text-[#C94544] flex-shrink-0 mt-0.5" size={18} />
                <div className="text-[12.5px] text-[#791F1F]">
                  <div className="font-medium">NFe rejeitada</div>
                  <div className="mt-1">{erro ?? 'Motivo não informado pela SEFAZ · consulte o Hub Fiscal'}</div>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStatus('preview')}
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5"
                >
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={props.onClose}
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-[#3D2314] text-[#FAF7F2]"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
