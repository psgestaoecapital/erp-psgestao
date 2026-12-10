"use client";
// P&M · chamado #14615 (agência piloto) — botão [Alterar] no job: abre o lançamento do job (título, prazo, data de
// publicação, texto da imagem, legenda e responsável) e salva por fn_pm_job_alterar, que guarda cada mudança no histórico
// (antes → depois), deixa a linha no feed do job e avisa o novo responsável (aviso interno da P&M). Até Publicado.
// Com post do planejamento ligado, publicação/texto/legenda são do post (o banco muda o post e o briefing acompanha).

import { useEffect, useState } from "react";
import Modal from "@/components/ui/Modal";
import { supabase } from "@/lib/supabase";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

type Pessoa = { id: string; nome: string };
type Lancamento = { titulo: string; data_prazo: string | null; data_publicacao: string | null; texto_arte: string | null; legenda: string | null;
  responsavel_id: string | null; responsavel_nome: string | null; do_post: boolean; status: string };
type Campos = { titulo: string; data_prazo: string; data_publicacao: string; texto_arte: string; legenda: string; responsavel_id: string };
export type ResultadoAlterar = { alterados: number; notificou_responsavel?: boolean };

const inp = "w-full rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]";
const btn = "rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] disabled:opacity-40";
const btnPri = "rounded-md bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-superficie)] disabled:opacity-40";

function Rotulo({ texto, ajuda }: { texto: string; ajuda: string }) {
  return <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">{texto}<AjudaCampo chave={ajuda} /></span>;
}

export function JobAlterar({ jobId, equipe, onFechar, onSalvo }: { jobId: string; equipe: Pessoa[]; onFechar: () => void; onSalvo: (r: ResultadoAlterar) => void }) {
  const [orig, setOrig] = useState<Campos | null>(null);
  const [f, setF] = useState<Campos | null>(null);
  const [doPost, setDoPost] = useState(false);
  const [respSemLogin, setRespSemLogin] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_job_lancamento", { p_job_id: jobId });
      const r = data as { ok?: boolean; mensagem?: string; erro?: string; job?: Lancamento } | null;
      if (!vivo) return;
      if (error || !r?.ok || !r.job) { setErro(r?.mensagem || erroAmigavel(error, "Não foi possível abrir o lançamento do job.")); return; }
      const j = r.job;
      const c: Campos = { titulo: j.titulo ?? "", data_prazo: j.data_prazo ?? "", data_publicacao: j.data_publicacao ?? "", texto_arte: j.texto_arte ?? "",
        legenda: j.legenda ?? "", responsavel_id: j.responsavel_id ?? "" };
      setOrig(c); setF(c); setDoPost(!!j.do_post); setRespSemLogin(j.responsavel_id ? null : j.responsavel_nome);
    })();
    return () => { vivo = false; };
  }, [jobId]);

  const mudou = (k: keyof Campos) => !!f && !!orig && f[k] !== orig[k];
  const nMudou = f && orig ? (Object.keys(f) as (keyof Campos)[]).filter(mudou).length : 0;

  async function salvar() {
    if (!f || !orig || !nMudou || salvando) return;
    if (!f.titulo.trim()) { setErro("O título não pode ficar vazio."); return; }
    // só os campos que mudaram — o banco compara de novo e guarda antes → depois de cada um
    const campos: Record<string, string> = {};
    for (const k of Object.keys(f) as (keyof Campos)[]) if (mudou(k)) campos[k] = f[k];
    setSalvando(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_pm_job_alterar", { p_job_id: jobId, p_campos: campos });
    setSalvando(false);
    const r = data as { ok?: boolean; erro?: string; mensagem?: string; alterados?: number; notificou_responsavel?: boolean } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível alterar o job.") : erroAmigavel(error, "Não foi possível alterar o job."))); return; }
    onSalvo({ alterados: r.alterados ?? 0, notificou_responsavel: r.notificou_responsavel });
  }

  const set = (k: keyof Campos) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((x) => (x ? { ...x, [k]: e.target.value } : x));
  const prazoDepois = !!f && !!f.data_prazo && !!f.data_publicacao && f.data_prazo > f.data_publicacao;

  return (
    <Modal open onClose={onFechar} maxWidth={640} title="Alterar o job"
      subtitle="Mude o lançamento antes ou durante a produção. Cada mudança fica no histórico do job."
      footer={<>
        <button className={btn} onClick={onFechar} data-testid="job-alterar-cancelar">Cancelar</button>
        <button className={btnPri} disabled={!nMudou || salvando || prazoDepois} onClick={() => void salvar()} data-testid="job-alterar-salvar">
          {salvando ? "Salvando…" : nMudou ? `Salvar ${nMudou} alteração(ões)` : "Nada mudou"}
        </button>
      </>}>
      {!f ? (
        <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]" data-testid="job-alterar-carregando">{erro ?? "carregando o lançamento…"}</div>
      ) : (
        <div className="space-y-3" data-testid="job-alterar">
          <label className="block" data-ajuda="pm.job.alterar.titulo"><Rotulo texto="Título" ajuda="pm.job.alterar.titulo" />
            <input className={inp} value={f.titulo} onChange={set("titulo")} maxLength={300} data-testid="job-alterar-titulo" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block" data-ajuda="pm.job.alterar.prazo"><Rotulo texto="Prazo" ajuda="pm.job.alterar.prazo" />
              <input type="date" className={inp} value={f.data_prazo} onChange={set("data_prazo")} data-testid="job-alterar-prazo" /></label>
            <label className="block" data-ajuda="pm.job.alterar.data_publicacao"><Rotulo texto="Data de publicação" ajuda="pm.job.alterar.data_publicacao" />
              <input type="date" className={inp} value={f.data_publicacao} onChange={set("data_publicacao")} data-testid="job-alterar-publicacao" /></label>
          </div>
          {prazoDepois && <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]" data-testid="job-alterar-aviso-datas">O prazo está depois do dia de publicar — ajuste uma das duas datas.</div>}
          {doPost && <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Este job veio do planejamento: data de publicação, texto da imagem e legenda mudam também no post.</div>}
          <label className="block" data-ajuda="pm.job.alterar.texto_arte"><Rotulo texto="Texto da imagem" ajuda="pm.job.alterar.texto_arte" />
            <textarea className={`${inp} min-h-[64px]`} value={f.texto_arte} onChange={set("texto_arte")} data-testid="job-alterar-texto-arte" /></label>
          <label className="block" data-ajuda="pm.job.alterar.legenda"><Rotulo texto="Legenda" ajuda="pm.job.alterar.legenda" />
            <textarea className={`${inp} min-h-[64px]`} value={f.legenda} onChange={set("legenda")} data-testid="job-alterar-legenda" /></label>
          <label className="block" data-ajuda="pm.job.alterar.responsavel"><Rotulo texto="Responsável" ajuda="pm.job.alterar.responsavel" />
            <select className={inp} value={f.responsavel_id} onChange={set("responsavel_id")} data-testid="job-alterar-responsavel">
              <option value="">{respSemLogin ? `${respSemLogin} (sem login)` : "— sem responsável —"}</option>
              {equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
            {mudou("responsavel_id") && f.responsavel_id && <span className="mt-1 block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">O novo responsável recebe um aviso com o link do job.</span>}
          </label>
          {erro && <div className="rounded-md bg-[color-mix(in_srgb,var(--ps-vermelho)_12%,white)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]" data-testid="job-alterar-erro">{erro}</div>}
        </div>
      )}
    </Modal>
  );
}
