'use client'

// Viagem · fechamento administrativo (CEO 30/09 e 01/10): só viagens NOVAS. O administrativo abre a viagem, lança os
// cupons (despesa ou abastecimento, cada um com a SUA obra — rateio), confere o adiantamento (5.01) × gastos × saldo
// (5.02) e fecha. Gravação só pelas funções do banco (fn_viagem_*); o fechamento emite o evento 'viagem_fechada' e o
// título nasce no GE pela fn_viagem_lancar_ge (onda 2: centro de custo = obra) — esta tela não calcula nem grava título.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Lock, Filter, ExternalLink, MapPin } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { ConsumoVeiculo } from './ConsumoVeiculo'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { FORMAS_PAGAMENTO_VIAGEM } from '@/lib/viagem/modeloPlanilha'
import { CampoComprovante, VerComprovante } from './Comprovante'
import { AssinaturaAcerto } from './AssinaturaAcerto'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { IndicadoresViagem } from './IndicadoresViagem'
import { PreviaFechamento } from './PreviaFechamento'
import { precoLitro, resumoTexto, validarLancamento, rotuloTipoDespesa, TIPOS_DESPESA_OPCOES, type LancamentoForm } from '@/lib/viagem/tela'
import { RelatorioViagens } from './RelatorioViagens'

const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)'
type Viagem = { id: string; numero: number; colaborador_nome: string; obra_id: string; periodo_inicio: string; periodo_fim: string; adiantamento: number; status: string; km_inicial: number | null; km_final: number | null; placa: string | null; origem: string | null; destino: string | null; funcionario_id: string | null; veiculo_id: string | null; observacao: string | null }
// quem vai (pessoas da Mão de obra / equipes) e veículo da Frota — PR2 das viagens amarradas (CEO 01/12)
type Pessoa = { id: string; nome_completo: string }
type Equipe = { id: string; nome: string }
type Veic = { id: string; placa: string | null; modelo: string | null; km_inicial: number | null; km_informado: number | null }
type Participante = { id: string; funcionario_id: string | null; equipe_id: string | null; nome: string; papel: string }
type Lanc = { id: string; tipo: string; data: string; fornecedor_nome: string; categoria: string; forma_pagamento: string; valor: number; obra_id: string; pago_colaborador: boolean; litros: number | null; hodometro: number | null; anexo_path: string | null; tipo_despesa: string | null; rateio: boolean }
// #viagem-rateio: obra do rateio da viagem (erp_viagem_obra) — a viagem atende várias obras e cada despesa "rateada"
// se divide pelos pesos. Critério km/dias/percentual (percentual soma 100). Cupom não-rateado vai direto para a obra dele.
type RateioObra = { obra_id: string; peso: string }
type Resumo = { total: number; adiantamento: number; pago_colaborador: number; saldo: number; km_rodado: number | null; custo_km: number | null; litros: number | null; media_km_l: number | null }
type Obra = { id: string; numero: string; nome: string }
type Cat = { codigo: string; descricao: string }
const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dt = (s: string) => s.split('-').reverse().join('/')
// rótulo em linguagem do usuário para a situação do título no GE (erp_viagem_ge_titulo.situacao)
const situacaoGe = (s: string) => ({ pago_empresa: 'Pago pela empresa', a_prazo: 'A prazo (em aberto)', coberto_adiantamento: 'Coberto pelo adiantamento', reembolso_colaborador: 'Reembolso ao colaborador' } as Record<string, string>)[s] ?? s
const campo = 'w-full rounded-lg border px-2 py-1.5 text-sm'
const vazio = (obra: string, ini: string): LancamentoForm => ({ tipo: 'despesa', data: ini, fornecedor_nome: '', categoria: '', forma_pagamento: 'dinheiro', valor: '', obra_id: obra, pago_colaborador: true, litros: '', hodometro: '', tanque_cheio: true, tipo_despesa: '', ratear: false })

export default function ViagensPage() {
  // Empresa ESCOLHIDA no topo (não a primeira da lista): usuário com várias empresas via a da tela, como na Frota.
  const { sel } = useCompanyIds()
  const empresa = sel && !sel.startsWith('group_') && sel !== 'consolidado' ? sel : null
  const [viagens, setViagens] = useState<Viagem[]>([])
  const [obras, setObras] = useState<Obra[]>([])
  const [cats, setCats] = useState<Cat[]>([])
  // PR2 viagens amarradas: pessoas da Mão de obra, equipes e veículos da Frota (para "quem vai" e o seletor de veículo)
  const [pessoas, setPessoas] = useState<Pessoa[]>([])
  const [equipes, setEquipes] = useState<Equipe[]>([])
  const [veiculos, setVeiculos] = useState<Veic[]>([])
  const [aberta, setAberta] = useState<Viagem | null>(null)
  const [lancs, setLancs] = useState<Lanc[]>([])
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [nova, setNova] = useState(false)
  // intenção ao abrir Nova viagem: 'normal' (abre Quem vai em edição depois) ou 'lancar' (abre o lançamento depois)
  const [novaIntent, setNovaIntent] = useState<'normal' | 'lancar'>('normal')
  // abre o card "Quem vai" em edição assim que a viagem recém-criada é aberta (R2 da revisão #7248)
  const [quemVaiAutoEdit, setQuemVaiAutoEdit] = useState(false)
  // "Lançar despesa" sem viagem aberta na tela: se a empresa já tem viagens abertas, escolher uma (não duplicar)
  const [escolherLancar, setEscolherLancar] = useState(false)
  const [form, setForm] = useState<Record<string, string>>({})
  const [lf, setLf] = useState<LancamentoForm | null>(null)
  const [km, setKm] = useState({ ini: '', fim: '' })
  // km de saída menor que o último km conhecido do veículo: avisa e pede confirmação (um clique a mais), não bloqueia
  const [kmConfirmSaida, setKmConfirmSaida] = useState(false)
  const [msg, setMsg] = useState('')
  const [aviso, setAviso] = useState('')
  // Lançar no GE: confirmação para cadastrar o parceiro (favorecido) do responsável quando ele ainda não existe
  const [parceiroPrompt, setParceiroPrompt] = useState<{ id: string; nome: string; cpf: string; cpfMasc: string } | null>(null)
  // viagens já lançadas no GE (nº de títulos por viagem), lidas do vínculo erp_viagem_ge_titulo
  const [noGe, setNoGe] = useState<Record<string, number>>({})
  // títulos REAIS criados no contas a pagar quando a viagem foi lançada no GE (situação + valor), para o "Ver a conta"
  // mostrar o lançamento exato no GE sem sair da tela (auditor 27/10: "Ver a conta precisa chegar ao lançamento do GE")
  const [geTitulos, setGeTitulos] = useState<Record<string, { situacao: string; valor: number }[]>>({})
  const [busy, setBusy] = useState(false)
  // fechar passa pela prévia; excluir lançamento pode ser desfeito por 15 min (fn_viagem_lancamento_restaurar)
  const [previa, setPrevia] = useState(false)
  const [desfazer, setDesfazer] = useState<string | null>(null)
  // perfil consulta (viewer) só lê: o banco barra a gravação (gatilho trg_viagem_trava_viewer); a tela esconde as ações
  const [podeGravar, setPodeGravar] = useState(false)
  // caminho da foto do comprovante já enviada para o lançamento em edição (vai no anexo_path)
  const [anexo, setAnexo] = useState('')
  // filtro da lista (auditor 25/10): obra, responsável, período e situação — só filtra o que já veio do banco
  const [filtro, setFiltro] = useState({ obra: '', quem: '', de: '', ate: '', situacao: '' })
  // editar os dados da viagem aberta (reusa fn_viagem_salvar com p_id; o banco só altera viagem aberta)
  const [editar, setEditar] = useState(false)
  const [ef, setEf] = useState<Record<string, string>>({})
  // excluir viagem aberta é soft-delete com desfazer de 15 min (fn_viagem_excluir / fn_viagem_restaurar),
  // igual ao lançamento; guarda o id da viagem recém-excluída para o "Desfazer" na lista
  const [desfazerViagem, setDesfazerViagem] = useState<string | null>(null)
  // total de despesas por viagem (mesmo valor do "Total" do resumo: soma dos lançamentos não excluídos), para a
  // listagem mostrar o custo de cada viagem sem precisar abri-la. Confere com fn_viagem_resumo->>'total' (RD-38).
  const [totais, setTotais] = useState<Record<string, number>>({})
  // composição do custo POR viagem (categoria → soma), para a lista abrir "Ver a conta" sem precisar entrar na viagem
  // (auditor PDCA 26/10: breakdown rota/km/taxa/diária na própria listagem fotografada). Mesma base dos "totais"
  // (lançamentos não excluídos), então os números fecham com o "Custo" do card e com o resumo (RD-38).
  const [composicoes, setComposicoes] = useState<Record<string, [string, number][]>>({})
  // id da viagem cuja conta está aberta na lista (um de cada vez); null = todas colapsadas
  const [verConta, setVerConta] = useState<string | null>(null)
  // filtros recolhidos por padrão (auditor 27/10): a barra de 5 campos empurrava os cards para baixo da dobra, então a
  // foto cortava o 3º card (valor "R$ 2.460,3…" e ações do Rafael). Recolhido, a lista sobe e as 3 viagens cabem na foto;
  // o botão mostra quantos filtros estão ativos para o filtro recolhido não ficar "escondido".
  const [filtroAberto, setFiltroAberto] = useState(false)
  // #viagem-rateio: rateio da viagem aberta — obras + peso de cada + critério; e se a seção está em edição.
  const [rateioObras, setRateioObras] = useState<RateioObra[]>([])
  const [rateioCriterio, setRateioCriterio] = useState<string>('percentual')
  const [rateioEdit, setRateioEdit] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) return
    const [v, o, c, g, t, lanc, p, eq, ve] = await Promise.all([
      supabase.from('erp_viagem').select('id,numero,colaborador_nome,obra_id,periodo_inicio,periodo_fim,adiantamento,status,km_inicial,km_final,placa,origem,destino,funcionario_id,veiculo_id,observacao').eq('company_id', empresa).is('excluido_em', null).order('periodo_inicio', { ascending: false }).limit(100),
      supabase.from('projetos_obras').select('id,numero,nome').eq('company_id', empresa).order('numero'),
      supabase.from('erp_plano_contas').select('codigo,descricao').eq('company_id', empresa).eq('ativo', true).order('codigo'),
      supabase.rpc('fn_viagem_pode_gravar', { p_company_id: empresa }),
      supabase.from('erp_viagem_ge_titulo').select('viagem_id,situacao,valor').eq('company_id', empresa).order('valor', { ascending: false }).limit(5000),
      supabase.from('erp_viagem_lancamento').select('viagem_id,valor,categoria').eq('company_id', empresa).is('excluido_em', null).limit(20000),
      supabase.from('compliance_funcionarios').select('id,nome_completo').eq('company_id', empresa).eq('ativo', true).order('nome_completo').limit(2000),
      supabase.from('projetos_equipe').select('id,nome').eq('company_id', empresa).eq('ativo', true).order('nome').limit(1000),
      supabase.from('erp_hub_frota_veiculo').select('id,placa,modelo,km_inicial,km_informado').eq('company_id', empresa).is('excluido_em', null).order('placa').limit(2000),
    ])
    if (v.error) setMsg(erroAmigavel(v.error, 'Não foi possível carregar as viagens. Tente de novo.'))
    setViagens((v.data ?? []) as Viagem[]); setObras((o.data ?? []) as Obra[]); setCats((c.data ?? []) as Cat[])
    setPessoas((p.data ?? []) as Pessoa[]); setEquipes((eq.data ?? []) as Equipe[]); setVeiculos((ve.data ?? []) as Veic[])
    setPodeGravar(g.data === true)
    const ge: Record<string, number> = {}
    const gt: Record<string, { situacao: string; valor: number }[]> = {}
    for (const x of (t.data ?? []) as { viagem_id: string; situacao: string; valor: number }[]) {
      ge[x.viagem_id] = (ge[x.viagem_id] ?? 0) + 1
      ;(gt[x.viagem_id] ??= []).push({ situacao: x.situacao, valor: Number(x.valor ?? 0) })
    }
    setNoGe(ge); setGeTitulos(gt)
    const tot: Record<string, number> = {}
    const porCat: Record<string, Map<string, number>> = {}
    for (const x of (lanc.data ?? []) as { viagem_id: string; valor: number; categoria: string | null }[]) {
      tot[x.viagem_id] = (tot[x.viagem_id] ?? 0) + Number(x.valor ?? 0)
      const cat = x.categoria || 'Sem categoria'
      const m = (porCat[x.viagem_id] ??= new Map())
      m.set(cat, (m.get(cat) ?? 0) + Number(x.valor ?? 0))
    }
    const comp: Record<string, [string, number][]> = {}
    for (const [vid, m] of Object.entries(porCat)) comp[vid] = [...m.entries()].sort((a, b) => b[1] - a[1])
    setTotais(tot); setComposicoes(comp)
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da empresa
  useEffect(() => { carregar() }, [carregar])
  // viagem criada a partir da obra (cockpit → ?obra=<id>): abre o formulário já com a obra e a saída/volta = hoje.
  // Com ver=relatorio o destino é o relatório da obra (jornada obra → relatório), não o formulário: não abre aqui.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const obra = q.get('obra')
    if (!obra || q.get('ver') === 'relatorio' || !podeGravar || !obras.some((o) => o.id === obra)) return
    const hoje = new Date().toLocaleDateString('sv-SE')
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pré-preenche uma vez quando a obra da URL carrega
    setNova(true); setForm((f) => (f.obra_id ? f : { ...f, obra_id: obra, periodo_inicio: hoje, periodo_fim: hoje }))
  }, [podeGravar, obras])

  const abrir = useCallback(async (v: Viagem) => {
    setAberta(v); setLf(null); setAnexo(''); setPrevia(false); setEditar(false); setRateioEdit(false); setQuemVaiAutoEdit(false); setKmConfirmSaida(false); setKm({ ini: v.km_inicial?.toString() ?? '', fim: v.km_final?.toString() ?? '' })
    const [l, r, ro] = await Promise.all([
      supabase.from('erp_viagem_lancamento').select('id,tipo,data,fornecedor_nome,categoria,forma_pagamento,valor,obra_id,pago_colaborador,litros,hodometro,anexo_path,tipo_despesa,rateio').eq('viagem_id', v.id).is('excluido_em', null).order('data'),
      supabase.rpc('fn_viagem_resumo', { p_viagem_id: v.id }),
      // #viagem-rateio: obras que a viagem atende + peso de cada (erp_viagem_obra)
      supabase.from('erp_viagem_obra').select('obra_id,peso,criterio').eq('viagem_id', v.id).is('excluido_em', null),
    ])
    setLancs((l.data ?? []) as Lanc[]); setResumo((r.data as Resumo) ?? null)
    const rows = (ro.data ?? []) as { obra_id: string; peso: number; criterio: string }[]
    setRateioObras(rows.map((x) => ({ obra_id: x.obra_id, peso: String(x.peso) })))
    setRateioCriterio(rows[0]?.criterio ?? 'percentual')
  }, [])

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true); setMsg(''); setAviso('')
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    const d = data as { ok?: boolean; erro?: string; erros?: string[]; titulos?: number; total?: number; reembolso_colaborador?: number; a_devolver?: number } | null
    if (error || !d?.ok) { const cod = d?.erro ? codigoAmigavel(d.erro, 'Não foi possível salvar') : ((d?.erros ?? []).join(' · ') || 'Não foi possível salvar'); setMsg(erroAmigavel(error, cod)); return null }
    return d
  }
  const obraNome = (id: string) => { const o = obras.find((x) => x.id === id); return o ? `${o.numero} · ${o.nome}` : '—' }
  const filtradas = useMemo(() => {
    const quem = filtro.quem.trim().toLowerCase()
    return viagens.filter((v) => (!filtro.obra || v.obra_id === filtro.obra)
      && (!quem || v.colaborador_nome.toLowerCase().includes(quem))
      && (!filtro.de || v.periodo_fim >= filtro.de)
      && (!filtro.ate || v.periodo_inicio <= filtro.ate)
      && (!filtro.situacao || v.status === filtro.situacao))
  }, [viagens, filtro])
  const totalViagens = useMemo(() => viagens.filter((v) => v.status === 'aberta').length, [viagens])
  // Resumo da lista (acima da dobra): conta e custo das viagens que o filtro atual deixou à mostra. Deriva só de dados já
  // carregados (viagens/totais/noGe) — nenhuma conta nova; o custo soma os MESMOS "totais" do card (RD-38, fecham entre si).
  // Antes, custo total, abertas e "no GE" só apareciam no relatório/indicadores lá embaixo (abaixo da dobra) — o visitante
  // (e o auditor, que fotografa o topo) não via o panorama sem rolar. Agora o número de abertura fica à vista.
  const resumoLista = useMemo(() => {
    const custo = filtradas.reduce((s, v) => s + (totais[v.id] ?? 0), 0)
    const abertas = filtradas.filter((v) => v.status === 'aberta').length
    const noGeCount = filtradas.filter((v) => noGe[v.id]).length
    return { count: filtradas.length, custo, abertas, noGeCount }
  }, [filtradas, totais, noGe])
  // quantos filtros estão ativos (para o rótulo do botão quando a barra está recolhida)
  const filtrosAtivos = useMemo(() => Object.values(filtro).filter((x) => x !== '').length, [filtro])
  const limparFiltro = useCallback(() => setFiltro({ obra: '', quem: '', de: '', ate: '', situacao: '' }), [])
  // composição do custo da viagem aberta: soma dos lançamentos por categoria (combustível, pedágio, diárias…),
  // para mostrar DE ONDE vem o valor total antes de lançar no GE (auditor PDCA 26/10 — detalhamento do cálculo).
  // Mesma base do "Total" do resumo (lançamentos não excluídos), então os números fecham (RD-38).
  const composicao = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lancs) {
      const nome = cats.find((c) => c.codigo === l.categoria)?.descricao || l.categoria || 'Sem categoria'
      m.set(nome, (m.get(nome) ?? 0) + Number(l.valor ?? 0))
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [lancs, cats])

  async function criar() {
    if (!empresa) return
    const d = await rpc('fn_viagem_salvar', { p_company_id: empresa, p_id: null, p_dados: { ...form, adiantamento: form.adiantamento || '0', origem_registro: 'administrativo' } }) as { ok?: boolean; id?: string; numero?: number } | null
    if (d?.id) {
      const respFunc = form.funcionario_id || null
      const respNome = form.colaborador_nome || ''
      const intent = novaIntent
      const nv: Viagem = { id: d.id, numero: d.numero ?? 0, colaborador_nome: respNome, obra_id: form.obra_id ?? '',
        periodo_inicio: form.periodo_inicio ?? '', periodo_fim: form.periodo_fim ?? '', adiantamento: Number(form.adiantamento) || 0,
        status: 'aberta', km_inicial: form.km_inicial ? Number(form.km_inicial) : null, km_final: null, placa: form.placa || null,
        origem: form.origem || null, destino: form.destino || null, funcionario_id: respFunc, veiculo_id: form.veiculo_id || null, observacao: null }
      setNova(false); setForm({}); setNovaIntent('normal')
      await carregar(); await abrir(nv)
      // já cria o participante "responsável" (a pessoa escolhida na criação). Confere o retorno: se falhar, avisa o motivo
      // (a viagem já foi criada — o responsável se ajusta em "Quem vai"), em vez de falhar em silêncio.
      if (respFunc) {
        const { data: pd, error: pe } = await supabase.rpc('fn_viagem_participantes_salvar', { p_viagem_id: nv.id, p_itens: [{ funcionario_id: respFunc, equipe_id: null, papel: 'responsavel', nome: respNome }] })
        const pr = pd as { ok?: boolean; erro?: string; erros?: string[] } | null
        if (pe || !pr?.ok) {
          const motivo = pe ? erroAmigavel(pe, '') : (pr?.erro ? codigoAmigavel(pr.erro, '') : (pr?.erros ?? []).join(' · '))
          setMsg(`Viagem ${nv.numero} criada, mas não defini o responsável automaticamente${motivo ? `: ${motivo}` : ''}. Ajuste em “Quem vai”.`)
        }
      }
      if (intent === 'lancar') { setLf(vazio(nv.obra_id, nv.periodo_inicio)); setTimeout(() => document.getElementById('viagem-lancar-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }
      else setQuemVaiAutoEdit(true)   // abre o card "Quem vai" em edição (R2)
    }
  }
  // "Lançar despesa" numa viagem JÁ aberta da empresa (escolhida na lista) — abre a viagem e já o lançamento, sem duplicar
  async function lancarEmViagem(v: Viagem) {
    setEscolherLancar(false)
    await abrir(v)
    setLf(vazio(v.obra_id, v.periodo_inicio)); setAnexo('')
    setTimeout(() => document.getElementById('viagem-lancar-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }
  async function lancar() {
    if (!aberta || !lf) return
    const erros = validarLancamento(lf, aberta.periodo_inicio, aberta.periodo_fim)
    if (erros.length) { setMsg(erros.join(' · ')); return }
    // abastecimento é sempre combustível; despesa leva o tipo escolhido (#viagem-despesas)
    const tipoDespesa = lf.tipo === 'abastecimento' ? 'combustivel' : (lf.tipo_despesa || null)
    // #viagem-rateio: "ratear" não vai no p_dados (o salvar não lê); aplico depois pela fn própria, com o id devolvido.
    const { ratear, ...lfBase } = lf
    const d = await rpc('fn_viagem_lancamento_salvar', { p_viagem_id: aberta.id, p_id: null, p_dados: { ...lfBase, tipo_despesa: tipoDespesa, anexo_path: anexo } }) as { ok?: boolean; id?: string } | null
    if (d) {
      if (ratear && d.id) await supabase.rpc('fn_viagem_lancamento_rateio', { p_id: d.id, p_rateio: true })
      setLf(vazio(aberta.obra_id, lf.data)); setAnexo(''); await abrir(aberta)
    }
  }
  // abre o formulário de lançamento (do botão do topo e do "Novo lançamento" abaixo do resumo) e rola até ele.
  // Em abastecimento, sugere o hodômetro pelo maior km conhecido do veículo da viagem (CEO 01/12).
  function novoLancamento() {
    if (!aberta) return
    const nv = vazio(aberta.obra_id, aberta.periodo_inicio)
    setLf(nv); setAnexo(''); setMsg('')
    setTimeout(() => document.getElementById('viagem-lancar-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  // maior km conhecido do veículo desta viagem (sugestão de hodômetro no abastecimento)
  const kmSugeridoAbast = useCallback(() => {
    const v = veiculos.find((x) => x.id === aberta?.veiculo_id)
    return kmConhecido(v) ?? aberta?.km_final ?? aberta?.km_inicial ?? null
  }, [veiculos, aberta])
  // #viagem-rateio: liga/desliga o rateio de um cupom já lançado (vai pelos pesos da viagem × obra específica do cupom).
  async function alternarRateioCupom(id: string, atual: boolean) {
    if (!aberta) return
    const d = await rpc('fn_viagem_lancamento_rateio', { p_id: id, p_rateio: !atual })
    if (d) await abrir(aberta)
  }
  // #viagem-rateio: salva as obras + pesos da viagem (erp_viagem_obra). Só pesos > 0 entram.
  async function salvarRateio() {
    if (!aberta) return
    const obras = rateioObras.filter((o) => o.obra_id && Number(o.peso) > 0).map((o) => ({ obra_id: o.obra_id, peso: Number(o.peso) }))
    const d = await rpc('fn_viagem_rateio_salvar', { p_viagem_id: aberta.id, p_dados: { criterio: rateioCriterio, obras } })
    if (d) { setRateioEdit(false); await abrir(aberta) }
  }
  // hodômetro da saída e da volta: regrava a viagem inteira pelo fn_viagem_salvar (ele substitui todos os campos)
  async function salvarKm() {
    if (!aberta || !empresa) return
    const ini = km.ini.trim() === '' ? null : Number(km.ini)
    const fim = km.fim.trim() === '' ? null : Number(km.fim)
    if ((ini != null && Number.isNaN(ini)) || (fim != null && Number.isNaN(fim))) { setMsg('Informe o km em número (só dígitos).'); return }
    // volta < saída: BLOQUEIA dizendo o porquê (regra do CEO: todo aviso diz o motivo)
    if (ini != null && fim != null && fim < ini) {
      setMsg(`A volta (${fim.toLocaleString('pt-BR')} km) não pode ser menor que a saída (${ini.toLocaleString('pt-BR')} km) — o veículo não anda para trás. Confira o hodômetro.`); return
    }
    // saída < último km conhecido do veículo: AVISA e pede confirmação (não bloqueia — pode ser troca de painel)
    const conhecido = kmConhecido(veiculos.find((v) => v.id === aberta.veiculo_id))
    if (ini != null && conhecido != null && ini < conhecido && !kmConfirmSaida) {
      setAviso(`Atenção: o km de saída (${ini.toLocaleString('pt-BR')}) é MENOR que o último km conhecido do veículo (${conhecido.toLocaleString('pt-BR')}). Se estiver certo, clique em “Confirmar km de saída”.`)
      setKmConfirmSaida(true); return
    }
    const a = aberta
    const d = await rpc('fn_viagem_salvar', { p_company_id: empresa, p_id: a.id, p_dados: {
      colaborador_nome: a.colaborador_nome, funcionario_id: a.funcionario_id ?? '', veiculo_id: a.veiculo_id ?? '', placa: a.placa ?? '', obra_id: a.obra_id,
      periodo_inicio: a.periodo_inicio, periodo_fim: a.periodo_fim, origem: a.origem ?? '', destino: a.destino ?? '',
      adiantamento: String(a.adiantamento), observacao: a.observacao ?? '', km_inicial: km.ini.trim(), km_final: km.fim.trim() } })
    if (d) {
      setKmConfirmSaida(false)
      const nv = { ...a, km_inicial: km.ini.trim() === '' ? null : Number(km.ini), km_final: km.fim.trim() === '' ? null : Number(km.fim) }
      await carregar(); await abrir(nv)
    }
  }
  function abrirEdicao() {
    if (!aberta) return
    const a = aberta
    setEf({ colaborador_nome: a.colaborador_nome ?? '', veiculo_id: a.veiculo_id ?? '', placa: a.placa ?? '', obra_id: a.obra_id,
      periodo_inicio: a.periodo_inicio, periodo_fim: a.periodo_fim, adiantamento: String(a.adiantamento ?? ''),
      origem: a.origem ?? '', destino: a.destino ?? '' })
    setEditar(true); setMsg('')
  }
  // a edição reescreve a viagem toda pela fn_viagem_salvar: o que a tela não edita (funcionário vinculado, km e
  // observação) vai no payload com o valor atual, senão a função o zera. O banco recusa alterar viagem fechada.
  async function salvarEdicao() {
    if (!aberta || !empresa) return
    const a = aberta
    const d = await rpc('fn_viagem_salvar', { p_company_id: empresa, p_id: a.id, p_dados: { ...ef,
      funcionario_id: a.funcionario_id ?? '', observacao: a.observacao ?? '',
      km_inicial: a.km_inicial != null ? String(a.km_inicial) : '', km_final: a.km_final != null ? String(a.km_final) : '' } })
    if (d) {
      const nv: Viagem = { ...a, colaborador_nome: ef.colaborador_nome, veiculo_id: ef.veiculo_id?.trim() || null, placa: ef.placa.trim() || null, obra_id: ef.obra_id,
        periodo_inicio: ef.periodo_inicio, periodo_fim: ef.periodo_fim, adiantamento: Number(ef.adiantamento) || 0,
        origem: ef.origem.trim() || null, destino: ef.destino.trim() || null }
      setEditar(false); await carregar(); await abrir(nv)
    }
  }
  async function excluir(id: string) {
    if (!aberta) return
    if (await rpc('fn_viagem_lancamento_excluir', { p_id: id })) { await abrir(aberta); setDesfazer(id) }
  }
  async function restaurar() {
    if (!aberta || !desfazer) return
    if (await rpc('fn_viagem_lancamento_restaurar', { p_id: desfazer })) { setDesfazer(null); await abrir(aberta) }
  }
  // excluir a viagem toda (só aberta e fora do GE): volta à lista e oferece desfazer por 15 min.
  // Recebe o id para servir tanto o detalhe quanto a ação direta no card da lista (CRUD visível — DoD).
  async function excluirViagemPorId(id: string) {
    if (await rpc('fn_viagem_excluir', { p_id: id })) { setAberta(null); setEditar(false); setDesfazer(null); await carregar(); setDesfazerViagem(id) }
  }
  async function excluirViagem() {
    if (!aberta) return
    await excluirViagemPorId(aberta.id)
  }
  // abrir a viagem já em modo de edição direto do card da lista (edição sem precisar entrar e clicar de novo)
  function abrirParaEditar(v: Viagem) {
    void abrir(v)
    setEf({ colaborador_nome: v.colaborador_nome ?? '', veiculo_id: v.veiculo_id ?? '', placa: v.placa ?? '', obra_id: v.obra_id,
      periodo_inicio: v.periodo_inicio, periodo_fim: v.periodo_fim, adiantamento: String(v.adiantamento ?? ''),
      origem: v.origem ?? '', destino: v.destino ?? '' })
    setEditar(true); setMsg('')
  }
  async function restaurarViagem() {
    if (!desfazerViagem) return
    if (await rpc('fn_viagem_restaurar', { p_id: desfazerViagem })) { setDesfazerViagem(null); await carregar() }
  }
  // Lançar no GE: se o responsável (funcionário da viagem) ainda não é parceiro (favorecido) no financeiro — achado
  // pelo CPF —, oferece criar (nome + CPF) com confirmação antes de lançar. CPF nunca aparece inteiro na tela (LGPD).
  async function lancarGe(id: string) {
    if (!empresa) return
    const v = viagens.find((x) => x.id === id)
    if (v?.funcionario_id) {
      const { data: f } = await supabase.from('compliance_funcionarios').select('nome_completo,cpf').eq('id', v.funcionario_id).maybeSingle()
      const cpf = (f as { cpf?: string } | null)?.cpf ? String((f as { cpf?: string }).cpf).replace(/\D/g, '') : ''
      const nome = (f as { nome_completo?: string } | null)?.nome_completo || v.colaborador_nome
      if (cpf.length === 11) {
        const { data: b } = await supabase.rpc('fn_fornecedor_buscar', { p_company_id: empresa, p_termo: cpf, p_limit: 1 })
        const achou = (((b as { resultados?: unknown[] } | null)?.resultados) ?? []).length > 0
        if (!achou) { setParceiroPrompt({ id, nome, cpf, cpfMasc: `•••.•••.${cpf.slice(6, 9)}-${cpf.slice(9)}` }); return }
      }
    }
    await lancarGeReal(id)
  }
  async function lancarGeReal(id: string) {
    const d = await rpc('fn_viagem_lancar_ge', { p_viagem_id: id })
    if (!d) return
    const extra = [(d.reembolso_colaborador ?? 0) > 0 ? `reembolso ao colaborador ${brl(d.reembolso_colaborador)}` : '', (d.a_devolver ?? 0) > 0 ? `a devolver pelo colaborador ${brl(d.a_devolver)}` : ''].filter(Boolean).join(' · ')
    await carregar()
    setAviso(`Lançada no GE: ${d.titulos} título(s), ${brl(d.total)}${extra ? ` · ${extra}` : ''}.`)
  }
  // confirma a criação do parceiro do responsável (nome + CPF) e segue com o lançamento no GE
  async function confirmarParceiro() {
    if (!empresa || !parceiroPrompt) return
    const { id, nome, cpf } = parceiroPrompt
    setBusy(true)
    const { error } = await supabase.rpc('fn_fornecedor_criar_inline', { p_company_id: empresa, p_nome: nome, p_cpf_cnpj: cpf })
    setBusy(false)
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível cadastrar o parceiro do responsável')); return }
    setParceiroPrompt(null)
    await lancarGeReal(id)
  }
  async function fechar() {
    if (!aberta) return
    const id = aberta.id
    if (await rpc('fn_viagem_fechar', { p_viagem_id: id })) { setPrevia(false); setDesfazer(null); setAberta(null); await lancarGe(id) }
  }

  if (!empresa) return <div className="p-6 text-sm" style={{ color: ESP }}>Escolha uma empresa.</div>
  return (
    // pb-40: folga no rodapé para o conteúdo (valor/ações do último card) não ficar sob o comunicador
    // flutuante (ChatWidget, fixed bottom-right) — bug do auditor PDCA "valor cortado atrás do botão de chat".
    <div className="mx-auto px-4 pt-4 pb-40" style={{ background: BG, color: ESP, maxWidth: 'var(--ps-pagina-max)' }}>
      <div className="mb-3 flex items-center justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">Viagens</h1><div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex items-center rounded-full border bg-white px-2 py-0.5" style={{ borderColor: LINE }}><b className="mr-1">{totalViagens}</b> aberta(s)<AjudaCampo chave="projetos.viagem.contador_abertas" /></span>
          <span className="inline-flex items-center rounded-full border bg-white px-2 py-0.5 opacity-80" style={{ borderColor: LINE }}>Fechamento administrativo · só viagens novas<AjudaCampo chave="projetos.viagem.fechamento_administrativo" /></span>
          {!podeGravar && <span className="rounded-full border bg-white px-2 py-0.5 opacity-80" style={{ borderColor: LINE }}>Perfil de consulta</span>}
        </div></div>
        {!aberta && podeGravar && !nova && <span className="flex items-center gap-2">
          <span className="flex items-center gap-1"><button className="rounded-lg border px-3 py-2 text-sm font-medium" style={{ borderColor: GOLD, color: GOLD }} onClick={() => { setMsg(''); setDesfazerViagem(null); if (viagens.some((v) => v.status === 'aberta')) { setEscolherLancar(true) } else { setNova(true); setNovaIntent('lancar') } }}>Lançar despesa</button><AjudaCampo chave="projetos.viagem.lancar_despesa" /></span>
          <span className="flex items-center gap-1"><button className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: GOLD }} onClick={() => { setNova(true); setNovaIntent('normal'); setEscolherLancar(false); setMsg(''); setDesfazerViagem(null) }}>Nova viagem</button><AjudaCampo chave="projetos.viagem.nova" /></span>
        </span>}
        {aberta && <span className="flex items-center gap-3">
          {aberta.status === 'aberta' && podeGravar && <span className="flex items-center gap-1"><button className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: GOLD }} onClick={novoLancamento}>Lançar despesa</button><AjudaCampo chave="projetos.viagem.lancar_despesa" /></span>}
          <button className="text-sm underline" onClick={() => { setAberta(null); setMsg(''); setDesfazer(null); setEditar(false) }}>← Voltar à lista</button>
        </span>}
      </div>
      {msg && <div role="alert" className="mb-3 rounded-lg border border-red-300 bg-red-50 p-2 text-sm text-red-800">{msg}</div>}
      {aviso && <div role="status" className="mb-3 rounded-lg border border-green-300 bg-green-50 p-2 text-sm text-green-900">{aviso}</div>}
      {escolherLancar && !aberta && !nova && (
        <div className="mb-3 rounded-xl border bg-white p-3 text-sm" style={{ borderColor: GOLD }}>
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center font-medium">Lançar em qual viagem?<AjudaCampo chave="projetos.viagem.lancar_despesa" /></span>
            <button className="text-xs underline opacity-70" onClick={() => setEscolherLancar(false)}>Cancelar</button>
          </div>
          <p className="mb-2 text-xs opacity-70">Já há viagem(ns) aberta(s). Escolha uma para lançar a despesa — ou abra uma nova (evita duplicar viagem).</p>
          <ul className="space-y-1">{viagens.filter((v) => v.status === 'aberta').map((v) => (
            <li key={v.id}><button type="button" className="flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left hover:bg-black/5" style={{ borderColor: LINE }} onClick={() => void lancarEmViagem(v)}>
              <span className="min-w-0 break-words"><b>Viagem {v.numero}</b> · {v.colaborador_nome}</span>
              <span className="shrink-0 text-xs opacity-60">{dt(v.periodo_inicio)}–{dt(v.periodo_fim)}</span>
            </button></li>))}</ul>
          <div className="mt-2"><button type="button" className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: ESP }} onClick={() => { setEscolherLancar(false); setNova(true); setNovaIntent('lancar') }}>+ Nova viagem</button></div>
        </div>
      )}
      {parceiroPrompt && (
        <div role="alertdialog" aria-label="Cadastrar parceiro do responsável" className="mb-3 rounded-lg border bg-white p-3 text-sm" style={{ borderColor: GOLD }}>
          <div className="mb-1 flex items-center font-medium">Cadastrar o parceiro do responsável?<AjudaCampo chave="projetos.viagem.ge_criar_parceiro" /></div>
          <p className="text-xs opacity-80"><b>{parceiroPrompt.nome}</b> ainda não é um parceiro (favorecido) no financeiro. Para o reembolso sair como conta a pagar nominal, vou cadastrar com o nome e o CPF <span className="tabular-nums">{parceiroPrompt.cpfMasc}</span>.</p>
          <div className="mt-2 flex gap-2">
            <button disabled={busy} className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: GOLD }} onClick={confirmarParceiro}>Cadastrar e lançar no GE</button>
            <button disabled={busy} className="text-sm underline" onClick={() => { const id = parceiroPrompt.id; setParceiroPrompt(null); void lancarGeReal(id) }}>Lançar sem cadastrar</button>
            <button className="text-sm underline opacity-70" onClick={() => setParceiroPrompt(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {!aberta && desfazerViagem && <div role="status" className="mb-3 flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm" style={{ borderColor: GOLD }}>Viagem excluída.<button disabled={busy} className="font-medium underline" onClick={restaurarViagem}>Desfazer</button><AjudaCampo chave="projetos.viagem.desfazer_exclusao_viagem" /></div>}

      {nova && !aberta && podeGravar && (
        <div className="mb-4 grid gap-2 rounded-xl border bg-white p-3 sm:grid-cols-3" style={{ borderColor: LINE }}>
          <Campo rotulo="Responsável pelo acerto" ajuda="projetos.viagem.responsavel">
            <select className={campo} value={form.funcionario_id ?? ''} onChange={(e) => { const p = pessoas.find((x) => x.id === e.target.value); setForm({ ...form, funcionario_id: e.target.value, colaborador_nome: p?.nome_completo ?? '' }) }}>
              <option value="">Escolha a pessoa (Mão de obra)…</option>
              {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome_completo}</option>)}
            </select>
            <a href="/dashboard/projetos/mao-obra" className="mt-0.5 inline-block text-[12px] underline opacity-70">Não está na lista? Cadastrar na Mão de obra</a>
          </Campo>
          <VeiculoSelect veiculos={veiculos} veiculoId={form.veiculo_id ?? ''} placa={form.placa ?? ''}
            onChange={(vid, pl) => setForm((f) => ({ ...f, veiculo_id: vid, placa: pl }))}
            onPick={(v) => setForm((f) => (f.km_inicial ? f : { ...f, km_inicial: String(kmConhecido(v) ?? '') }))} />
          <Campo rotulo="Obra principal" ajuda="projetos.viagem.obra_principal"><select className={campo} onChange={(e) => setForm({ ...form, obra_id: e.target.value })} value={form.obra_id ?? ''}><option value="">Obra principal…</option>{obras.map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.nome}</option>)}</select></Campo>
          <Campo rotulo="Saída" ajuda="projetos.viagem.saida"><input type="date" className={campo} value={form.periodo_inicio ?? ''} onChange={(e) => setForm({ ...form, periodo_inicio: e.target.value })} /></Campo>
          <Campo rotulo="Volta" ajuda="projetos.viagem.volta"><input type="date" className={campo} value={form.periodo_fim ?? ''} onChange={(e) => setForm({ ...form, periodo_fim: e.target.value })} /></Campo>
          <Campo rotulo="Adiantamento (5.01)" ajuda="projetos.viagem.adiantamento"><input inputMode="decimal" className={campo} onChange={(e) => setForm({ ...form, adiantamento: e.target.value.replace(',', '.') })} /></Campo>
          <Campo rotulo="Km na saída (hodômetro)" ajuda="projetos.viagem.km_inicial"><input inputMode="decimal" className={campo} placeholder="Ex.: 128450" onChange={(e) => setForm({ ...form, km_inicial: e.target.value.replace(',', '.') })} /></Campo>
          <Campo rotulo="Origem" ajuda="projetos.viagem.origem"><input className={campo} placeholder="Origem" onChange={(e) => setForm({ ...form, origem: e.target.value })} /></Campo>
          <Campo rotulo="Destino" ajuda="projetos.viagem.destino"><input className={campo} placeholder="Destino" onChange={(e) => setForm({ ...form, destino: e.target.value })} /></Campo>
          <div className="flex gap-2"><button disabled={busy} className="rounded-lg px-3 py-1.5 text-sm text-white" style={{ background: ESP }} onClick={criar}>Abrir viagem</button><button className="text-sm underline" onClick={() => setNova(false)}>Cancelar</button></div>
        </div>
      )}

      {!aberta && (viagens.length === 0
        ? <p className="rounded-xl border bg-white p-6 text-center text-sm" style={{ borderColor: LINE }}>Nenhuma viagem ainda.{podeGravar ? ' Clique em “Nova viagem” para abrir a primeira — o acerto é lançado aqui, cupom por cupom.' : ' Quando o administrativo abrir uma viagem, ela aparece aqui.'}</p>
        : <><div className="mb-3">
            {/* Barra de filtros recolhida por padrão: o botão abre/fecha e mostra quantos filtros estão ativos. Assim a
                lista de viagens sobe para o topo e as 3 cabem na foto do auditor (antes a barra empurrava o 3º card). */}
            <div className="flex items-center gap-2">
              <button type="button" aria-expanded={filtroAberto} aria-controls="viagens-filtros" onClick={() => setFiltroAberto((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-1.5 text-sm" style={{ borderColor: LINE }}>
                <Filter size={14} aria-hidden />Filtrar{filtrosAtivos > 0 && <span className="rounded-full px-1.5 text-xs font-semibold leading-tight text-white" style={{ background: GOLD }}>{filtrosAtivos}</span>}
                <span aria-hidden className="text-[12px] opacity-50">{filtroAberto ? '▲' : '▼'}</span>
              </button>
              {filtrosAtivos > 0 && <button type="button" className="text-xs underline opacity-70 hover:opacity-100" onClick={limparFiltro}>Limpar</button>}
            </div>
            {filtroAberto && <div id="viagens-filtros" className="mt-2 grid grid-cols-2 gap-2 rounded-xl border bg-white p-3 sm:grid-cols-5" style={{ borderColor: LINE }} aria-label="Filtrar viagens">
              <Campo rotulo="Obra" ajuda="projetos.viagem.filtro_obra"><select className={campo} value={filtro.obra} onChange={(e) => setFiltro({ ...filtro, obra: e.target.value })}><option value="">Todas</option>{obras.map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.nome}</option>)}</select></Campo>
              <Campo rotulo="Responsável" ajuda="projetos.viagem.filtro_responsavel"><input className={campo} placeholder="Nome do colaborador" value={filtro.quem} onChange={(e) => setFiltro({ ...filtro, quem: e.target.value })} /></Campo>
              <Campo rotulo="Situação" ajuda="projetos.viagem.filtro_situacao"><select className={campo} value={filtro.situacao} onChange={(e) => setFiltro({ ...filtro, situacao: e.target.value })}><option value="">Todas</option><option value="aberta">Aberta</option><option value="fechada">Fechada</option></select></Campo>
              <Campo rotulo="De" ajuda="projetos.viagem.filtro_periodo"><input type="date" className={campo} value={filtro.de} onChange={(e) => setFiltro({ ...filtro, de: e.target.value })} /></Campo>
              <Campo rotulo="Até" ajuda="projetos.viagem.filtro_periodo"><input type="date" className={campo} value={filtro.ate} onChange={(e) => setFiltro({ ...filtro, ate: e.target.value })} /></Campo>
            </div>}
          </div>
          {/* Faixa de resumo acima da lista (auditor PDCA 26/10): o panorama — viagens, abertas, custo somado e quantas já
              foram ao GE — e o atalho de exportar, à vista no topo em vez de só no relatório lá embaixo. Acompanha o filtro. */}
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ResumoTile rotulo="Viagens" ajuda="projetos.viagem.total_lista" valor={resumoLista.count.toLocaleString('pt-BR')} />
            <ResumoTile rotulo="Abertas" ajuda="projetos.viagem.contador_abertas" valor={resumoLista.abertas.toLocaleString('pt-BR')} destaque={resumoLista.abertas > 0} />
            <ResumoTile rotulo="Custo somado" ajuda="projetos.viagem.resumo_total" valor={brl(resumoLista.custo)} />
            <ResumoTile rotulo="Lançadas no GE" ajuda="projetos.viagem.ge_situacao" valor={`${resumoLista.noGeCount.toLocaleString('pt-BR')} de ${resumoLista.count.toLocaleString('pt-BR')}`} />
          </div>
          <div className="mb-1 flex items-center justify-between px-1 text-xs opacity-60"><span className="inline-flex items-center">{filtradas.length === viagens.length ? `${viagens.length} viagem(ns)` : `${filtradas.length} de ${viagens.length} viagem(ns)`}<AjudaCampo chave="projetos.viagem.total_lista" /></span>
            <span className="inline-flex items-center"><button type="button" className="underline opacity-80 hover:opacity-100" onClick={() => document.getElementById('viagens-relatorio')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Relatório e exportar ↓</button><AjudaCampo chave="projetos.viagem.rel_exportar" /></span></div>
          <div className="mb-1 flex justify-between px-1 text-xs opacity-60"><span className="flex items-center">Viagem<AjudaCampo chave="projetos.viagem.card_viagem" /></span><span className="flex items-center gap-1">Custo<AjudaCampo chave="projetos.viagem.resumo_total" /> · Situação<AjudaCampo chave="projetos.viagem.status" /> · no GE<AjudaCampo chave="projetos.viagem.ge_situacao" /></span></div>
          {filtradas.length === 0 && <p className="rounded-xl border bg-white p-4 text-center text-sm opacity-70" style={{ borderColor: LINE }}>Nenhuma viagem com esse filtro. <button className="underline" onClick={limparFiltro}>Limpar filtro</button></p>}
          <ul className="space-y-2">{filtradas.map((v) => {
            const km = v.km_inicial != null && v.km_final != null && v.km_final >= v.km_inicial ? v.km_final - v.km_inicial : null
            const rota = v.origem || v.destino ? `${v.origem ?? '—'} → ${v.destino ?? '—'}` : null
            // km rodado só existe na viagem fechada; na aberta mostramos o hodômetro de saída. Ambos terminam em "km"
            // para a lista ter um só formato (auditor PDCA 26/10 — "saída km X" destoava do "X km" das outras).
            const kmTxt = km != null ? `${km.toLocaleString('pt-BR')} km` : (v.km_inicial != null ? `saída ${v.km_inicial.toLocaleString('pt-BR')} km` : null)
            const conta = composicoes[v.id] ?? []
            const kmRodado = v.km_inicial != null && v.km_final != null && v.km_final >= v.km_inicial ? v.km_final - v.km_inicial : null
            return (
            <li key={v.id} className="rounded-xl border bg-white" style={{ borderColor: LINE }}>
              <div className="flex w-full items-start justify-between gap-3 p-3">
                <button onClick={() => abrir(v)} className="min-w-0 flex-1 space-y-1 break-words text-left">
                  <div><b>Viagem {v.numero}</b> · {v.colaborador_nome}</div>
                  {/* obra vinculada em destaque no card (auditor 27/10: antes vinha só como texto muito apagado ao lado da
                      data; agora sai numa linha própria, com cor e ícone, acima do período) */}
                  <div className="flex items-start gap-1 text-xs font-medium" style={{ color: ESP }}><MapPin size={12} aria-hidden className="mt-0.5 shrink-0" style={{ color: GOLD }} /><span className="min-w-0 break-words">{obraNome(v.obra_id)}</span></div>
                  <div className="text-xs opacity-60">{dt(v.periodo_inicio)} a {dt(v.periodo_fim)}{(kmTxt || rota) ? ` · ${[rota, kmTxt].filter(Boolean).join(' · ')}` : ''}</div>
                </button>
                <span className="flex min-w-fit shrink-0 flex-col items-end gap-1.5 text-right"><b className="whitespace-nowrap text-sm tabular-nums" style={{ color: ESP }}>{brl(totais[v.id] ?? 0)}</b><span className="flex flex-wrap items-center justify-end gap-1 text-[12px] font-medium leading-none"><span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 capitalize" style={v.status === 'aberta' ? { borderColor: GOLD, color: GOLD, background: 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))' } : { borderColor: LINE, color: ESP, background: 'var(--ps-superficie)' }}><span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: v.status === 'aberta' ? GOLD : 'color-mix(in srgb, var(--ps-estrutura) 35%, var(--ps-superficie))' }} />{v.status}</span>{noGe[v.id] ? <span className="shrink-0 whitespace-nowrap rounded-full border px-1.5 py-0.5" style={{ borderColor: GOLD, color: GOLD }}>no GE</span> : null}</span>
                  {conta.length > 0 && <span className="flex items-center gap-0.5"><button type="button" aria-expanded={verConta === v.id} className="whitespace-nowrap text-[12px] underline opacity-70" onClick={() => setVerConta(verConta === v.id ? null : v.id)}>{verConta === v.id ? 'Ocultar a conta' : 'Ver a conta'}</button><AjudaCampo chave="projetos.viagem.composicao_custo" /></span>}</span>
              </div>
              {podeGravar && v.status === 'aberta' && !noGe[v.id] && (
                <div className="flex items-center gap-4 border-t px-3 py-1.5 text-xs" style={{ borderColor: LINE }}>
                  <span className="flex items-center gap-0.5"><button type="button" className="underline opacity-80 hover:opacity-100" onClick={() => abrirParaEditar(v)}>Editar</button><AjudaCampo chave="projetos.viagem.editar" /></span>
                  <span className="flex items-center gap-0.5"><button type="button" className="text-red-700 underline opacity-80 hover:opacity-100" onClick={() => excluirViagemPorId(v.id)}>Excluir</button><AjudaCampo chave="projetos.viagem.excluir_viagem" /></span>
                </div>
              )}
              {/* Viagem lançada no GE é registro contábil: não tem Editar/Excluir de propósito (um cupom já virou título
                  na GE). Em vez de o card ficar SEM rodapé — o que o auditor PDCA lê como "ações só em uma linha,
                  inconsistente" — todo card tem um rodapé: o editável mostra Editar/Excluir, o travado explica por quê. */}
              {noGe[v.id] && (
                <div className="flex items-center justify-between gap-2 border-t px-3 py-1.5 text-xs" style={{ borderColor: LINE }}>
                  <span className="flex items-center gap-1 opacity-60"><Lock size={12} aria-hidden />Lançada no GE · registro travado (auditoria)<AjudaCampo chave="projetos.viagem.ge_situacao" /></span>
                  {/* vínculo ao lançamento REAL no GE: abre o Resultado da obra (cockpit), onde o título da viagem já está
                      lançado — sem inserir nada aqui (auditor 27/10: "Ver a conta precisa chegar ao lançamento do GE") */}
                  <a href={`/dashboard/projetos/obras/${v.obra_id}/cockpit`} className="inline-flex shrink-0 items-center gap-1 font-medium underline" style={{ color: GOLD }}><ExternalLink size={11} aria-hidden />Ver no GE</a>
                </div>
              )}
              {verConta === v.id && conta.length > 0 && (
                <div className="border-t px-3 py-2 text-sm" style={{ borderColor: LINE }}>
                  <ul className="space-y-0.5">{conta.map(([cod, val]) => (
                    <li key={cod} className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words opacity-80">{cats.find((c) => c.codigo === cod)?.descricao || cod}</span><span className="shrink-0 tabular-nums">{brl(val)}</span></li>))}</ul>
                  <div className="mt-1 flex items-baseline justify-between gap-3 border-t pt-1 font-medium" style={{ borderColor: LINE }}><span>Total</span><span className="shrink-0 tabular-nums">{brl(totais[v.id] ?? 0)}</span></div>
                  {kmRodado && kmRodado > 0 && <div className="mt-1 text-xs opacity-70">{kmRodado.toLocaleString('pt-BR')} km · {brl((totais[v.id] ?? 0) / kmRodado)}/km</div>}
                  {/* lançamento REAL no GE: os títulos criados no contas a pagar (situação + valor), o vínculo exato da
                      viagem com o financeiro. Σ dos títulos = custo da viagem (conferido em fn_viagem_lancar_ge). */}
                  {noGe[v.id] && (geTitulos[v.id]?.length ?? 0) > 0 && (
                    <div className="mt-2 border-t pt-2" style={{ borderColor: LINE }}>
                      <div className="mb-1 flex items-center text-[12px] font-medium opacity-70">Títulos no GE (contas a pagar)<AjudaCampo chave="projetos.viagem.ge_titulos_conta" /></div>
                      <ul className="space-y-0.5">{geTitulos[v.id].map((g, i) => (
                        <li key={`${g.situacao}-${i}`} className="flex items-baseline justify-between gap-3 text-xs"><span className="min-w-0 break-words opacity-80">{situacaoGe(g.situacao)}</span><span className="shrink-0 tabular-nums">{brl(g.valor)}</span></li>))}</ul>
                    </div>
                  )}
                  {noGe[v.id] && <a href={`/dashboard/projetos/obras/${v.obra_id}/cockpit`} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline" style={{ color: GOLD }}><ExternalLink size={12} aria-hidden />Ver o lançamento no Resultado da obra (GE)</a>}
                </div>
              )}
            </li>)})}</ul></>)}

      {!aberta && <div id="viagens-relatorio" className="scroll-mt-4"><RelatorioViagens empresa={empresa} obras={obras} /></div>}

      {aberta && (
        <div className="space-y-3">
          <div className="rounded-xl border bg-white p-3" style={{ borderColor: LINE }}>
            <b>Viagem {aberta.numero} · {aberta.colaborador_nome}</b> <span className="text-xs opacity-60">({aberta.status})<AjudaCampo chave="projetos.viagem.status" /></span>
            <div className="text-xs opacity-70">{dt(aberta.periodo_inicio)} a {dt(aberta.periodo_fim)} · {aberta.placa ?? 'sem placa'} · {aberta.origem ?? '—'} → {aberta.destino ?? '—'}</div>
            {resumo && <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div>Total<AjudaCampo chave="projetos.viagem.resumo_total" /><br /><b>{brl(resumo.total)}</b></div><div>Adiantamento<AjudaCampo chave="projetos.viagem.resumo_adiantamento" /><br /><b>{brl(resumo.adiantamento)}</b></div>
              <div>Pago pelo colaborador<AjudaCampo chave="projetos.viagem.resumo_pago_colaborador" /><br /><b>{brl(resumo.pago_colaborador)}</b></div><div>Saldo<AjudaCampo chave="projetos.viagem.resumo_saldo" /><br /><b>{brl(Math.abs(resumo.saldo))}</b></div>
              <div>Km rodado<AjudaCampo chave="projetos.viagem.resumo_km" /><br /><b>{resumo.km_rodado != null ? `${resumo.km_rodado.toLocaleString('pt-BR')} km` : '—'}</b></div>
              <div>Custo por km<AjudaCampo chave="projetos.viagem.resumo_custo_km" /><br /><b>{resumo.custo_km != null ? `${brl(resumo.custo_km)}/km` : '—'}</b></div>
              <div>Litros<AjudaCampo chave="projetos.viagem.resumo_litros" /><br /><b>{resumo.litros ? `${resumo.litros.toLocaleString('pt-BR')} L` : '—'}</b></div>
              <div>Consumo desta viagem<AjudaCampo chave="projetos.viagem.resumo_consumo" /><br /><b>{resumo.media_km_l != null ? `${resumo.media_km_l.toLocaleString('pt-BR')} km/l` : '—'}</b></div>
              <div className="col-span-2 sm:col-span-4 text-xs opacity-80">{resumoTexto(resumo.saldo)}{resumo.km_rodado == null ? ' · informe o km da saída e da volta para ver o custo por km e o consumo' : ''}</div></div>}
            {composicao.length > 0 && (
              <div className="mt-3 rounded-lg border p-2 text-sm" style={{ borderColor: LINE }}>
                <div className="mb-1 flex items-center text-xs font-medium opacity-70">Composição do custo<AjudaCampo chave="projetos.viagem.composicao_custo" /></div>
                <ul className="space-y-0.5">{composicao.map(([nome, valor]) => (
                  <li key={nome} className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words opacity-80">{nome}</span><span className="shrink-0 tabular-nums">{brl(valor)}</span></li>))}</ul>
                <div className="mt-1 flex items-baseline justify-between gap-3 border-t pt-1 font-medium" style={{ borderColor: LINE }}><span>Total</span><span className="shrink-0 tabular-nums">{brl(composicao.reduce((s, [, v]) => s + v, 0))}</span></div>
                {resumo?.km_rodado != null && resumo.custo_km != null && <div className="mt-1 text-xs opacity-70">{resumo.km_rodado.toLocaleString('pt-BR')} km × {brl(resumo.custo_km)}/km</div>}
              </div>
            )}
            {aberta.status === 'aberta' && podeGravar && <div className="mt-2 flex flex-wrap items-end gap-2">
              <Campo rotulo="Km na saída" ajuda="projetos.viagem.km_inicial"><input inputMode="decimal" className={campo} value={km.ini} onChange={(e) => { setKm({ ...km, ini: e.target.value.replace(',', '.') }); setKmConfirmSaida(false) }} /></Campo>
              <Campo rotulo="Km na volta" ajuda="projetos.viagem.km_final"><input inputMode="decimal" className={campo} value={km.fim} onChange={(e) => setKm({ ...km, fim: e.target.value.replace(',', '.') })} /></Campo>
              <button disabled={busy} className="rounded-lg border px-3 py-1.5 text-sm" style={{ borderColor: kmConfirmSaida ? GOLD : ESP, color: kmConfirmSaida ? GOLD : undefined }} onClick={salvarKm}>{kmConfirmSaida ? 'Confirmar km de saída' : 'Salvar km'}</button><AjudaCampo chave="projetos.viagem.salvar_km" /></div>}
            {aberta.status === 'aberta' && podeGravar && <div className="mt-2 flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1"><button className="text-sm underline" onClick={() => (editar ? setEditar(false) : abrirEdicao())}>{editar ? 'Fechar edição' : 'Editar dados da viagem'}</button><AjudaCampo chave="projetos.viagem.editar" /></span>
              {!noGe[aberta.id] && <span className="flex items-center gap-1"><button disabled={busy} className="text-sm text-red-700 underline" onClick={excluirViagem}>Excluir viagem</button><AjudaCampo chave="projetos.viagem.excluir_viagem" /></span>}
            </div>}
          </div>
          {/* Quem vai (pessoas/equipes, responsável e motorista) + Veículo da Frota (com "Ver na Frota") — PR2 CEO 01/12 */}
          <div className="grid gap-3 sm:grid-cols-2">
            <QuemVai key={aberta.id} empresa={empresa} viagem={aberta} pessoas={pessoas} equipes={equipes} podeGravar={podeGravar} autoEdit={quemVaiAutoEdit}
              onSaved={async () => { const a = aberta; await carregar(); if (a) await abrir(a) }} />
            <VeiculoCard viagem={aberta} veiculos={veiculos} />
          </div>
          {aberta.status === 'aberta' && podeGravar && !lf && !previa && (
            <div className="flex items-center gap-1"><button className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: GOLD }} onClick={novoLancamento}>Novo lançamento</button><AjudaCampo chave="projetos.viagem.novo_lancamento" /></div>
          )}
          {aberta.obra_id && <MobilizacaoViagem empresa={empresa} obraId={aberta.obra_id} />}
          {editar && aberta.status === 'aberta' && podeGravar && (
            <div className="grid gap-2 rounded-xl border bg-white p-3 sm:grid-cols-3" style={{ borderColor: LINE }}>
              <Campo rotulo="Colaborador" ajuda="projetos.viagem.colaborador"><input className={campo} value={ef.colaborador_nome ?? ''} onChange={(e) => setEf({ ...ef, colaborador_nome: e.target.value })} /></Campo>
              <VeiculoSelect veiculos={veiculos} veiculoId={ef.veiculo_id ?? ''} placa={ef.placa ?? ''}
                onChange={(vid, pl) => setEf((f) => ({ ...f, veiculo_id: vid, placa: pl }))} />
              <Campo rotulo="Obra principal" ajuda="projetos.viagem.obra_principal"><select className={campo} value={ef.obra_id ?? ''} onChange={(e) => setEf({ ...ef, obra_id: e.target.value })}><option value="">Obra principal…</option>{obras.map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.nome}</option>)}</select></Campo>
              <Campo rotulo="Saída" ajuda="projetos.viagem.saida"><input type="date" className={campo} value={ef.periodo_inicio ?? ''} onChange={(e) => setEf({ ...ef, periodo_inicio: e.target.value })} /></Campo>
              <Campo rotulo="Volta" ajuda="projetos.viagem.volta"><input type="date" className={campo} value={ef.periodo_fim ?? ''} onChange={(e) => setEf({ ...ef, periodo_fim: e.target.value })} /></Campo>
              <Campo rotulo="Adiantamento (5.01)" ajuda="projetos.viagem.adiantamento"><input inputMode="decimal" className={campo} value={ef.adiantamento ?? ''} onChange={(e) => setEf({ ...ef, adiantamento: e.target.value.replace(',', '.') })} /></Campo>
              <Campo rotulo="Origem" ajuda="projetos.viagem.origem"><input className={campo} value={ef.origem ?? ''} onChange={(e) => setEf({ ...ef, origem: e.target.value })} /></Campo>
              <Campo rotulo="Destino" ajuda="projetos.viagem.destino"><input className={campo} value={ef.destino ?? ''} onChange={(e) => setEf({ ...ef, destino: e.target.value })} /></Campo>
              <div className="flex gap-2 sm:col-span-3"><button disabled={busy} className="rounded-lg px-3 py-1.5 text-sm text-white" style={{ background: ESP }} onClick={salvarEdicao}>Salvar alterações</button><button className="text-sm underline" onClick={() => setEditar(false)}>Cancelar</button></div>
            </div>
          )}
          {aberta.status === 'fechada' && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
              <span>Situação no GE<AjudaCampo chave="projetos.viagem.ge_situacao" />: <b>{noGe[aberta.id] ? `lançada · ${noGe[aberta.id]} título(s)` : 'ainda não lançada'}</b></span>
              {resumo && resumo.saldo > 0 && <span>· A devolver pelo colaborador<AjudaCampo chave="projetos.viagem.ge_a_devolver" />: <b>{brl(resumo.saldo)}</b></span>}
              {!noGe[aberta.id] && podeGravar && <span className="flex items-center gap-1"><button disabled={busy} className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: GOLD }} onClick={() => lancarGe(aberta.id)}>Lançar no GE</button><AjudaCampo chave="projetos.viagem.ge_lancar" /></span>}
            </div>
          )}
          <ul className="space-y-1">{lancs.map((l) => (
            <li key={l.id} className="flex items-center justify-between rounded-lg border bg-white px-3 py-2 text-sm" style={{ borderColor: LINE }}>
              <span>{dt(l.data)} · {l.fornecedor_nome} <span className="text-xs opacity-60">{l.tipo_despesa ? `· ${rotuloTipoDespesa(l.tipo_despesa)} ` : ''}· {l.categoria} · {l.rateio ? 'rateado entre as obras' : obraNome(l.obra_id)}{l.tipo === 'abastecimento' ? ` · ${l.litros} L` : ''}</span>{l.tipo === 'abastecimento' && precoLitro(l.valor, l.litros) != null && <span className="text-xs opacity-60"> · {brl(precoLitro(l.valor, l.litros))}/L<AjudaCampo chave="projetos.viagem.lanc_preco_litro" /></span>}</span>
              <span>{brl(l.valor)}{l.anexo_path && <VerComprovante path={l.anexo_path} />} {aberta.status === 'aberta' && podeGravar && <>{rateioObras.length > 0 && <button aria-label="Alternar rateio" className="ml-2 text-xs underline" onClick={() => alternarRateioCupom(l.id, l.rateio)}>{l.rateio ? 'não ratear' : 'ratear'}</button>}<button aria-label="Excluir lançamento" className="ml-2 text-xs underline" onClick={() => excluir(l.id)}>excluir</button><AjudaCampo chave="projetos.viagem.excluir_lancamento" /></>}</span></li>))}
            {lancs.length === 0 && <li className="text-sm opacity-60">Sem lançamentos.</li>}</ul>
          {desfazer && aberta.status === 'aberta' && <div role="status" className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm" style={{ borderColor: GOLD }}>Lançamento excluído.<button disabled={busy} className="font-medium underline" onClick={restaurar}>Desfazer</button><AjudaCampo chave="projetos.viagem.desfazer_exclusao" /></div>}
          {previa && aberta.status === 'aberta' && podeGravar && resumo && <PreviaFechamento viagemId={aberta.id} total={resumo.total} saldoTexto={resumo.saldo ? `${resumoTexto(resumo.saldo)}: ${brl(Math.abs(resumo.saldo))}` : resumoTexto(resumo.saldo)} obraNome={obraNome} busy={busy} onConfirmar={fechar} onCancelar={() => setPrevia(false)} />}
          {aberta.placa && <ConsumoVeiculo key={lancs.length} empresa={empresa} placa={aberta.placa} />}
          {lancs.length > 0 && <AssinaturaAcerto viagemId={aberta.id} colaborador={aberta.colaborador_nome} podeGravar={podeGravar} versao={`${lancs.map((l) => `${l.id}:${l.valor}:${l.obra_id}:${l.pago_colaborador}`).join('|')}|${resumo?.adiantamento ?? ''}`} />}
          {/* #viagem-rateio: obras que a viagem atende + peso de cada; cupom "rateado" se divide por esses pesos */}
          {aberta.status === 'aberta' && podeGravar && (
            <div className="rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center font-medium">Rateio entre obras<AjudaCampo chave="projetos.viagem.lanc_rateio" /></span>
                {!rateioEdit && <button className="text-xs underline" onClick={() => setRateioEdit(true)}>{rateioObras.length ? 'editar' : 'definir'}</button>}
              </div>
              {!rateioEdit ? (
                rateioObras.length
                  ? <div className="text-xs opacity-70">{rateioObras.map((o) => `${obraNome(o.obra_id)} (${o.peso})`).join(' · ')} — critério: {rateioCriterio}</div>
                  : <div className="text-xs opacity-60">Sem rateio: cada cupom vai para a obra escolhida nele. Defina quando a viagem atender várias obras.</div>
              ) : (
                <div data-ajuda="projetos.viagem.lanc_rateio" className="space-y-2">
                  <div className="flex items-center gap-2 text-xs"><span>Critério</span>
                    <select className={`${campo} w-auto`} value={rateioCriterio} onChange={(e) => setRateioCriterio(e.target.value)}><option value="percentual">percentual (soma 100)</option><option value="km">km</option><option value="dias">dias</option></select></div>
                  <div className="max-h-40 space-y-1 overflow-y-auto">
                    {obras.map((o) => {
                      const cur = rateioObras.find((r) => r.obra_id === o.id)
                      return (
                        <div key={o.id} className="flex items-center gap-2 text-xs">
                          <span className="flex-1 truncate">{o.numero} · {o.nome}</span>
                          <input inputMode="decimal" placeholder="peso" className={`${campo} w-20 text-right`} value={cur?.peso ?? ''} onChange={(e) => {
                            const v = e.target.value.replace(',', '.')
                            setRateioObras((xs) => { const out = xs.filter((r) => r.obra_id !== o.id); if (v.trim() !== '') out.push({ obra_id: o.id, peso: v }); return out })
                          }} />
                        </div>
                      )
                    })}
                  </div>
                  {rateioCriterio === 'percentual' && <div className="text-xs opacity-70">Soma dos pesos: {rateioObras.reduce((s, r) => s + (Number(r.peso) || 0), 0)} (deve ser 100)</div>}
                  <div className="flex gap-2"><button disabled={busy} className="rounded-lg px-3 py-1.5 text-xs text-white" style={{ background: ESP }} onClick={salvarRateio}>Salvar rateio</button><button className="text-xs underline" onClick={() => { setRateioEdit(false); void abrir(aberta) }}>Cancelar</button></div>
                </div>
              )}
            </div>
          )}
          {aberta.status === 'aberta' && podeGravar && !previa && (lf ? (
            <div id="viagem-lancar-form" className="grid gap-2 scroll-mt-4 rounded-xl border bg-white p-3 sm:grid-cols-4" style={{ borderColor: LINE }}>
              <Campo rotulo="Tipo do lançamento" ajuda="projetos.viagem.lanc_tipo"><select className={campo} value={lf.tipo} onChange={(e) => { const tipo = e.target.value as LancamentoForm['tipo']; setLf({ ...lf, tipo, hodometro: tipo === 'abastecimento' && !lf.hodometro ? String(kmSugeridoAbast() ?? '') : lf.hodometro }) }}><option value="despesa">Despesa</option><option value="abastecimento">Abastecimento</option></select></Campo>
              {lf.tipo === 'despesa' && <Campo rotulo="Tipo de despesa" ajuda="projetos.viagem.lanc_tipo_despesa"><select className={campo} value={lf.tipo_despesa} onChange={(e) => setLf({ ...lf, tipo_despesa: e.target.value })}><option value="">— tipo de despesa —</option>{TIPOS_DESPESA_OPCOES.filter((t) => t.slug !== 'combustivel').map((t) => <option key={t.slug} value={t.slug}>{t.label}</option>)}</select></Campo>}
              <Campo rotulo="Data do cupom" ajuda="projetos.viagem.lanc_data"><input type="date" className={campo} value={lf.data} onChange={(e) => setLf({ ...lf, data: e.target.value })} /></Campo>
              <Campo rotulo={lf.tipo === 'abastecimento' ? 'Posto' : 'Fornecedor'} ajuda="projetos.viagem.lanc_fornecedor"><input className={campo} placeholder={lf.tipo === 'abastecimento' ? 'Posto' : 'Fornecedor'} value={lf.fornecedor_nome} onChange={(e) => setLf({ ...lf, fornecedor_nome: e.target.value })} /></Campo>
              <Campo rotulo="Valor" ajuda="projetos.viagem.lanc_valor"><input inputMode="decimal" className={campo} placeholder="Valor" value={lf.valor} onChange={(e) => setLf({ ...lf, valor: e.target.value.replace(',', '.') })} /></Campo>
              <Campo rotulo="Categoria" ajuda="projetos.viagem.lanc_categoria"><select className={campo} value={lf.categoria} onChange={(e) => setLf({ ...lf, categoria: e.target.value })}><option value="">Categoria…</option>{cats.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.descricao}</option>)}</select></Campo>
              <Campo rotulo="Forma de pagamento" ajuda="projetos.viagem.lanc_forma"><select className={campo} value={lf.forma_pagamento} onChange={(e) => setLf({ ...lf, forma_pagamento: e.target.value })}>{FORMAS_PAGAMENTO_VIAGEM.map((f) => <option key={f.codigo} value={f.codigo}>{f.rotulo}</option>)}</select></Campo>
              <CampoComprovante key={lancs.length} empresa={empresa} viagemId={aberta.id} valor={anexo} onChange={setAnexo} />
              {/* #viagem-rateio: ratear entre as obras da viagem (pelos pesos) OU escolher a obra do cupom */}
              <Campo rotulo="Obra do cupom / rateio" ajuda="projetos.viagem.lanc_rateio">
                <label data-ajuda="projetos.viagem.lanc_rateio" className="mb-1 flex items-center gap-1 text-xs"><input type="checkbox" checked={lf.ratear} disabled={rateioObras.length === 0} onChange={(e) => setLf({ ...lf, ratear: e.target.checked })} />Ratear entre as obras da viagem{rateioObras.length === 0 ? ' (defina o rateio abaixo)' : ''}</label>
                {lf.ratear
                  ? <div className="text-xs opacity-60">Dividido entre {rateioObras.length} obra(s) pelos pesos da viagem.</div>
                  : <select className={campo} value={lf.obra_id} onChange={(e) => setLf({ ...lf, obra_id: e.target.value })}>{obras.map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.nome}</option>)}</select>}
              </Campo>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={lf.pago_colaborador} onChange={(e) => setLf({ ...lf, pago_colaborador: e.target.checked })} />Pago pelo colaborador<AjudaCampo chave="projetos.viagem.lanc_pago_colaborador" /></label>
              {lf.tipo === 'abastecimento' && <><Campo rotulo="Litros" ajuda="projetos.viagem.lanc_litros"><input inputMode="decimal" className={campo} placeholder="Litros" value={lf.litros} onChange={(e) => setLf({ ...lf, litros: e.target.value.replace(',', '.') })} /></Campo><Campo rotulo="Hodômetro" ajuda="projetos.viagem.lanc_hodometro"><input inputMode="decimal" className={campo} placeholder="Hodômetro" value={lf.hodometro} onChange={(e) => setLf({ ...lf, hodometro: e.target.value.replace(',', '.') })} /></Campo>
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={lf.tanque_cheio} onChange={(e) => setLf({ ...lf, tanque_cheio: e.target.checked })} />Tanque cheio<AjudaCampo chave="projetos.viagem.cons_tanque_cheio" /></label></>}
              <div className="flex gap-2 sm:col-span-4"><button disabled={busy} className="rounded-lg px-3 py-1.5 text-sm text-white" style={{ background: ESP }} onClick={lancar}>Lançar e novo</button><button className="text-sm underline" onClick={() => setLf(null)}>Fechar formulário</button></div>
            </div>
          ) : (
            <div className="flex items-center gap-2"><button className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: GOLD }} onClick={novoLancamento}>Novo lançamento</button><AjudaCampo chave="projetos.viagem.novo_lancamento" />
              <button disabled={busy || lancs.length === 0} className="rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-40" style={{ borderColor: ESP }} onClick={() => { setPrevia(true); setLf(null); setMsg('') }}>Fechar viagem</button><AjudaCampo chave="projetos.viagem.fechar" /></div>
          ))}
        </div>
      )}

      {!aberta && <IndicadoresViagem empresa={empresa} />}
    </div>
  )
}

// todo campo do Hub tem o "?" (AjudaCampo) ao lado do rótulo — CEO 01/10; o gate check-ajuda-campo reprova campo sem ajuda
function Campo({ rotulo, ajuda, children }: { rotulo: string; ajuda: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs"><span>{rotulo}<AjudaCampo chave={ajuda} /></span>{children}</label>
}

// maior km conhecido do veículo (hodômetro informado ou km inicial do cadastro) — sugestão do km de saída
const kmConhecido = (v: Veic | undefined) => v ? (Math.max(Number(v.km_informado ?? 0), Number(v.km_inicial ?? 0)) || null) : null

// Seletor do veículo: da Frota (placa · modelo) OU de terceiro/particular (só a placa). Grava form.veiculo_id e form.placa.
// Ao escolher um veículo da frota, sugere o km de saída (maior km conhecido) via onPick, se o campo ainda estiver vazio.
function VeiculoSelect({ veiculos, veiculoId, placa, onChange, onPick }: {
  veiculos: Veic[]; veiculoId: string; placa: string;
  onChange: (veiculoId: string, placa: string) => void; onPick?: (v: Veic) => void
}) {
  const [terceiro, setTerceiro] = useState(!veiculoId && !!placa)
  const campoCls = 'w-full rounded-lg border px-2 py-1.5 text-sm'
  return (
    <Campo rotulo="Veículo" ajuda="projetos.viagem.veiculo">
      <label data-ajuda="projetos.viagem.veiculo_terceiro" className="mb-1 flex items-center gap-1 text-xs">
        <input type="checkbox" checked={terceiro} onChange={(e) => { setTerceiro(e.target.checked); onChange('', e.target.checked ? placa : '') }} />
        Veículo de terceiro/particular<AjudaCampo chave="projetos.viagem.veiculo_terceiro" />
      </label>
      {terceiro
        ? <input className={campoCls} placeholder="Placa (terceiro/particular)" value={placa} onChange={(e) => onChange('', e.target.value.toUpperCase())} />
        : <select className={campoCls} value={veiculoId} onChange={(e) => {
            const v = veiculos.find((x) => x.id === e.target.value)
            onChange(e.target.value, v?.placa ?? '')
            if (v && onPick) onPick(v)
          }}>
            <option value="">Escolha o veículo da frota…</option>
            {veiculos.map((v) => <option key={v.id} value={v.id}>{(v.placa ?? 'sem placa')}{v.modelo ? ` · ${v.modelo}` : ''}</option>)}
          </select>}
    </Campo>
  )
}

// Veículo da viagem (card): placa · modelo do veículo da Frota, ou a placa do de terceiro; link "Ver na Frota".
function VeiculoCard({ viagem, veiculos }: { viagem: Viagem; veiculos: Veic[] }) {
  const v = veiculos.find((x) => x.id === viagem.veiculo_id)
  const temVeiculo = !!v || !!viagem.placa
  return (
    <div className="rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
      <div className="mb-1 flex items-center justify-between">
        <span className="flex items-center text-xs font-medium opacity-70">Veículo<AjudaCampo chave="projetos.viagem.veiculo" /></span>
        {v && <a href={`/dashboard/projetos/frota?veiculo=${viagem.veiculo_id}`} className="inline-flex items-center gap-1 text-xs font-medium underline" style={{ color: GOLD }}><ExternalLink size={11} aria-hidden />Ver na Frota<AjudaCampo chave="projetos.viagem.ver_na_frota" /></a>}
      </div>
      {temVeiculo
        ? <div><b>{viagem.placa ?? v?.placa ?? 'sem placa'}</b>{v?.modelo ? <span className="opacity-70"> · {v.modelo}</span> : null}{!v && viagem.placa ? <span className="ml-1 rounded-full border px-1.5 py-0.5 text-[12px] opacity-70" style={{ borderColor: LINE }}>terceiro/particular</span> : null}</div>
        : <div className="text-xs opacity-60">Sem veículo. Edite a viagem para escolher o veículo da Frota ou informar um de terceiro.</div>}
    </div>
  )
}

// Quem vai: pessoas da Mão de obra e/ou equipes; marca o responsável pelo acerto e o motorista. Grava pela RPC
// fn_viagem_participantes_salvar (substitui o conjunto). Não mostra CPF (RD-69/LGPD) — só o nome.
type PessoaDraft = { funcionario_id: string; nome: string }
type EquipeDraft = { equipe_id: string; nome: string; integrantes: PessoaDraft[] }
function QuemVai({ empresa, viagem, pessoas, equipes, podeGravar, onSaved, autoEdit = false }: {
  empresa: string; viagem: Viagem; pessoas: Pessoa[]; equipes: Equipe[]; podeGravar: boolean; onSaved: () => Promise<void> | void; autoEdit?: boolean
}) {
  const [itens, setItens] = useState<Participante[]>([])
  const [edit, setEdit] = useState(false)
  const [autoFeito, setAutoFeito] = useState(false)
  const [dPessoas, setDPessoas] = useState<PessoaDraft[]>([])
  const [dEquipes, setDEquipes] = useState<EquipeDraft[]>([])
  const [respFunc, setRespFunc] = useState('')
  const [motoFunc, setMotoFunc] = useState('')
  const [aba, setAba] = useState<'pessoas' | 'equipes'>('pessoas')
  const [sel, setSel] = useState('')
  const [erro, setErro] = useState('')
  const [busy, setBusy] = useState(false)
  void empresa

  const carregar = useCallback(async () => {
    const { data } = await supabase.from('erp_viagem_participante').select('id,funcionario_id,equipe_id,nome,papel').eq('viagem_id', viagem.id).is('excluido_em', null).order('criado_em')
    setItens((data ?? []) as Participante[])
  }, [viagem.id])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga da lista de participantes da viagem
  useEffect(() => { void carregar() }, [carregar])

  const nomeDe = (fid: string, fallback?: string | null) => pessoas.find((p) => p.id === fid)?.nome_completo ?? fallback ?? '—'
  // integrantes (com funcionario_id) de uma equipe — para mostrar quem vai e oferecer como responsável/motorista
  const integrantesDaEquipe = useCallback(async (equipeId: string): Promise<PessoaDraft[]> => {
    const { data } = await supabase.from('projetos_equipe_membro').select('funcionario_id,nome_pessoa').eq('equipe_id', equipeId).not('funcionario_id', 'is', null)
    const vistos = new Set<string>(); const out: PessoaDraft[] = []
    for (const m of (data ?? []) as { funcionario_id: string; nome_pessoa: string | null }[]) {
      if (m.funcionario_id && !vistos.has(m.funcionario_id)) { vistos.add(m.funcionario_id); out.push({ funcionario_id: m.funcionario_id, nome: nomeDe(m.funcionario_id, m.nome_pessoa) }) }
    }
    return out
  }, [pessoas])

  const abrirEdicao = useCallback(async () => {
    setErro('')
    const pes: PessoaDraft[] = itens.filter((i) => i.funcionario_id).map((i) => ({ funcionario_id: i.funcionario_id as string, nome: i.nome }))
    const eqRows = itens.filter((i) => i.equipe_id)
    const eqs: EquipeDraft[] = await Promise.all(eqRows.map(async (i) => ({ equipe_id: i.equipe_id as string, nome: i.nome, integrantes: await integrantesDaEquipe(i.equipe_id as string) })))
    setDPessoas(pes); setDEquipes(eqs)
    setRespFunc(itens.find((i) => i.papel === 'responsavel')?.funcionario_id ?? '')
    setMotoFunc(itens.find((i) => i.papel === 'motorista')?.funcionario_id ?? '')
    setEdit(true)
  }, [itens, integrantesDaEquipe])
  // abre já em edição quando a viagem foi recém-criada (R2): uma vez, depois que a lista carregou
  useEffect(() => {
    if (!autoEdit || autoFeito || !podeGravar || viagem.status !== 'aberta') return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consome o autoEdit uma única vez
    setAutoFeito(true); void abrirEdicao()
  }, [autoEdit, autoFeito, podeGravar, viagem.status, abrirEdicao])

  function addPessoa() {
    const p = pessoas.find((x) => x.id === sel); if (!p) return
    if (!dPessoas.some((d) => d.funcionario_id === p.id)) setDPessoas((xs) => [...xs, { funcionario_id: p.id, nome: p.nome_completo }])
    setSel('')
  }
  async function addEquipe() {
    const e = equipes.find((x) => x.id === sel); if (!e) return
    if (!dEquipes.some((d) => d.equipe_id === e.id)) { const ints = await integrantesDaEquipe(e.id); setDEquipes((xs) => [...xs, { equipe_id: e.id, nome: e.nome, integrantes: ints }]) }
    setSel('')
  }
  function removerPessoa(fid: string) { setDPessoas((xs) => xs.filter((d) => d.funcionario_id !== fid)); if (respFunc === fid) setRespFunc(''); if (motoFunc === fid) setMotoFunc('') }
  function removerEquipe(eid: string) {
    const e = dEquipes.find((x) => x.equipe_id === eid)
    setDEquipes((xs) => xs.filter((d) => d.equipe_id !== eid))
    // se o responsável/motorista era um integrante SÓ desta equipe (não avulso e não em outra equipe), limpa
    const aindaCandidato = (fid: string) => dPessoas.some((p) => p.funcionario_id === fid) || dEquipes.some((q) => q.equipe_id !== eid && q.integrantes.some((m) => m.funcionario_id === fid))
    if (e?.integrantes.some((m) => m.funcionario_id === respFunc) && !aindaCandidato(respFunc)) setRespFunc('')
    if (e?.integrantes.some((m) => m.funcionario_id === motoFunc) && !aindaCandidato(motoFunc)) setMotoFunc('')
  }
  // candidatos a responsável/motorista: pessoas avulsas + integrantes das equipes (distinto por funcionario_id)
  const candidatos = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of dPessoas) m.set(p.funcionario_id, p.nome)
    for (const e of dEquipes) for (const i of e.integrantes) if (!m.has(i.funcionario_id)) m.set(i.funcionario_id, i.nome)
    return [...m.entries()].map(([funcionario_id, nome]) => ({ funcionario_id, nome }))
  }, [dPessoas, dEquipes])

  async function salvar() {
    setBusy(true); setErro('')
    const peopleMap = new Map<string, string>()
    for (const p of dPessoas) peopleMap.set(p.funcionario_id, p.nome)
    for (const fid of [respFunc, motoFunc]) { if (fid && !peopleMap.has(fid)) { const c = candidatos.find((x) => x.funcionario_id === fid); if (c) peopleMap.set(fid, c.nome) } }
    const itensPessoa = [...peopleMap.entries()].map(([fid, nome]) => ({ funcionario_id: fid, equipe_id: null, papel: respFunc === fid ? 'responsavel' : motoFunc === fid ? 'motorista' : 'passageiro', nome }))
    const itensEquipe = dEquipes.map((e) => ({ funcionario_id: null, equipe_id: e.equipe_id, papel: 'passageiro', nome: e.nome }))
    const { data, error } = await supabase.rpc('fn_viagem_participantes_salvar', { p_viagem_id: viagem.id, p_itens: [...itensPessoa, ...itensEquipe] })
    setBusy(false)
    const d = data as { ok?: boolean; erro?: string; erros?: string[] } | null
    if (error || !d?.ok) { setErro(erroAmigavel(error, d?.erro || (d?.erros ?? []).join(' · ') || 'Não foi possível salvar quem vai')); return }
    setEdit(false); await carregar(); await onSaved()
  }

  const opcoes = aba === 'pessoas'
    ? pessoas.filter((p) => !dPessoas.some((d) => d.funcionario_id === p.id))
    : equipes.filter((e) => !dEquipes.some((d) => d.equipe_id === e.id))
  const papelRotulo = (p: string) => p === 'responsavel' ? 'Responsável' : p === 'motorista' ? 'Motorista' : 'Vai na viagem'
  return (
    <div className="rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
      <div className="mb-1 flex items-center justify-between">
        <span className="flex items-center text-xs font-medium opacity-70">Quem vai<AjudaCampo chave="projetos.viagem.quem_vai" /></span>
        {viagem.status === 'aberta' && podeGravar && !edit && <button type="button" className="text-xs underline" onClick={() => void abrirEdicao()}>{itens.length ? 'editar' : 'definir'}</button>}
      </div>
      {!edit ? (
        itens.length === 0
          ? <div className="text-xs opacity-60">Ninguém definido ainda. {viagem.status === 'aberta' && podeGravar ? 'Clique em “definir” para escolher pessoas ou equipes.' : ''}</div>
          : <ul className="space-y-0.5">{itens.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words">{i.nome}{i.equipe_id ? <span className="opacity-60"> · equipe</span> : null}</span>
                {i.papel !== 'passageiro' && <span className="shrink-0 rounded-full border px-1.5 py-0.5 text-[12px] font-medium" style={{ borderColor: GOLD, color: GOLD }}>{papelRotulo(i.papel)}</span>}
              </li>))}</ul>
      ) : (
        <div className="space-y-2">
          {erro && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-800">{erro}</div>}
          <div className="flex gap-1 text-xs">
            <button type="button" className={`rounded-lg border px-2 py-1 ${aba === 'pessoas' ? 'font-semibold' : 'opacity-60'}`} style={{ borderColor: aba === 'pessoas' ? GOLD : LINE }} onClick={() => { setAba('pessoas'); setSel('') }}>Pessoas<AjudaCampo chave="projetos.viagem.quem_vai_pessoa" /></button>
            <button type="button" className={`rounded-lg border px-2 py-1 ${aba === 'equipes' ? 'font-semibold' : 'opacity-60'}`} style={{ borderColor: aba === 'equipes' ? GOLD : LINE }} onClick={() => { setAba('equipes'); setSel('') }}>Equipes<AjudaCampo chave="projetos.viagem.quem_vai_equipe" /></button>
          </div>
          <div data-ajuda="projetos.viagem.quem_vai" className="flex gap-1">
            <select className={`${campo} text-xs`} value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">{aba === 'pessoas' ? 'Escolha a pessoa…' : 'Escolha a equipe…'}</option>
              {aba === 'pessoas' ? (opcoes as Pessoa[]).map((p) => <option key={p.id} value={p.id}>{p.nome_completo}</option>) : (opcoes as Equipe[]).map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
            <button type="button" disabled={!sel} className="shrink-0 rounded-lg px-2 py-1 text-xs text-white disabled:opacity-40" style={{ background: ESP }} onClick={aba === 'pessoas' ? addPessoa : () => void addEquipe()}>Adicionar</button>
          </div>
          <ul className="space-y-1">
            {dPessoas.map((p) => (
              <li key={p.funcionario_id} className="flex items-center justify-between gap-2 rounded-lg border px-2 py-1" style={{ borderColor: LINE }}>
                <span className="min-w-0 break-words text-xs">{p.nome}{respFunc === p.funcionario_id ? <span className="ml-1 font-medium" style={{ color: GOLD }}>· Responsável</span> : null}{motoFunc === p.funcionario_id ? <span className="ml-1 font-medium" style={{ color: GOLD }}>· Motorista</span> : null}</span>
                <button type="button" aria-label="Remover" className="shrink-0 text-[12px] text-red-700 underline" onClick={() => removerPessoa(p.funcionario_id)}>remover</button>
              </li>))}
            {dEquipes.map((e) => (
              <li key={e.equipe_id} className="rounded-lg border px-2 py-1" style={{ borderColor: LINE }}>
                <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words text-xs font-medium">{e.nome} <span className="opacity-60">· equipe</span></span>
                  <button type="button" aria-label="Remover equipe" className="shrink-0 text-[12px] text-red-700 underline" onClick={() => removerEquipe(e.equipe_id)}>remover</button></div>
                {e.integrantes.length > 0
                  ? <ul className="mt-0.5 pl-2 text-[12px] opacity-80">{e.integrantes.map((m) => <li key={m.funcionario_id}>{m.nome}{respFunc === m.funcionario_id ? <span className="ml-1 font-medium" style={{ color: GOLD }}>· Responsável</span> : null}{motoFunc === m.funcionario_id ? <span className="ml-1 font-medium" style={{ color: GOLD }}>· Motorista</span> : null}</li>)}</ul>
                  : <div className="mt-0.5 pl-2 text-[12px] opacity-50">Sem integrantes ligados a pessoas (vincule na Mão de obra).</div>}
              </li>))}
            {dPessoas.length === 0 && dEquipes.length === 0 && <li className="text-xs opacity-60">Adicione pessoas (Mão de obra) ou equipes.</li>}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[12px]"><span className="flex items-center opacity-70">Responsável pelo acerto<AjudaCampo chave="projetos.viagem.responsavel" /></span>
              <select className={`${campo} text-xs`} value={respFunc} onChange={(e) => setRespFunc(e.target.value)}><option value="">—</option>{candidatos.map((c) => <option key={c.funcionario_id} value={c.funcionario_id}>{c.nome}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-[12px]"><span className="flex items-center opacity-70">Motorista<AjudaCampo chave="projetos.viagem.motorista" /></span>
              <select className={`${campo} text-xs`} value={motoFunc} onChange={(e) => setMotoFunc(e.target.value)}><option value="">—</option>{candidatos.map((c) => <option key={c.funcionario_id} value={c.funcionario_id}>{c.nome}</option>)}</select></label>
          </div>
          <div className="flex gap-2"><button type="button" disabled={busy} className="rounded-lg px-3 py-1.5 text-xs text-white" style={{ background: ESP }} onClick={salvar}>Salvar quem vai</button><button type="button" className="text-xs underline" onClick={() => setEdit(false)}>Cancelar</button></div>
        </div>
      )}
    </div>
  )
}

// Mobilização: real × orçado (gap PDCA auditor_pdca_1 01/11). Dentro da viagem/ao fechar, mostra o custo REAL das viagens
// da obra × o preço de mobilização PREVISTO no contrato do cliente, com o % e o alerta quando estoura — e o rastro para o
// Resultado da obra (cockpit). Mesma fonte do Resultado da obra: fn_viagem_indicadores → v_obra_resultado (não recalcula
// nada aqui). Sem verba de mobilização no contrato → estado vazio honesto, não inventa número (RD-38 / RD-96).
function MobilizacaoViagem({ empresa, obraId }: { empresa: string; obraId: string | null }) {
  const [o, setO] = useState<{ preco_mobilizacao: number | null; custo_viagens: number | null; mobilizacao_pct: number | null; mobilizacao_alerta: boolean | null; mobilizacao_tabela: string | null } | null>(null)
  const [carregou, setCarregou] = useState(false)
  useEffect(() => {
    let vivo = true
    setCarregou(false)
    if (!obraId) { setO(null); setCarregou(true); return () => { vivo = false } }
    void supabase.rpc('fn_viagem_indicadores', { p_company_id: empresa, p_obra_id: obraId, p_limite_pct: 0 }).then(({ data }) => {
      if (!vivo) return
      const row = ((data as { obras?: Array<Record<string, unknown>> } | null)?.obras ?? [])[0]
      setO(row ? {
        preco_mobilizacao: (row.preco_mobilizacao as number | null) ?? null,
        custo_viagens: (row.custo_viagens as number | null) ?? null,
        mobilizacao_pct: (row.mobilizacao_pct as number | null) ?? null,
        mobilizacao_alerta: (row.mobilizacao_alerta as boolean | null) ?? null,
        mobilizacao_tabela: (row.mobilizacao_tabela as string | null) ?? null,
      } : null)
      setCarregou(true)
    })
    return () => { vivo = false }
  }, [empresa, obraId])
  if (!obraId || !carregou) return null
  const acima = o?.mobilizacao_alerta === true
  return (
    <div className="rounded-xl border bg-white p-3 text-sm" style={{ borderColor: acima ? 'var(--ps-vermelho)' : LINE, background: acima ? 'color-mix(in srgb, var(--ps-vermelho) 8%, var(--ps-superficie))' : 'var(--ps-superficie)' }}>
      <div className="mb-1 flex items-center text-xs font-medium opacity-70">Mobilização: real × orçado do contrato<AjudaCampo chave="projetos.viagem.ind_mobilizacao" /></div>
      {o == null || o.preco_mobilizacao == null ? (
        <div className="text-xs opacity-60">Sem verba de mobilização no contrato do cliente — cadastre na tabela de preços para comparar o custo real com o previsto.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="opacity-80">Previsto no contrato{o.mobilizacao_tabela ? ` · ${o.mobilizacao_tabela}` : ''}</span>
            <b className="shrink-0 tabular-nums" style={{ color: ESP }}>{brl(o.preco_mobilizacao)}</b>
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-2">
            <span className="opacity-80">Custo real das viagens da obra</span>
            <b className="shrink-0 tabular-nums" style={{ color: acima ? 'var(--ps-vermelho)' : ESP }}>{brl(o.custo_viagens)}</b>
          </div>
          {o.mobilizacao_pct != null && (
            <div className="mt-1 flex items-center justify-between border-t pt-1 text-xs" style={{ borderColor: LINE }}>
              <span className="inline-flex items-center font-medium" style={{ color: acima ? 'var(--ps-vermelho)' : GOLD }}>{acima ? '⚠ ' : ''}real {o.mobilizacao_pct.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% do previsto{acima ? ' — o excesso sai da margem' : ''}<AjudaCampo chave="projetos.viagem.ind_mob_pct" /></span>
            </div>
          )}
        </>
      )}
      <a href={`/dashboard/projetos/obras/${obraId}/cockpit`} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline" style={{ color: GOLD }}><ExternalLink size={12} aria-hidden />Ver no Resultado da obra (GE)</a>
    </div>
  )
}

// tile da faixa de resumo: rótulo + "?" (RD-95) em cima, número grande embaixo; destaque realça as viagens abertas (pendentes)
function ResumoTile({ rotulo, ajuda, valor, destaque = false }: { rotulo: string; ajuda: string; valor: string; destaque?: boolean }) {
  return (
    <div className="rounded-xl border bg-white p-3" style={{ borderColor: destaque ? GOLD : LINE }}>
      <div className="flex items-center text-xs opacity-70">{rotulo}<AjudaCampo chave={ajuda} /></div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: destaque ? GOLD : ESP }}>{valor}</div>
    </div>
  )
}
