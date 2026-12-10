"use client";
// P&M · chamado #14613 (agência piloto) — "Modelos salvos" no topo do Novo job: "Padrão do sistema" (4 modelos de toda
// agência: externa de foto e vídeo, edição de vídeo, edição de fotos, post de rede social — catálogo pm_modelo_pronto,
// tipo 'job') + "Da minha empresa" (agency_job_modelo). Tocar num modelo preenche a peça e o roteiro do briefing SÓ no que
// está vazio (nunca apaga o que a pessoa escreveu). "Salvar como modelo da empresa" guarda peça + título + briefing.

import { useCallback, useEffect, useState } from "react";
import { LayoutTemplate, Save, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

export type ConteudoModeloJob = { tipo?: string | null; titulo?: string | null; descricao?: string | null };
type Modelo = { id: string; nome: string; descricao?: string | null; conteudo: ConteudoModeloJob };

const chip = "inline-flex items-center gap-1.5 rounded-full border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] hover:border-[color:var(--ps-destaque)]";
const rotuloGrupo = "mb-1 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]";

/** Lista de modelos para o Novo job. `onAplicar` recebe o conteúdo do modelo escolhido. */
export function JobModelos({ empresa, onAplicar, versao = 0 }: { empresa: string; onAplicar: (c: ConteudoModeloJob, nome: string) => void; versao?: number }) {
  const [padrao, setPadrao] = useState<Modelo[] | null>(null);
  const [daEmpresa, setDaEmpresa] = useState<Modelo[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("fn_pm_job_modelos_listar", { p_company_id: empresa });
    const r = data as { ok?: boolean; padrao?: Modelo[]; empresa?: Modelo[] } | null;
    if (error || !r?.ok) { setErro(erroAmigavel(error, "Não foi possível carregar os modelos.")); setPadrao([]); return; }
    setPadrao(r.padrao ?? []); setDaEmpresa(r.empresa ?? []);
  }, [empresa]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega os modelos ao abrir o Novo job / depois de salvar um
  useEffect(() => { void carregar(); }, [carregar, versao]);

  async function excluir(m: Modelo) {
    const { data, error } = await supabase.rpc("fn_pm_job_modelo_excluir", { p_modelo_id: m.id });
    const r = data as { ok?: boolean; mensagem?: string } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || erroAmigavel(error, "Não foi possível excluir o modelo.")); return; }
    void carregar();
  }

  return (
    <section className="mb-3 rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_35%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_6%,var(--ps-superficie))] p-3" data-testid="job-modelos">
      <div className="mb-2 flex items-center gap-1.5 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
        <LayoutTemplate size={15} aria-hidden /> Modelos salvos<AjudaCampo chave="pm.job.modelos" />
      </div>
      {padrao === null ? <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">carregando modelos…</div> : (
        <div className="space-y-2">
          <div data-testid="job-modelos-padrao">
            <div className={rotuloGrupo}>Padrão do sistema</div>
            <div className="flex flex-wrap gap-2">
              {padrao.map((m) => (
                <button key={m.id} type="button" className={chip} title={m.descricao ?? undefined} onClick={() => onAplicar(m.conteudo ?? {}, m.nome)} data-testid="job-modelo-padrao">{m.nome}</button>
              ))}
              {!padrao.length && <span className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nenhum modelo padrão disponível.</span>}
            </div>
          </div>
          <div data-testid="job-modelos-empresa">
            <div className={rotuloGrupo}>Da minha empresa</div>
            <div className="flex flex-wrap gap-2">
              {daEmpresa.map((m) => (
                <span key={m.id} className="inline-flex items-center">
                  <button type="button" className={chip} onClick={() => onAplicar(m.conteudo ?? {}, m.nome)} data-testid="job-modelo-empresa">{m.nome}</button>
                  <button type="button" className="ml-1 text-[color:var(--ps-texto-suave)] hover:text-[color:var(--ps-vermelho)]" aria-label={`excluir o modelo ${m.nome}`} title="Excluir este modelo da empresa" onClick={() => void excluir(m)} data-testid="job-modelo-excluir"><Trash2 size={13} /></button>
                </span>
              ))}
              {!daEmpresa.length && <span className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nenhum ainda — preencha um job e use “Salvar como modelo da empresa”.</span>}
            </div>
          </div>
        </div>
      )}
      {erro && <div className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]" data-testid="job-modelos-erro">{erro}</div>}
    </section>
  );
}

/** "Salvar como modelo da empresa": nome + salvar (peça, título e briefing do formulário). */
export function SalvarModeloJob({ empresa, conteudo, onSalvo }: { empresa: string; conteudo: ConteudoModeloJob; onSalvo: (msg: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const vazio = !conteudo.tipo && !(conteudo.descricao ?? "").trim();

  async function salvar() {
    if (salvando || nome.trim().length < 2) return;
    setSalvando(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_pm_job_modelo_salvar", { p_company_id: empresa, p_nome: nome.trim(), p_conteudo: conteudo });
    setSalvando(false);
    const r = data as { ok?: boolean; mensagem?: string; acao?: string } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || erroAmigavel(error, "Não foi possível salvar o modelo.")); return; }
    setAberto(false); setNome("");
    onSalvo(r.acao === "alterado" ? `Modelo “${nome.trim()}” ALTERADO.` : `Modelo “${nome.trim()}” CRIADO — aparece em “Da minha empresa”.`);
  }

  if (!aberto) {
    return (
      <span className="inline-flex items-center">
        <button type="button" disabled={vazio} onClick={() => setAberto(true)} data-testid="job-modelo-salvar-abrir"
          className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] disabled:opacity-40">
          <Save size={14} aria-hidden /> Salvar como modelo da empresa
        </button>
        <AjudaCampo chave="pm.job.modelo_salvar" />
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="job-modelo-salvar">
      <label className="inline-flex items-center gap-1" data-ajuda="pm.job.modelo_salvar">
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} placeholder="Nome do modelo" aria-label="Nome do modelo" data-testid="job-modelo-nome"
          className="rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]" />
        <AjudaCampo chave="pm.job.modelo_salvar" />
      </label>
      <button type="button" disabled={salvando || nome.trim().length < 2} onClick={() => void salvar()} data-testid="job-modelo-salvar-ok"
        className="rounded-md bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-superficie)] disabled:opacity-40">{salvando ? "Salvando…" : "Salvar modelo"}</button>
      <button type="button" onClick={() => { setAberto(false); setErro(null); }} className="text-[length:var(--ps-fs-sm)] underline">Cancelar</button>
      {erro && <span className="w-full text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]" data-testid="job-modelo-salvar-erro">{erro}</span>}
    </div>
  );
}
