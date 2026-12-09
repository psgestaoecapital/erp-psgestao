"use client";
// src/components/financeiro/MutuoDespesaPorConta.tsx
//
// Mútuo V2.1 — "Despesa paga por outra empresa do grupo" (CEO / Eng. Chefe 09/12, opção "A empresta, B paga").
// O usuário marca, na lista de saídas pagas pela empresa A que citam/lembram outra empresa do grupo (nunca
// automático), as que são despesa da empresa B; escolhe a categoria em B (sugerida pelo nome) e vê o efeito
// antes de confirmar. Em A só muda a categoria (vira empréstimo); em B nasce o par despesa paga + empréstimo
// recebido, que se anulam no caixa. Pagamento a sócio (pró-labore, vale, conta pessoal) fica em A.
// RD-95: "?" em todo campo e ação. RD-106: cores só por var(--ps-…).

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CardCienciaMutuo, type CienciaMutuo } from "@/components/financeiro/CardCienciaMutuo";
import type { GrupoMutuo } from "@/components/financeiro/HistoricoMutuoGrupo";
import { Loader2, Receipt, Undo2, X } from "lucide-react";

const ROTA = "/dashboard/financeiro/mutuo";
const brl = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d?: string | null) => (d ? new Date(d.slice(0, 10) + "T00:00:00").toLocaleDateString("pt-BR") : "—");
const chave = (s?: string | null) =>
  (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

type Empresa = { id: string; group_id: string | null; nome_fantasia: string | null; razao_social: string | null };
const nomeEmpresa = (e?: Empresa | null) => e?.nome_fantasia || e?.razao_social || "empresa";
type Saida = {
  id: string; company_id: string; descricao: string | null; valor: number; data: string; categoria: string | null;
  categoria_nome: string | null; contraparte_nome: string | null; nivel: "cita" | "confira";
};
type Categoria = { codigo: string; descricao: string; tipo: string };
type Previa = {
  pagar_id: string; ok: boolean; motivo: string | null; valor: number;
  efeito?: { competencia: string; caixa: string; banco: string; saldo: string } | null;
};
type Passada = {
  liberacao_id: string; numero: number; data: string; valor: number; ativa: boolean; desfeita_em: string | null;
  descricao: string | null; categoria_antes: string | null; categoria_despesa: string | null; categoria_despesa_nome: string | null;
};

const cor = { texto: "var(--ps-texto)", suave: "var(--ps-texto-suave)", borda: "var(--ps-borda)", superficie: "var(--ps-superficie)", fundo: "var(--ps-fundo)", estrutura: "var(--ps-estrutura)" };

export function MutuoDespesaPorConta({
  grupos, empresas, onFechar, onFeito,
}: {
  grupos: GrupoMutuo[];
  empresas: Empresa[];
  onFechar: () => void;
  onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void;
}) {
  const [grupo, setGrupo] = useState(grupos.length === 1 ? grupos[0].id : "");
  const [pagou, setPagou] = useState("");
  const [dona, setDona] = useState("");
  const [saidas, setSaidas] = useState<Saida[] | null>(null);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [marcadas, setMarcadas] = useState<Record<string, string>>({});   // pagar_id → categoria em B
  const [filtro, setFiltro] = useState("");
  const [previa, setPrevia] = useState<{ itens: Previa[]; recusados: number; total: number } | null>(null);
  const [passadas, setPassadas] = useState<Passada[]>([]);
  const [cienciaAberta, setCienciaAberta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [desfazendo, setDesfazendo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");

  const doGrupo = useMemo(() => empresas.filter((e) => e.group_id === grupo), [empresas, grupo]);
  const nomePagou = nomeEmpresa(empresas.find((e) => e.id === pagou));
  const nomeDona = nomeEmpresa(empresas.find((e) => e.id === dona));

  // saídas pagas de A que citam (ou lembram) outra empresa do grupo — as mesmas listas do "Trazer histórico"
  useEffect(() => {
    if (!grupo || !pagou) return;
    let vivo = true;
    void Promise.resolve(supabase.rpc("fn_mutuo_reclassificar_sugerir", { p_group_id: grupo })).then(({ data }) => {
      if (!vivo) return;
      if (!data?.ok) { setErro(data?.mensagem || "Não foi possível buscar os lançamentos agora."); setSaidas([]); return; }
      const pega = (lista: unknown[], nivel: Saida["nivel"]) =>
        ((lista || []) as (Saida & { tabela: string })[]).filter((x) => x.tabela === "erp_pagar" && x.company_id === pagou).map((x) => ({ ...x, nivel }));
      setSaidas([...pega(data.sem_par, "cita"), ...pega(data.confira, "confira")].sort((a, b) => a.data.localeCompare(b.data)));
    });
    return () => { vivo = false; };
  }, [grupo, pagou]);

  const carregarPassadas = useCallback(async () => {
    const { data } = await supabase.rpc("fn_mutuo_despesa_por_conta_listar", { p_empresa_pagou: pagou, p_empresa_dona: dona });
    return (data?.ok ? data.itens : []) as Passada[];
  }, [pagou, dona]);
  useEffect(() => {
    if (!dona || !pagou) return;
    let vivo = true;
    void Promise.resolve(supabase.rpc("fn_mutuo_despesa_categorias", { p_empresa_dona: dona, p_categoria_nome: null })).then(({ data }) => {
      if (vivo) setCategorias((data?.ok ? data.itens : []) as Categoria[]);
    });
    void carregarPassadas().then((l) => { if (vivo) setPassadas(l); });
    return () => { vivo = false; };
  }, [dona, pagou, carregarPassadas]);

  const sugerida = (s: Saida) => categorias.find((c) => chave(c.descricao) === chave(s.categoria_nome))?.codigo ?? "";
  const alternar = (s: Saida) => {
    setPrevia(null);
    setMarcadas((m) => {
      const n = { ...m };
      if (s.id in n) delete n[s.id]; else n[s.id] = sugerida(s);
      return n;
    });
  };
  const itens = () => Object.entries(marcadas).map(([pagar_id, categoria]) => ({ pagar_id, categoria }));
  const lista = (saidas || []).filter((s) => !filtro || chave(`${s.descricao} ${s.categoria_nome}`).includes(chave(filtro)));
  const todasComCategoria = Object.values(marcadas).every(Boolean);

  const verEfeito = async () => {
    setBusy(true); setErro(null);
    const { data } = await supabase.rpc("fn_mutuo_despesa_por_conta", { p_input: { empresa_dona_id: dona, simular: true, itens: itens() } });
    setBusy(false);
    if (!data?.ok) { setErro(data?.mensagem || "Não foi possível ver o efeito agora."); return; }
    setPrevia({ itens: data.itens as Previa[], recusados: Number(data.recusados || 0), total: Number(data.total || 0) });
  };
  const confirmar = async (ciencia: CienciaMutuo) => {
    setBusy(true); setErro(null);
    const { data } = await supabase.rpc("fn_mutuo_despesa_por_conta", {
      p_input: { empresa_dona_id: dona, itens: itens(), sem_juros: true, ciencia: { ...ciencia, user_agent: navigator.userAgent } },
    });
    setBusy(false); setCienciaAberta(false);
    if (!data?.ok) {
      if (data?.itens) setPrevia({ itens: data.itens as Previa[], recusados: Number(data.recusados || 0), total: 0 });
      setErro(data?.mensagem || "Não foi possível passar as despesas agora. Nada foi alterado.");
      return;
    }
    onFeito({
      tipo: "ok",
      texto: `${(data.itens || []).length} despesa(s) passada(s) para ${nomeDona} (${brl(data.total)}). Em ${nomePagou} só mudou a categoria (agora é empréstimo); `
        + `em ${nomeDona} entraram a despesa e o empréstimo recebido, que se anulam no caixa. ${nomeDona} deve ${brl(data.saldo_a_devolver)} a ${nomePagou}. Comunicado legal gerado.`,
    });
    setMarcadas({}); setPrevia(null); setSaidas(null);
    setPassadas(await carregarPassadas());
    // força recarregar a lista de saídas (as passadas saem dela)
    const { data: d2 } = await supabase.rpc("fn_mutuo_reclassificar_sugerir", { p_group_id: grupo });
    if (d2?.ok) {
      const pega = (l: unknown[], nivel: Saida["nivel"]) =>
        ((l || []) as (Saida & { tabela: string })[]).filter((x) => x.tabela === "erp_pagar" && x.company_id === pagou).map((x) => ({ ...x, nivel }));
      setSaidas([...pega(d2.sem_par, "cita"), ...pega(d2.confira, "confira")].sort((a, b) => a.data.localeCompare(b.data)));
    }
  };
  const desfazer = async (id: string) => {
    setBusy(true); setErro(null);
    const { data } = await supabase.rpc("fn_mutuo_despesa_por_conta_desfazer", { p_liberacao_id: id, p_motivo: motivo || null });
    setBusy(false); setDesfazendo(null); setMotivo("");
    if (!data?.ok) { setErro(data?.mensagem || "Não foi possível desfazer agora. Nada foi alterado."); return; }
    onFeito({ tipo: "ok", texto: data.ja_desfeito ? "Esta despesa já estava desfeita." : `Desfeito: a despesa voltou para ${nomePagou} (categoria ${data.categoria_restaurada}); a despesa e o empréstimo recebido foram EXCLUÍDOS de ${nomeDona}.` });
    setPassadas(await carregarPassadas());
  };

  const campo = "w-full rounded-lg border px-3 py-2 text-sm";
  const estilo = { borderColor: cor.borda, background: cor.superficie, color: cor.texto };
  const rotulo = "mb-1 flex items-center gap-1 text-xs font-medium";
  const prev = (id: string) => previa?.itens.find((p) => p.pagar_id === id);

  return (
    <section className="rounded-xl border p-4" style={{ borderColor: cor.borda, background: cor.superficie }} data-testid="mutuo-despesa-por-conta">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1 text-sm font-semibold" style={{ color: cor.estrutura }}>
            <Receipt className="h-4 w-4" /> Despesa paga por outra empresa <AjudaCampo chave="mutuo.despesa_por_conta" rota={ROTA} testid="mutuo.despesa_por_conta.painel" />
          </h3>
          <p className="text-xs" style={{ color: cor.suave }}>
            Uma empresa pagou uma conta que é de outra? Marque aqui: a despesa passa para a dona e o valor vira empréstimo entre as duas.
            O banco de nenhuma das duas muda. Pró-labore, vale e conta pessoal de sócio ficam na empresa que pagou.
          </p>
        </div>
        <button onClick={onFechar} aria-label="Fechar" className="rounded-lg p-1" style={{ color: cor.suave }}><X className="h-5 w-5" /></button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {grupos.length > 1 && (
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Grupo <AjudaCampo chave="mutuo.despesa_por_conta.empresas" rota={ROTA} testid="mutuo.despesa_por_conta.grupo" /></span>
            <select value={grupo} onChange={(e) => { setGrupo(e.target.value); setPagou(""); setDona(""); setSaidas(null); setMarcadas({}); setPrevia(null); }} className={campo} style={estilo}>
              <option value="">Selecione…</option>
              {grupos.map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
            </select>
          </label>
        )}
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Quem pagou <AjudaCampo chave="mutuo.despesa_por_conta.empresas" rota={ROTA} /></span>
          <select value={pagou} disabled={!grupo} onChange={(e) => { setPagou(e.target.value); setDona(""); setSaidas(null); setMarcadas({}); setPrevia(null); }} className={campo} style={estilo} data-testid="mutuo-dpc-pagou">
            <option value="">Selecione a empresa…</option>
            {doGrupo.map((e) => <option key={e.id} value={e.id}>{nomeEmpresa(e)}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Dona da despesa <AjudaCampo chave="mutuo.despesa_por_conta.empresas" rota={ROTA} testid="mutuo.despesa_por_conta.dona" /></span>
          <select value={dona} disabled={!pagou} onChange={(e) => { setDona(e.target.value); setMarcadas({}); setPrevia(null); }} className={campo} style={estilo} data-testid="mutuo-dpc-dona">
            <option value="">Selecione a empresa…</option>
            {doGrupo.filter((e) => e.id !== pagou).map((e) => <option key={e.id} value={e.id}>{nomeEmpresa(e)}</option>)}
          </select>
        </label>
      </div>

      {pagou && dona && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-xs font-medium" style={{ color: cor.texto }}>
              Saídas pagas por {nomePagou} para marcar <AjudaCampo chave="mutuo.despesa_por_conta.lista" rota={ROTA} />
            </span>
            <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar (ex.: aluguel)" className="w-48 rounded-lg border px-2 py-1 text-xs" style={estilo} data-ajuda="mutuo.despesa_por_conta.lista" />
          </div>
          {saidas === null ? (
            <p className="flex items-center gap-1 text-xs" style={{ color: cor.suave }}><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando…</p>
          ) : lista.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-xs" style={{ borderColor: cor.borda, color: cor.suave }}>
              Nenhuma saída paga de {nomePagou} cita outra empresa do grupo. Só aparecem aqui lançamentos que trazem o nome ou o CNPJ de outra empresa do grupo (ou parte do nome).
            </p>
          ) : (
            <ul className="divide-y rounded-lg border" style={{ borderColor: cor.borda }}>
              {lista.map((s) => {
                const sel = s.id in marcadas; const p = prev(s.id);
                return (
                  <li key={s.id} className="space-y-1 p-2 text-xs" style={{ borderColor: cor.borda, color: cor.texto }}>
                    <label className="flex items-start gap-2" data-ajuda="mutuo.despesa_por_conta.lista">
                      <input type="checkbox" checked={sel} onChange={() => alternar(s)} className="mt-0.5 h-4 w-4" data-testid="mutuo-dpc-marcar" />
                      <span className="min-w-0 flex-1">
                        <strong>{s.descricao || "—"}</strong> · {brl(s.valor)} · pago em {dataBR(s.data)} · {s.categoria_nome || s.categoria || "sem categoria"}
                        <span className="ml-1 rounded px-1" style={{ background: cor.fundo, color: cor.suave }}>{s.nivel === "cita" ? `cita ${s.contraparte_nome}` : "confira"}</span>
                      </span>
                    </label>
                    {sel && (
                      <label className="ml-6 flex flex-wrap items-center gap-2">
                        <span className="flex items-center gap-1" style={{ color: cor.suave }}>Categoria em {nomeDona} <AjudaCampo chave="mutuo.despesa_por_conta.categoria" rota={ROTA} testid={`mutuo.despesa_por_conta.categoria.${s.id}`} /></span>
                        <select value={marcadas[s.id]} onChange={(e) => { setPrevia(null); setMarcadas((m) => ({ ...m, [s.id]: e.target.value })); }} className="rounded-lg border px-2 py-1 text-xs" style={estilo} data-testid="mutuo-dpc-categoria">
                          <option value="">Escolha…</option>
                          {categorias.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.descricao} ({c.tipo})</option>)}
                        </select>
                      </label>
                    )}
                    {p && (p.ok && p.efeito ? (
                      <ul className="ml-6 list-disc pl-4" style={{ color: cor.suave }}>
                        <li>{p.efeito.competencia}</li><li>{p.efeito.caixa}</li><li>{p.efeito.banco}</li>
                      </ul>
                    ) : (
                      <p className="ml-6" style={{ color: "var(--ps-vermelho)" }}>{p.motivo}</p>
                    ))}
                  </li>
                );
              })}
            </ul>
          )}

          {erro && <p className="text-xs" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}
          {previa && (
            <p className="text-xs" style={{ color: cor.texto }}>
              {previa.itens.length - previa.recusados} de {previa.itens.length} podem ser passadas ({brl(previa.total)}).
              {previa.recusados > 0 && " Desmarque as recusadas para confirmar."}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <span className="inline-flex items-center gap-1">
              <button disabled={busy || Object.keys(marcadas).length === 0 || !todasComCategoria} onClick={() => void verEfeito()}
                className="rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50" style={{ borderColor: cor.borda, color: cor.texto }} data-testid="mutuo-dpc-previa">
                Ver o efeito
              </button>
              <AjudaCampo chave="mutuo.despesa_por_conta.previa" rota={ROTA} />
            </span>
            <button disabled={busy || !previa || previa.recusados > 0} onClick={() => setCienciaAberta(true)}
              className="rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50" style={{ background: cor.estrutura, color: cor.superficie }} data-testid="mutuo-dpc-confirmar">
              {busy ? "Aguarde…" : `Passar para ${nomeDona}`}
            </button>
          </div>

          {passadas.length > 0 && (
            <div className="rounded-lg border p-2" style={{ borderColor: cor.borda, background: cor.fundo }}>
              <p className="mb-1 text-xs font-medium" style={{ color: cor.texto }}>Já passadas de {nomePagou} para {nomeDona}</p>
              <ul className="space-y-1 text-xs" style={{ color: cor.texto }}>
                {passadas.map((p) => (
                  <li key={p.liberacao_id} className="flex flex-wrap items-center justify-between gap-2">
                    <span style={{ color: p.ativa ? cor.texto : cor.suave }}>
                      nº {p.numero} · {p.descricao || "—"} · {brl(p.valor)} · {dataBR(p.data)} · {p.categoria_despesa_nome || p.categoria_despesa}
                      {!p.ativa && ` · desfeita em ${dataBR(p.desfeita_em)}`}
                    </span>
                    {p.ativa && (desfazendo !== p.liberacao_id ? (
                      <span className="inline-flex items-center gap-1">
                        <button onClick={() => setDesfazendo(p.liberacao_id)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1" style={{ borderColor: cor.borda, color: cor.texto }} data-testid="mutuo-dpc-desfazer">
                          <Undo2 className="h-3.5 w-3.5" /> Desfazer
                        </button>
                        <AjudaCampo chave="mutuo.despesa_por_conta.desfazer" rota={ROTA} testid={`mutuo.despesa_por_conta.desfazer.${p.liberacao_id}`} />
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-1">
                        <label className="flex items-center gap-1" style={{ color: cor.suave }}>
                          Motivo (opcional) <AjudaCampo chave="mutuo.despesa_por_conta.desfazer" rota={ROTA} testid={`mutuo.despesa_por_conta.motivo.${p.liberacao_id}`} />
                          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} className="w-36 rounded-lg border px-2 py-1" style={estilo} />
                        </label>
                        <button disabled={busy} onClick={() => void desfazer(p.liberacao_id)} className="rounded-lg px-2 py-1 font-semibold disabled:opacity-50" style={{ background: cor.estrutura, color: cor.superficie }}>Confirmar</button>
                        <button onClick={() => { setDesfazendo(null); setMotivo(""); }} className="rounded-lg px-2 py-1" style={{ color: cor.suave }}>Cancelar</button>
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <CardCienciaMutuo aberto={cienciaAberta} valor={previa?.total} onCancelar={() => setCienciaAberta(false)} onConfirmar={(c) => void confirmar(c)} />
    </section>
  );
}
