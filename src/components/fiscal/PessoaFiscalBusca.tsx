'use client'
// Pessoa fiscal (consignante, fornecedor/remetente da entrada, vendedor PF) PUXADA DO CADASTRO (erp_clientes),
// com endereço e MUNICÍPIO SEMPRE pelo IBGE — nunca texto livre (CEO · "município nunca texto livre"; ninguém digita
// IBGE). Decisão de projeto: a pessoa fiscal da nota sai do cadastro para não redigitar e para o código do município
// (que a nota exige) vir travado. Reúne 3 peças já existentes: busca no cadastro (buscarClientesErp), endereço+IBGE
// (CepEndereco, que deriva e trava o IBGE pelo CEP ou por cidade/UF via fn_municipio_por_nome_uf, sem acento/caixa) e
// cadastro rápido de quem ainda não está na base (fn_cliente_criar_inline — RD-98 "incluir", dedup por doc/nome).
//
// Controlado: o pai guarda um PessoaFiscalValue e grava no formato da sua tabela (consignante_endereco, vendedor_pf…).
// O município vai no endereço como `cidade` + `codigo_ibge_municipio`; cada tela mapeia para a sua chave de persistência.
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import CepEndereco, { type EnderecoValue } from '@/components/comum/CepEndereco'
import { buscarClientesErp, nomeErp, type ErpCliente } from '@/components/pm/ClienteBusca'

export interface PessoaFiscalValue {
  clienteId: string | null
  nome: string
  documento: string            // CPF ou CNPJ, como digitado (o pai normaliza ao gravar)
  tipoPessoa: string | null     // 'PF' | 'PJ' | null (derivado do documento no cadastro)
  inscricaoMunicipal: string | null
  endereco: EnderecoValue
}

export function pessoaFiscalVazia(): PessoaFiscalValue {
  return {
    clienteId: null, nome: '', documento: '', tipoPessoa: null, inscricaoMunicipal: null,
    endereco: { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', codigo_ibge_municipio: '' },
  }
}

const inp: React.CSSProperties = { border: '1px solid rgba(61,35,20,0.15)', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, background: '#fff', boxSizing: 'border-box' }
const COLS_CLIENTE = 'id, nome_fantasia, razao_social, cpf_cnpj, cnpj_cpf, tipo_pessoa, inscricao_municipal, cep, logradouro, numero, complemento, bairro, cidade, uf, codigo_ibge_municipio'

type ClienteCompleto = {
  id: string; nome_fantasia?: string | null; razao_social?: string | null; cpf_cnpj?: string | null; cnpj_cpf?: string | null
  tipo_pessoa?: string | null; inscricao_municipal?: string | null; cep?: string | null; logradouro?: string | null
  numero?: string | null; complemento?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null
  codigo_ibge_municipio?: string | null
}

interface Props {
  companyId: string
  value: PessoaFiscalValue
  onChange: (v: PessoaFiscalValue) => void
  // AjudaCampo é por ROTA (fn_ajuda_campo_listar casa rota exata): passe a rota ESTÁTICA da tela (sem [id]).
  rota: string
  rotuloNome: string            // ex.: "nome do consignante" · "razão social (fornecedor)"
  ajudaNomeDoc: string          // chave "?" do grupo nome+documento (reusa a chave que já existe da tela)
  ajudaEndereco: string         // chave "?" do grupo endereço (reusa a chave que já existe da tela)
  ajudaCadastrar: string        // chave "?" do botão "cadastrar no cadastro de clientes"
  ibgeObrigatorio?: boolean
  permitirCadastrar?: boolean   // default true (RD-98 incluir)
  idPrefixo: string             // ids/testids únicos quando há 2+ na mesma tela (consignante × remetente)
}

export default function PessoaFiscalBusca({
  companyId, value, onChange, rota, rotuloNome, ajudaNomeDoc, ajudaEndereco, ajudaCadastrar,
  ibgeObrigatorio, permitirCadastrar = true, idPrefixo,
}: Props) {
  const [lista, setLista] = useState<ErpCliente[]>([])
  const [aberto, setAberto] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [cadBusy, setCadBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)

  // busca por nome/documento no cadastro (mesma fonte do cliente da venda). Só quando o campo está "aberto".
  useEffect(() => {
    if (!aberto || value.nome.trim().length < 2) { setLista([]); return }
    const t = setTimeout(() => { void buscarClientesErp(companyId, value.nome).then(setLista) }, 220)
    return () => clearTimeout(t)
  }, [value.nome, aberto, companyId])

  async function escolher(c: ErpCliente) {
    setAberto(false); setMsg(null)
    // puxa a linha COMPLETA do cadastro (a busca traz só o resumo): documento, IM, endereço e IBGE já travado.
    const { data } = await supabase.from('erp_clientes').select(COLS_CLIENTE).eq('id', c.id).eq('company_id', companyId).maybeSingle()
    const cli = (data ?? null) as ClienteCompleto | null
    if (!cli) { setMsg({ ok: false, t: 'Não foi possível ler o cadastro deste cliente agora.' }); return }
    const doc = (cli.cpf_cnpj || cli.cnpj_cpf || '').toString()
    onChange({
      clienteId: cli.id,
      nome: nomeErp(c),
      documento: doc,
      tipoPessoa: cli.tipo_pessoa ?? (doc.replace(/\D/g, '').length === 14 ? 'PJ' : doc.replace(/\D/g, '').length === 11 ? 'PF' : null),
      inscricaoMunicipal: cli.inscricao_municipal ?? null,
      endereco: {
        cep: cli.cep ?? '', logradouro: cli.logradouro ?? '', numero: cli.numero ?? '', complemento: cli.complemento ?? '',
        bairro: cli.bairro ?? '', cidade: cli.cidade ?? '', uf: (cli.uf ?? '').toUpperCase(),
        codigo_ibge_municipio: (cli.codigo_ibge_municipio ?? '').toString().replace(/\D/g, ''),
      },
    })
    const temIbge = (cli.codigo_ibge_municipio ?? '').toString().replace(/\D/g, '').length === 7
    setMsg({ ok: true, t: temIbge ? 'Puxado do cadastro — endereço e município (IBGE) preenchidos.' : 'Puxado do cadastro. Confirme o CEP (ou cidade/UF) para travar o código do município.' })
  }

  // RD-98 · incluir: cadastra quem ainda não está na base (dedup por documento/nome no servidor). Reusa o endereço/IBGE
  // já preenchido para a próxima emissão não pedir de novo.
  async function cadastrar() {
    const nome = value.nome.trim()
    if (!nome) { setMsg({ ok: false, t: 'Informe o nome antes de cadastrar.' }); return }
    const doc = value.documento.replace(/\D/g, '')
    if (doc && doc.length !== 11 && doc.length !== 14) { setMsg({ ok: false, t: 'CPF/CNPJ inválido — use 11 (CPF) ou 14 (CNPJ) dígitos.' }); return }
    setCadBusy(true); setMsg(null)
    const e = value.endereco
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', {
      p_company_id: companyId,
      p_nome: nome,
      p_cpf_cnpj: doc || null,
      p_extra: {
        logradouro: e.logradouro.trim() || null, numero: e.numero.trim() || null, bairro: e.bairro.trim() || null,
        cidade: e.cidade.trim() || null, uf: e.uf.trim().toUpperCase() || null, cep: e.cep.replace(/\D/g, '') || null,
        ibge: (e.codigo_ibge_municipio || '').replace(/\D/g, '') || null,
      },
    })
    setCadBusy(false)
    const id = typeof data === 'string' ? data : null
    if (error || !id) { setMsg({ ok: false, t: 'Não foi possível cadastrar agora. Tente de novo em instantes.' }); return }
    onChange({ ...value, clienteId: id })
    setMsg({ ok: true, t: 'Cadastrado no cadastro de clientes. Agora é só emitir.' })
  }

  const docDig = value.documento.replace(/\D/g, '')
  const podeCadastrar = permitirCadastrar && !value.clienteId && value.nome.trim().length >= 2

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {/* Nome (com busca no cadastro) + documento. Um "?" cobre o grupo (RD-95); o data-ajuda marca o grupo para a régua. */}
      <div data-ajuda={ajudaNomeDoc} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'flex-start' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#6B5D4F', paddingTop: 8 }}>
          Do cadastro <AjudaCampo chave={ajudaNomeDoc} rota={rota} testid={`ajuda-${idPrefixo}-pessoa`} />
        </span>
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 180 }}>
          <input
            id={`${idPrefixo}-nome`} data-testid={`${idPrefixo}-nome`} value={value.nome}
            onChange={(ev) => { onChange({ ...value, nome: ev.target.value, clienteId: null }); setAberto(true) }}
            onFocus={() => setAberto(true)}
            placeholder={`${rotuloNome} (busque no cadastro)`} style={{ ...inp, width: '100%' }} autoComplete="off" />
          {aberto && (buscando || lista.length > 0) && (
            <div style={{ position: 'absolute', left: 0, right: 0, zIndex: 20, background: '#fff', border: '1px solid #E0D8CC', borderRadius: 8, maxHeight: 220, overflowY: 'auto', boxShadow: '0 6px 18px rgba(0,0,0,0.15)' }}>
              {lista.map((c) => (
                <button key={c.id} type="button" data-testid={`${idPrefixo}-opcao`} onClick={() => void escolher(c)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13 }}>
                  <b>{nomeErp(c)}</b>
                  <span style={{ display: 'block', fontSize: 11.5, color: '#9C8E80' }}>{[c.cpf_cnpj || c.cnpj_cpf, c.cidade].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          id={`${idPrefixo}-documento`} data-testid={`${idPrefixo}-documento`} value={value.documento}
          onChange={(ev) => onChange({ ...value, documento: ev.target.value, clienteId: null })}
          inputMode="numeric" placeholder="CPF/CNPJ" style={{ ...inp, width: 170 }} />
        {value.clienteId && <span style={{ fontSize: 11.5, color: '#1E6B3A', alignSelf: 'center' }}>✓ do cadastro</span>}
      </div>

      {/* Endereço + IBGE travado (ninguém digita IBGE; município nunca texto livre). "?" do grupo. */}
      <div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#6B5D4F', marginBottom: 4 }}>
          Endereço (município pelo IBGE) <AjudaCampo chave={ajudaEndereco} rota={rota} testid={`ajuda-${idPrefixo}-endereco`} />
        </span>
        <CepEndereco value={value.endereco} onChange={(patch) => onChange({ ...value, endereco: { ...value.endereco, ...patch } })} ibgeObrigatorio={ibgeObrigatorio} />
      </div>

      {podeCadastrar && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" disabled={cadBusy || (!!docDig && docDig.length !== 11 && docDig.length !== 14)} onClick={() => void cadastrar()}
            data-testid={`${idPrefixo}-cadastrar`}
            style={{ border: '1px solid #C8941A', background: '#fff', color: '#8A5A00', borderRadius: 8, padding: '6px 12px', cursor: cadBusy ? 'wait' : 'pointer', fontSize: 12, fontWeight: 700 }}>
            {cadBusy ? 'Cadastrando…' : '+ Cadastrar no cadastro de clientes'}
          </button>
          <AjudaCampo chave={ajudaCadastrar} rota={rota} testid={`ajuda-${idPrefixo}-cadastrar`} />
        </div>
      )}
      {msg && <div style={{ fontSize: 11.5, color: msg.ok ? '#1E6B3A' : '#791F1F' }}>{msg.t}</div>}
    </div>
  )
}
