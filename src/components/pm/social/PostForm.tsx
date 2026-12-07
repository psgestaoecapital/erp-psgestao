"use client";
// Social (CEO 03/10) · formulário do post: assunto, publicação, redes (lista da empresa), peça, responsável, situação e o
// briefing estruturado (arte, texto da arte, legenda, hashtags). Mostra antes de gravar o prazo que o job vai ter
// (publicação − antecedência da peça) — a conta que vale é a do banco. Celular: tela cheia; computador: janela central.

import { useMemo, useRef, useState } from "react";
import { X, Sparkles, CalendarClock, ListChecks } from "lucide-react";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { supabase } from "@/lib/supabase";
import { registrarSessaoIA } from "@/lib/pm/registrarSessaoIA";
import { STATUS_POST, dataBR, deInputLocal, paraInputLocal, prazoDoPost, redesInvalidas, type StatusPost } from "@/lib/pm/social";
// Conferência da peça contra o BRIEFING do job (tela 131 · req 6ba6fc1f · fatia 3): regras PURAS, sem rede nem custo.
// Já usadas na fila de aprovação; aqui o composer ("conferir peça antes do cliente") ganha a mesma conferência.
import { conferirPecaContraBriefing, type BriefingPeca } from "@/lib/pm/conferePeca";

export type LegendaRede = { texto: string; hashtags: string };
export type Post = {
  id: string; planejamento_id: string; cliente_id: string; assunto: string; publicar_em: string | null; redes: string[];
  servico_id: string | null; arte: string | null; texto_arte: string | null; legenda: string | null; hashtags: string | null;
  responsavel_id: string | null; status: StatusPost; job_id: string | null; ordem: number;
  // Tela 132: link ao vivo da publicação (colado à mão enquanto não há API oficial conectada — RD-42) e quando foi publicado.
  link_publicado?: string | null; publicado_em?: string | null;
  // legendas por rede geradas pela IA (PRIORIDADE 04/07 · fatia 2): ficam salvas no post para não se perderem ao fechar
  legendas_por_rede?: Record<string, LegendaRede> | null;
};
export type Opcao = { valor: string; rotulo: string };
export type Peca = { id: string; nome: string; antecedencia_dias: number | null };
export type Usuario = { id: string; nome: string };
export type PostRascunho = Omit<Post, "id" | "planejamento_id" | "cliente_id" | "job_id" | "ordem"> & { id?: string; job_id?: string | null };

const inp = "w-full rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] bg-white px-3 py-2.5 text-[14px] text-[color:var(--ps-estrutura,#3D2314)] focus:border-[color:var(--ps-destaque,#C8941A)] focus:outline-none";
const rot = "mb-1 flex items-center text-[12px] font-semibold text-[color:var(--ps-estrutura,#3D2314)]";

export const postVazio = (): PostRascunho => ({ assunto: "", publicar_em: null, redes: [], servico_id: null, arte: "", texto_arte: "", legenda: "", hashtags: "", responsavel_id: null, status: "nao_iniciada", legendas_por_rede: null });

export function PostForm({ inicial, redes, pecas, usuarios, busy, erro, companyId, clienteId, onCancelar, onSalvar, onGerarJob }: {
  inicial: PostRascunho; redes: Opcao[]; pecas: Peca[]; usuarios: Usuario[]; busy: boolean; erro: string | null;
  // empresa + cliente do planejamento: necessários para "Gerar legenda" (kit da marca por cliente). Sem eles, o botão fica oculto.
  companyId?: string | null; clienteId?: string | null;
  onCancelar: () => void; onSalvar: (p: PostRascunho) => void;
  // Fase 1 (P&M): botão "Gerar job" na própria edição. Só aparece em post já salvo que ainda não tem job.
  onGerarJob?: () => void;
}) {
  const [f, setF] = useState<PostRascunho>(inicial);
  // Gerar legenda por rede (PRIORIDADE 04/07): a IA escreve chamada + hashtags no tom de voz do kit da marca, por rede.
  // Fica em estado próprio (não mexe no post até a pessoa clicar "Usar nesta legenda") e é editável antes da aprovação.
  // Fatia 2: as legendas geradas ficam SALVAS no post (coluna legendas_por_rede), então iniciam com o que já tinha.
  const [legGer, setLegGer] = useState<Record<string, LegendaRede>>(inicial.legendas_por_rede ?? {});
  const [gerando, setGerando] = useState(false);
  const [avisoLeg, setAvisoLeg] = useState<string | null>(null);
  // Início da sessão de IA na tela (quando as legendas aparecem). Vira hora do job quando a pessoa usa a legenda
  // (a9d6ca83): registrarSessaoIA é fire-and-forget e só registra quando há job.
  const legInicio = useRef<string | null>(null);
  const podeGerarLegenda = !!companyId && !!clienteId && f.redes.length > 0 && f.assunto.trim().length > 0;

  // Conferir peça (PRIORIDADE 05/07): antes de ir para aprovação, confere o TEXTO da legenda contra o kit da marca e a
  // escrita — determinísticos (termos proibidos/obrigatórios, dado pessoal) + ortografia (IA). Devolve a lista do que
  // corrigir, SEM bloquear: a pessoa decide. A conferência de imagem (logo, cores) fica para outra fatia.
  type Apontamento = { tipo: string; mensagem: string };
  const [apontamentos, setApontamentos] = useState<Apontamento[] | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [avisoConf, setAvisoConf] = useState<string | null>(null);
  // Aviso do BRIEFING (fatia 3): estado honesto (CEO 01/12 — todo aviso diz POR QUE) quando não há job/briefing para
  // conferir contra; nesse caso a conferência contra o briefing fica de fora e vale só a do kit da marca.
  const [avisoBrief, setAvisoBrief] = useState<string | null>(null);
  const textoDaPeca = `${(f.legenda ?? "").trim()} ${(f.hashtags ?? "").trim()}`.trim();
  const podeConferir = !!companyId && !!clienteId && textoDaPeca.length > 0;

  async function conferirPeca() {
    if (!companyId || !clienteId || conferindo || !textoDaPeca) return;
    setConferindo(true); setAvisoConf(null); setAvisoBrief(null); setApontamentos(null);
    const inicio = new Date().toISOString(); // sessão de IA da conferência (a9d6ca83): início → fim vira hora do job
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) { setAvisoConf("Sessão expirada — entre de novo para conferir a peça."); return; }
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
      // determinístico (sem custo) + ortografia (IA) em paralelo; a ortografia pode estar pausada/desativada — não bloqueia
      const [detRes, ortRes] = await Promise.all([
        fetch("/api/pm/conferir-texto", { method: "POST", headers, body: JSON.stringify({ companyId, clienteId, texto: textoDaPeca }) }),
        fetch("/api/pm/conferir-texto/ortografia", { method: "POST", headers, body: JSON.stringify({ companyId, texto: textoDaPeca }) }),
      ]);
      const det = await detRes.json().catch(() => ({ ok: false }));
      const ort = await ortRes.json().catch(() => ({ ok: false }));
      if (!det?.ok) { setAvisoConf(det?.erro || "Não consegui conferir a peça agora. Tente de novo."); return; }
      const lista: Apontamento[] = [...(det.apontamentos ?? [])];
      if (ort?.ok) lista.push(...(ort.apontamentos ?? []));
      else if (ort?.aviso) setAvisoConf(ort.aviso);
      // Fatia 3 (req 6ba6fc1f): conferir a peça também contra o BRIEFING do job — determinístico, sem custo. Quando o
      // post já é um job com briefing, lê o briefing (RLS por empresa) e junta à MESMA lista do que corrigir. Estado
      // honesto quando não há job/briefing: a conferência contra o briefing fica de fora (vale só o kit da marca).
      if (f.job_id) {
        const { data: job } = await supabase.from("agency_jobs").select("briefing_id").eq("id", f.job_id).maybeSingle();
        const briefId = (job as { briefing_id?: string | null } | null)?.briefing_id ?? null;
        if (briefId) {
          const { data: brief } = await supabase.from("agency_briefings").select("titulo, objetivo, publico_alvo, descricao").eq("id", briefId).maybeSingle();
          if (brief) lista.push(...conferirPecaContraBriefing(textoDaPeca, brief as BriefingPeca));
          else setAvisoBrief("O briefing do job não pôde ser lido agora — a conferência contra o briefing ficou de fora; vale a do kit da marca.");
        } else {
          setAvisoBrief("Este job ainda não tem briefing — a conferência contra o briefing fica de fora; vale só a do kit da marca.");
        }
      } else {
        setAvisoBrief("Gere o job deste post para conferir a peça também contra o briefing; por ora vale só o kit da marca.");
      }
      setApontamentos(lista);
      // registra o tempo da conferência no job (só quando há job; fire-and-forget, nunca atrapalha)
      if (companyId && f.job_id) void registrarSessaoIA({ companyId, jobId: f.job_id, tipo: "conferencia", inicioEm: inicio, fimEm: new Date().toISOString() });
    } catch {
      setAvisoConf("Não consegui conferir a peça agora. Tente de novo.");
    } finally {
      setConferindo(false);
    }
  }

  async function gerarLegenda() {
    if (!companyId || !clienteId || gerando) return;
    setGerando(true); setAvisoLeg(null);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) { setAvisoLeg("Sessão expirada — entre de novo para gerar a legenda."); return; }
      const res = await fetch("/api/pm/legenda", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyId, clienteId, assunto: f.assunto.trim(), textoArte: (f.texto_arte ?? "").trim(), redes: f.redes }),
      });
      const j = await res.json().catch(() => ({ ok: false }));
      if (!j?.ok) { setAvisoLeg(j?.aviso || j?.erro || "Não consegui gerar as legendas agora. Tente de novo."); return; }
      setLegGer((j.legendas ?? {}) as Record<string, LegendaRede>);
      legInicio.current = new Date().toISOString();
      setAvisoLeg(j.termos_removidos ? "Removi um termo proibido pela marca que apareceu na geração — confira o texto antes de usar." : null);
    } catch {
      setAvisoLeg("Não consegui gerar as legendas agora. Tente de novo.");
    } finally {
      setGerando(false);
    }
  }
  // Ao usar uma legenda gerada: fecha a sessão de IA (início → agora) e registra como hora do job (só quando o post
  // já é um job). Fire-and-forget; reinicia o relógio para a próxima geração.
  function usarLegenda() {
    const inicio = legInicio.current;
    if (companyId && f.job_id && inicio) {
      void registrarSessaoIA({ companyId, jobId: f.job_id, tipo: "legenda", inicioEm: inicio, fimEm: new Date().toISOString() });
    }
    legInicio.current = null;
  }
  const legendaDaRede = (r: string): LegendaRede | undefined => legGer[r] ?? legGer[r.toLowerCase()];
  const peca = pecas.find((p) => p.id === f.servico_id);
  const prazo = prazoDoPost(f.publicar_em, peca?.antecedencia_dias);
  const ativas = useMemo(() => redes.map((r) => r.valor), [redes]);
  // rede antiga que a empresa ocultou continua no post (aparece marcada, com o valor)
  const opcoesRedes = useMemo(() => [...redes, ...f.redes.filter((r) => !ativas.includes(r)).map((r) => ({ valor: r, rotulo: `${r} (oculta)` }))], [redes, f.redes, ativas]);
  const novasInvalidas = redesInvalidas(f.redes.filter((r) => !inicial.redes.includes(r)), ativas);
  const temJob = !!f.job_id;
  const podeSalvar = f.assunto.trim().length > 0 && !novasInvalidas.length && !busy;
  // o job é gerado do post SALVO: com alteração não salva, o botão pede para salvar primeiro
  const alterado = JSON.stringify(f) !== JSON.stringify(inicial);
  const mostrarGerarJob = !!onGerarJob && !!inicial.id && !temJob;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 sm:items-start sm:overflow-y-auto sm:p-6" onClick={onCancelar}>
      <div className="flex w-full flex-col bg-[#FAF7F2] sm:my-6 sm:max-w-2xl sm:rounded-2xl sm:shadow-2xl" onClick={(e) => e.stopPropagation()} data-testid="post-form">
        <div className="flex items-center justify-between border-b border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] px-5 py-3.5">
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[color:var(--ps-destaque,#C8941A)]">Post</div>
            <h2 className="text-[18px] font-medium text-[color:var(--ps-estrutura,#3D2314)]">{f.id ? "Editar post" : "Novo post"}</h2>
          </div>
          <button onClick={onCancelar} aria-label="fechar" className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_60%,transparent)] hover:bg-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_6%,transparent)]"><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <label className="block"><span className={rot}>Assunto *<AjudaCampo chave="pm.post.assunto" /></span>
            <input className={inp} value={f.assunto} onChange={(e) => setF({ ...f, assunto: e.target.value })} placeholder="Ex.: Lançamento do blend de outono" data-testid="post-assunto" /></label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className={rot}>Publicar em<AjudaCampo chave="pm.post.publicar_em" /></span>
              <input type="datetime-local" className={inp} value={paraInputLocal(f.publicar_em)} onChange={(e) => setF({ ...f, publicar_em: deInputLocal(e.target.value) })} data-testid="post-publicar-em" /></label>
            <label className="block"><span className={rot}>Peça<AjudaCampo chave="pm.post.peca" /></span>
              <select className={inp} value={f.servico_id ?? ""} onChange={(e) => setF({ ...f, servico_id: e.target.value || null })} data-testid="post-peca">
                <option value="">— escolha a peça —</option>
                {pecas.map((p) => <option key={p.id} value={p.id}>{p.nome} · {p.antecedencia_dias ?? 2} dia(s) antes</option>)}
              </select></label>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_30%,transparent)] bg-[#FFF8E7] px-3 py-2.5 text-[12.5px] text-[#6B4A0E]" data-testid="post-prazo-previsto">
            <CalendarClock size={16} className="mt-0.5 shrink-0" />
            {prazo
              ? <span>Prazo do job: <b>{dataBR(prazo)}</b> — {peca?.antecedencia_dias ?? 2} dia(s) antes da publicação{temJob ? ". O job já existe: mudar a data move o prazo dele." : ", criado pelo botão Gerar job."}</span>
              : <span>Informe a data de publicação e a peça: aí o botão Gerar job cria o job, com prazo antes da publicação.</span>}
          </div>

          <div>
            <span className={rot}>Redes<AjudaCampo chave="pm.post.redes" /></span>
            <div className="flex flex-wrap gap-2" data-testid="post-redes">
              {opcoesRedes.map((r) => {
                const on = f.redes.includes(r.valor);
                return (
                  <label key={r.valor} data-ajuda="pm.post.redes" className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] transition ${on ? "border-[color:var(--ps-estrutura,#3D2314)] bg-[color:var(--ps-estrutura,#3D2314)] text-[#F5E6C8]" : "border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] bg-white text-[color:var(--ps-estrutura,#3D2314)]"}`}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={(e) => setF({ ...f, redes: e.target.checked ? [...f.redes, r.valor] : f.redes.filter((x) => x !== r.valor) })} data-testid={`post-rede-${r.valor}`} />
                    {r.rotulo}
                  </label>
                );
              })}
              {!opcoesRedes.length && <span className="text-[12.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]">Nenhuma rede cadastrada — P&amp;M › Configurações › Listas › Redes sociais.</span>}
            </div>
            {novasInvalidas.length > 0 && <div className="mt-1 text-[12px] text-[#791F1F]">Rede fora da lista da empresa: {novasInvalidas.join(", ")}.</div>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className={rot}>Responsável<AjudaCampo chave="pm.post.responsavel" /></span>
              <select className={inp} value={f.responsavel_id ?? ""} onChange={(e) => setF({ ...f, responsavel_id: e.target.value || null })} data-testid="post-responsavel">
                <option value="">— padrão da peça —</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select></label>
            <label className="block"><span className={rot}>Situação<AjudaCampo chave="pm.post.status" /></span>
              <select className={inp} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as StatusPost })} data-testid="post-status">
                {STATUS_POST.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
              </select></label>
          </div>

          <div className="rounded-2xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] bg-white p-4">
            <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ps-destaque,#C8941A)]"><Sparkles size={13} /> Briefing do post</div>
            <div className="space-y-3">
              <label className="block"><span className={rot}>Arte<AjudaCampo chave="pm.post.arte" /></span>
                <textarea rows={3} className={`${inp} resize-y`} value={f.arte ?? ""} onChange={(e) => setF({ ...f, arte: e.target.value })} placeholder="O que a imagem ou o vídeo mostra" data-testid="post-arte" /></label>
              <label className="block"><span className={rot}>Texto da arte<AjudaCampo chave="pm.post.texto_arte" /></span>
                <textarea rows={2} className={`${inp} resize-y`} value={f.texto_arte ?? ""} onChange={(e) => setF({ ...f, texto_arte: e.target.value })} placeholder="O que vai escrito na peça" data-testid="post-texto-arte" /></label>
              <label className="block"><span className={rot}>Legenda<AjudaCampo chave="pm.post.legenda" /></span>
                <textarea rows={4} className={`${inp} resize-y`} value={f.legenda ?? ""} onChange={(e) => setF({ ...f, legenda: e.target.value })} placeholder="Texto que acompanha o post" data-testid="post-legenda" /></label>
              <label className="block"><span className={rot}>Hashtags<AjudaCampo chave="pm.post.hashtags" /></span>
                <input className={inp} value={f.hashtags ?? ""} onChange={(e) => setF({ ...f, hashtags: e.target.value })} placeholder="#marca #campanha" data-testid="post-hashtags" /></label>

              {/* Gerar legenda por rede (PRIORIDADE 04/07): chamada + hashtags no tom do kit da marca; termo proibido nunca aparece; editável antes de aprovar. */}
              <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_25%,transparent)] bg-[#FFFDF7] p-3" data-testid="post-legenda-por-rede">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[color:var(--ps-estrutura,#3D2314)]">Gerar legenda por rede</span>
                  <button type="button" disabled={!podeGerarLegenda || gerando} onClick={() => void gerarLegenda()}
                    title={!companyId || !clienteId ? "Abra o post por um planejamento com cliente" : !f.redes.length ? "Escolha ao menos uma rede" : !f.assunto.trim() ? "Informe o assunto" : undefined}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-destaque,#C8941A)] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#8A5A00] disabled:opacity-40" data-testid="post-gerar-legenda">
                    <Sparkles size={13} /> {gerando ? "Gerando…" : "Gerar legenda"}
                  </button>
                </div>
                <p className="mt-1 text-[11.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]">
                  {!f.redes.length ? "Escolha ao menos uma rede acima para gerar." : "A IA usa o tom de voz e os termos do kit da marca. Edite e clique em “Usar nesta legenda” para levar ao post."}
                </p>
                {avisoLeg && <div className="mt-2 rounded-lg border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_30%,transparent)] bg-[#FFF8E7] px-2.5 py-1.5 text-[12px] text-[#6B4A0E]" data-testid="post-legenda-aviso">{avisoLeg}</div>}
                {f.redes.some((r) => legendaDaRede(r)) && (
                  <div className="mt-3 space-y-3">
                    {f.redes.map((r) => {
                      const g = legendaDaRede(r);
                      if (!g) return null;
                      const rotuloRede = redes.find((x) => x.valor === r)?.rotulo ?? r;
                      return (
                        <div key={r} className="rounded-lg border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] bg-white p-2.5" data-testid={`post-legenda-rede-${r}`}>
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[color:var(--ps-destaque,#C8941A)]">{rotuloRede}</span>
                            <button type="button" onClick={() => { setF({ ...f, legenda: g.texto, hashtags: g.hashtags }); usarLegenda(); }}
                              className="rounded-lg border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] bg-white px-2 py-1 text-[11.5px] text-[color:var(--ps-estrutura,#3D2314)]" data-testid={`post-legenda-usar-${r}`}>Usar nesta legenda</button>
                          </div>
                          <label className="block"><span className={rot}>Legenda<AjudaCampo chave="pm.post.legenda" /></span>
                            <textarea rows={3} className={`${inp} resize-y`} value={g.texto}
                              onChange={(e) => setLegGer({ ...legGer, [r]: { ...g, texto: e.target.value } })} data-testid={`post-legenda-texto-${r}`} /></label>
                          <label className="mt-2 block"><span className={rot}>Hashtags<AjudaCampo chave="pm.post.hashtags" /></span>
                            <input className={inp} value={g.hashtags}
                              onChange={(e) => setLegGer({ ...legGer, [r]: { ...g, hashtags: e.target.value } })} data-testid={`post-legenda-hashtags-${r}`} /></label>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Conferir peça (PRIORIDADE 05/07): lista o que corrigir no texto antes de ir ao cliente, sem bloquear. */}
              <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_12%,transparent)] bg-[#FBFAF7] p-3" data-testid="post-conferir-peca">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[color:var(--ps-estrutura,#3D2314)]">Conferir peça</span>
                  <button type="button" disabled={!podeConferir || conferindo} onClick={() => void conferirPeca()}
                    title={!companyId || !clienteId ? "Abra o post por um planejamento com cliente" : !textoDaPeca ? "Escreva a legenda antes de conferir" : undefined}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_20%,transparent)] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[color:var(--ps-estrutura,#3D2314)] disabled:opacity-40" data-testid="post-conferir-botao">
                    <ListChecks size={13} /> {conferindo ? "Conferindo…" : "Conferir peça"}
                  </button>
                </div>
                <p className="mt-1 text-[11.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]">Confere ortografia, termos proibidos/obrigatórios da marca, dado pessoal e a aderência ao briefing do job na legenda. A lista é só um aviso — você decide o que corrigir.</p>
                {avisoConf && <div className="mt-2 rounded-lg border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_30%,transparent)] bg-[#FFF8E7] px-2.5 py-1.5 text-[12px] text-[#6B4A0E]" data-testid="post-conferir-aviso">{avisoConf}</div>}
                {avisoBrief && <div className="mt-2 rounded-lg border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_30%,transparent)] bg-[#FFF8E7] px-2.5 py-1.5 text-[12px] text-[#6B4A0E]" data-testid="post-conferir-aviso-briefing">{avisoBrief}</div>}
                {apontamentos && (apontamentos.length === 0
                  ? <div className="mt-2 rounded-lg border border-[#2F5A1F]/25 bg-[#EDF5E8] px-2.5 py-1.5 text-[12px] text-[#2F5A1F]" data-testid="post-conferir-ok">Nada a corrigir no texto — a peça está pronta para seguir.</div>
                  : <ul className="mt-2 space-y-1.5" data-testid="post-conferir-lista">
                      {apontamentos.map((a, i) => (
                        <li key={i} className="flex items-start gap-2 rounded-lg border border-[#791F1F]/20 bg-[#FBEAEA] px-2.5 py-1.5 text-[12px] text-[#791F1F]" data-testid="post-conferir-item">
                          <span className="mt-[2px] text-[10px] font-semibold uppercase tracking-[0.08em] text-[#791F1F]/70">{a.tipo === "ortografia" ? "escrita" : a.tipo === "termo_proibido" ? "termo" : a.tipo === "termo_obrigatorio" ? "falta" : a.tipo === "dado_pessoal" ? "dado pessoal" : a.tipo?.startsWith("briefing_") ? "briefing" : a.tipo}</span>
                          <span>{a.mensagem}</span>
                        </li>
                      ))}
                    </ul>)}
              </div>
            </div>
          </div>
          {erro && <div className="rounded-xl border border-[#791F1F]/25 bg-[#FBEAEA] px-3 py-2 text-[13px] text-[#791F1F]" data-testid="post-erro">{erro}</div>}
        </div>

        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] bg-[#FAF7F2] px-5 py-3">
          <button onClick={onCancelar} className="rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] bg-white px-4 py-2.5 text-[13.5px] text-[color:var(--ps-estrutura,#3D2314)]">Cancelar</button>
          {mostrarGerarJob && (
            <button disabled={busy || alterado} onClick={() => onGerarJob?.()} title={alterado ? "Salve o post antes de gerar o job" : undefined}
              className="mr-auto rounded-xl border border-[#2F5A1F] bg-white px-4 py-2.5 text-[13.5px] font-medium text-[#2F5A1F] disabled:opacity-40" data-testid="post-gerar-job">
              Gerar job{alterado ? " (salve antes)" : ""}
            </button>
          )}
          <button disabled={!podeSalvar} onClick={() => onSalvar({ ...f, assunto: f.assunto.trim(), legendas_por_rede: Object.keys(legGer).length ? legGer : (f.legendas_por_rede ?? null) })} className="rounded-xl bg-[color:var(--ps-estrutura,#3D2314)] px-5 py-2.5 text-[13.5px] font-medium text-white disabled:opacity-40" data-testid="post-salvar">{busy ? "Salvando…" : "Salvar post"}</button>
        </div>
      </div>
    </div>
  );
}
