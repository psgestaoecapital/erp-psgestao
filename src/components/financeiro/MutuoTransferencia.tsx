"use client";
// src/components/financeiro/MutuoTransferencia.tsx
//
// Mútuo V2.2 — "Registrar transferência" / "Registrar devolução" com as contas bancárias (CEO 09/12).
// Uma única chamada (fn_mutuo_transferir) lança a saída na conta de quem paga e a entrada na conta de quem
// recebe, já pagas e AGUARDANDO o extrato; o saldo a devolver sobe (ou desce, na devolução) e o comunicado
// legal do evento é gerado. Se o PIX já veio no extrato, "Procurar no extrato" liga a esse movimento — nada
// fica em dobro. Fluxo: toque 1 "Registrar transferência" → preencher → toque 3 "Confirmar".
// RD-95: "?" em todo campo. RD-106: cores só por var(--ps-…).

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { AvisoIofMutuo } from "@/components/financeiro/AvisoIofMutuo";
import { X, Search } from "lucide-react";

const ROTA = "/dashboard/financeiro/mutuo";
const brl = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d?: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("pt-BR") : "—");
const hoje = () => new Date().toISOString().slice(0, 10);

type Conta = { id: string; nome: string; banco: string | null; agencia: string | null; conta: string | null };
type Mov = { id: string; data: string; valor: number; descricao: string | null };
type MovConciliado = Mov & { lancamento: string | null; eh_mutuo: boolean };
type Busca = { saida: Mov[]; entrada: Mov[]; conciliados: { empresa: string; m: MovConciliado }[] };

// chave do formulário: a mesma transferência confirmada 2× (duplo clique, rede repetindo) grava UMA vez só
function novaChave(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
export type MutuoParaTransferir = {
  id: string; empresa_mutuante_id: string; empresa_mutuaria_id: string; nome_mutuante: string; nome_mutuaria: string; saldo_aberto: number;
};

const cor = { texto: "var(--ps-texto)", suave: "var(--ps-texto-suave)", borda: "var(--ps-borda)", superficie: "var(--ps-superficie)", fundo: "var(--ps-fundo)", estrutura: "var(--ps-estrutura)", destaque: "var(--ps-destaque)", alerta: "var(--ps-amarelo)" };

export function MutuoTransferencia({
  mutuo, tipo, onFechar, onFeito,
}: {
  mutuo: MutuoParaTransferir;
  tipo: "liberacao" | "devolucao";
  onFechar: () => void;
  onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void;
}) {
  // quem paga e quem recebe NESTE evento
  const pagaId = tipo === "liberacao" ? mutuo.empresa_mutuante_id : mutuo.empresa_mutuaria_id;
  const recebeId = tipo === "liberacao" ? mutuo.empresa_mutuaria_id : mutuo.empresa_mutuante_id;
  const pagaNome = tipo === "liberacao" ? mutuo.nome_mutuante : mutuo.nome_mutuaria;
  const recebeNome = tipo === "liberacao" ? mutuo.nome_mutuaria : mutuo.nome_mutuante;

  const [contasSaida, setContasSaida] = useState<Conta[]>([]);
  const [contasEntrada, setContasEntrada] = useState<Conta[]>([]);
  const [data, setData] = useState(hoje());
  const [valor, setValor] = useState("");
  const [contaSaida, setContaSaida] = useState("");
  const [contaEntrada, setContaEntrada] = useState("");
  const [forma, setForma] = useState("PIX");
  const [obs, setObs] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [movsSaida, setMovsSaida] = useState<Mov[] | null>(null);
  const [movsEntrada, setMovsEntrada] = useState<Mov[] | null>(null);
  const [movSaida, setMovSaida] = useState("");
  const [movEntrada, setMovEntrada] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [chave] = useState(novaChave);
  const [repetida, setRepetida] = useState(false);
  const [outra, setOutra] = useState(false);
  const [conciliados, setConciliados] = useState<{ empresa: string; m: MovConciliado }[]>([]);

  useEffect(() => {
    const carregar = async (cid: string, set: (c: Conta[]) => void, setSel: (v: string) => void) => {
      const { data: rows } = await supabase.from("erp_banco_contas").select("id, nome, banco, agencia, conta")
        .eq("company_id", cid).eq("ativo", true).order("principal", { ascending: false }).order("nome");
      const cs = (rows || []) as Conta[];
      set(cs);
      if (cs.length === 1) setSel(cs[0].id);
    };
    void carregar(pagaId, setContasSaida, setContaSaida);
    void carregar(recebeId, setContasEntrada, setContaEntrada);
  }, [pagaId, recebeId]);

  const valorNum = Number((valor || "").replace(/\./g, "").replace(",", "."));
  const pode = valorNum > 0 && !!data && !!contaSaida && !!contaEntrada && !busy;

  const buscarExtrato = useCallback(async (): Promise<Busca> => {
    const [a, b] = await Promise.all([
      supabase.rpc("fn_mutuo_movimentos_extrato", { p_company_id: pagaId, p_conta_id: contaSaida, p_natureza: "debito", p_valor: valorNum, p_data: data }),
      supabase.rpc("fn_mutuo_movimentos_extrato", { p_company_id: recebeId, p_conta_id: contaEntrada, p_natureza: "credito", p_valor: valorNum, p_data: data }),
    ]);
    return {
      saida: (a.data?.itens || []) as Mov[],
      entrada: (b.data?.itens || []) as Mov[],
      conciliados: [
        ...((a.data?.ja_conciliados || []) as MovConciliado[]).map((m) => ({ empresa: pagaNome, m })),
        ...((b.data?.ja_conciliados || []) as MovConciliado[]).map((m) => ({ empresa: recebeNome, m })),
      ],
    };
  }, [pagaId, recebeId, contaSaida, contaEntrada, valorNum, data, pagaNome, recebeNome]);
  const aplicarBusca = (r: Busca) => {
    setMovsSaida(r.saida); setMovsEntrada(r.entrada); setConciliados(r.conciliados);
    setMovSaida(r.saida.length === 1 ? r.saida[0].id : "");
    setMovEntrada(r.entrada.length === 1 ? r.entrada[0].id : "");
  };
  const procurarExtrato = async () => { setErro(null); aplicarBusca(await buscarExtrato()); };
  // busca SOZINHA quando valor, data e as duas contas estão preenchidos (revisor #8297) — espera parar de digitar
  const prontoParaBuscar = valorNum > 0 && !!data && !!contaSaida && !!contaEntrada;
  useEffect(() => {
    if (!prontoParaBuscar) return;
    let vivo = true;
    const t = setTimeout(() => { void buscarExtrato().then((r) => { if (vivo) aplicarBusca(r); }); }, 600);
    return () => { vivo = false; clearTimeout(t); };
  }, [prontoParaBuscar, buscarExtrato]);

  const confirmar = async () => {
    setBusy(true); setErro(null);
    let comprovante_path: string | null = null;
    if (arquivo) {
      const path = `${pagaId}/mutuo/${mutuo.id}/${Date.now()}-${arquivo.name.replace(/[^\w.\-]+/g, "_")}`;
      const up = await supabase.storage.from("pagar-comprovantes").upload(path, arquivo, { upsert: false });
      if (up.error) { setBusy(false); setErro("Não foi possível anexar o comprovante (" + up.error.message + "). Tente de novo ou registre sem o comprovante."); return; }
      comprovante_path = path;
    }
    const { data: r, error } = await supabase.rpc("fn_mutuo_transferir", {
      p_input: {
        tipo, mutuo_id: mutuo.id, data, valor: valorNum, conta_saida_id: contaSaida, conta_entrada_id: contaEntrada, forma,
        comprovante_path, comprovante_nome: arquivo?.name ?? null, observacao: obs || null,
        movimento_saida_id: movSaida || null, movimento_entrada_id: movEntrada || null,
        chave_idempotencia: chave, outra_transferencia: outra,
      },
    });
    setBusy(false);
    if (error || !r?.ok) {
      if (r?.erro === "transferencia_repetida") setRepetida(true);
      setErro(r?.mensagem || "Não foi possível registrar agora. Nada foi alterado. Tente de novo.");
      return;
    }
    if (r.ja_registrado) { onFeito({ tipo: "ok", texto: r.mensagem }); onFechar(); return; }
    const ligado = r.ligado_ao_extrato?.saida || r.ligado_ao_extrato?.entrada;
    onFeito({
      tipo: "ok",
      texto: `${tipo === "liberacao" ? "Transferência" : "Devolução"} nº ${r.numero} CRIADA: saída em ${pagaNome} e entrada em ${recebeNome} (${brl(valorNum)}). `
        + `Saldo a devolver agora: ${brl(r.saldo_a_devolver)}. `
        + (ligado ? "Já ligada ao extrato. " : "Fica aguardando o extrato: quando ele chegar, a conciliação liga sozinha, sem lançar de novo. ")
        + "Comunicado legal gerado." + (r.aviso ? " " + r.aviso : ""),
    });
    onFechar();
  };

  const campo = "w-full rounded-lg border px-3 py-2 text-sm";
  const estilo = { borderColor: cor.borda, background: cor.superficie, color: cor.texto };
  const rotulo = "mb-1 flex items-center gap-1 text-xs font-medium";
  const nomeConta = (c: Conta) => [c.nome, c.banco, c.agencia && c.conta ? `ag ${c.agencia} cc ${c.conta}` : null].filter(Boolean).join(" · ");

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4" style={{ background: "var(--ps-overlay, rgba(0,0,0,0.45))" }} role="dialog" aria-modal="true">
      <div className="flex max-h-[94vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl" style={{ background: cor.superficie }}>
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3" style={{ borderColor: cor.borda }}>
          <div>
            <h2 className="flex items-center gap-1 text-base font-semibold" style={{ color: cor.estrutura }}>
              {tipo === "liberacao" ? "Registrar transferência" : "Registrar devolução"}
              <AjudaCampo chave={tipo === "liberacao" ? "mutuo.transferencia.registrar" : "mutuo.transferencia.devolucao"} rota={ROTA} />
            </h2>
            <p className="text-xs" style={{ color: cor.suave }}>
              De <strong>{pagaNome}</strong> para <strong>{recebeNome}</strong> · saldo a devolver hoje {brl(mutuo.saldo_aberto)}
            </p>
          </div>
          <button onClick={onFechar} aria-label="Fechar" className="rounded-lg p-1" style={{ color: cor.suave }}><X className="h-5 w-5" /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {tipo === "liberacao" && <AvisoIofMutuo onde="transferencia" />}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={rotulo} style={{ color: cor.suave }}>Data <AjudaCampo chave="mutuo.transferencia.data" rota={ROTA} /></span>
              <input type="date" value={data} max={hoje()} onChange={(e) => { setData(e.target.value); setMovsSaida(null); setMovsEntrada(null); setMovSaida(""); setMovEntrada(""); setConciliados([]); setRepetida(false); setOutra(false); }} className={campo} style={estilo} data-testid="mutuo-transf-data" />
            </label>
            <label className="block">
              <span className={rotulo} style={{ color: cor.suave }}>Valor <AjudaCampo chave="mutuo.transferencia.valor" rota={ROTA} /></span>
              <input value={valor} onChange={(e) => { setValor(e.target.value); setMovsSaida(null); setMovsEntrada(null); setMovSaida(""); setMovEntrada(""); setConciliados([]); setRepetida(false); setOutra(false); }} inputMode="decimal" placeholder="0,00" className={campo} style={estilo} data-testid="mutuo-transf-valor" />
            </label>
          </div>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Conta de saída ({pagaNome}) <AjudaCampo chave="mutuo.transferencia.conta_saida" rota={ROTA} /></span>
            <select value={contaSaida} onChange={(e) => setContaSaida(e.target.value)} className={campo} style={estilo} data-testid="mutuo-transf-conta-saida">
              <option value="">{contasSaida.length ? "Selecione a conta…" : "Nenhuma conta ativa nesta empresa"}</option>
              {contasSaida.map((c) => <option key={c.id} value={c.id}>{nomeConta(c)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Conta de entrada ({recebeNome}) <AjudaCampo chave="mutuo.transferencia.conta_entrada" rota={ROTA} /></span>
            <select value={contaEntrada} onChange={(e) => setContaEntrada(e.target.value)} className={campo} style={estilo} data-testid="mutuo-transf-conta-entrada">
              <option value="">{contasEntrada.length ? "Selecione a conta…" : "Nenhuma conta ativa nesta empresa"}</option>
              {contasEntrada.map((c) => <option key={c.id} value={c.id}>{nomeConta(c)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Forma <AjudaCampo chave="mutuo.transferencia.forma" rota={ROTA} /></span>
            <select value={forma} onChange={(e) => setForma(e.target.value)} className={campo} style={estilo}>
              <option value="PIX">PIX</option><option value="TED">TED</option><option value="TRANSFERENCIA">Transferência entre bancos</option>
            </select>
          </label>

          <div className="rounded-lg border p-3" style={{ borderColor: cor.borda, background: cor.fundo }} data-ajuda="mutuo.transferencia.extrato">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-xs font-medium" style={{ color: cor.texto }}>
                O PIX já veio no extrato? <AjudaCampo chave="mutuo.transferencia.extrato" rota={ROTA} />
              </span>
              <button disabled={!(valorNum > 0 && contaSaida && contaEntrada)} onClick={() => void procurarExtrato()} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs disabled:opacity-50" style={{ borderColor: cor.borda, color: cor.texto }} data-testid="mutuo-transf-procurar-extrato">
                <Search className="h-3.5 w-3.5" /> Procurar no extrato
              </button>
            </div>
            {movsSaida !== null && (
              <div className="mt-2 space-y-2 text-xs" style={{ color: cor.texto }}>
                {([["Saída em " + pagaNome, movsSaida, movSaida, setMovSaida], ["Entrada em " + recebeNome, movsEntrada || [], movEntrada, setMovEntrada]] as const).map(([titulo, lista, sel, setSel]) => (
                  <fieldset key={titulo}>
                    <legend className="font-medium">{titulo}</legend>
                    {lista.length === 0 ? (
                      <p style={{ color: cor.suave }}>Nada pendente com este valor e data. Ao registrar, fica aguardando o extrato (a conciliação liga depois).</p>
                    ) : (
                      <>
                        <label className="flex items-center gap-2" data-ajuda="mutuo.transferencia.extrato">
                          <input type="radio" checked={sel === ""} onChange={() => setSel("")} /> Não usar
                        </label>
                        {lista.map((m) => (
                          <label key={m.id} className="flex items-center gap-2" data-ajuda="mutuo.transferencia.extrato">
                            <input type="radio" checked={sel === m.id} onChange={() => setSel(m.id)} /> {dataBR(m.data)} · {brl(m.valor)} · {m.descricao || "—"}
                          </label>
                        ))}
                      </>
                    )}
                  </fieldset>
                ))}
              </div>
            )}
            {conciliados.length > 0 && (
              <div className="mt-2 rounded-lg px-2 py-1.5 text-xs" style={{ background: cor.superficie, color: cor.texto, border: "1px solid var(--ps-destaque)" }} data-testid="mutuo-transf-ja-conciliado">
                <strong>Atenção:</strong> no extrato já existe movimento de mesmo valor e data <strong>já conciliado</strong>:
                <ul className="mt-1 list-disc pl-4">
                  {conciliados.map(({ empresa, m }) => (
                    <li key={m.id}>{empresa}: {dataBR(m.data)} · {brl(m.valor)} → {m.eh_mutuo ? "empréstimo do grupo" : "outro lançamento"}{m.lancamento ? ` (${m.lancamento})` : ""}</li>
                  ))}
                </ul>
                Confira se esta transferência já não está lançada antes de confirmar.
              </div>
            )}
          </div>

          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Comprovante (opcional) <AjudaCampo chave="mutuo.transferencia.comprovante" rota={ROTA} /></span>
            <input type="file" accept="application/pdf,image/*" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-xs" style={{ color: cor.texto }} />
          </label>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Observação (opcional) <AjudaCampo chave="mutuo.transferencia.observacao" rota={ROTA} /></span>
            <input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: capital de giro" className={campo} style={estilo} />
          </label>
          {erro && <p className="text-sm" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}
          {repetida && (
            <label className="flex items-start gap-2 text-sm" style={{ color: cor.texto }}>
              <input type="checkbox" checked={outra} onChange={(e) => setOutra(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="mutuo-transf-outra" />
              <span className="flex items-center gap-1">É outra transferência (de verdade, com o mesmo valor e no mesmo dia) <AjudaCampo chave="mutuo.transferencia.outra" rota={ROTA} /></span>
            </label>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t px-4 py-3 sm:flex-row sm:justify-end" style={{ borderColor: cor.borda }}>
          <button onClick={onFechar} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: cor.borda, color: cor.texto }}>Cancelar</button>
          <button disabled={!pode} onClick={() => void confirmar()} className="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50" style={{ background: cor.estrutura, color: cor.superficie }} data-testid="mutuo-transf-confirmar">
            {busy ? "Registrando…" : `Confirmar ${valorNum > 0 ? brl(valorNum) : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
