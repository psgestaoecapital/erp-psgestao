'use client'

// RD-107 · NT 2025.002 v1.60 (B25d cIndOp + F01 retirada) · decisão do CEO 08/12: só a OPÇÃO MANUAL dos códigos
// 010104 (leilão judicial / licitação pública) e 010105 (irregularidade constatada), na NF-e modelo 55, com o local de
// retirada obrigatório. Nada automático: começa em "Não se aplica" e o local começa vazio. Conferência em
// src/lib/fiscal/rtcIndOp.ts (a mesma que o servidor roda antes de transmitir).

import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CODIGOS_INDOP_MANUAIS, UFS, type LocalRetirada } from '@/lib/fiscal/rtcIndOp'

const ROTA = '/dashboard/commerce/otc'

export interface ValorOperacaoFornecimento {
  codigo: string
  retirada: LocalRetirada
}

export const OPERACAO_FORNECIMENTO_VAZIA: ValorOperacaoFornecimento = { codigo: '', retirada: {} }

const estiloCampo: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', minHeight: 40, padding: '8px 10px', borderRadius: 8, fontSize: 13,
  border: '1px solid rgba(61,35,20,0.18)', background: '#fff', color: '#3D2314',
}
const estiloRotulo: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#3D2314' }

export function OperacaoFornecimentoNFe({ valor, onChange, desabilitado, falhas }: {
  valor: ValorOperacaoFornecimento
  onChange: (v: ValorOperacaoFornecimento) => void
  desabilitado?: boolean
  falhas: string[]
}) {
  const r = valor.retirada
  const setR = (k: keyof LocalRetirada, v: string) => onChange({ ...valor, retirada: { ...r, [k]: v } })
  return (
    <div data-testid="nfe-operacao-fornecimento" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={estiloRotulo}>
          Leilão, licitação ou irregularidade fiscal
          <AjudaCampo chave="otc.nfe.cindop" rota={ROTA} />
        </span>
        <select
          data-testid="nfe-cindop"
          value={valor.codigo}
          disabled={desabilitado}
          onChange={(e) => onChange({ ...valor, codigo: e.target.value })}
          style={estiloCampo}
        >
          <option value="">Não se aplica (venda comum)</option>
          {Object.entries(CODIGOS_INDOP_MANUAIS).map(([c, t]) => <option key={c} value={c}>{c} · {t}</option>)}
        </select>
      </label>

      {valor.codigo && (
        <fieldset style={{ border: '1px solid rgba(61,35,20,0.14)', borderRadius: 10, padding: 12, margin: 0, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <legend style={{ fontSize: 12, fontWeight: 700, color: '#3D2314', padding: '0 6px' }}>Local de retirada da mercadoria (obrigatório)</legend>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>CNPJ ou CPF de quem entrega<AjudaCampo chave="otc.nfe.retirada.documento" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-documento" disabled={desabilitado} style={estiloCampo} inputMode="text"
              value={r.cnpj ?? r.cpf ?? ''}
              onChange={(e) => {
                const d = e.target.value.replace(/[^0-9A-Za-z]/g, '')
                onChange({ ...valor, retirada: { ...r, cnpj: d.length > 11 ? e.target.value : null, cpf: d.length > 11 ? null : e.target.value } })
              }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Nome do local (opcional)<AjudaCampo chave="otc.nfe.retirada.nome" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-nome" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.nome ?? ''} onChange={(e) => setR('nome', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Rua<AjudaCampo chave="otc.nfe.retirada.logradouro" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-logradouro" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.logradouro ?? ''} onChange={(e) => setR('logradouro', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Número<AjudaCampo chave="otc.nfe.retirada.numero" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-numero" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.numero ?? ''} onChange={(e) => setR('numero', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Complemento (opcional)<AjudaCampo chave="otc.nfe.retirada.complemento" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-complemento" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.complemento ?? ''} onChange={(e) => setR('complemento', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Bairro<AjudaCampo chave="otc.nfe.retirada.bairro" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-bairro" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.bairro ?? ''} onChange={(e) => setR('bairro', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Município<AjudaCampo chave="otc.nfe.retirada.municipio" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-municipio" disabled={desabilitado} style={estiloCampo} maxLength={60} value={r.municipio ?? ''} onChange={(e) => setR('municipio', e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>Código IBGE do município<AjudaCampo chave="otc.nfe.retirada.codigo_municipio" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-cmun" disabled={desabilitado} style={estiloCampo} inputMode="numeric" maxLength={7} value={r.codigoMunicipio ?? ''} onChange={(e) => setR('codigoMunicipio', e.target.value.replace(/\D/g, ''))} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>UF<AjudaCampo chave="otc.nfe.retirada.uf" rota={ROTA} /></span>
            <select data-testid="nfe-retirada-uf" disabled={desabilitado} style={estiloCampo} value={r.uf ?? ''} onChange={(e) => setR('uf', e.target.value)}>
              <option value="">Escolha</option>
              {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={estiloRotulo}>CEP (opcional)<AjudaCampo chave="otc.nfe.retirada.cep" rota={ROTA} /></span>
            <input data-testid="nfe-retirada-cep" disabled={desabilitado} style={estiloCampo} inputMode="numeric" maxLength={9} value={r.cep ?? ''} onChange={(e) => setR('cep', e.target.value)} />
          </label>
        </fieldset>
      )}

      {falhas.length > 0 && (
        <ul data-testid="nfe-operacao-fornecimento-falhas" style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#9B2C2C' }}>
          {falhas.map((f) => <li key={f}>{f}</li>)}
        </ul>
      )}
    </div>
  )
}
