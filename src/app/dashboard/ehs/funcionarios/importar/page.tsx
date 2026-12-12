'use client'

// EHS · M1 Estrutura e cadastros · req 17961e43 (importar a relação de ativos) + 97bb25c0 (importação assistida com prévia)
// Fatia 1 (prévia): cola a relação de trabalhadores ativos exportada do portal do eSocial ou da folha, confere cada
// linha contra quem já está cadastrado (casa por CPF) e mostra a ação prevista ANTES de gravar. A gravação vem na
// fatia 2. Casco do kit premium (RD-106): PaginaPremium + FaixaKpi + TabelaPremium + tokens --ps-* (sem hex cravado).

import { useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA = '/dashboard/ehs/funcionarios/importar'

type Acao = 'novo' | 'atualiza' | 'ja_existe' | 'cpf_invalido' | 'duplicado_arquivo'
type LinhaPrevia = {
  linha: number
  cpf: string
  nome: string | null
  funcao: string | null
  cbo: string | null
  setor: string | null
  matricula: string | null
  acao: Acao
}
type Resumo = {
  total: number
  novo: number
  atualiza: number
  ja_existe: number
  cpf_invalido: number
  duplicado_arquivo: number
}

const SITUACAO: Record<Acao, { rotulo: string; cor: string; fundo: string }> = {
  novo:              { rotulo: 'Novo',            cor: 'var(--ps-verde, #2d6a3e)',    fundo: 'var(--ps-verde-fraco, rgba(45,106,62,0.12))' },
  atualiza:          { rotulo: 'A atualizar',     cor: 'var(--ps-info, #1f5f8b)',     fundo: 'var(--ps-info-fraco, rgba(31,95,139,0.12))' },
  ja_existe:         { rotulo: 'Já cadastrado',   cor: 'var(--ps-texto-suave, #6B5D50)', fundo: 'var(--ps-superficie-2, rgba(0,0,0,0.05))' },
  cpf_invalido:      { rotulo: 'CPF inválido',    cor: 'var(--ps-vermelho, #a02020)', fundo: 'var(--ps-vermelho-fraco, rgba(160,32,32,0.12))' },
  duplicado_arquivo: { rotulo: 'Duplicado',       cor: 'var(--ps-ambar, #8a6a10)',    fundo: 'var(--ps-ambar-fraco, rgba(138,106,16,0.14))' },
}

// separa uma linha por ; ou tabulação ou , (o que aparecer primeiro de forma consistente)
function separar(linha: string): string[] {
  if (linha.includes(';')) return linha.split(';')
  if (linha.includes('\t')) return linha.split('\t')
  return linha.split(',')
}

export default function ImportarAtivosPage() {
  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' ? sel : null

  const [texto, setTexto] = useState('')
  const [temCabecalho, setTemCabecalho] = useState(false)
  const [conferindo, setConferindo] = useState(false)
  const [erro, setErro] = useState('')
  const [linhas, setLinhas] = useState<LinhaPrevia[] | null>(null)
  const [resumo, setResumo] = useState<Resumo | null>(null)

  const conferir = async () => {
    if (!companyId) return
    setConferindo(true)
    setErro('')
    setLinhas(null)
    setResumo(null)
    try {
      let brutas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      if (temCabecalho) brutas = brutas.slice(1)
      if (brutas.length === 0) {
        setErro('Cole ao menos uma linha com os dados de um trabalhador.')
        return
      }
      const payload = brutas.map((l) => {
        const c = separar(l).map((x) => x.trim())
        return { cpf: c[0] ?? '', nome: c[1] ?? '', funcao: c[2] ?? '', cbo: c[3] ?? '', setor: c[4] ?? '', matricula: c[5] ?? '' }
      })
      const { data, error } = await supabase.rpc('fn_ehs_importar_ativos_previa', {
        p_company_id: companyId,
        p_linhas: payload,
      })
      if (error) throw error
      const r = data as { ok: boolean; erro?: string; resumo?: Resumo; linhas?: LinhaPrevia[] }
      if (!r?.ok) {
        throw new Error(
          r?.erro === 'sem_acesso'
            ? 'Você não tem acesso a esta empresa para importar trabalhadores.'
            : r?.erro === 'linhas_invalidas'
              ? 'Não foi possível ler a relação colada; confira o formato das linhas.'
              : r?.erro || 'Não foi possível conferir a relação.',
        )
      }
      setResumo(r.resumo ?? null)
      setLinhas(r.linhas ?? [])
    } catch (e) {
      setErro(erroAmigavel(e))
    } finally {
      setConferindo(false)
    }
  }

  const colunas: ColunaTabela<LinhaPrevia>[] = [
    { chave: 'cpf', titulo: 'CPF', render: (l) => l.cpf || '—' },
    { chave: 'nome', titulo: 'Nome', render: (l) => l.nome || '—' },
    { chave: 'funcao', titulo: 'Função', render: (l) => l.funcao || '—' },
    { chave: 'cbo', titulo: 'CBO', render: (l) => l.cbo || '—' },
    { chave: 'setor', titulo: 'Setor', render: (l) => l.setor || '—' },
    {
      chave: 'situacao',
      titulo: 'Situação',
      ajudaChave: 'ehs.importar_ativos.col_situacao',
      render: (l) => {
        const s = SITUACAO[l.acao]
        return (
          <span
            style={{
              display: 'inline-block',
              padding: '2px 10px',
              borderRadius: 'var(--ps-raio-pilula, 999px)',
              background: s.fundo,
              color: s.cor,
              fontSize: 'var(--ps-fs-sm, 13px)',
              fontWeight: 600,
            }}
          >
            {s.rotulo}
          </span>
        )
      },
    },
  ]

  const rotuloLabel: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 'var(--ps-fs-sm, 14px)',
    fontWeight: 600,
    marginBottom: 'var(--ps-space-2, 8px)',
  }
  const campoBase: CSSProperties = {
    width: '100%',
    border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
    borderRadius: 'var(--ps-raio-campo, 10px)',
    background: 'var(--ps-superficie, #FFFFFF)',
    color: 'var(--ps-texto, #2A1E16)',
    padding: 'var(--ps-space-3, 12px)',
    fontFamily: 'var(--ps-font-body, inherit)',
    fontSize: 'var(--ps-fs-base, 15px)',
  }

  return (
    <PaginaPremium
      titulo="Importar a relação de ativos"
      subtitulo={companyId ? selInfo.nome : undefined}
      ajudaChave="ehs.importar_ativos.cabecalho"
      acaoPrincipal={
        <Link
          href="/dashboard/ehs/funcionarios"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            color: 'var(--ps-texto-suave, #6B5D50)',
            fontSize: 'var(--ps-fs-sm, 14px)',
            fontWeight: 600,
          }}
        >
          <ArrowLeft size={16} aria-hidden /> Trabalhadores
        </Link>
      }
    >
      {!companyId ? (
        <EstadoVazio
          titulo="Escolha uma empresa"
          descricao="Selecione uma empresa específica no topo da tela para importar a relação de trabalhadores ativos dela."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-5, 24px)' }}>
          <div>
            <label htmlFor="relacao-ativos" style={rotuloLabel}>
              Relação colada <AjudaCampo chave="ehs.importar_ativos.colar" rota={ROTA} />
            </label>
            <textarea
              id="relacao-ativos"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={8}
              placeholder={'555.000.001-60; Ana Paula; Operador de abate; 8485-10; Abate; 00123\n555.000.002-41; Bruno Carvalho; Desossador; 8485-15; Desossa; 00124'}
              style={{ ...campoBase, resize: 'vertical', minHeight: 160 }}
            />
            <p style={{ marginTop: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 13px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
              Uma pessoa por linha, campos na ordem CPF; Nome; Função; CBO; Setor; Matrícula. Separe por ponto e vírgula, vírgula ou tabulação.
            </p>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-sm, 14px)' }}>
            <input type="checkbox" checked={temCabecalho} onChange={(e) => setTemCabecalho(e.target.checked)} />
            Primeira linha é cabeçalho <AjudaCampo chave="ehs.importar_ativos.cabecalho_linha" rota={ROTA} />
          </label>

          <div>
            <button
              type="button"
              onClick={conferir}
              disabled={conferindo || !texto.trim()}
              style={{
                border: 'none',
                borderRadius: 'var(--ps-raio-campo, 10px)',
                background: 'var(--ps-acento, var(--ps-texto, #2A1E16))',
                color: 'var(--ps-acento-texto, #FFFFFF)',
                padding: 'var(--ps-space-3, 12px) var(--ps-space-5, 24px)',
                fontWeight: 700,
                fontSize: 'var(--ps-fs-base, 15px)',
                cursor: conferindo || !texto.trim() ? 'default' : 'pointer',
                opacity: conferindo || !texto.trim() ? 0.6 : 1,
              }}
            >
              {conferindo ? 'Conferindo…' : 'Conferir prévia'}
            </button>
          </div>

          {erro ? (
            <p
              role="alert"
              style={{
                margin: 0,
                padding: 'var(--ps-space-3, 12px)',
                borderRadius: 'var(--ps-raio-campo, 10px)',
                background: 'var(--ps-vermelho-fraco, rgba(160,32,32,0.1))',
                color: 'var(--ps-vermelho, #a02020)',
                fontSize: 'var(--ps-fs-sm, 14px)',
              }}
            >
              {erro}
            </p>
          ) : null}

          {resumo ? (
            <FaixaKpi
              itens={[
                { rotulo: 'Novos', valor: resumo.novo, apoio: 'seriam criados', ajudaChave: 'ehs.importar_ativos.kpi_novo' },
                { rotulo: 'A atualizar', valor: resumo.atualiza, apoio: 'completam o cadastro', ajudaChave: 'ehs.importar_ativos.kpi_atualiza' },
                { rotulo: 'Já cadastrados', valor: resumo.ja_existe, apoio: 'nada muda', ajudaChave: 'ehs.importar_ativos.kpi_ja_existe' },
                { rotulo: 'Com pendência', valor: resumo.cpf_invalido + resumo.duplicado_arquivo, apoio: 'corrija antes de gravar', ajudaChave: 'ehs.importar_ativos.kpi_pendencia' },
              ]}
            />
          ) : null}

          {linhas ? (
            <div>
              <p style={{ margin: '0 0 var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                Prévia de {linhas.length} linha(s). Nada foi gravado — a gravação é a próxima etapa.
              </p>
              <TabelaPremium
                colunas={colunas}
                linhas={linhas}
                chaveLinha={(l) => String(l.linha)}
                vazio="Nenhuma linha lida da relação."
              />
            </div>
          ) : null}
        </div>
      )}
    </PaginaPremium>
  )
}
