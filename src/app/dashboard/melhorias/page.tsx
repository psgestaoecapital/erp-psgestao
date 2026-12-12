'use client'

// Central de Melhorias · Fase 1 — tela do usuário. Registra a dificuldade com foto MARCADA.
// A foto + marcação vivem no componente compartilhado FotoMarcador (mesma peça do compositor de
// resposta — RD-52: não forka). A IA analisa a foto no envio (edge sugestao-analisar, que JÁ lê
// marcacoes), mas a sugestão vale mesmo se a IA falhar (§3). Foto é OPCIONAL (decisão do CEO).
//
// Chamado é CONVERSA (03/09): cada sugestão abre um histórico de ida e volta (ConversaChamado). O autor
// pode mandar foto nova sem encerrar — o chamado volta pra fila PS. Confirmar (funcionou/não) segue
// como ação SEPARADA, não como única saída.

import { useCallback, useEffect, useMemo, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { contarPendentesAprovacao } from '@/lib/sugestoes/filaAtendimento'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { RespostaInline } from '@/components/melhorias/RespostaInline'
import { BotaoDitar } from '@/components/melhorias/BotaoDitar'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { type Marca } from '@/components/melhorias/FotoMarcador'
import FotosChamado, { type FotoItem } from '@/components/melhorias/FotosChamado'
import ConversaChamado from '@/components/melhorias/ConversaChamado'
import AprovacoesPendentes from '@/components/melhorias/AprovacoesPendentes'
import QuadroChamados from '@/components/melhorias/QuadroChamados'
import { type FiltroKanban } from '@/lib/melhorias/kanban'
import { uploadFotoSugestao } from '@/lib/sugestaoUpload'
import { salvarRascunhoAnexos, lerRascunhoAnexos, limparRascunhoAnexos } from '@/lib/rascunhoAnexos'
import { marcarFormSujo, marcarFormLimpo } from '@/lib/formSujo'

const C = {
  esp: '#3D2314', espM: '#6B5D4F', espL: '#9C8E80', bg: '#FAF7F2', white: '#FFFFFF', cream: '#F0ECE3',
  border: '#E0D8CC', gold: '#C8941A', green: '#166534', greenBg: '#ECFDF5', amber: '#BA7517', amberBg: '#FFF6E5', red: '#B42318', redBg: '#FDECEC', blue: '#2F5AA8',
}
const inp: React.CSSProperties = { padding: '8px 10px', fontSize: 13, border: `1px solid ${C.border}`, borderRadius: 8, background: C.white, color: C.esp, outline: 'none' }
const CATS = [['bug', '🐞 Bug'], ['melhoria', '💡 Melhoria'], ['duvida', '❓ Dúvida'], ['erro_dado', '📊 Erro de dado']]
const PRIOS = ['baixa', 'media', 'alta', 'critica']
// data ABSOLUTA (dd/mm hh:mm) ao lado do número — "há N horas" não serve pra achar um chamado.
const quando = (iso: string | null) => { try { return iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '' } catch { return '' } }
const STAT_LABEL: Record<string, string> = { nova: 'Nova', em_analise: 'Em análise', aceita: 'Aceita', em_desenvolvimento: 'Em desenvolvimento', aguardando_confirmacao: 'Aguardando sua confirmação', concluida: 'Concluída', recusada: 'Recusada', duplicada: 'Duplicada', arquivada: 'Arquivada', implementado: 'Implementado' }
// status terminais: o trabalho acabou. Não faz sentido o selo "não analisada pela IA" nesses — eles
// parecem pendentes de processamento quando estão completos (o que confundia, ex.: a do Rodrigo já
// implementada aparecendo como "não analisada").
const STATUS_TERMINAL = ['concluida', 'concluido', 'resolvida', 'recusada', 'duplicada', 'arquivada', 'implementado']
// #63 · abas da Central pela ótica do AUTOR (a Jordana): separar o que ESPERA a equipe do que
// PRECISA DELA (resposta chegou, falta ela dizer se resolveu) do que já ACABOU. Antes era lista plana.
// #7050 · "Aguardando sua confirmação" só quando a resposta JÁ foi aprovada e enviada ao autor. Se o chamado está nesse
// status mas a resposta ainda espera o operador aprovar (nada vai ao cliente sem tratamento), o autor vê "Em análise".
// #9986 · o rótulo "A equipe está liberando a resposta para você conferir" dava a entender que a resposta estava
// saindo AGORA, mesmo quando ela ainda nem foi aprovada/liberada (resposta_aprovada=false) — o autor via "aguardando"
// sem nada de fato liberado para ele. A mensagem de liberação só aparece quando a resposta foi REALMENTE liberada
// (resposta_aprovada=true → o status "Aguardando sua confirmação" já comunica isso). Enquanto não está liberada,
// o autor vê "Em análise", como manda a doutrina do #7050 acima.
const rotuloStatusAutor = (m: { status: string; resposta_aprovada: boolean }) =>
  m.status === 'aguardando_confirmacao' && !m.resposta_aprovada ? STAT_LABEL.em_analise : (STAT_LABEL[m.status] || m.status)
type BucketMelhoria = 'precisa_voce' | 'aguardando' | 'concluidas'
// A aba da Central. 'todos' (padrão) mostra tudo — o quadro nunca abre vazio quando há chamados; as demais filtram por bucket.
type AbaMelhoria = 'todos' | BucketMelhoria
// #11480 · o AUTOR precisa confirmar/reabrir — MESMA condição do botão "Confirmar resolução" (ver aguardaConfirmacao no
// render) e da coluna "Aguardando usuário" do quadro: a entrega está pronta para ele, seja porque a resposta foi
// aprovada e enviada (resposta_aprovada), seja porque o chamado foi alçado por PR publicada (aguardando_usuario, sem
// rascunho aprovado) — etapas SEPARADAS (kanban.ts). Só vale para o AUTOR; o colega apenas acompanha.
const autorPrecisaConfirmar = (
  m: { status: string; resposta_aprovada: boolean; aguardando_usuario: boolean; confirmado_pelo_autor: boolean },
  souAutor: boolean,
): boolean =>
  souAutor && !m.confirmado_pelo_autor && !STATUS_TERMINAL.includes(m.status) && (m.resposta_aprovada || m.aguardando_usuario)
const bucketMelhoria = (m: { status: string; resposta_aprovada: boolean; aguardando_usuario: boolean; confirmado_pelo_autor: boolean }, souAutor = true): BucketMelhoria => {
  if (STATUS_TERMINAL.includes(m.status)) return 'concluidas'
  // "precisa de VOCÊ" = o autor precisa confirmar/reabrir — MESMA condição do botão (autorPrecisaConfirmar), para a aba
  // ⭐ contar EXATAMENTE os chamados com ação do autor. Inclui aguardando_usuario com resposta_aprovada=false (alçados
  // por PR publicada): antes exigia texto de resposta e esses caíam em "aguardando", deixando a aba ⭐ em 0 (#11480).
  if (autorPrecisaConfirmar(m, souAutor)) return 'precisa_voce'
  return 'aguardando'
}

type Minha = { id: string; numero: number; titulo: string | null; descricao: string; categoria: string | null; status: string; responsavel_id: string | null; agente: string | null; resposta: string | null; resposta_aprovada: boolean; aguardando_usuario: boolean; confirmado_pelo_autor: boolean; concluido_em?: string | null; conclusao_automatica?: boolean; tem_ia?: boolean; ia_analise: Record<string, unknown> | null; created_at: string; company_id: string | null; empresa: string | null; user_id: string; user_name: string | null; rota: string | null }

export default function MelhoriasPage() {
  return <Suspense fallback={<div style={{ padding: 40, color: C.espM, background: C.bg, minHeight: '100vh' }}>Carregando…</div>}><Inner /></Suspense>
}

function Inner() {
  const { selInfo, sel, companyIds } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null
  const searchParams = useSearchParams()
  // rota #5: se o usuário chegou pelo ícone do cabeçalho, a rota anterior vem no ?from — assim ele
  // não precisa explicar onde estava. Fallback: a própria tela de melhorias.
  const rotaOrigem = (searchParams.get('from') || '').trim() || '/dashboard/melhorias'
  // deep link do e-mail de aviso: /dashboard/melhorias?n=<numero> abre direto no chamado (rola + destaca)
  const focoNumero = (searchParams.get('n') || '').trim()

  const [f, setF] = useState({ categoria: 'bug', titulo: '', descricao: '', prioridade: 'media', tela: '' })
  const [fotos, setFotos] = useState<FotoItem[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [minhas, setMinhas] = useState<Minha[]>([])
  const [verArquivadas, setVerArquivadas] = useState(false)
  const [ehSuporte, setEhSuporte] = useState(false)
  const [pendentesFila, setPendentesFila] = useState(0)   // rascunhos esperando aprovação (papel de plataforma)
  const [userId, setUserId] = useState<string | null>(null)
  const [conversaAberta, setConversaAberta] = useState<string | null>(null)
  const [motivoAberto, setMotivoAberto] = useState<string | null>(null) // #61 · qual chamado está com o textarea de "não resolveu"
  const [naoResolveuFotos, setNaoResolveuFotos] = useState<FotoItem[]>([]) // #2 fast-follow · fotos da devolutiva "ainda não resolveu"
  // #63 · aba de status da Central. Padrão 'todos' (CEO 13/10 — cliente Frioeste via o quadro vazio porque abria na aba
  // "Precisa de você", que pode ter 0, enquanto havia 29 chamados nas outras abas). Todos → nunca abre vazio.
  const [abaMelhoria, setAbaMelhoria] = useState<AbaMelhoria>('todos')
  // filtro OPCIONAL "só desta tela" (desligado por padrão): quando a pessoa chega pelo ícone do cabeçalho de uma tela,
  // o ?from traz a rota de origem; aqui ela pode afunilar só nos chamados daquela tela, mas o padrão é ver TODOS.
  const [soDestaTela, setSoDestaTela] = useState(false)
  const [foco, setFoco] = useState<string | null>(null)   // nº destacado ao chegar pelo link do e-mail
  // Fase 2 do #7050 (CEO 09/11): quadro de chamados é a visão padrão; a lista (com o detalhe) continua por trás do "Abrir".
  const [visao, setVisao] = useState<'quadro' | 'lista'>('quadro')
  const [busca, setBusca] = useState('')
  const [filtroKanban, setFiltroKanban] = useState<FiltroKanban>('gerais')
  const [abrirNum, setAbrirNum] = useState<number | null>(null)

  const carregar = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    setUserId(user.id)
    const { data: u } = await supabase.from('users').select('system_role').eq('id', user.id).maybeSingle()
    // PS_ADMIN_CVM é papel de plataforma (trabalha nas 10 empresas) — enxerga a fila de atendimento como PS_ADMIN.
    const sup = ['PS_ADMIN', 'PS_SUPPORT', 'PS_ADMIN_CVM'].includes((u as { system_role?: string } | null)?.system_role || '')
    setEhSuporte(sup)
    if (sup) {
      // quantos rascunhos estão esperando aprovação (para o atalho mostrar o número sem precisar abrir a fila)
      // a MESMA consulta e a MESMA regra da aba "Precisa de mim" da fila (os dois números são sempre iguais)
      setPendentesFila(await contarPendentesAprovacao(supabase))
    }
    // Lista = os que EU abri (em qualquer empresa, inclusive os antigos "Sem empresa") + os DA EMPRESA
    // selecionada, abertos por colegas (CEO 28/09: quem abre em nome da empresa e quem acompanha veem o mesmo
    // chamado — evita chamado repetido). A RLS de sugestoes libera a leitura pela empresa (get_user_company_ids).
    // Mostramos de QUAL empresa é cada um (embed companies). Arquivadas saem da lista por padrão (CEO).
    let q = supabase.from('sugestoes').select('id,numero,titulo,descricao,categoria,status,responsavel_id,agente,resposta,resposta_aprovada,aguardando_usuario,confirmado_pelo_autor,concluido_em,conclusao_automatica,ia_analise,created_at,company_id,user_id,user_name,rota,companies(nome_fantasia,razao_social)')
    // CEO 13/10: incluir SEMPRE os chamados DAS EMPRESAS da pessoa (não só da empresa selecionada) — assim os abertos
    // pela equipe PS em nome dela também aparecem, mesmo em "consolidado". A RLS de sugestoes já limita pela empresa.
    const empresasVisiveis = companyId ? [companyId] : (companyIds ?? [])
    q = !sup && empresasVisiveis.length
      ? q.or(`user_id.eq.${user.id},company_id.in.(${empresasVisiveis.join(',')})`)
      : q.eq('user_id', user.id)
    // Busca (Fase 2, CEO 09/11): com termo, procura no banco também nos finalizados e arquivados (a lista padrão não).
    const termo = busca.trim().replace(/[,()*%\\]/g, '')
    if (verArquivadas) q = q.eq('status', 'arquivada')
    else if (!termo) q = q.neq('status', 'arquivada')
    if (termo) {
      const num = /^#?\d+$/.test(termo) ? termo.replace('#', '') : null
      q = q.or(`titulo.ilike.*${termo}*,descricao.ilike.*${termo}*,user_name.ilike.*${termo}*${num ? `,numero.eq.${num}` : ''}`)
    }
    const { data } = await q.order('created_at', { ascending: false }).limit(termo || verArquivadas ? 200 : 200)
    type Row = Minha & { companies?: { nome_fantasia: string | null; razao_social: string | null } | { nome_fantasia: string | null; razao_social: string | null }[] | null }
    setMinhas(((data as Row[]) ?? []).map(({ companies, ...m }) => {
      const co = Array.isArray(companies) ? companies[0] : companies
      // §2.1: a resposta só chega ao autor depois de aprovada. EXCEÇÃO (#7050 item 2): o operador/admin
      // que é o PRÓPRIO autor do chamado já vê e aprova a resposta na Fila — mostrá-la aqui não vaza nada e
      // permite o card combinado "Aprovar e confirmar" sem precisar abrir a Fila.
      const verRespostaNaoAprovada = sup && m.user_id === user.id
      return { ...m, empresa: co?.nome_fantasia || co?.razao_social || null, tem_ia: !!m.ia_analise, resposta: (m.resposta_aprovada || verRespostaNaoAprovada) ? m.resposta : null }
    }))
  }, [verArquivadas, companyId, companyIds, busca])
  // debounce da busca: consulta ao banco 300 ms depois da última tecla
  useEffect(() => { const t = setTimeout(() => { void carregar() }, 300); return () => clearTimeout(t) }, [carregar])

  // "Abrir" no quadro: vai para a lista (com o detalhe), na aba Todos, e rola até o cartão do chamado
  useEffect(() => {
    if (abrirNum == null || visao !== 'lista') return
    const el = document.getElementById('chamado-' + abrirNum)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFoco(String(abrirNum))
    setAbrirNum(null)
    const t = setTimeout(() => setFoco(null), 4000)
    return () => clearTimeout(t)
  }, [abrirNum, visao, minhas])

  // #61 (Jordana) · a ABERTURA do chamado não pode perder o texto ao trocar de janela/recarregar.
  // Rascunho em localStorage (restaura ao montar, salva a cada mudança, limpa ao enviar). Efeito em vez
  // de initializer do useState pra não dar hydration mismatch (a abertura renderiza no SSR). RD-51: try/catch.
  // Rascunho por USUÁRIO+EMPRESA: TEXTO em localStorage, ANEXOS pendentes em IndexedDB (File não cabe
  // no localStorage). O que zerava a foto era o reload que o service worker dispara ao voltar pra aba
  // (PwaBootstrap controllerchange); o rascunho sobrevive a isso. Restaura ao reabrir; limpa só após
  // enviar (com o número do chamado na tela). RD-51: tudo em try/catch, funciona sem storage.
  const DRAFT_LEGADO = 'melhoria:abertura:v1'   // chave antiga (global) — migra o que houver
  const draftKey = userId ? `melhoria:abertura:${userId}:${companyId ?? 'sel'}:v2` : null
  const [rascunhoRestaurado, setRascunhoRestaurado] = useState(false)
  useEffect(() => {
    if (!draftKey || rascunhoRestaurado) return
    let vivo = true
    ;(async () => {
      try {
        const raw = localStorage.getItem(draftKey) ?? localStorage.getItem(DRAFT_LEGADO)
        if (raw && vivo) { const d = JSON.parse(raw) as Partial<typeof f>; setF((prev) => ({ ...prev, ...d })) }
      } catch { /* aba privada/bloqueado */ }
      const anexos = await lerRascunhoAnexos<FotoItem[]>(draftKey)
      if (anexos && anexos.length && vivo) setFotos(anexos)
      if (vivo) setRascunhoRestaurado(true)
    })()
    return () => { vivo = false }
  }, [draftKey, rascunhoRestaurado])
  // salva o TEXTO a cada mudança (só depois de restaurar, pra não sobrescrever o que voltou)
  useEffect(() => {
    if (!rascunhoRestaurado || !draftKey) return
    try {
      if ((f.titulo && f.titulo.trim()) || (f.descricao && f.descricao.trim())) localStorage.setItem(draftKey, JSON.stringify(f))
      else localStorage.removeItem(draftKey)
      localStorage.removeItem(DRAFT_LEGADO)   // consolidou na chave nova por usuário+empresa
    } catch { /* aba privada/bloqueado */ }
  }, [f, rascunhoRestaurado, draftKey])
  // salva os ANEXOS pendentes a cada mudança (IndexedDB)
  useEffect(() => {
    if (!rascunhoRestaurado || !draftKey) return
    if (fotos.length) void salvarRascunhoAnexos(draftKey, fotos)
    else void limparRascunhoAnexos(draftKey)
  }, [fotos, rascunhoRestaurado, draftKey])
  // #61 (sistêmico): enquanto há conteúdo na abertura, marca "formulário sujo" → o PwaBootstrap NÃO
  // recarrega a aba por baixo do formulário quando um deploy assume o service worker (mostra aviso).
  useEffect(() => {
    const sujo = !!(f.titulo && f.titulo.trim()) || !!(f.descricao && f.descricao.trim()) || fotos.length > 0
    if (sujo) marcarFormSujo('melhoria-abertura'); else marcarFormLimpo('melhoria-abertura')
    return () => marcarFormLimpo('melhoria-abertura')
  }, [f.titulo, f.descricao, fotos.length])

  // chegou pelo link do e-mail (?n=): rola até o chamado e o destaca por alguns segundos.
  useEffect(() => {
    if (!focoNumero || !minhas.length) return
    const el = document.getElementById('chamado-' + focoNumero)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFoco(focoNumero)
    const t = setTimeout(() => setFoco(null), 4000)
    return () => clearTimeout(t)
  }, [focoNumero, minhas])

  // O AUTOR confirma se a resposta resolveu. Funcionou → concluida; não → reabre com motivo (RD-38:
  // quem diz que resolveu é quem abriu, não o merge). É AÇÃO SEPARADA da conversa — mandar foto nova
  // não é "não resolveu"; encerrar é uma decisão explícita.
  // #61: "não resolveu" abre um textarea inline com rascunho (não mais window.prompt de 1 linha que
  // some ao trocar de janela). funcionou=true segue direto; funcionou=false exige o motivo do textarea.
  const confirmar = useCallback(async (id: string, funcionou: boolean, motivo?: string, fotos?: FotoItem[]) => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    if (!funcionou && !(motivo ?? '').trim()) { setErro('Diga o que não resolveu para reabrir.'); return }
    // #2 fast-follow · sobe as fotos da devolutiva (mesmo padrão do compositor) e anexa à mensagem.
    const anexos: { storage_path: string; marcacoes: Marca[] }[] = []
    for (const ft of (funcionou ? [] : (fotos ?? []))) {
      const path = await uploadFotoSugestao(ft.file, user.id).catch((e) => { setErro('Falha ao enviar a foto: ' + String(e)); return null })
      if (path === null) return
      anexos.push({ storage_path: path, marcacoes: ft.marcas })
    }
    const { data, error } = await supabase.rpc('fn_sugestao_confirmar', { p_id: id, p_user: user.id, p_funcionou: funcionou, p_motivo: funcionou ? null : (motivo ?? '').trim(), p_anexos: anexos })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao confirmar'))); return }
    setMotivoAberto(null); setNaoResolveuFotos([])
    setMsg(funcionou ? 'Que bom! Chamado concluído. 🎉' : 'Reabrimos — a equipe volta a trabalhar nisso.')
    void carregar()
  }, [carregar])

  // #7050 item 2 · CARD COMBINADO: quando o operador/admin é o PRÓPRIO autor do chamado, ele aprova a
  // resposta E confirma o resultado num passo só, sem precisar ir à Fila de Melhorias. Duas RPCs já existentes,
  // ambas permitidas ao operador: primeiro aprova (grava aprovador/hora) e só então confirma (funcionou → conclui;
  // não → reabre com motivo e volta ao Code). Nada é aprovado/concluído sem este clique explícito.
  const aprovarEConfirmar = useCallback(async (id: string, funcionou: boolean, motivo?: string, fotos?: FotoItem[]) => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    if (!funcionou && !(motivo ?? '').trim()) { setErro('Diga o que não resolveu para reabrir.'); return }
    const ap = await supabase.rpc('fn_sugestao_aprovar_resposta', { p_id: id, p_user: user.id })
    const ra = ap.data as { ok?: boolean; erro?: string } | null
    if (ap.error || !ra?.ok) { setErro(erroAmigavel(ap.error, codigoAmigavel(ra?.erro, 'Falha ao aprovar a resposta'))); return }
    const anexos: { storage_path: string; marcacoes: Marca[] }[] = []
    for (const ft of (funcionou ? [] : (fotos ?? []))) {
      const path = await uploadFotoSugestao(ft.file, user.id).catch((e) => { setErro('Falha ao enviar a foto: ' + String(e)); return null })
      if (path === null) return
      anexos.push({ storage_path: path, marcacoes: ft.marcas })
    }
    const { data, error } = await supabase.rpc('fn_sugestao_confirmar', { p_id: id, p_user: user.id, p_funcionou: funcionou, p_motivo: funcionou ? null : (motivo ?? '').trim(), p_anexos: anexos })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao confirmar')) + ' (a resposta foi aprovada; confirme de novo pela aba “Precisa de você”.)'); void carregar(); return }
    setMotivoAberto(null); setNaoResolveuFotos([])
    setMsg(funcionou ? 'Resposta aprovada e chamado concluído. 🎉' : 'Resposta aprovada e chamado reaberto — a equipe volta a trabalhar nisso.')
    void carregar()
  }, [carregar])

  // Reabrir com um clique em até 30 dias após a conclusão (inclusive a automática). Volta à fila com prioridade.
  const reabrir = useCallback(async (id: string) => {
    const { data, error } = await supabase.rpc('fn_sugestao_reabrir', { p_id: id })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(erroAmigavel(error, r?.erro === 'prazo_de_30_dias_vencido' ? 'Passaram mais de 30 dias: abra um novo chamado.' : codigoAmigavel(r?.erro, 'Falha ao reabrir'))); return }
    setMsg('Reabrimos — a equipe volta a trabalhar nisso.')
    void carregar()
  }, [carregar])

  async function enviar() {
    if (!companyId) { setErro('Selecione uma empresa específica no topo.'); return }
    if (!f.tela.trim()) { setErro('Informe em qual tela acontece.'); return }
    if (!f.descricao.trim()) { setErro('Descreva a dificuldade.'); return }
    setBusy(true); setErro(null)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setErro('Sessão expirada.'); setBusy(false); return }

      // ordem da lista = ordem em sugestao_anexo.ordem (o servidor itera o array em sequência).
      const anexos: { storage_path: string; marcacoes: Marca[] }[] = []
      for (const ft of fotos) {
        const path = await uploadFotoSugestao(ft.file, user.id).catch((e) => { setErro('Falha ao enviar a foto: ' + String(e)); return null })
        if (path === null) { setBusy(false); return }
        anexos.push({ storage_path: path, marcacoes: ft.marcas })
      }

      const { data, error } = await supabase.rpc('fn_sugestao_criar', {
        p_company_id: companyId,
        p_sugestao: { tipo: f.categoria === 'melhoria' ? 'melhoria' : 'bug', titulo: f.titulo.trim() || null, descricao: f.descricao.trim(), prioridade: f.prioridade, categoria: f.categoria, rota: rotaOrigem, tela_informada: f.tela.trim(), area: selInfo.tipo === 'empresa' ? 'gestao_empresarial' : null },
        p_anexos: anexos,
        p_user: user.id,
      })
      const r = data as { ok?: boolean; id?: string; erro?: string } | null
      if (error || !r?.ok) { setErro(erroAmigavel(error, codigoAmigavel(r?.erro, 'Falha ao registrar'))); setBusy(false); return }

      // dispara a IA sem bloquear (se falhar, a sugestão continua válida)
      void supabase.functions.invoke('sugestao-analisar', { body: { sugestao_id: r.id } }).catch(() => {})

      // limpa o rascunho (texto + anexos) só agora que ENVIOU de verdade
      try { if (draftKey) localStorage.removeItem(draftKey); localStorage.removeItem(DRAFT_LEGADO) } catch { /* sem storage */ }
      if (draftKey) void limparRascunhoAnexos(draftKey)
      // mostra o NÚMERO do chamado na tela — o usuário confia que registrou (e sabe o que citar depois)
      let numeroTxt = ''
      try {
        const { data: s } = await supabase.from('sugestoes').select('numero').eq('id', r.id).maybeSingle()
        const n = (s as { numero?: number | null } | null)?.numero
        if (n) numeroTxt = ` #${n}`
      } catch { /* segue sem o número */ }

      setF({ categoria: 'bug', titulo: '', descricao: '', prioridade: 'media', tela: '' }); setFotos([])
      setMsg(`Chamado${numeroTxt} registrado. A IA vai analisar em instantes.`); void carregar()
    } finally { setBusy(false) }
  }

  const podeEnviar = useMemo(() => !!companyId && !!f.descricao.trim() && !!f.tela.trim() && !busy, [companyId, f.descricao, f.tela, busy])

  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '22px 16px 48px', maxWidth: 980, margin: '0 auto', color: C.esp }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: C.gold, fontWeight: 700 }}>💡 Central de Melhorias</div>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: '2px 0 0' }}>Registrar uma dificuldade</h1>
        </div>
        {ehSuporte && (
          <a href="/dashboard/atendimento" style={{ fontSize: 13, color: C.white, background: C.esp, padding: '8px 14px', borderRadius: 8, textDecoration: 'none', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            Ir para a fila de atendimento →
            {pendentesFila > 0 && <span title="rascunhos esperando você aprovar" style={{ background: C.gold, color: C.esp, borderRadius: 999, padding: '1px 8px', fontSize: 12, fontWeight: 800 }}>{pendentesFila} p/ aprovar</span>}
          </a>
        )}
      </div>
      <AprovacoesPendentes />
      <p style={{ color: C.espM, fontSize: 13, margin: '6px 0 4px' }}>Cole um print (Ctrl+V), arraste a imagem ou use a câmera — marque onde está o problema e descreva. A foto é opcional. Nada some — vira uma sugestão que a gente trabalha até concluir.</p>
      {rotaOrigem !== '/dashboard/melhorias' && (
        <p style={{ color: C.espL, fontSize: 12, margin: '0 0 12px' }}>Registrando a partir de <b style={{ color: C.espM }}>{rotaOrigem}</b> — a tela vai junto, você não precisa explicar onde estava.</p>
      )}

      {msg && <div style={{ background: C.greenBg, color: C.green, padding: '9px 13px', borderRadius: 8, fontSize: 13, marginBottom: 12 }} onClick={() => setMsg(null)}>{msg}</div>}
      {erro && <div style={{ background: C.redBg, color: C.red, padding: '9px 13px', borderRadius: 8, fontSize: 13, marginBottom: 12 }} onClick={() => setErro(null)}>{erro}</div>}

      <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, padding: 16, marginBottom: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ fontSize: 12, color: C.espM }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Tipo<AjudaCampo chave="chamado.tipo" rota="/dashboard/melhorias" /></span>
            <select value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })} style={{ ...inp, width: '100%', marginTop: 4 }}>{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label style={{ fontSize: 12, color: C.espM }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Prioridade<AjudaCampo chave="chamado.prioridade" rota="/dashboard/melhorias" /></span>
            <select value={f.prioridade} onChange={(e) => setF({ ...f, prioridade: e.target.value })} style={{ ...inp, width: '100%', marginTop: 4 }}>{PRIOS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          </label>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 10 }}>
          <input value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} placeholder="título curto (opcional)" style={{ ...inp, flex: 1, boxSizing: 'border-box' }} />
          <AjudaCampo chave="chamado.titulo" rota="/dashboard/melhorias" />
        </div>
        <input value={f.tela} onChange={(e) => setF({ ...f, tela: e.target.value })} placeholder="Em qual tela acontece? (obrigatório) — ex.: Ordens de Serviço, NF-e recebidas, Perfil fiscal da revenda" maxLength={200} aria-required style={{ ...inp, width: '100%', marginTop: 10, boxSizing: 'border-box' }} />
        <AjudaCampo chave="chamado.tela_informada" rota="/dashboard/melhorias" />
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4, marginTop: 10 }}>
          <textarea value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} placeholder="descreva a dificuldade — o que você tentou fazer e o que aconteceu (ou dite por voz 🎙️)" rows={3} style={{ ...inp, flex: 1, boxSizing: 'border-box', resize: 'vertical' }} />
          <AjudaCampo chave="chamado.descricao" rota="/dashboard/melhorias" />
        </div>
        {/* #63 · ditar a sugestão por voz (fala→texto, editável antes de enviar) */}
        <div style={{ marginTop: 6 }}>
          <BotaoDitar onTexto={(frag) => setF((prev) => ({ ...prev, descricao: (prev.descricao ? prev.descricao.trimEnd() + ' ' : '') + frag }))} disabled={busy} />
        </div>

        {/* Fotos + marcação: lista (até 10). Colar/arrastar/escolher ACRESCENTA, na ordem. */}
        <div style={{ marginTop: 12 }}>
          <FotosChamado value={fotos} onChange={setFotos} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
          <button disabled={!podeEnviar} onClick={() => void enviar()} style={{ padding: '9px 18px', border: 'none', borderRadius: 8, background: podeEnviar ? C.gold : C.espL, color: C.white, fontWeight: 700, cursor: podeEnviar ? 'pointer' : 'not-allowed' }}>{busy ? 'Enviando…' : 'Enviar sugestão'}</button>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, margin: '4px 0 10px', flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{verArquivadas ? 'Sugestões arquivadas' : (companyId && !ehSuporte ? 'Chamados — meus e da empresa' : 'Minhas sugestões')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div role="tablist" aria-label="Visão dos chamados" style={{ display: 'flex', border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
            {(['quadro', 'lista'] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={visao === v} data-testid={`melhorias-visao-${v}`} onClick={() => { setVisao(v); setVerArquivadas(false) }}
                style={{ border: 'none', cursor: 'pointer', padding: '5px 11px', fontSize: 12, fontWeight: 700, background: visao === v ? C.cream : C.white, color: visao === v ? C.esp : C.espM }}>
                {v === 'quadro' ? 'Quadro' : 'Lista'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setVerArquivadas((v) => !v)} style={{ border: 'none', background: 'none', color: C.blue, cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
            {verArquivadas ? '← voltar às ativas' : 'ver arquivadas'}
          </button>
        </div>
      </div>
      {visao === 'quadro' && !verArquivadas && (
        <QuadroChamados
          itens={minhas}
          meuId={userId}
          busca={busca}
          onBusca={setBusca}
          filtro={filtroKanban}
          onFiltro={setFiltroKanban}
          rotuloStatus={(st) => STAT_LABEL[st] || st}
          onAbrir={(numero, arquivada) => { setAbrirNum(numero); setSoDestaTela(false); setAbaMelhoria('todos'); setVisao('lista'); if (arquivada) setVerArquivadas(true) }}
          // #11480 · o AUTOR confirma a resolução direto no cartão da coluna "Aguardando usuário" (fecha → Concluída).
          podeConfirmar={(c) => c.user_id === userId && !c.confirmado_pelo_autor}
          onConfirmar={(c) => { void confirmar(c.id, true) }}
        />
      )}
      {(visao === 'lista' || verArquivadas) && (<>
      {/* #63 · abas por status (só nas ativas). Padrão "Todos" (CEO 13/10): o quadro nunca abre vazio quando há chamados.
          Filtro OPCIONAL "só desta tela" (desligado) para quem chegou pelo ícone do cabeçalho de uma tela. */}
      {!verArquivadas && minhas.length > 0 && (() => {
        const daTela = (m: Minha) => !soDestaTela || m.rota === rotaOrigem
        const base = minhas.filter(daTela)
        const cont = { todos: base.length, precisa_voce: 0, aguardando: 0, concluidas: 0 }
        for (const m of base) cont[bucketMelhoria(m, m.user_id === userId)]++
        const veioDeTela = rotaOrigem !== '/dashboard/melhorias'
        return (
          <>
            {veioDeTela && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                <button type="button" data-testid="melhorias-so-desta-tela" onClick={() => setSoDestaTela((v) => !v)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', padding: '5px 11px', borderRadius: 999, border: `1px solid ${soDestaTela ? C.gold : C.border}`, background: soDestaTela ? C.cream : 'transparent', fontSize: 12, fontWeight: 600, color: soDestaTela ? C.esp : C.espM }}>
                  {soDestaTela ? '✓ ' : ''}só desta tela
                </button>
                {soDestaTela && (
                  <button type="button" data-testid="melhorias-ver-todos" onClick={() => { setSoDestaTela(false); setAbaMelhoria('todos') }}
                    style={{ border: 'none', background: 'none', color: C.blue, cursor: 'pointer', fontSize: 12, fontWeight: 600, padding: 0 }}>
                    ver todos →
                  </button>
                )}
              </div>
            )}
            <div style={{ display: 'flex', gap: 4, marginBottom: 12, flexWrap: 'wrap', borderBottom: `1px solid ${C.border}` }}>
              {([
                ['todos', '📋 Todos', cont.todos],
                ['precisa_voce', '⭐ Precisa de você', cont.precisa_voce],
                ['aguardando', '🔵 Com a equipe', cont.aguardando],
                ['concluidas', '✓ Concluídas', cont.concluidas],
              ] as [AbaMelhoria, string, number][]).map(([k, label, n]) => (
                <button key={k} type="button" data-testid={`melhorias-aba-${k}`} onClick={() => setAbaMelhoria(k)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', padding: '8px 13px', border: 'none', background: 'transparent', borderBottom: `2px solid ${abaMelhoria === k ? C.gold : 'transparent'}`, marginBottom: -1, fontSize: 12.5, fontWeight: abaMelhoria === k ? 800 : 600, color: abaMelhoria === k ? C.esp : C.espM }}>
                  {label} <span style={{ fontSize: 11.5, fontWeight: 800, padding: '1px 7px', borderRadius: 999, background: abaMelhoria === k ? C.gold : C.cream, color: abaMelhoria === k ? '#fff' : C.espM }}>{n}</span>
                </button>
              ))}
            </div>
          </>
        )
      })()}
      {(() => {
        const daTela = (m: Minha) => !soDestaTela || m.rota === rotaOrigem
        const lista = verArquivadas
          ? minhas
          : minhas.filter((m) => daTela(m) && (abaMelhoria === 'todos' || bucketMelhoria(m, m.user_id === userId) === abaMelhoria))
        if (minhas.length === 0) return <div style={{ fontSize: 13, color: C.espL, fontStyle: 'italic' }}>{verArquivadas ? 'Nenhuma sugestão arquivada.' : 'Você ainda não abriu nenhuma.'}</div>
        if (lista.length === 0) return <div style={{ fontSize: 13, color: C.espL, fontStyle: 'italic' }}>{soDestaTela ? 'Nenhum chamado desta tela — toque em “ver todos” para ver os demais.' : 'Nada nesta aba.'}</div>
        return (
        <div style={{ display: 'grid', gap: 8 }}>
          {lista.map((m) => {
            // #11480 · o AUTOR precisa confirmar quando o chamado AGUARDA O USUÁRIO: resposta aprovada (fluxo do
            // operador) OU aguardando_usuario (alçado por PR publicada, sem rascunho aprovado). Etapas distintas (kanban.ts).
            const aguardaConfirmacao = autorPrecisaConfirmar(m, m.user_id === userId)
            // o operador que é o próprio autor aprova o rascunho pendente E confirma num passo só (card combinado abaixo)
            const operadorAprovaEConfirma = aguardaConfirmacao && ehSuporte && !!m.resposta && !m.resposta_aprovada
            return (
            <div key={m.id} id={`chamado-${m.numero}`} style={{ background: C.white, border: `1px solid ${foco === String(m.numero) ? C.gold : C.border}`, borderRadius: 10, padding: 12, boxShadow: foco === String(m.numero) ? `0 0 0 2px ${C.gold}` : 'none', transition: 'box-shadow .3s, border-color .3s' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 14 }}><span style={{ color: C.gold, fontWeight: 800 }}>#{m.numero}</span> <span style={{ fontWeight: 600, fontSize: 11.5, color: C.espM }}>· {quando(m.created_at)}</span> {m.titulo || m.descricao.slice(0, 60)}</b>
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: m.status === 'concluida' ? C.greenBg : m.status === 'recusada' ? C.redBg : C.cream, color: m.status === 'concluida' ? C.green : m.status === 'recusada' ? C.red : C.espM, fontWeight: 700 }}>{rotuloStatusAutor(m)}</span>
              </div>
              {/* de qual empresa é o chamado (útil pra papel de plataforma, que abre nas 10 empresas) */}
              <div style={{ fontSize: 11, color: m.empresa ? C.espL : C.amber, marginTop: 2 }}>🏢 {m.empresa || 'Sem empresa (chamado antigo)'}
                {m.user_id !== userId && <span data-testid="chamado-de-colega" style={{ color: C.espM }}> · aberto por {m.user_name || 'um colega'}</span>}</div>
              <div style={{ fontSize: 12.5, color: C.espM, marginTop: 4 }}>{m.descricao}</div>
              {/* A resposta só aparece ao autor DEPOIS de aprovada (§2.1) — em carregar já vem null se não aprovada. */}
              {m.resposta && (
                <div style={{ marginTop: 6, background: C.cream, padding: '8px 10px', borderRadius: 8 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.esp, textTransform: 'uppercase', letterSpacing: 0.4 }}>Resposta da equipe PS
                    {!m.resposta_aprovada && ehSuporte && m.user_id === userId && (
                      <span data-testid="resposta-nao-liberada" style={{ marginLeft: 8, fontSize: 11, padding: '1px 7px', borderRadius: 999, background: C.amberBg, color: C.amber, border: '1px solid #F0DDB0', letterSpacing: 0.2 }}>ainda não liberada ao autor</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: C.esp, marginTop: 3, whiteSpace: 'pre-wrap' }}>{m.resposta}</div>
                  {m.status !== 'concluida' && !m.confirmado_pelo_autor && m.user_id !== userId && (
                    <div style={{ fontSize: 11.5, color: C.espM, marginTop: 6, fontStyle: 'italic' }}>Aguardando {m.user_name || 'o autor'} confirmar se resolveu.</div>
                  )}
                  {/* #7050 item 2 · você abriu e você aprova: um passo só, sem abrir a Fila */}
                  {operadorAprovaEConfirma && (
                    <>
                      <div style={{ fontSize: 11.5, color: C.espM, marginTop: 6 }}>Você abriu este chamado. Pode aprovar a resposta e já dizer se resolveu, sem passar pela Fila.</div>
                      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        <button data-testid="aprovar-confirmar-ok" onClick={() => void aprovarEConfirmar(m.id, true)} style={{ background: C.green, color: '#fff', border: 'none', borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Aprovar e confirmar que funcionou ✓</button>
                        <button data-testid="aprovar-confirmar-nao" onClick={() => setMotivoAberto((v) => (v === m.id ? null : m.id))} style={{ background: '#fff', color: C.red, border: `1px solid ${C.red}`, borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Aprovar e dizer que não funcionou</button>
                        <AjudaCampo chave="chamado.aprovar_e_confirmar" rota="/dashboard/melhorias" />
                      </div>
                      {motivoAberto === m.id && (
                        <>
                          <RespostaInline
                            draftKey={`melhoria:aprovarnao:${m.id}`}
                            placeholder="O que não resolveu? Ao enviar, a resposta é aprovada e o chamado reabre para a equipe."
                            submitLabel="Aprovar e reabrir"
                            onSubmit={(t) => aprovarEConfirmar(m.id, false, t, naoResolveuFotos)}
                            onCancel={() => { setMotivoAberto(null); setNaoResolveuFotos([]) }}
                          />
                          <div style={{ marginTop: 6 }}>
                            <FotosChamado value={naoResolveuFotos} onChange={setNaoResolveuFotos} compact />
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {/* #11480 · ação do AUTOR em "Aguardando usuário": confirmar a resolução (fecha → Concluída) ou reabrir.
                  Aparece MESMO quando o chamado foi alçado por PR publicada (aguardando_usuario, sem rascunho aprovado) —
                  antes a ação ficava presa dentro do bloco da resposta e sumia. O operador-autor com rascunho pendente usa
                  o card combinado acima (operadorAprovaEConfirma); aqui é a confirmação direta do autor. */}
              {aguardaConfirmacao && !operadorAprovaEConfirma && (
                <div style={{ marginTop: 8, background: C.amberBg, border: '1px solid #F0DDB0', borderRadius: 10, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: C.esp }}>A equipe entregou — confirme se resolveu.</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button data-testid="chamado-confirmar-resolucao" onClick={() => void confirmar(m.id, true)} style={{ background: C.green, color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Confirmar resolução ✓</button>
                    <button data-testid="chamado-nao-resolveu" onClick={() => setMotivoAberto((v) => (v === m.id ? null : m.id))} style={{ background: '#fff', color: C.red, border: `1px solid ${C.red}`, borderRadius: 8, padding: '8px 16px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Ainda não resolveu</button>
                    <AjudaCampo chave="chamado.confirmar_resolucao" rota="/dashboard/melhorias" />
                  </div>
                  {motivoAberto === m.id && (
                    <>
                      <RespostaInline
                        draftKey={`melhoria:naoresolveu:${m.id}`}
                        placeholder="O que ainda não resolveu? A equipe volta a mexer — quanto mais detalhe, melhor."
                        submitLabel="Reabrir chamado"
                        onSubmit={(t) => confirmar(m.id, false, t, naoResolveuFotos)}
                        onCancel={() => { setMotivoAberto(null); setNaoResolveuFotos([]) }}
                      />
                      {/* #2 fast-follow · anexar foto na devolutiva, como no compositor normal */}
                      <div style={{ marginTop: 6 }}>
                        <FotosChamado value={naoResolveuFotos} onChange={setNaoResolveuFotos} compact />
                      </div>
                    </>
                  )}
                </div>
              )}
              {m.status === 'concluida' && m.user_id === userId && m.concluido_em && Date.now() - new Date(m.concluido_em).getTime() <= 30 * 86400000 && (
                <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" data-testid="chamado-reabrir" onClick={() => void reabrir(m.id)} style={{ background: '#fff', color: C.red, border: `1px solid ${C.red}`, borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Reabrir chamado</button>
                  <AjudaCampo chave="chamado.reabrir" rota="/dashboard/melhorias" />
                  <span style={{ fontSize: 11.5, color: C.espM }}>{m.conclusao_automatica ? 'Concluído automaticamente por falta de retorno. ' : ''}Você pode reabrir em até 30 dias.</span>
                </div>
              )}
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setConversaAberta((c) => (c === m.id ? null : m.id))} style={{ border: 'none', background: 'none', color: C.blue, cursor: 'pointer', fontSize: 12, fontWeight: 600, padding: 0 }}>
                  {conversaAberta === m.id ? '▲ fechar conversa' : (m.user_id === userId || ehSuporte ? '💬 conversar / mandar foto nova' : '💬 ver conversa')}
                </button>
                <span style={{ fontSize: 11 }}>
                  {m.tem_ia
                    ? <span style={{ color: C.blue }}>🤖 análise da IA disponível ao atendente</span>
                    : (!STATUS_TERMINAL.includes(m.status) && <span style={{ color: C.espL }}>não analisada pela IA</span>)}
                </span>
              </div>
              {conversaAberta === m.id && userId && (
                <ConversaChamado sugestaoId={m.id} userId={userId} ehSuporte={ehSuporte} onAfterSend={carregar} somenteLeitura={!ehSuporte && m.user_id !== userId} />
              )}
            </div>
            )
          })}
        </div>
        )
      })()}
      </>)}
    </div>
  )
}
