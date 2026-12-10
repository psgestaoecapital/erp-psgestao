import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import { gerarDanfePdf } from '@/lib/fiscal/danfePdf'
import { danfeDeNotaRecebida, type NotaRecebidaRow, type NotaRecebidaItemRow } from '@/lib/fiscal/danfeDados'
import { carregarEmitenteDanfe } from '@/lib/fiscal/danfeEmitente'
import { isoBrasilia } from '@/lib/fiscal/dataBrasil'

// DANFE da nota RECEBIDA (Documentos Recebidos / tela 437) — abre o DANFE DIRETO, no MESMO leiaute do DANFE emitido
// (reusa gerarDanfePdf). Fonte: o que já foi parseado do XML para o banco (cabeçalho + itens de erp_nfe_recebidas*);
// o endereço do fornecedor e o protocolo, sem coluna, são lidos best-effort do xml_raw aqui. Só leitura: não manifesta,
// não baixa da SEFAZ, não altera a nota. Sem itens (XML ainda não baixado) → 409: a tela cai no fallback (consulta SEFAZ).
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Extrator pontual de tag-texto do XML da NF-e (layout SEFAZ, tags padronizadas). Best-effort e null-safe:
// serve só para enriquecer endereço/protocolo do DANFE; nunca é a fonte dos valores (esses vêm das colunas já parseadas).
function tagTexto(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<${nome}>([^<]*)</${nome}>`))
  return m ? m[1].trim() || null : null
}

export const GET = withAuth(async (
  _req: NextRequest,
  { userId },
  routeCtx?: { params: Promise<{ id: string }> },
) => {
  try {
    const params = await routeCtx?.params
    if (!params?.id) return NextResponse.json({ ok: false, mensagem: 'ID obrigatorio' }, { status: 400 })

    const { data } = await supabaseAdmin
      .from('erp_nfe_recebidas')
      .select('id, company_id, numero, serie, chave_acesso, modelo, natureza_operacao, data_emissao, status, emitente_cnpj, emitente_razao, emitente_ie, emitente_uf, valor_total, valor_produtos, valor_frete, valor_seguro, valor_outras, valor_desconto, valor_bc_icms, valor_icms, valor_bc_st, valor_st, valor_ipi, valor_pis, valor_cofins, observacoes, xml_raw')
      .eq('id', params.id)
      .maybeSingle()
    if (!data) return NextResponse.json({ ok: false, mensagem: 'Nota recebida nao encontrada' }, { status: 404 })
    const nota = data as unknown as NotaRecebidaRow & { id: string; company_id: string; xml_raw: string | null }

    const negado = await guardaEmpresaFiscal({ userId, companyId: nota.company_id, papelMinimo: 'membro', log: { notaTipo: 'nfe', notaId: params.id, operacao: 'danfe_recebida_pdf', endpoint: 'nfe-recebida/danfe' } })
    if (negado) return negado

    const { data: itensData } = await supabaseAdmin
      .from('erp_nfe_recebidas_itens')
      .select('numero_item, codigo_produto, descricao, ncm, cfop, unidade, quantidade, valor_unitario, valor_total')
      .eq('nfe_recebida_id', params.id)
      .order('numero_item', { ascending: true })
    const itens = (itensData ?? []) as unknown as NotaRecebidaItemRow[]

    if (itens.length === 0) {
      // Sem itens = o XML completo ainda não foi baixado (nota em 'resumo'/'aguardando_xml'): não há o que desenhar.
      return NextResponse.json(
        { ok: false, mensagem: 'O DANFE abre quando o XML completo da nota já chegou (itens disponíveis). Ainda aguardando o XML.' },
        { status: 409 },
      )
    }

    // Destinatário do DANFE = a MINHA empresa (a nota é entrada). Reusa o loader do emitente do DANFE.
    const minhaEmpresa = await carregarEmitenteDanfe(nota.company_id)

    // Endereço do fornecedor + protocolo de autorização: sem coluna → best-effort do xml_raw (null-safe).
    let emitenteEndereco: { endereco?: string | null; bairro?: string | null; cep?: string | null; municipio?: string | null; uf?: string | null; fone?: string | null } = {}
    let protocolo: string | null = null
    let protocoloDataISO: string | null = null
    const xml = typeof nota.xml_raw === 'string' ? nota.xml_raw : ''
    if (xml) {
      const mEnd = xml.match(/<enderEmit>([\s\S]*?)<\/enderEmit>/)
      if (mEnd) {
        const b = mEnd[1]
        const endereco = [tagTexto(b, 'xLgr'), tagTexto(b, 'nro'), tagTexto(b, 'xCpl')].filter(Boolean).join(', ') || null
        emitenteEndereco = {
          endereco, bairro: tagTexto(b, 'xBairro'), cep: tagTexto(b, 'CEP'),
          municipio: tagTexto(b, 'xMun'), uf: tagTexto(b, 'UF'), fone: tagTexto(b, 'fone'),
        }
      }
      const mProt = xml.match(/<protNFe[\s\S]*?<\/protNFe>/)
      if (mProt) {
        protocolo = tagTexto(mProt[0], 'nProt')
        protocoloDataISO = tagTexto(mProt[0], 'dhRecbto')
      }
    }

    // xml_raw é a FONTE DE VERDADE: o mapper monta itens (O/CST, COD.ANP, infAdProd, tributos), destinatário e
    // informações complementares a partir dele. emitenteEndereco/protocolo seguem como fallback (nota sem XML).
    const danfe = danfeDeNotaRecebida(nota, itens, minhaEmpresa ? { ...minhaEmpresa, nome: minhaEmpresa.razaoSocial, documento: minhaEmpresa.cnpj } : null, { emitenteEndereco, protocolo, protocoloDataISO, xmlRaw: xml || null })
    const bytes = await gerarDanfePdf(danfe, { impressoEmISO: isoBrasilia().slice(0, 16) })
    const num = String(nota.numero ?? '').replace(/\D/g, '') || 'nota'
    return new Response(bytes as unknown as BodyInit, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="danfe_recebida_${num}.pdf"`, 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro interno'
    return NextResponse.json({ ok: false, mensagem: msg }, { status: 500 })
  }
})
