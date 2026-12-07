'use client'

import React, { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { authFetch } from '@/lib/authFetch'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { ConectorAtakAgente } from '@/components/conectores/ConectorAtakAgente'
import { Truck } from 'lucide-react'

// FIX-TEMA-PS (07/07 · CEO): tela estava dark (fundos #0C0C0A / #1A1410) —
// destoava da identidade PS. Paleta reescrita pro padrao Espresso/off-white/
// dourado usado pelo Cofre, Conexoes Bancarias, OTC e demais telas PS.
// Semantica dos nomes preservada — nenhuma outra linha do arquivo mexeu:
//   bg   = fundo geral (off-white PAF7F2)
//   card = fundo dos cards (branco puro)
//   card2= cream sutil pra caixas secundarias
//   bd   = linha divisoria PS #E7DECF
//   go   = dourado destaque #C8941A
//   gol  = dourado escuro (legivel em BG claro)
//   tx/txm/txd = espresso principal / medio / suave (padrao PS)
//   g/r/y/b/tl/p = semaforo (verde/vermelho/ambar/azul/teal/roxo) legivel em BG claro
const C = { bg: '#FAF7F2', card: '#FFFFFF', card2: '#F5EFE4', bd: '#E7DECF', go: '#C8941A', gol: '#A57A15', tx: '#3D2314', txm: '#6B5D4F', txd: '#9C8E80', g: '#16A34A', r: '#B91C1C', y: '#B45309', b: '#2563EB', tl: '#0F766E', p: '#7C3AED' }

const CATS = [
  { id: 'erp_financeiro', nome: 'ERPs Financeiros', icon: '💰' },
  { id: 'erp_enterprise', nome: 'ERPs Enterprise', icon: '🏢' },
  { id: 'erp_industrial', nome: 'ERPs Industriais', icon: '🏭' },
  { id: 'erp_agro', nome: 'ERPs Agro', icon: '🌾' },
  { id: 'rh_ponto', nome: 'RH / Ponto', icon: '👥' },
  { id: 'manutencao', nome: 'Manutencao', icon: '🔧' },
  { id: 'logistica', nome: 'Logistica', icon: '🚛' },
  { id: 'banco', nome: 'Open Finance', icon: '🏦' },
  { id: 'fiscal', nome: 'Fiscal', icon: '📄' },
  { id: 'pagamento', nome: 'Pagamentos', icon: '💳' },
]

const CONNECTORS = [
  { id: 'omie', nome: 'Omie', cat: 'erp_financeiro', status: 'ativo', cor: '#22C55E', campos: [{ k: 'omie_app_key', l: 'App Key', p: 'Chave do aplicativo Omie' }, { k: 'omie_app_secret', l: 'App Secret', p: 'Secret do aplicativo Omie', secret: true }], syncApi: '/api/omie/sync' },
  { id: 'contaazul', nome: 'ContaAzul', cat: 'erp_financeiro', status: 'ativo', cor: '#0EA5E9', campos: [{ k: 'contaazul_client_id', l: 'Client ID', p: 'Client ID do ContaAzul' }, { k: 'contaazul_client_secret', l: 'Client Secret', p: 'Client Secret do ContaAzul', secret: true }], syncApi: '/api/contaazul/sync', oauth: true },
  { id: 'bling', nome: 'Bling', cat: 'erp_financeiro', status: 'em_breve', cor: '#8B5CF6', campos: [{ k: 'bling_api_key', l: 'API Key', p: 'Chave API v3' }] },
  { id: 'nibo', nome: 'Nibo', cat: 'erp_financeiro', status: 'ativo', cor: '#3B82F6', campos: [{ k: 'nibo_api_key', l: 'API Key', p: 'API Key do Nibo' }, { k: 'nibo_api_secret', l: 'API Secret', p: 'API Secret do Nibo', secret: true }, { k: 'nibo_org_id', l: 'ID da Empresa', p: 'UUID da empresa no Nibo' }], syncApi: '/api/nibo/sync' },
  { id: 'granatum', nome: 'Granatum', cat: 'erp_financeiro', status: 'planejado', cor: '#EAB308', campos: [] },
  { id: 'controlle', nome: 'Controlle', cat: 'erp_financeiro', status: 'planejado', cor: '#A16207', campos: [] },
  { id: 'tiny', nome: 'Tiny ERP', cat: 'erp_financeiro', status: 'planejado', cor: '#F97316', campos: [] },
  { id: 'vhsys', nome: 'vhsys', cat: 'erp_financeiro', status: 'planejado', cor: '#06B6D4', campos: [] },
  { id: 'webmais', nome: 'WebMais', cat: 'erp_financeiro', status: 'planejado', cor: '#10B981', campos: [] },
  { id: 'nomus', nome: 'Nomus', cat: 'erp_financeiro', status: 'planejado', cor: '#6366F1', campos: [] },
  { id: 'totvs', nome: 'TOTVS Protheus', cat: 'erp_enterprise', status: 'planejado', cor: '#DC2626', campos: [] },
  { id: 'sap', nome: 'SAP Business One', cat: 'erp_enterprise', status: 'planejado', cor: '#0070F2', campos: [] },
  { id: 'senior', nome: 'Senior Sistemas', cat: 'erp_enterprise', status: 'planejado', cor: '#7C3AED', campos: [] },
  { id: 'sankhya', nome: 'Sankhya', cat: 'erp_enterprise', status: 'planejado', cor: '#059669', campos: [] },
  // Parte D (painel único): o card abre o FLUXO DETALHADO do Agente (host/porta/banco/filial/domínios/token/
  // instalador — ConectorAtakAgente), não um campo simples de URL. Status "Conectado" = conexão ativa + heartbeat recente.
  { id: 'atak', nome: 'Atak / Frigosoft', cat: 'erp_industrial', status: 'ativo', cor: '#B91C1C', campos: [], agenteDetalhado: true },
  { id: 'arpa', nome: 'Arpa Control', cat: 'erp_industrial', status: 'em_breve', cor: '#92400E', campos: [{ k: 'arpa_pg_host', l: 'Host PostgreSQL', p: '192.168.x.x' }] },
  { id: 'paripassu', nome: 'PariPassu', cat: 'erp_industrial', status: 'planejado', cor: '#15803D', campos: [] },
  { id: 'bomcontrole', nome: 'Bom Controle', cat: 'erp_industrial', status: 'planejado', cor: '#F97316', campos: [] },
  { id: 'scada', nome: 'SCADA / OPC-UA', cat: 'erp_industrial', status: 'planejado', cor: '#64748B', campos: [] },
  { id: 'lims', nome: 'LIMS', cat: 'erp_industrial', status: 'planejado', cor: '#0F766E', campos: [] },
  { id: 'siagri', nome: 'Siagri / Aliare', cat: 'erp_agro', status: 'planejado', cor: '#16A34A', campos: [] },
  { id: 'iopoint', nome: 'IO Point', cat: 'rh_ponto', status: 'ativo', cor: '#2563EB', campos: [{ k: 'iopoint_api_key', l: 'API Key', p: 'Token IO Point' }], pontoProvider: true },
  { id: 'pontotel', nome: 'Pontotel', cat: 'rh_ponto', status: 'planejado', cor: '#7C3AED', campos: [] },
  { id: 'dominio', nome: 'Dominio Sistemas', cat: 'rh_ponto', status: 'planejado', cor: '#0369A1', campos: [] },
  // Sistema de manutenção (CEO 30/11, FRIOESTE): 3 campos da API (login + 2 tokens). O salvar() corta o prefixo
  // 'produttivo_' → chaves 'login', 'device_token', 'auth_token' no Vault via fn_credencial_salvar (escopo empresa).
  // A PS nunca grava o token fora do Vault. O nome do fornecedor fica só neste id interno; o texto visível do
  // cliente (BIs/listas) diz "sistema de manutenção" (RD-100).
  { id: 'produttivo', nome: 'Produttivo', cat: 'manutencao', status: 'ativo', cor: '#2DD4BF', manutConector: true, campos: [
    { k: 'produttivo_login', l: 'E-mail de login (usuário administrador)', p: 'E-mail do usuário administrador', ajuda: 'conectores.produttivo_login' },
    { k: 'produttivo_device_token', l: 'Device Token', p: 'Device Token da API', secret: true, ajuda: 'conectores.produttivo_device_token' },
    { k: 'produttivo_auth_token', l: 'Authentication Token', p: 'Authentication Token da API', secret: true, ajuda: 'conectores.produttivo_auth_token' },
  ] },
  { id: 'engeman', nome: 'Engeman', cat: 'manutencao', status: 'planejado', cor: '#0891B2', campos: [] },
  { id: 'manusis', nome: 'Manusis', cat: 'manutencao', status: 'planejado', cor: '#4338CA', campos: [] },
  { id: 'checklistfacil', nome: 'Checklist Facil', cat: 'manutencao', status: 'planejado', cor: '#059669', campos: [] },
  // Parte D.3 → Parte E: cadastro da credencial da API de rastreamento. Contrato lido pelo sincronizador da frota:
  // provider 'brasilsat', escopo 'empresa', chaves 'account' e 'senha' (o salvar() corta o prefixo 'brasilsat_'),
  // as duas no Vault via fn_credencial_salvar. A PS nunca grava a senha fora do Vault.
  { id: 'brasilsat', nome: 'Brasil Sat', cat: 'logistica', status: 'ativo', cor: '#CA8A04', campos: [{ k: 'brasilsat_account', l: 'Conta', p: 'Conta de acesso à API', ajuda: 'conectores.brasilsat_account' }, { k: 'brasilsat_senha', l: 'Senha', p: 'Senha da conta da API', secret: true, ajuda: 'conectores.brasilsat_senha' }], syncExterno: 'A frota é sincronizada automaticamente pela PS a partir desta credencial e aparece no BI de Logística.' },
  { id: 'sascar', nome: 'Sascar / Michelin', cat: 'logistica', status: 'planejado', cor: '#1D4ED8', campos: [] },
  { id: 'worldsat', nome: 'World Sat', cat: 'logistica', status: 'planejado', cor: '#0E7490', campos: [] },
  { id: 'pluggy', nome: 'Pluggy', cat: 'banco', status: 'em_breve', cor: '#06B6D4', campos: [{ k: 'pluggy_client_id', l: 'Client ID', p: 'Pluggy Client ID' }] },
  { id: 'belvo', nome: 'Belvo', cat: 'banco', status: 'em_breve', cor: '#14B8A6', campos: [{ k: 'belvo_secret_id', l: 'Secret ID', p: 'Belvo Secret ID' }] },
  { id: 'asaas', nome: 'Asaas', cat: 'pagamento', status: 'em_breve', cor: '#10B981', campos: [{ k: 'asaas_api_key', l: 'API Key', p: 'Chave API Asaas' }] },
  { id: 'cora', nome: 'Cora', cat: 'pagamento', status: 'planejado', cor: '#EC4899', campos: [] },
  { id: 'iugu', nome: 'Iugu', cat: 'pagamento', status: 'planejado', cor: '#A855F7', campos: [] },
  { id: 'enotas', nome: 'eNotas', cat: 'fiscal', status: 'em_breve', cor: '#6366F1', campos: [{ k: 'enotas_api_key', l: 'API Key', p: 'Chave eNotas' }] },
  { id: 'focusnfe', nome: 'Focus NFe', cat: 'fiscal', status: 'planejado', cor: '#8B5CF6', campos: [] },
]

const statusLabel = (s: string) => s === 'ativo' ? 'Ativo' : s === 'em_breve' ? 'Em breve' : 'Planejado'
const statusCor = (s: string) => s === 'ativo' ? C.g : s === 'em_breve' ? C.b : C.txd

// Mapa conector.id -> provider em erp_credencial (Cofre B.9).
// Reorganizacao 3 telas (diretriz CEO 06/07): Conectores mostra credencial
// no Vault por (company_id, provider) — a fonte canonica sao os secrets em
// erp_credencial escopo='empresa'. Legado em companies.<field> ainda existe
// pra retro-compat; badge Vault indica migracao pro Cofre canonico.
const CONECTOR_PROVIDER: Record<string, string> = {
  iopoint: 'iopoint',
  atak: 'atak',
  focusnfe: 'focus',
  pluggy: 'pluggy',
  omie: 'omie',
  contaazul: 'contaazul',
  nibo: 'nibo',
  brasilsat: 'brasilsat',
  produttivo: 'produttivo',
}

// Status do Agente ATAK por LEITURA (Parte D.2): mesmas fontes da rota direta — fn_atak_conexao_listar
// (atak_conexao_config) e erp_agente_status (heartbeat). Nada é gravado.
type AtakStatus = { configurado: boolean; ativo: boolean; heartbeat: string | null; agenteStatus: string | null }
const ATAK_HEARTBEAT_MIN = 30 // 2 ciclos de ~15 min (mesma régua do "online" da rota direta)
const atakConectado = (a: AtakStatus | null) => {
  if (!a?.configurado || !a.ativo || !a.heartbeat) return false
  return (Date.now() - new Date(a.heartbeat).getTime()) / 60000 < ATAK_HEARTBEAT_MIN
}

// Credencial cadastrada no Vault (Cofre B.9) por provider.
// Mantida indexada por provider pra habilitar editar/excluir sem re-fetch.
type VaultCred = { id: string; nome_secret_vault: string; label: string | null; chave: string }

// Status do conector do sistema de manutenção (fn_manut_conector_status): leitura pura, guardada por empresa.
// `totais` (count por tabela) chega quando a migration de totais estiver na main; antes disso fica indefinido (a
// tela mostra só a última leitura e o status, sem quebrar).
type ManutStatus = {
  tem_credencial: boolean; ultimo_status: string | null; ultimo_erro: string | null
  ultima_sync_em: string | null; ultima_sync_ok_em: string | null
  contagens?: Record<string, number>; totais?: Record<string, number>
}

export default function ConectoresPage() {
  // FIX-FONTE-UNICA-EMPRESA (07/07 · CEO):
  // Antes: tela tinha seletor proprio de empresa (companies + grupos + select
  // local). CEO salvou IO Point na Breier (seletor local) achando ser Frioeste
  // (seletor da sidebar) — bug de dupla fonte. Agora fonte unica: useCompanyIds
  // (ps_empresa_sel canonico da sidebar). Se consolidado/grupo -> empty state.
  const { companyIds, selInfo, loading: companiesLoading, sel } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && sel && companyIds.length === 1 ? sel : null

  const [empresa, setEmpresa] = useState<any>(null)
  const [filtro, setFiltro] = useState('todos')
  const [open, setOpen] = useState<string | null>(null)
  const [configs, setConfigs] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [msg, setMsg] = useState('')
  const [lastSync, setLastSync] = useState('')
  const [syncCount, setSyncCount] = useState(0)
  // Credenciais Vault por provider (id + nome_secret_vault) — necessario pra editar/excluir.
  const [vaultCreds, setVaultCreds] = useState<Record<string, VaultCred>>({})
  // Importação de NFS-e (notas de serviço) do Omie — desligamento do Omie (M.m, R.R...).
  // Chama /api/omie/nfse/importar (#2712): prévia (dry_run) → gravar com retomada paginada.
  const [nfseBusy, setNfseBusy] = useState(false)
  const [nfseResumo, setNfseResumo] = useState('')
  const [atak, setAtak] = useState<AtakStatus | null>(null)
  const [manutStatus, setManutStatus] = useState<ManutStatus | null>(null)
  const [manutBusy, setManutBusy] = useState(false)

  // Status do conector de manutenção da empresa (última leitura + totais + erro). Sem acesso → a RPC falha e fica null.
  const carregarManutStatus = async (companyId: string) => {
    const { data, error } = await supabase.rpc('fn_manut_conector_status', { p_company_id: companyId })
    setManutStatus(error ? null : (data as ManutStatus | null))
  }

  const carregarAtak = async (companyId: string) => {
    const [lst, ag] = await Promise.all([
      supabase.rpc('fn_atak_conexao_listar', { p_company_id: companyId }),
      supabase.from('erp_agente_status').select('ultimo_heartbeat,status').eq('company_id', companyId).maybeSingle(),
    ])
    const cx = (lst.data as { conexao?: { ativo?: boolean } | null } | null)?.conexao ?? null
    const a = ag.data as { ultimo_heartbeat: string | null; status: string | null } | null
    setAtak({ configurado: !!cx, ativo: !!cx?.ativo, heartbeat: a?.ultimo_heartbeat ?? null, agenteStatus: a?.status ?? null })
  }

  // Recarrega empresa (dados brutos + credenciais Vault) sempre que empresaUnica muda
  useEffect(() => {
    if (companiesLoading) return
    if (!empresaUnica) { setEmpresa(null); setVaultCreds({}); return }
    let alive = true
    ;(async () => {
      void carregarAtak(empresaUnica)
      void carregarManutStatus(empresaUnica)
      const { data: emp } = await supabase.from('companies').select('*').eq('id', empresaUnica).maybeSingle()
      if (!alive) return
      setEmpresa(emp)

      // Configs iniciais dos campos legacy (Omie/Nibo/ContaAzul ainda leem de companies.<field>)
      const cfg: Record<string, string> = {}
      for (const con of CONNECTORS) {
        for (const campo of (con.campos || [])) {
          cfg[campo.k] = (emp as Record<string, unknown> | null)?.[campo.k] as string || ''
        }
      }
      setConfigs(cfg)

      // Last sync info
      const { data: imports } = await supabase.from('omie_imports').select('imported_at').eq('company_id', empresaUnica).order('imported_at', { ascending: false }).limit(1)
      if (!alive) return
      if (imports && imports.length > 0) {
        setLastSync(new Date(imports[0].imported_at).toLocaleString('pt-BR'))
        const { data: all } = await supabase.from('omie_imports').select('id').eq('company_id', empresaUnica)
        if (alive) setSyncCount(all?.length || 0)
      } else { setLastSync('Nunca'); setSyncCount(0) }

      // Cofre canonico: quais providers tem credencial pra essa empresa (id + nome vault)
      const { data: creds } = await supabase.from('erp_credencial')
        .select('id, provider, chave, nome_secret_vault, label')
        .eq('escopo', 'empresa')
        .eq('company_id', empresaUnica)
        .eq('ativo', true)
      if (!alive) return
      const map: Record<string, VaultCred> = {}
      for (const row of ((creds ?? []) as { id: string; provider: string; chave: string; nome_secret_vault: string; label: string | null }[])) {
        // Se ha varias chaves por provider (ex: Omie tem app_key + app_secret),
        // fica a mais recente — botao Excluir vai remover apenas essa.
        // Suficiente pra o CEO desconectar um conector inteiro clicando 1 vez.
        map[row.provider] = { id: row.id, nome_secret_vault: row.nome_secret_vault, label: row.label, chave: row.chave }
      }
      setVaultCreds(map)
    })()
    return () => { alive = false }
  }, [empresaUnica, companiesLoading])

  const recarregarVault = async () => {
    if (!empresaUnica) return
    const { data: creds } = await supabase.from('erp_credencial')
      .select('id, provider, chave, nome_secret_vault, label')
      .eq('escopo', 'empresa')
      .eq('company_id', empresaUnica)
      .eq('ativo', true)
    const map: Record<string, VaultCred> = {}
    for (const row of ((creds ?? []) as { id: string; provider: string; chave: string; nome_secret_vault: string; label: string | null }[])) {
      map[row.provider] = { id: row.id, nome_secret_vault: row.nome_secret_vault, label: row.label, chave: row.chave }
    }
    setVaultCreds(map)
  }

  // Recarrega last sync + count apos disparar sincronizar em Omie/Nibo/ContaAzul.
  const recarregarSyncInfo = async () => {
    if (!empresaUnica) return
    const { data: imports } = await supabase.from('omie_imports').select('imported_at').eq('company_id', empresaUnica).order('imported_at', { ascending: false }).limit(1)
    if (imports && imports.length > 0) {
      setLastSync(new Date(imports[0].imported_at).toLocaleString('pt-BR'))
      const { data: all } = await supabase.from('omie_imports').select('id').eq('company_id', empresaUnica)
      setSyncCount(all?.length || 0)
    }
  }

  const excluirCredencial = async (conId: string) => {
    if (!empresa) return
    const provider = CONECTOR_PROVIDER[conId] ?? conId
    const cred = vaultCreds[provider]
    if (!cred) { setMsg('Sem credencial pra excluir.'); return }
    const nomeEmpresa = empresa.nome_fantasia || empresa.razao_social || 'esta empresa'
    if (!window.confirm(`EXCLUIR credencial "${cred.label || provider}" de ${nomeEmpresa}?\n\nO conector fica desconectado até um novo Salvar. Ação irreversível.`)) return
    setDeleting(conId); setMsg('')
    const { error } = await supabase.rpc('fn_credencial_inativar', { p_id: cred.id })
    setDeleting(null)
    if (error) { setMsg('Erro ao excluir: ' + error.message); return }
    setMsg(`EXCLUIU credencial de ${nomeEmpresa}`)
    await recarregarVault()
    setTimeout(() => setMsg(''), 4000)
  }

  // FIX-CONECTORES-VAULT (07/07 · CEO):
  // Antes: salvar() gravava em `companies.<field>` (colunas legadas) — nunca ia
  // pro Vault, badge "VAULT OK" nunca aparecia, sync IO Point ficava sem token.
  // Agora: chama fn_credencial_salvar (RPC Cofre B.9) por campo -> escreve no
  // Vault via SECURITY DEFINER + upsert em erp_credencial escopo=empresa +
  // company_id. Pilar 2 respeitado: token nunca trafega em GET, so via revelar.
  const salvar = async (conId: string) => {
    if (!empresa) return
    setSaving(true); setMsg('')
    const con = CONNECTORS.find(c => c.id === conId)
    if (!con) { setSaving(false); return }
    const provider = CONECTOR_PROVIDER[con.id] ?? con.id

    let salvos = 0
    for (const campo of con.campos) {
      const valor = (configs[campo.k] ?? '').trim()
      if (!valor) continue // pula campo vazio — permite salvar parcial

      // Chave curta padronizada: 'iopoint_api_key' -> 'api_key'
      const chave = campo.k.startsWith(conId + '_')
        ? campo.k.slice(conId.length + 1)
        : campo.k

      const { data, error } = await supabase.rpc('fn_credencial_salvar', {
        p_provider: provider,
        p_chave: chave,
        p_valor: valor,
        p_escopo: 'empresa',
        p_company_id: empresa.id,
        p_label: `${con.nome} · ${campo.l}`,
      })
      if (error) {
        setMsg(`Erro ao salvar ${campo.l}: ${error.message}`)
        setSaving(false)
        return
      }
      const j = data as { sucesso?: boolean; erro?: string; nome_vault?: string } | null
      if (!j?.sucesso) {
        setMsg(`Erro ao salvar ${campo.l}: ${j?.erro ?? 'falha desconhecida'}`)
        setSaving(false)
        return
      }
      salvos++
    }

    if (salvos === 0) {
      setMsg('Preencha ao menos um campo pra salvar.')
    } else {
      const jaTinha = vaultCreds[provider]
      // AUTO-CONECTAR PONTO (Opcao B · CEO): salvar a chave LIGA tudo sozinho.
      // Providers de ponto (IO Point) → fn_ponto_provider_conectar cria/atualiza a
      // industrial_plants "Matriz" (se faltar) + ind_ponto_provider_config. O botao
      // de Sincronizar (com periodo) passa a aparecer no Ponto Eletronico. Sem sync
      // fake aqui (Pilar 3 / nao mentir).
      let extra = ''
      if ((con as { pontoProvider?: boolean }).pontoProvider) {
        const { data: conn, error: connErr } = await supabase.rpc('fn_ponto_provider_conectar', { p_company_id: empresa.id })
        if (connErr) {
          extra = ` · ⚠ credencial salva, mas o ponto não ligou automaticamente: ${connErr.message}`
        } else {
          const c = conn as { criou_planta?: boolean } | null
          extra = ` · Ponto Eletrônico LIGADO${c?.criou_planta ? ' (unidade Matriz criada)' : ''} — sincronize em Ponto Eletrônico.`
        }
      }
      setMsg(`${jaTinha ? 'ALTEROU' : 'SALVOU'} ${salvos} credencial(is) no Vault para ${empresa.nome_fantasia || empresa.razao_social}${extra}`)
      // Recarrega badges + ids das credenciais (Vault OK + botao Excluir)
      await recarregarVault()
      // Limpa inputs de credencial pra nao ficar valor em memoria depois de gravado
      const limpo = { ...configs }
      for (const campo of con.campos) delete limpo[campo.k]
      setConfigs(limpo)
      // Fecha o card apos salvar (sinal visual de que gravou)
      setOpen(null)
    }
    setSaving(false)
    setTimeout(() => setMsg(''), 4000)
  }

  const testar = async (conId: string) => {
    if (!empresa) return
    setMsg('Testando conexao...')
    if (conId === 'omie') {
      // PR E: as chaves ficam no Vault; o servidor as lê (digitadas e ainda não salvas também valem para testar)
      const appKey = configs['omie_app_key']; const appSecret = configs['omie_app_secret']
      if (!(appKey && appSecret) && !vaultCreds['omie']) { setMsg('Salve App Key e App Secret primeiro'); return }
      try {
        const res = await authFetch('/api/omie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id, app_key: appKey || undefined, app_secret: appSecret || undefined, endpoint: 'geral/empresas/', method: 'ListarEmpresas', params: { pagina: 1, registros_por_pagina: 1 } }) })
        const data = await res.json()
        setMsg(data.error ? 'Erro Omie: ' + data.error : 'Conexao Omie OK!')
      } catch (e: any) { setMsg('Erro: ' + e.message) }
    } else if (conId === 'nibo') {
      const apiKey = configs['nibo_api_key']; const orgId = configs['nibo_org_id']; const apiSecret = configs['nibo_api_secret']
      if (!apiKey && !vaultCreds['nibo']) { setMsg('Salve API Key, API Secret e ID da Empresa primeiro'); return }
      try {
        const res = await authFetch('/api/nibo/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id, nibo_api_key: apiKey || undefined, nibo_api_secret: apiSecret || undefined, nibo_org_id: orgId || undefined, sync_types: ['categorias'] }) })
        const data = await res.json()
        setMsg(data.error ? 'Erro Nibo: ' + data.error : 'Conexao Nibo OK! ' + (data.results?.categorias?.total || 0) + ' categorias encontradas.')
      } catch (e: any) { setMsg('Erro: ' + e.message) }
    } else if (conId === 'contaazul') {
      if (!vaultCreds['contaazul']) { setMsg('Conecte o ContaAzul primeiro (botao Conectar)'); return }
      try {
        const res = await authFetch('/api/contaazul/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id, sync_types: ['categorias'] }) })
        const data = await res.json()
        setMsg(data.error ? 'Erro ContaAzul: ' + data.error : 'Conexao ContaAzul OK! ' + (data.results?.categorias?.total || 0) + ' categorias.')
      } catch (e: any) { setMsg('Erro: ' + e.message) }
    } else { setMsg('Teste disponivel para Omie, Nibo e ContaAzul') }
    setTimeout(() => setMsg(''), 5000)
  }

  const conectarOAuth = async (conId: string) => {
    if (!empresa) return
    if (conId === 'contaazul') {
      const clientId = configs['contaazul_client_id']
      const clientSecret = configs['contaazul_client_secret']
      if (!clientId || !clientSecret) { setMsg('Salve Client ID e Client Secret primeiro'); return }
      // state ASSINADO no servidor (HMAC + 10 min) — o callback rejeita state forjado.
      let state = ''
      try {
        const r = await authFetch('/api/contaazul/state', { method: 'POST', body: JSON.stringify({ company_id: empresa.id, client_id: clientId, client_secret: clientSecret }) })
        const j = await r.json()
        if (!j.ok || !j.state) { setMsg('Erro ao iniciar ContaAzul: ' + (j.error || 'falha')); return }
        state = j.state
      } catch (e: unknown) { setMsg('Erro: ' + (e instanceof Error ? e.message : String(e))); return }
      const redirectUri = encodeURIComponent(window.location.origin + '/api/contaazul/callback')
      const url = `https://api.contaazul.com/auth/authorize?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&state=${encodeURIComponent(state)}&scope=accounting`
      window.location.href = url
    }
  }

  const sincronizar = async (conId: string) => {
    if (!empresa) return
    setSyncing(true); setMsg('Sincronizando dados... (pode levar 1-2 min)')
    try {
      if (conId === 'omie') {
        if (!vaultCreds['omie']) { setMsg('Salve as credenciais primeiro'); setSyncing(false); return }
        const res = await authFetch('/api/omie/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sync_type: 'full', company_id: empresa.id }) })
        const data = await res.json()
        if (data.error) setMsg('Erro: ' + data.error)
        else { const total = Object.values(data.counts || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0); setMsg('Omie: ' + total + ' registros importados!'); recarregarSyncInfo() }
      } else if (conId === 'nibo') {
        if (!vaultCreds['nibo']) { setMsg('Salve as credenciais primeiro'); setSyncing(false); return }
        const res = await authFetch('/api/nibo/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id }) })
        const data = await res.json()
        if (data.error) setMsg('Erro: ' + data.error)
        else { setMsg(data.message || 'Nibo sync OK!'); recarregarSyncInfo() }
      } else if (conId === 'contaazul') {
        if (!vaultCreds['contaazul']) { setMsg('Conecte o ContaAzul primeiro'); setSyncing(false); return }
        const res = await authFetch('/api/contaazul/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id }) })
        const data = await res.json()
        if (data.error) setMsg('Erro: ' + data.error)
        else { setMsg(data.message || 'ContaAzul sync OK!'); recarregarSyncInfo() }
      } else { setMsg('Sync disponivel para Omie, Nibo e ContaAzul') }
    } catch (e: any) { setMsg('Erro: ' + e.message) }
    setSyncing(false); setTimeout(() => setMsg(''), 8000)
  }

  // "Atualizar agora" do conector de manutenção: dispara uma leitura fora da agenda (modo sync na edge
  // manut-conector-sync, como o usuário logado; a edge limita a 1×/min). Recarrega o status ao fim.
  const atualizarManut = async () => {
    if (!empresa) return
    setManutBusy(true); setMsg('Atualizando do sistema de manutenção...')
    try {
      const { data, error } = await supabase.functions.invoke('manut-conector-sync', { body: { modo: 'sync', company_id: empresa.id } })
      if (error) setMsg('Erro ao atualizar: ' + error.message)
      else if ((data as { pulado?: boolean } | null)?.pulado) setMsg('Já atualizado há menos de 1 minuto — aguarde a próxima leitura.')
      else setMsg('Leitura do sistema de manutenção concluída.')
    } catch (e: unknown) { setMsg('Erro: ' + (e instanceof Error ? e.message : String(e))) }
    await carregarManutStatus(empresa.id)
    setManutBusy(false)
    setTimeout(() => setMsg(''), 6000)
  }

  // Prévia da NFS-e do Omie (dry_run=true): consulta quantas notas de serviço existem SEM gravar nada.
  // Prova no dado antes de importar o histórico fiscal (desligamento do Omie).
  const previewNfse = async () => {
    if (!empresa) return
    if (!vaultCreds['omie']) { setMsg('Salve as credenciais do Omie primeiro'); return }
    setNfseBusy(true); setNfseResumo(''); setMsg('Consultando NFS-e no Omie (prévia, sem gravar)...')
    try {
      const res = await authFetch('/api/omie/nfse/importar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id, dry_run: true, pagina_inicial: 1, max_paginas: 1 }) })
      const d = await res.json()
      if (!res.ok || d.error) { setMsg('Erro na prévia de NFS-e: ' + (d.error || ('HTTP ' + res.status))) }
      else {
        const total = Number(d.total_omie || 0)
        setNfseResumo(total > 0
          ? `Prévia: o Omie tem ${total} nota(s) de serviço emitida(s). Nada foi gravado. Clique em “Gravar NFS-e” para importar o histórico completo (idempotente — reimportar não duplica).`
          : 'Prévia: nenhuma NFS-e emitida encontrada no Omie para esta empresa.')
        setMsg('')
      }
    } catch (e: any) { setMsg('Erro: ' + e.message) }
    setNfseBusy(false)
  }

  // Grava as NFS-e do Omie em erp_nfse_emitidas, com retomada paginada (cada chamada cabe nos 300s do servidor).
  // Idempotente por (company_id, provider='omie', provider_reference=nCodNF): reimportar não duplica.
  const gravarNfse = async () => {
    if (!empresa) return
    if (!vaultCreds['omie']) { setMsg('Salve as credenciais do Omie primeiro'); return }
    if (!window.confirm('Importar o histórico de NFS-e (notas de serviço) do Omie para esta empresa?\n\nReimportar não duplica (idempotente). Pode levar alguns minutos para empresas com muitas notas.')) return
    setNfseBusy(true); setMsg('')
    let pagina = 1
    let ins = 0, atu = 0, pul = 0, xmlOk = 0, lidas = 0, totalOmie = 0
    const MAX_CHAMADAS = 60 // trava de segurança da retomada (até 60 lotes de 20 páginas)
    try {
      for (let i = 0; i < MAX_CHAMADAS; i++) {
        setNfseResumo(`Importando NFS-e... (lote a partir da página ${pagina}; ${ins} nova(s), ${atu} atualizada(s) até agora)`)
        const res = await authFetch('/api/omie/nfse/importar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_id: empresa.id, dry_run: false, pagina_inicial: pagina, max_paginas: 20 }) })
        const d = await res.json()
        if (!res.ok || d.error || (Array.isArray(d.erros) && d.erros.length)) {
          const motivo = d.error || (Array.isArray(d.erros) && d.erros[0]) || ('HTTP ' + res.status)
          setMsg('Erro ao importar NFS-e (página ' + pagina + '): ' + motivo)
          break
        }
        ins += Number(d.inseridas || 0); atu += Number(d.atualizadas || 0); pul += Number(d.puladas || 0)
        xmlOk += Number(d.xml_ok || 0); lidas += Number(d.lidas || 0); totalOmie = Number(d.total_omie || totalOmie)
        if (d.proxima_pagina) { pagina = Number(d.proxima_pagina) } else {
          setNfseResumo(`NFS-e importadas: ${ins} nova(s), ${atu} atualizada(s), ${pul} pulada(s) · ${xmlOk} XML baixado(s) · ${lidas} lida(s) de ${totalOmie} no Omie. Reimportar não duplica.`)
          setMsg('Importação de NFS-e concluída.')
          recarregarSyncInfo()
          break
        }
      }
    } catch (e: any) { setMsg('Erro: ' + e.message) }
    setNfseBusy(false)
    setTimeout(() => setMsg(''), 10000)
  }

  const filtered = filtro === 'todos' ? CONNECTORS : CONNECTORS.filter(c => c.cat === filtro)
  // Parte D.2 — "Conectado" por LEITURA: ATAK = conexão ativa + heartbeat recente; demais = credencial ativa da empresa.
  type Situacao = { rotulo: string; cor: string; dica: string } | null
  const situacao = (conId: string): Situacao => {
    if (conId === 'atak') {
      if (!atak?.configurado) return null
      if (atakConectado(atak)) return { rotulo: 'Conectado', cor: C.g, dica: `Agente ativo · último sinal ${new Date(atak.heartbeat as string).toLocaleString('pt-BR')}` }
      if (!atak.ativo) return { rotulo: 'Conexão inativa', cor: C.txd, dica: 'A conexão está cadastrada mas marcada como inativa.' }
      return { rotulo: 'Agente sem sinal', cor: C.y, dica: atak.heartbeat ? `Último sinal do agente ${new Date(atak.heartbeat).toLocaleString('pt-BR')}` : 'O agente ainda não reportou.' }
    }
    const prov = CONECTOR_PROVIDER[conId]
    return prov && vaultCreds[prov] ? { rotulo: 'Conectado', cor: C.g, dica: 'Credencial ativa desta empresa guardada no Vault.' } : null
  }
  const nConectados = CONNECTORS.filter(c => situacao(c.id)?.rotulo === 'Conectado').length
  const stats = { total: CONNECTORS.length, ativo: CONNECTORS.filter(c => c.status === 'ativo').length, breve: CONNECTORS.filter(c => c.status === 'em_breve').length, plan: CONNECTORS.filter(c => c.status === 'planejado').length }

  return (
    <div style={{ padding: '16px 16px 40px', minHeight: '100vh', background: C.bg, color: C.tx }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 9, color: C.go, letterSpacing: 2, textTransform: 'uppercase' }}>Hub Universal</div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.tx, margin: '2px 0 0' }}>Central de Conectores</h1>
          <div style={{ fontSize: 11, color: C.txd }}>{stats.total} conectores | {stats.ativo} ativo | {stats.breve} em breve | 10 categorias</div>
          {empresaUnica && (
            <div style={{ fontSize: 12, color: nConectados ? C.g : C.txm, fontWeight: 700, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
              ● {nConectados} conectado(s) nesta empresa <AjudaCampo chave="conectores.central_conectado" />
            </div>
          )}
        </div>
        <a href="/dashboard" style={{ color: C.go, fontSize: 11, textDecoration: 'none', padding: '5px 10px', border: '1px solid ' + C.bd, borderRadius: 6 }}>Dashboard</a>
      </div>

      {/* FIX-FONTE-UNICA-EMPRESA (07/07 · CEO): seletor duplo REMOVIDO.
          Empresa vem do seletor principal PS na sidebar (ps_empresa_sel).
          Se nao ha empresa unica selecionada, cai em empty state abaixo. */}
      {empresa && (
        <div style={{ background: C.card, borderRadius: 10, padding: 12, marginBottom: 14, borderLeft: '3px solid ' + C.tl, border: '1px solid ' + C.bd }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ fontSize: 9, color: C.txd, textTransform: 'uppercase', letterSpacing: 1 }}>Empresa ativa</div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.tx }}>{empresa.nome_fantasia || empresa.razao_social}</div>
            <div style={{ fontSize: 10, color: C.txm, marginLeft: 'auto' }}>
              <span style={{ color: C.go, fontWeight: 600 }}>{empresa.cnpj || 'Sem CNPJ'}</span>
              {' · Última sync: '}<span style={{ color: lastSync === 'Nunca' ? C.r : C.g }}>{lastSync}</span>
              {syncCount > 0 && <span> · {syncCount} imports</span>}
            </div>
          </div>
          <div style={{ fontSize: 9, color: C.txd, marginTop: 4 }}>
            💡 Trocar empresa? Use o seletor no menu superior da PS. Aqui não há seletor próprio (fonte única).
          </div>
        </div>
      )}

      <div style={{ background: C.card2, borderLeft: '3px solid ' + C.go, borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 11, color: C.txm }}>
        🔌 <b>Conectores</b> = sistemas externos do cliente (ERPs, ponto, manutenção, logística).
        Credencial por empresa vai pro Cofre canônico (<code style={{ color: C.gol }}>erp_credencial · escopo=empresa</code>).
        Badge <b style={{ color: C.g }}>Vault OK</b> = provider já cadastrado no Vault pra empresa selecionada.
        <br />
        Ferramentas da PS (Anthropic, APS, Brapi, Pluggy…) → <a href="/dashboard/cofre" style={{ color: C.gol }}>Cofre</a> ·
        Bancos (Sicoob, Bradesco) → <a href="/dashboard/financeiro/conexoes-bancarias" style={{ color: C.gol }}>Conexões Bancárias</a>.
      </div>

      {msg && <div style={{ background: msg.includes('Erro') || msg.includes('Preencha') ? C.r + '15' : C.g + '15', border: '1px solid ' + (msg.includes('Erro') || msg.includes('Preencha') ? C.r : C.g) + '30', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 12, color: msg.includes('Erro') || msg.includes('Preencha') ? C.r : C.g }}>{msg}</div>}

      {/* FIX-FONTE-UNICA-EMPRESA (07/07): empty state quando consolidado/grupo/sem empresa */}
      {!companiesLoading && !empresaUnica && (
        <div style={{ padding: 40, textAlign: 'center', background: C.card, border: '1px solid ' + C.bd, borderRadius: 10, marginBottom: 14 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.tx, marginBottom: 8 }}>Selecione uma empresa</div>
          <div style={{ fontSize: 12, color: C.txm, maxWidth: 460, margin: '0 auto', lineHeight: 1.5 }}>
            A Central de Conectores grava credencial por empresa (Vault + Cofre B.9).
            Escolha uma empresa específica no seletor da sidebar principal — modo consolidado ou grupo não é aceito aqui pra evitar gravar no lugar errado.
          </div>
        </div>
      )}

      {/* FILTROS */}
      <div style={{ display: 'flex', gap: 3, marginBottom: 12, flexWrap: 'wrap' }}>
        <button onClick={() => setFiltro('todos')} style={{ padding: '4px 10px', borderRadius: 5, fontSize: 10, cursor: 'pointer', fontWeight: 600, border: filtro === 'todos' ? '1px solid ' + C.go : '1px solid ' + C.bd, background: filtro === 'todos' ? C.go + '10' : 'transparent', color: filtro === 'todos' ? C.gol : C.txm }}>Todos ({stats.total})</button>
        {CATS.map(cat => {
          const count = CONNECTORS.filter(c => c.cat === cat.id).length
          return <button key={cat.id} onClick={() => setFiltro(cat.id)} style={{ padding: '4px 10px', borderRadius: 5, fontSize: 10, cursor: 'pointer', fontWeight: 600, border: filtro === cat.id ? '1px solid ' + C.go : '1px solid ' + C.bd, background: filtro === cat.id ? C.go + '10' : 'transparent', color: filtro === cat.id ? C.gol : C.txm }}>{cat.icon} {cat.nome} ({count})</button>
        })}
      </div>

      {/* GRID — so renderiza com empresa selecionada (impede salvar em lugar errado) */}
      {empresaUnica && (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 8 }}>
        {filtered.map(con => (
          <div key={con.id} style={{ background: C.card, borderRadius: 8, border: '1px solid ' + C.bd, overflow: 'hidden', gridColumn: (con as { agenteDetalhado?: boolean }).agenteDetalhado && open === con.id ? '1 / -1' : undefined }}>
            <div onClick={() => {
              const fechando = open === con.id
              setOpen(fechando ? null : con.id)
              // ao fechar o fluxo do agente, relê o status (pode ter salvo/ativado a conexão lá dentro)
              if (fechando && (con as { agenteDetalhado?: boolean }).agenteDetalhado && empresaUnica) void carregarAtak(empresaUnica)
            }} style={{ padding: '12px 14px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 32, height: 32, borderRadius: 6, background: con.cor + '20', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, color: con.cor }}>{con.id.substring(0, 2).toUpperCase()}</div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: C.tx }}>{con.nome}</div>
                  <div style={{ fontSize: 9, color: C.txd }}>{CATS.find(c => c.id === con.cat)?.nome}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                {(() => {
                  const st = situacao(con.id)
                  if (!st) return null
                  return (
                    <span title={st.dica} style={{ fontSize: 9, padding: '2px 7px', borderRadius: 4, background: st.cor + '18', color: st.cor, fontWeight: 700, border: '1px solid ' + st.cor + '40', letterSpacing: 0.3 }}>
                      ● {st.rotulo}
                    </span>
                  )
                })()}
                <span style={{ fontSize: 8, padding: '2px 8px', borderRadius: 4, background: statusCor(con.status) + '15', color: statusCor(con.status), fontWeight: 600, border: '1px solid ' + statusCor(con.status) + '30' }}>{statusLabel(con.status)}</span>
              </div>
            </div>

            {open === con.id && (
              <div style={{ padding: '0 14px 14px', borderTop: '1px solid ' + C.bd + '50' }}>
                {(con as { agenteDetalhado?: boolean }).agenteDetalhado ? (
                  <div style={{ paddingTop: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, color: C.txm }}>
                      Agente PS no servidor do cliente: conexão, domínios, token e instalador. <AjudaCampo chave="conectores.central_atak_agente" />
                      <a href="/dashboard/industrial/conectores" style={{ marginLeft: 'auto', color: C.gol, fontSize: 11 }}>abrir em tela cheia →</a>
                    </div>
                    <ConectorAtakAgente embutido />
                  </div>
                ) : con.campos.length > 0 ? (
                  <>
                    {con.campos.map(campo => (
                      <label key={campo.k} style={{ display: 'block', marginTop: 8 }}>
                        <div style={{ fontSize: 9, color: C.txd, marginBottom: 3, display: 'flex', alignItems: 'center', gap: 4 }}>{campo.l} <AjudaCampo chave={(campo as { ajuda?: string }).ajuda ?? 'conectores.central_credencial'} /></div>
                        <input type={(campo as any).secret ? 'password' : 'text'} autoComplete={(campo as { secret?: boolean }).secret ? 'new-password' : undefined} value={configs[campo.k] || ''} onChange={e => setConfigs({ ...configs, [campo.k]: e.target.value })} placeholder={campo.p} style={{ width: '100%', background: C.bg, border: '1px solid ' + C.bd, color: C.tx, padding: '8px 10px', borderRadius: 6, fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
                      </label>
                    ))}
                    {/* FIX-CONECTORES-EDITAR-EXCLUIR (07/07 · CEO): informe se ja existe
                        credencial salva no Vault desta empresa pra este conector.
                        Salvar continua sendo update (upsert por chave). Excluir usa
                        fn_credencial_inativar (soft-delete + esconde badge Vault OK). */}
                    {vaultCreds[CONECTOR_PROVIDER[con.id] ?? '__none__'] && (
                      <div style={{ marginTop: 10, padding: '6px 10px', background: C.g + '10', border: '1px solid ' + C.g + '30', borderRadius: 6, fontSize: 10, color: C.g }}>
                        🔒 Credencial cadastrada no Vault para esta empresa. Digite acima pra ALTERAR ou use Excluir pra desconectar.
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                      {/* FIX-CONECTORES-VAULT (07/07): habilitado tambem em em_breve
                          (mensagem abaixo ja explica que o secret fica salvo pra quando
                          ativarmos a sync). Testar/Sincronizar seguem so em ativo. */}
                      <button onClick={() => salvar(con.id)} disabled={saving || !!deleting} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: C.go, color: '#fff', fontSize: 11, fontWeight: 700, cursor: saving || deleting ? 'not-allowed' : 'pointer', opacity: saving || deleting ? 0.6 : 1 }}>
                        {saving ? '...' : (vaultCreds[CONECTOR_PROVIDER[con.id] ?? '__none__'] ? 'Alterar' : 'Salvar')}
                      </button>
                      {vaultCreds[CONECTOR_PROVIDER[con.id] ?? '__none__'] && (
                        <button
                          onClick={() => excluirCredencial(con.id)}
                          disabled={saving || deleting === con.id}
                          style={{
                            padding: '8px 14px', borderRadius: 6, border: '1px solid ' + C.r + '60',
                            background: 'transparent', color: C.r, fontSize: 11, fontWeight: 700,
                            cursor: (saving || deleting === con.id) ? 'not-allowed' : 'pointer',
                            opacity: (saving || deleting === con.id) ? 0.6 : 1,
                          }}
                        >
                          {deleting === con.id ? '...' : '🗑 Excluir'}
                        </button>
                      )}
                      {con.status === 'ativo' && !(con as { pontoProvider?: boolean }).pontoProvider && !(con as { syncExterno?: string }).syncExterno && !(con as { manutConector?: boolean }).manutConector && (
                        <>
                          {(con as any).oauth && <button onClick={() => conectarOAuth(con.id)} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: '#0EA5E9', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>🔗 Conectar</button>}
                          <button onClick={() => testar(con.id)} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid ' + C.b, background: 'transparent', color: C.b, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>Testar</button>
                          <button onClick={() => sincronizar(con.id)} disabled={syncing} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: syncing ? C.bd : C.g, color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                            {syncing ? 'Sincronizando...' : 'Sincronizar Agora'}
                          </button>
                          {/* NFS-e (notas de serviço): o Sincronizar acima traz cadastros/financeiro;
                              estes botões trazem o histórico fiscal de NFS-e (desligamento do Omie). */}
                          {con.id === 'omie' && (
                            <>
                              <button onClick={previewNfse} disabled={nfseBusy} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid ' + C.p, background: 'transparent', color: C.p, fontSize: 11, fontWeight: 600, cursor: nfseBusy ? 'not-allowed' : 'pointer', opacity: nfseBusy ? 0.6 : 1 }}>
                                {nfseBusy ? '...' : 'NFS-e: prévia'}
                              </button>
                              <button onClick={gravarNfse} disabled={nfseBusy} style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: nfseBusy ? C.bd : C.p, color: '#fff', fontSize: 11, fontWeight: 700, cursor: nfseBusy ? 'not-allowed' : 'pointer' }}>
                                {nfseBusy ? 'Importando...' : 'Gravar NFS-e'}
                              </button>
                            </>
                          )}
                        </>
                      )}
                      {/* Providers de ponto: sync real (com periodo) vive no Ponto Eletronico.
                          Nao fingimos sync aqui — mandamos pra tela certa (Pilar 3 / nao mentir). */}
                      {(con as { pontoProvider?: boolean }).pontoProvider && (
                        <a href="/dashboard/ehs/ponto" style={{ padding: '8px 16px', borderRadius: 6, border: 'none', background: C.g, color: '#fff', fontSize: 11, fontWeight: 700, textDecoration: 'none', display: 'inline-block' }}>
                          ⟳ Sincronizar em Ponto Eletrônico →
                        </a>
                      )}
                    </div>
                    {/* Conector de manutenção: linha de status (última leitura + totais + erro) + "Atualizar agora". */}
                    {(con as { manutConector?: boolean }).manutConector && (() => {
                      const s = manutStatus
                      const t = s?.totais ?? {}
                      const fmt = (n?: number) => (n ?? 0).toLocaleString('pt-BR')
                      const semCred = !s?.tem_credencial
                      const corPonto = semCred ? C.txd : s?.ultimo_status === 'ok' ? C.g : (s?.ultimo_status && s.ultimo_status !== 'ok') ? C.r : C.y
                      const temTotais = s?.totais && Object.keys(s.totais).length > 0
                      let linha: string
                      if (semCred) linha = 'Cadastre o e-mail de login e os 2 tokens acima para conectar o sistema de manutenção.'
                      else if (s?.ultima_sync_em) {
                        const quando = new Date(s.ultima_sync_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                        linha = temTotais
                          ? `Última leitura ${quando} · ${fmt(t.ordem)} ordens · ${fmt(t.execucao)} checklists · ${fmt(t.ativo)} locais`
                          : `Última leitura ${quando}`
                      } else linha = 'Ainda sem leitura — toque em "Atualizar agora" ou aguarde a próxima (a cada 30 min).'
                      return (
                        <div style={{ marginTop: 10 }}>
                          <div title="A leitura do sistema de manutenção acontece sozinha a cada 30 min. 'Atualizar agora' força uma leitura imediata." style={{ fontSize: 11, color: C.txm, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ color: corPonto, fontSize: 10 }}>●</span> {linha}
                          </div>
                          {s?.ultimo_erro && s.ultimo_status && s.ultimo_status !== 'ok' && (
                            <div style={{ marginTop: 6, padding: '6px 10px', background: C.r + '10', border: '1px solid ' + C.r + '30', borderRadius: 6, fontSize: 10, color: C.r }}>{s.ultimo_erro}</div>
                          )}
                          <button onClick={atualizarManut} disabled={manutBusy || semCred} title="Buscar agora as ordens, checklists e locais no sistema de manutenção (no máximo 1 vez por minuto)." style={{ marginTop: 8, padding: '8px 16px', borderRadius: 6, border: 'none', background: (manutBusy || semCred) ? C.bd : C.g, color: '#fff', fontSize: 11, fontWeight: 700, cursor: (manutBusy || semCred) ? 'not-allowed' : 'pointer' }}>
                            {manutBusy ? 'Atualizando...' : '⟳ Atualizar agora'}
                          </button>
                        </div>
                      )
                    })()}
                    {con.id === 'omie' && con.status === 'ativo' && (
                      <div style={{ marginTop: 8, fontSize: 9, color: C.txd, lineHeight: 1.5 }}>
                        📄 <b style={{ color: C.txm }}>NFS-e</b>: traz o histórico de notas de serviço emitidas do Omie para o PS (para desligar o Omie). Comece pela <b>prévia</b> (não grava) e depois <b>Gravar</b> — reimportar não duplica.
                        {nfseResumo && <div style={{ marginTop: 6, padding: '6px 10px', background: C.p + '10', border: '1px solid ' + C.p + '30', borderRadius: 6, fontSize: 10, color: C.p }}>{nfseResumo}</div>}
                      </div>
                    )}
                    {(con as { syncExterno?: string }).syncExterno && <div style={{ fontSize: 10, color: C.txm, marginTop: 8, lineHeight: 1.5 }}><Truck size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />{(con as { syncExterno?: string }).syncExterno}</div>}
                    {con.status !== 'ativo' && <div style={{ fontSize: 9, color: C.txd, marginTop: 6 }}>Integracao em desenvolvimento. Salve as credenciais para quando ativarmos.</div>}
                  </>
                ) : (
                  <div style={{ padding: '10px 0', fontSize: 11, color: C.txd }}>Conector planejado — sem configuracao disponivel ainda.</div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      )}

      <div style={{ fontSize: 8, color: C.txd, textAlign: 'center', marginTop: 20 }}>PS Gestao e Capital — Central de Conectores v8.7.4 | {stats.total} conectores | 10 categorias</div>
    </div>
  )
}
