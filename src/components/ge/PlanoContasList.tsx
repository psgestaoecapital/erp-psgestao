'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import PlanoContasForm, { type ContaPlano, type TipoConta, TIPOS } from './PlanoContasForm'
import VincularLinhasDREModal from './VincularLinhasDREModal'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA_AJUDA = '/dashboard/cadastros/plano-contas'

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
const TIPO_VISUAL = TIPOS.reduce((acc, t) => { acc[t.value] = t; return acc }, {} as Record<TipoConta, typeof TIPOS[number]>)

export default function PlanoContasList({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [contas, setContas] = useState<ContaPlano[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ContaPlano | null>(null)
  const [filtroTipo, setFiltroTipo] = useState<'todos' | TipoConta>('todos')
  const [aplicando, setAplicando] = useState(false)
  const [vinculando, setVinculando] = useState<ContaPlano | null>(null)

  async function load() {
    setLoading(true)
    const { data } = await supabase
      .from('erp_plano_contas')
      .select('id, codigo, descricao, grupo, tipo, pai_codigo, nivel, ativo, is_totalizador')
      .eq('company_id', companyId)
      .order('codigo')
    if (data) setContas(data as ContaPlano[])
    setLoading(false)
  }

  useEffect(() => {
    if (companyId) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  async function handleAplicarPadrao() {
    if (!confirm('Aplicar o plano de contas padrão do DRE? Contas já existentes não duplicam.')) return
    setAplicando(true)
    const { data, error } = await supabase.rpc('fn_plano_contas_aplicar_sugestoes_padrao', {
      p_company_id: companyId,
    })
    setAplicando(false)
    if (error) {
      alert(erroAmigavel(error, 'Não foi possível aplicar o plano padrão. Tente de novo.'))
      return
    }
    const result = data as { sem_plano?: boolean; mensagem?: string } | null
    if (result?.sem_plano) {
      alert('Empresa sem plano GE ativo')
      return
    }
    alert(result?.mensagem ?? 'Plano padrão aplicado')
    load()
  }

  async function handleToggleAtivo(c: ContaPlano) {
    // RD-98 pilar 4: toggle auditado — registra QUEM inativou/reativou e grava audit_log_global.
    // Nunca escreve direto na tabela (ignorava erro de RLS e mostrava sucesso falso).
    const { data, error } = await supabase.rpc('fn_plano_contas_toggle_ativo', {
      p_categoria_id: c.id,
      p_ativo: !c.ativo,
    })
    if (error) {
      alert(erroAmigavel(error, 'Não foi possível alterar a conta. Tente de novo.'))
      return
    }
    const result = data as { ok?: boolean; erro?: string } | null
    if (result && result.ok === false) {
      const motivos: Record<string, string> = {
        sem_acesso: 'Você não tem acesso a esta empresa.',
        nao_encontrado: 'Conta não encontrada.',
        conta_global_nao_editavel: 'Conta do modelo global não pode ser inativada por empresa.',
        nao_autenticado: 'Sessão expirada. Faça login novamente.',
        parametros_invalidos: 'Dados inválidos.',
      }
      alert(motivos[result.erro ?? ''] ?? ('Não foi possível alterar a conta: ' + (result.erro ?? 'erro')))
      return
    }
    load()
  }

  const filtradas = contas.filter((c) => filtroTipo === 'todos' || c.tipo === filtroTipo)
  const contagemPorTipo = TIPOS.reduce((acc, t) => {
    acc[t.value] = contas.filter((c) => c.tipo === t.value && c.ativo).length
    return acc
  }, {} as Record<TipoConta, number>)

  if (loading) {
    return <div style={{ padding: 40, textAlign: 'center', color: estruturaAlfa(50) }}>Carregando plano de contas…</div>
  }

  return (
    <div style={{ background: FUNDO, minHeight: '100vh', padding: '32px 28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>
            Cadastros · Gestão Empresarial
          </div>
          <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, color: ESTRUTURA, margin: 0, fontWeight: 400 }}>
            Plano de Contas
          </h1>
          <div style={{ fontSize: 13, color: estruturaAlfa(65), marginTop: 4, maxWidth: 560 }}>
            Hierarquia DRE de receitas e despesas. Usada em lançamentos e relatórios.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {contas.length === 0 && (
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button
                type="button"
                onClick={handleAplicarPadrao}
                disabled={aplicando}
                style={{ background: 'transparent', color: DESTAQUE, border: `0.5px solid ${DESTAQUE}`, padding: '10px 16px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: aplicando ? 'wait' : 'pointer' }}
              >
                {aplicando ? 'Aplicando…' : '✨ Aplicar plano padrão'}
              </button>
              <AjudaCampo chave="ge.plano_contas.aplicar_padrao" rota={ROTA_AJUDA} />
            </span>
          )}
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => router.push('/dashboard/cadastros/plano-contas/relatorio')}
              style={{ background: 'transparent', color: ESTRUTURA, border: `0.5px solid ${estruturaAlfa(30)}`, padding: '10px 16px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
            >
              Relatório gerencial × contábil
            </button>
            <AjudaCampo chave="ge.plano_contas.relatorio" rota={ROTA_AJUDA} />
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="plano-vinculos"
              onClick={() => router.push('/dashboard/cadastros/plano-contas/vinculos')}
              style={{ background: 'transparent', color: ESTRUTURA, border: `0.5px solid ${estruturaAlfa(30)}`, padding: '10px 16px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
            >
              Vínculos gerencial × contábil
            </button>
            <AjudaCampo chave="ge.plano_contas.vinculos" rota={ROTA_AJUDA} />
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => {
                setEditing(null)
                setShowForm(true)
              }}
              style={{ background: DESTAQUE, color: ESTRUTURA, border: 'none', padding: '10px 20px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
            >
              + Nova conta
            </button>
            <AjudaCampo chave="ge.plano_contas.nova" rota={ROTA_AJUDA} />
          </span>
        </div>
      </div>

      <div style={{ background: SUPERFICIE, border: `0.5px solid ${estruturaAlfa(12)}`, borderRadius: 12, padding: '14px 18px', marginBottom: 20, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700, marginRight: 2 }}>
          Filtrar por tipo<AjudaCampo chave="ge.plano_contas.filtro_tipo" rota={ROTA_AJUDA} />
        </span>
        <Tab label={`Todas (${contas.filter((c) => c.ativo).length})`} ativo={filtroTipo === 'todos'} onClick={() => setFiltroTipo('todos')} cor={ESTRUTURA} />
        {TIPOS.map((t) => (
          <Tab
            key={t.value}
            label={`${t.icone} ${t.label} (${contagemPorTipo[t.value] ?? 0})`}
            ativo={filtroTipo === t.value}
            onClick={() => setFiltroTipo(t.value)}
            cor={t.cor}
          />
        ))}
      </div>

      {filtradas.length === 0 ? (
        <div style={{ background: SUPERFICIE, border: `0.5px solid ${estruturaAlfa(12)}`, borderRadius: 12, padding: 60, textAlign: 'center' }}>
          <div style={{ fontSize: 36, marginBottom: 12 }} aria-hidden>📊</div>
          <div style={{ fontSize: 14, color: estruturaAlfa(65), marginBottom: 16 }}>
            {contas.length === 0
              ? 'Plano de contas vazio. Aplique o padrão para começar.'
              : 'Sem contas nesse filtro.'}
          </div>
          {contas.length === 0 && (
            <button
              type="button"
              onClick={handleAplicarPadrao}
              disabled={aplicando}
              style={{ background: DESTAQUE, color: ESTRUTURA, border: 'none', padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: aplicando ? 'wait' : 'pointer' }}
            >
              {aplicando ? 'Aplicando…' : '✨ Aplicar contas padrão (DRE)'}
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '4px 14px 8px', fontSize: 11, color: estruturaAlfa(50), textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Código<AjudaCampo chave="ge.plano_contas.col_codigo" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Conta<AjudaCampo chave="ge.plano_contas.col_conta" rota={ROTA_AJUDA} /></span>
            <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>Vincular DRE<AjudaCampo chave="ge.plano_contas.col_vinculo" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Editar<AjudaCampo chave="ge.plano_contas.editar" rota={ROTA_AJUDA} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Inativar / Reativar<AjudaCampo chave="ge.plano_contas.inativar" rota={ROTA_AJUDA} /></span>
          </div>
          {filtradas.map((c) => (
            <CardConta
              key={c.id}
              conta={c}
              onEditar={() => {
                setEditing(c)
                setShowForm(true)
              }}
              onToggleAtivo={() => handleToggleAtivo(c)}
              onVincularDRE={() => setVinculando(c)}
            />
          ))}
        </div>
      )}

      <div style={{ marginTop: 32, textAlign: 'center' }}>
        <button
          type="button"
          onClick={() => router.push('/dashboard/gestao-empresarial')}
          style={{ background: 'transparent', color: DESTAQUE, border: `0.5px solid ${DESTAQUE}`, padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
        >
          ← Voltar ao Dashboard
        </button>
      </div>

      {showForm && (
        <PlanoContasForm
          companyId={companyId}
          conta={editing}
          contasExistentes={contas}
          onClose={() => {
            setShowForm(false)
            setEditing(null)
          }}
          onSaved={() => {
            setShowForm(false)
            setEditing(null)
            load()
          }}
        />
      )}

      <VincularLinhasDREModal
        open={!!vinculando}
        onClose={() => setVinculando(null)}
        onSucesso={() => setVinculando(null)}
        companyId={companyId}
        categoria={vinculando}
      />
    </div>
  )
}

function Tab({ label, ativo, onClick, cor }: { label: string; ativo: boolean; onClick: () => void; cor: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: ativo ? cor : 'transparent',
        color: ativo ? FUNDO : ESTRUTURA,
        border: `0.5px solid ${ativo ? cor : estruturaAlfa(15)}`,
        padding: '6px 14px',
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 600,
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  )
}

function CardConta({ conta, onEditar, onToggleAtivo, onVincularDRE }: { conta: ContaPlano; onEditar: () => void; onToggleAtivo: () => void; onVincularDRE: () => void }) {
  const isNivel1 = conta.nivel === 1
  const indent = isNivel1 ? 0 : 24
  const visual = TIPO_VISUAL[conta.tipo] ?? { icone: '•', cor: ESTRUTURA, label: conta.tipo }

  return (
    <div
      style={{
        background: isNivel1 ? estruturaAlfa(4) : SUPERFICIE,
        border: `0.5px solid ${estruturaAlfa(10)}`,
        borderRadius: 8,
        padding: '10px 14px',
        marginLeft: indent,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        opacity: conta.ativo ? 1 : 0.5,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ width: 4, height: 28, borderRadius: 4, background: visual.cor, flexShrink: 0 }} />
      <span aria-hidden style={{ fontSize: 14, lineHeight: 1 }} title={visual.label}>{visual.icone}</span>
      <div style={{ minWidth: 70, fontSize: 12, color: estruturaAlfa(70), fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
        {conta.codigo}
      </div>
      <div style={{ flex: 1, minWidth: 200 }}>
        <span style={{ fontSize: 13, fontWeight: isNivel1 ? 600 : 400, color: ESTRUTURA }}>
          {conta.descricao}
        </span>
        {conta.is_totalizador && (
          <span title="Soma os filhos · não recebe lançamentos diretos" style={{ marginLeft: 8, fontSize: 10, padding: '2px 8px', borderRadius: 10, background: DESTAQUE, color: FUNDO, fontWeight: 700, fontFamily: 'Fraunces, Georgia, serif', letterSpacing: 0.3 }}>
            Σ Totalizador
          </span>
        )}
        {conta.grupo && (
          <span style={{ marginLeft: 8, fontSize: 10, padding: '2px 6px', borderRadius: 3, background: destaqueAlfa(15), color: DESTAQUE_ESCURO, fontWeight: 600, textTransform: 'capitalize' }}>
            {conta.grupo.replace(/_/g, ' ')}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" onClick={onVincularDRE} title="Vincular ao DRE" style={{ background: 'transparent', color: DESTAQUE, border: `0.5px solid ${DESTAQUE}`, padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
          🔗 Vincular DRE
        </button>
        <button type="button" onClick={onEditar} style={{ background: 'transparent', color: ESTRUTURA, border: `0.5px solid ${estruturaAlfa(25)}`, padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
          Editar
        </button>
        <button
          type="button"
          onClick={onToggleAtivo}
          style={{ background: 'transparent', color: conta.ativo ? VERMELHO : VERDE, border: `0.5px solid ${conta.ativo ? VERMELHO : VERDE}`, padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
        >
          {conta.ativo ? 'Inativar' : 'Ativar'}
        </button>
      </div>
    </div>
  )
}
