"use client";
// src/app/dashboard/financeiro/mutuo/page.tsx
//
// Empréstimos entre empresas do grupo (mútuo) — CEO + Jordana 08/12/2026.
// Dinheiro que passa de uma empresa do grupo para outra NÃO é transferência (mesmo CNPJ)
// nem receita/despesa: é empréstimo entre empresas (mútuo). A tela registra os dois lados
// de uma vez (quem emprestou fica "a receber"; quem recebeu, "a pagar"), mostra o saldo do
// grupo, registra a devolução e converte históricos lançados como receita/despesa.
//
// Regras de tela: "?" (RD-95) em todo campo; nada de jargão na tela (sem "mutuante"/
// "mutuária" — usamos "quem emprestou"/"quem recebeu"); funciona no celular (390px);
// card de ciência legal obrigatório antes de registrar; rodapé fixo nos relatórios.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CardCienciaMutuo, type CienciaMutuo } from "@/components/financeiro/CardCienciaMutuo";
import { RodapeMutuo } from "@/components/financeiro/RodapeMutuo";
import { HistoricoMutuoGrupo, type GrupoMutuo } from "@/components/financeiro/HistoricoMutuoGrupo";
import { MutuoDespesaPorConta } from "@/components/financeiro/MutuoDespesaPorConta";
import { MutuoTransferencia } from "@/components/financeiro/MutuoTransferencia";
import { MutuoComunicado } from "@/components/financeiro/MutuoComunicado";
import {
  ArrowLeftRight, Banknote, HandCoins, Plus, RefreshCw, ShieldAlert, CheckCircle2, Clock, FileWarning, History, Undo2,
  Send, FileText, CornerDownLeft, Receipt,
} from "lucide-react";

const ROTA = "/dashboard/financeiro/mutuo";
const brl = (n: number) => (n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type Empresa = { id: string; group_id: string | null; nome_fantasia: string | null; razao_social: string | null };
const nomeEmpresa = (e?: Empresa | null) => e?.nome_fantasia || e?.razao_social || "empresa";

type ItemSaldo = {
  id: string; group_id: string; empresa_mutuante_id: string; empresa_mutuaria_id: string;
  valor: number | null; status: string; data_contrato: string; sem_juros: boolean; juros_percent_mes: number;
  iof_a_confirmar: boolean; tem_contrato: boolean; saldo_aberto: number;
  nome_mutuante: string; nome_mutuaria: string;
  // Mútuo V2: histórico reclassificado (origem) e desfeito
  origem?: "registrado" | "convertido" | "reclassificado" | "contrato" | "despesa_por_conta"; desfeito_em?: string | null; liberacoes?: number;
  // Mútuo V2.2: contrato do par sem valor + transferências com conta + comunicado legal
  limite?: number | null; prazo_devolucao?: string | null; signatario_mutuante?: string | null; signatario_mutuaria?: string | null;
  contrato_anexo_path?: string | null; contrato_anexo_nome?: string | null;
  transferencias_com_conta?: number; transferido?: number; devolvido?: number; comunicados_nao_enviados?: number;
};

function erroAmigavel(cod?: string, mensagem?: string): string {
  // Quando a RPC devolve uma mensagem pronta (ex.: acesso aos dois lados), mostramos ela.
  if (mensagem && mensagem.trim()) return mensagem;
  switch (cod) {
    case "sem_usuario": return "Sessão expirada. Entre novamente.";
    case "empresas_obrigatorias": return "Escolha as duas empresas.";
    case "empresas_iguais": return "As duas empresas precisam ser diferentes.";
    case "valor_invalido": return "Informe um valor maior que zero.";
    case "empresa_sem_grupo": return "Uma das empresas não está em nenhum grupo.";
    case "empresas_de_grupos_diferentes": return "As empresas precisam ser do mesmo grupo.";
    case "sem_acesso": return "Você não tem acesso a nenhuma das duas empresas.";
    case "sem_acesso_dois_lados": return "Para registrar o empréstimo, você precisa ter acesso às duas empresas (quem empresta e quem recebe). Peça a quem administra a outra empresa para registrar, ou para liberar seu acesso.";
    case "ciencia_obrigatoria": return "É preciso marcar a ciência do aviso legal.";
    case "ciencia_invalida": return "O aviso legal mudou. Recarregue a página e tente de novo.";
    case "titulo_incompativel_com_papel": return "Este título está no lado trocado. Registre um novo empréstimo em vez de converter.";
    case "titulo_nao_encontrado": return "Lançamento não encontrado.";
    default: return cod ? "Não foi possível concluir: " + cod : "Não foi possível concluir.";
  }
}

export default function Page() {
  return (
    <Suspense fallback={<div className="p-6 text-stone-500">Carregando…</div>}>
      <MutuoScreen />
    </Suspense>
  );
}

function MutuoScreen() {
  const { companies, groups } = useCompanyIds();
  const params = useSearchParams();
  const [aba, setAba] = useState<"emprestimos" | "converter">("emprestimos");
  const [itens, setItens] = useState<ItemSaldo[]>([]);
  const [totalAberto, setTotalAberto] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const empresasComGrupo = useMemo<Empresa[]>(
    () => (companies as Empresa[]).filter((c) => c.group_id),
    [companies]
  );

  // Grupos com 2+ empresas que o usuário enxerga (empréstimo entre empresas só existe dentro do grupo)
  const grupos = useMemo<GrupoMutuo[]>(() => {
    const cont = new Map<string, Empresa[]>();
    for (const c of empresasComGrupo) cont.set(c.group_id as string, [...(cont.get(c.group_id as string) || []), c]);
    return [...cont.entries()]
      .filter(([, cs]) => cs.length >= 2)
      .map(([id, cs]) => ({
        id,
        nome: ((groups as { id: string; nome?: string }[]) || []).find((g) => g.id === id)?.nome || cs.map((c) => nomeEmpresa(c)).join(" + "),
      }));
  }, [empresasComGrupo, groups]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const { data, error } = await supabase.rpc("fn_mutuo_saldo", { p_group_id: null });
    if (!error && data?.ok) {
      setItens((data.itens || []) as ItemSaldo[]);
      setTotalAberto(Number(data.saldo_aberto_total || 0));
    }
    setCarregando(false);
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  // Vindo da conciliação ("Registrar como empréstimo entre empresas"): abre o formulário já aberto.
  const [novoAberto, setNovoAberto] = useState(false);
  useEffect(() => {
    if (params.get("novo") === "1") setNovoAberto(true);
  }, [params]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <header className="mb-5">
        <div className="flex items-center gap-2 text-amber-800">
          <ArrowLeftRight className="h-5 w-5" />
          <h1 className="text-xl font-semibold text-stone-900">Empréstimos entre empresas do grupo</h1>
        </div>
        <p className="mt-1 text-sm text-stone-600">
          Quando o dinheiro passa de uma empresa do grupo para outra, não é transferência (isso é só dentro do mesmo
          CNPJ) nem receita/despesa: é um empréstimo entre empresas. Registre aqui para ficar certo nos dois lados.
        </p>
      </header>

      {/* Quadro de saldo */}
      <section className="mb-5 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-medium text-stone-700">
            <Banknote className="h-4 w-4 text-amber-700" />
            Saldo de empréstimos entre empresas do grupo
            <AjudaCampo chave="mutuo.saldo" rota={ROTA} />
          </div>
          <button onClick={() => void carregar()} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-stone-500 hover:bg-stone-100">
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>
        <p className="mt-2 text-2xl font-semibold text-stone-900">{brl(totalAberto)}</p>
        <p className="text-xs text-stone-500">Total em aberto dos empréstimos ativos que você enxerga.</p>
      </section>

      {/* Abas */}
      <div className="mb-4 flex gap-1 border-b border-stone-200">
        {([["emprestimos", "Empréstimos"], ["converter", "Converter históricos"]] as const).map(([k, t]) => (
          <button
            key={k}
            onClick={() => setAba(k)}
            className={
              "px-3 py-2 text-sm font-medium " +
              (aba === k ? "border-b-2 border-amber-700 text-stone-900" : "text-stone-500 hover:text-stone-800")
            }
          >
            {t}
          </button>
        ))}
      </div>

      {msg && (
        <div className={"mb-4 rounded-lg px-3 py-2 text-sm " + (msg.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700")}>
          {msg.texto}
        </div>
      )}

      {aba === "emprestimos" && (
        <AbaEmprestimos
          empresas={empresasComGrupo}
          grupos={grupos}
          itens={itens}
          carregando={carregando}
          novoAberto={novoAberto}
          setNovoAberto={setNovoAberto}
          onFeito={(m) => { setMsg(m); void carregar(); }}
        />
      )}

      {aba === "converter" && (
        <AbaConverter empresas={empresasComGrupo} onFeito={(m) => { setMsg(m); void carregar(); }} />
      )}

      <RodapeMutuo />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Aba 1 — lista + novo empréstimo + devolução + IOF
// ─────────────────────────────────────────────────────────────────────────────
function AbaEmprestimos({
  empresas, grupos, itens, carregando, novoAberto, setNovoAberto, onFeito,
}: {
  empresas: Empresa[]; grupos: GrupoMutuo[]; itens: ItemSaldo[]; carregando: boolean;
  novoAberto: boolean; setNovoAberto: (v: boolean) => void;
  onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void;
}) {
  const [historicoAberto, setHistoricoAberto] = useState(false);
  const [despesaAberta, setDespesaAberta] = useState(false);   // Mútuo V2.1: despesa paga por outra empresa
  // contrato recém-criado: já abre "Registrar transferência" nele (o valor vem de cada transferência)
  const [abrirTransfId, setAbrirTransfId] = useState<string | null>(null);
  return (
    <div>
      <div className="mb-4">
        {despesaAberta ? (
          <MutuoDespesaPorConta grupos={grupos} empresas={empresas} onFechar={() => setDespesaAberta(false)} onFeito={onFeito} />
        ) : historicoAberto ? (
          <HistoricoMutuoGrupo
            grupos={grupos}
            onFechar={() => setHistoricoAberto(false)}
            onFeito={onFeito}
            onNovo={() => { setHistoricoAberto(false); setNovoAberto(true); }}
          />
        ) : !novoAberto ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="inline-flex items-center gap-1">
              <button
                onClick={() => setNovoAberto(true)}
                data-testid="mutuo-novo"
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                style={{ background: "var(--ps-estrutura)", color: "var(--ps-superficie)" }}
              >
                <Plus className="h-4 w-4" /> Criar contrato do par
              </button>
              <AjudaCampo chave="mutuo.contrato.criar" rota={ROTA} />
            </span>
            <span className="inline-flex items-center gap-1">
              <button
                onClick={() => setHistoricoAberto(true)}
                data-testid="mutuo-trazer-historico"
                className="inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold"
                style={{ borderColor: "var(--ps-destaque)", color: "var(--ps-estrutura)", background: "var(--ps-superficie)" }}
              >
                <History className="h-4 w-4" /> Trazer histórico entre as empresas
              </button>
              <AjudaCampo chave="mutuo.historico" rota={ROTA} />
            </span>
            <span className="inline-flex items-center gap-1">
              <button
                onClick={() => setDespesaAberta(true)}
                data-testid="mutuo-despesa-por-conta-abrir"
                className="inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold"
                style={{ borderColor: "var(--ps-borda)", color: "var(--ps-estrutura)", background: "var(--ps-superficie)" }}
              >
                <Receipt className="h-4 w-4" /> Despesa paga por outra empresa
              </button>
              <AjudaCampo chave="mutuo.despesa_por_conta" rota={ROTA} />
            </span>
          </div>
        ) : (
          <FormContrato
            empresas={empresas}
            onCancelar={() => setNovoAberto(false)}
            onFeito={(m, mutuoId) => { setNovoAberto(false); onFeito(m); if (mutuoId) setAbrirTransfId(mutuoId); }}
          />
        )}
      </div>

      {carregando ? (
        <p className="text-sm text-stone-500">Carregando…</p>
      ) : itens.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 p-8 text-center">
          <HandCoins className="mx-auto h-8 w-8 text-stone-400" />
          <p className="mt-2 text-sm text-stone-600">Nenhum empréstimo entre empresas registrado ainda.</p>
          <p className="text-xs text-stone-400">Crie o contrato do par (sem valor) e registre cada transferência com as contas, ou traga o histórico de PIX/transferências que já aconteceram entre as empresas.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {itens.map((m) => (
            <LinhaMutuo key={m.id} m={m} onFeito={onFeito}
              abrirTransferencia={abrirTransfId === m.id} onTransferenciaAberta={() => setAbrirTransfId(null)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function StatusBadge({ status, desfeito }: { status: string; desfeito?: boolean }) {
  if (desfeito)
    return <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: "var(--ps-fundo)", color: "var(--ps-texto-suave)" }}><Undo2 className="h-3 w-3" /> desfeito (lançamentos voltaram ao original)</span>;
  if (status === "aguardando_confirmacao")
    return <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"><Clock className="h-3 w-3" /> aguardando confirmação da outra empresa</span>;
  if (status === "quitado")
    return <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600"><CheckCircle2 className="h-3 w-3" /> quitado</span>;
  if (status === "cancelado")
    return <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-500">cancelado</span>;
  return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800"><CheckCircle2 className="h-3 w-3" /> ativo</span>;
}

function LinhaMutuo({
  m, onFeito, abrirTransferencia, onTransferenciaAberta,
}: {
  m: ItemSaldo; onFeito: (x: { tipo: "ok" | "erro"; texto: string }) => void;
  abrirTransferencia?: boolean; onTransferenciaAberta?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [transfEscolhida, setTransf] = useState<"liberacao" | "devolucao" | null>(null);
  const [comunicadoAberto, setComunicadoAberto] = useState(false);
  // contrato recém-criado: a transferência já abre nele (sem efeito: o modo é derivado do prop)
  const transf = transfEscolhida ?? (abrirTransferencia && m.status === "ativo" && !m.desfeito_em ? "liberacao" : null);
  const fecharTransf = () => { setTransf(null); onTransferenciaAberta?.(); };
  // devolução total "sem conta" do V1 só para o empréstimo antigo que nunca teve transferência com conta
  const devolucaoV1 = m.origem !== "contrato" && !(m.transferencias_com_conta ?? 0) && m.valor != null;
  const [confirmarDev, setConfirmarDev] = useState(false);
  const [iofAberto, setIofAberto] = useState(false);
  const [iofValor, setIofValor] = useState("");
  const [desfazerAberto, setDesfazerAberto] = useState(false);
  const [motivoDesfazer, setMotivoDesfazer] = useState("");

  const desfazer = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_mutuo_reclassificacao_desfazer", { p_mutuo_id: m.id, p_motivo: motivoDesfazer || null });
    setBusy(false); setDesfazerAberto(false); setMotivoDesfazer("");
    if (error || !data?.ok) onFeito({ tipo: "erro", texto: erroAmigavel(data?.erro, data?.mensagem) });
    else onFeito({ tipo: "ok", texto: data.ja_desfeito ? "Este empréstimo já estava desfeito." : `Desfeito: ${data.liberacoes_devolvidas} liberação(ões) voltaram à categoria original e a pendência de devolução foi EXCLUÍDA. O empréstimo fica no histórico como desfeito.` });
  };

  const devolver = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_mutuo_devolver", { p_mutuo_id: m.id, p_data: new Date().toISOString().slice(0, 10), p_ciencia: { user_agent: navigator.userAgent } });
    setBusy(false); setConfirmarDev(false);
    if (error || !data?.ok) onFeito({ tipo: "erro", texto: erroAmigavel(data?.erro, data?.mensagem) });
    else onFeito({ tipo: "ok", texto: data.quitado ? "Empréstimo quitado nos dois lados." : "Devolução registrada." });
  };

  const confirmarIof = async () => {
    const v = Number(iofValor.replace(",", "."));
    if (!v || v <= 0) { onFeito({ tipo: "erro", texto: "Informe o valor do IOF confirmado pelo contador." }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_mutuo_iof_confirmar", { p_mutuo_id: m.id, p_valor_iof: v, p_vencimento: null, p_observacao: null });
    setBusy(false); setIofAberto(false); setIofValor("");
    if (error || !data?.ok) onFeito({ tipo: "erro", texto: erroAmigavel(data?.erro, data?.mensagem) });
    else onFeito({ tipo: "ok", texto: "IOF confirmado: virou um título a pagar em quem emprestou." });
  };

  return (
    <li className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={m.status} desfeito={!!m.desfeito_em} />
            {m.origem === "reclassificado" && (
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs" style={{ background: "var(--ps-fundo)", color: "var(--ps-estrutura)" }}>
                <History className="h-3 w-3" /> veio do histórico · {m.liberacoes ?? 0} liberação(ões)
              </span>
            )}
            {m.sem_juros ? (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">sem juros</span>
            ) : (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">juros {m.juros_percent_mes}% a.m.</span>
            )}
          </div>
          <p className="mt-2 text-sm text-stone-800">
            <span className="text-stone-500">Quem emprestou:</span> <strong>{m.nome_mutuante}</strong>
            <span className="mx-1 text-stone-400">→</span>
            <span className="text-stone-500">Quem recebeu:</span> <strong>{m.nome_mutuaria}</strong>
          </p>
          <p className="text-xs text-stone-500">
            Contrato em {new Date(m.data_contrato + "T00:00:00").toLocaleDateString("pt-BR")}
            {m.valor != null ? <> · valor {brl(m.valor)}</> : <> · sem valor fixo{m.limite ? <> (limite {brl(m.limite)})</> : null}</>}
            {(m.transferencias_com_conta ?? 0) > 0 && <> · transferido {brl(m.transferido ?? 0)} · devolvido {brl(m.devolvido ?? 0)}</>}
            {" · "}a devolver <strong>{brl(m.saldo_aberto)}</strong>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {!m.tem_contrato && (
              <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs" style={{ background: "var(--ps-fundo)", color: "var(--ps-texto-suave)" }}><FileWarning className="h-3 w-3" /> Contrato não anexado (opcional)</span>
            )}
            {(m.comunicados_nao_enviados ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs" style={{ background: "var(--ps-fundo)", color: "var(--ps-texto-suave)" }} data-testid="mutuo-aviso-comunicado">
                <Send className="h-3 w-3" /> {m.comunicados_nao_enviados} comunicado(s) ainda não marcado(s) como enviado(s) ao contador
              </span>
            )}
            {m.iof_a_confirmar && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800"><ShieldAlert className="h-3 w-3" /> IOF a confirmar com o contador</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-stretch gap-1.5">
          {m.status === "ativo" && !m.desfeito_em && (
            <>
              <span className="inline-flex items-center gap-1">
                <button onClick={() => setTransf("liberacao")} data-testid="mutuo-registrar-transferencia"
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  style={{ background: "var(--ps-estrutura)", color: "var(--ps-superficie)" }}>
                  <ArrowLeftRight className="h-3.5 w-3.5" /> Registrar transferência
                </button>
                <AjudaCampo chave="mutuo.transferencia.registrar" rota={ROTA} testid={`mutuo.transferencia.registrar.${m.id}`} />
              </span>
              {m.saldo_aberto > 0 && (
                <span className="inline-flex items-center gap-1">
                  <button onClick={() => setTransf("devolucao")} data-testid="mutuo-registrar-devolucao-conta"
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium"
                    style={{ borderColor: "var(--ps-borda)", color: "var(--ps-texto)" }}>
                    <CornerDownLeft className="h-3.5 w-3.5" /> Registrar devolução
                  </button>
                  <AjudaCampo chave="mutuo.transferencia.devolucao" rota={ROTA} testid={`mutuo.transferencia.devolucao.${m.id}`} />
                </span>
              )}
            </>
          )}
          <span className="inline-flex items-center gap-1">
            <button onClick={() => setComunicadoAberto(true)} data-testid="mutuo-comunicado"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium"
              style={{ borderColor: "var(--ps-borda)", color: "var(--ps-texto)" }}>
              <FileText className="h-3.5 w-3.5" /> Comunicado e histórico
            </button>
            <AjudaCampo chave="mutuo.comunicado" rota={ROTA} testid={`mutuo.comunicado.${m.id}`} />
          </span>
        </div>

        {m.status === "ativo" && (
          <div className="flex shrink-0 flex-col items-stretch gap-1.5">
            {!devolucaoV1 ? null : !confirmarDev ? (
              <button onClick={() => setConfirmarDev(true)} className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                Quitar tudo (sem conta bancária)
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button disabled={busy} onClick={() => void devolver()} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                  Confirmar devolução total
                </button>
                <button onClick={() => setConfirmarDev(false)} className="rounded-lg px-2 py-1.5 text-xs text-stone-500 hover:bg-stone-100">Cancelar</button>
              </div>
            )}
            {m.origem === "reclassificado" && (!desfazerAberto ? (
              <span className="inline-flex items-center gap-1">
                <button onClick={() => setDesfazerAberto(true)} data-testid="mutuo-desfazer" className="flex-1 rounded-lg border px-3 py-1.5 text-xs font-medium" style={{ borderColor: "var(--ps-borda)", color: "var(--ps-texto)" }}>
                  Desfazer
                </button>
                <AjudaCampo chave="mutuo.historico.desfazer" rota={ROTA} />
              </span>
            ) : (
              <div className="flex flex-col gap-1" data-ajuda="mutuo.historico.desfazer">
                <label className="flex items-center gap-1 text-xs" style={{ color: "var(--ps-texto-suave)" }}>
                  Motivo (opcional) <AjudaCampo chave="mutuo.historico.desfazer" rota={ROTA} />
                  <input value={motivoDesfazer} onChange={(e) => setMotivoDesfazer(e.target.value)} placeholder="Ex.: par marcado por engano" className="w-40 rounded-lg border px-2 py-1 text-xs" style={{ borderColor: "var(--ps-borda)" }} />
                </label>
                <div className="flex items-center gap-1">
                  <button disabled={busy} onClick={() => void desfazer()} data-testid="mutuo-desfazer-confirmar" className="rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50" style={{ background: "var(--ps-estrutura)", color: "var(--ps-superficie)" }}>
                    Confirmar desfazer
                  </button>
                  <button onClick={() => { setDesfazerAberto(false); setMotivoDesfazer(""); }} className="rounded-lg px-2 py-1.5 text-xs" style={{ color: "var(--ps-texto-suave)" }}>Cancelar</button>
                </div>
              </div>
            ))}
            {m.iof_a_confirmar && (!iofAberto ? (
              <button onClick={() => setIofAberto(true)} className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50">
                Confirmar IOF
              </button>
            ) : (
              <div className="flex items-center gap-1" data-ajuda="mutuo.iof">
                <input value={iofValor} onChange={(e) => setIofValor(e.target.value)} inputMode="decimal" placeholder="Valor do IOF" className="w-28 rounded-lg border border-stone-300 px-2 py-1.5 text-xs" />
                <button disabled={busy} onClick={() => void confirmarIof()} className="rounded-lg bg-amber-700 px-2 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50">OK</button>
                <button onClick={() => { setIofAberto(false); setIofValor(""); }} className="rounded-lg px-2 py-1.5 text-xs text-stone-500 hover:bg-stone-100">×</button>
              </div>
            ))}
          </div>
        )}
      </div>
      {transf && (
        <MutuoTransferencia mutuo={m} tipo={transf} onFechar={fecharTransf} onFeito={onFeito} />
      )}
      {comunicadoAberto && (
        <MutuoComunicado mutuo={m} onFechar={() => setComunicadoAberto(false)} onFeito={onFeito} />
      )}
    </li>
  );
}

// Mútuo V2.2 (CEO 09/12): "Novo empréstimo" virou "Criar contrato do par" — SEM valor. O valor vem de cada
// transferência registrada com as contas. Limite, prazo, quem assina e o contrato anexado são opcionais e nada trava.
// Se o par já tem empréstimo ativo, a função devolve o existente (não cria outro).
function FormContrato({
  empresas, onCancelar, onFeito,
}: {
  empresas: Empresa[]; onCancelar: () => void;
  onFeito: (m: { tipo: "ok" | "erro"; texto: string }, mutuoId?: string) => void;
}) {
  const hoje = new Date().toISOString().slice(0, 10);
  const [emprestou, setEmprestou] = useState("");
  const [recebeu, setRecebeu] = useState("");
  const [dataContrato, setDataContrato] = useState(hoje);
  const [limite, setLimite] = useState("");
  const [prazo, setPrazo] = useState("");
  const [semJuros, setSemJuros] = useState(true);
  const [juros, setJuros] = useState("");
  const [finalidade, setFinalidade] = useState("");
  const [sigA, setSigA] = useState("");
  const [sigB, setSigB] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [cienciaAberta, setCienciaAberta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const num = (v: string) => Number((v || "").replace(/\./g, "").replace(",", "."));
  // só empresas do MESMO grupo aparecem para quem recebe
  const grupoEmprestou = empresas.find((e) => e.id === emprestou)?.group_id;
  const opcoesRecebeu = empresas.filter((e) => e.id !== emprestou && (!grupoEmprestou || e.group_id === grupoEmprestou));
  const mesmo = sigA.trim() !== "" && sigA.trim().toLowerCase() === sigB.trim().toLowerCase();
  const podeAbrir = !!emprestou && !!recebeu && emprestou !== recebeu && (semJuros || num(juros) > 0) && (!limite || num(limite) > 0);

  const criar = async (ciencia: CienciaMutuo) => {
    setBusy(true); setErro(null);
    let anexo: { path: string; nome: string } | null = null;
    if (arquivo) {
      const path = `${emprestou}/mutuo/contrato/${Date.now()}-${arquivo.name.replace(/[^\w.\-]+/g, "_")}`;
      const up = await supabase.storage.from("contratos-assinados").upload(path, arquivo, { upsert: false });
      if (up.error) { setBusy(false); setCienciaAberta(false); setErro("Não foi possível anexar o contrato (" + up.error.message + "). Tente de novo ou crie sem o anexo (ele é opcional)."); return; }
      anexo = { path, nome: arquivo.name };
    }
    const { data, error } = await supabase.rpc("fn_mutuo_contrato_criar", {
      p_input: {
        empresa_mutuante_id: emprestou, empresa_mutuaria_id: recebeu, data_contrato: dataContrato,
        limite: limite ? num(limite) : null, prazo_devolucao: prazo || null,
        sem_juros: semJuros, juros_percent_mes: semJuros ? null : num(juros),
        finalidade: finalidade || null, signatario_mutuante: sigA || null, signatario_mutuaria: sigB || null,
        contrato_anexo_path: anexo?.path ?? null, contrato_anexo_nome: anexo?.nome ?? null,
        ciencia,
      },
    });
    setBusy(false); setCienciaAberta(false);
    if (error || !data?.ok) { onFeito({ tipo: "erro", texto: erroAmigavel(data?.erro, data?.mensagem) }); return; }
    onFeito({
      tipo: "ok",
      texto: data.existente
        ? (data.mensagem || "Já existe um empréstimo ativo deste par.") + " Abrimos a transferência nele."
        : "Contrato do par CRIADO (sem valor). Comunicado legal gerado. Agora registre a transferência com as contas.",
    }, data.mutuo_id);
  };

  const campo = "w-full rounded-lg border px-3 py-2 text-sm";
  const estilo = { borderColor: "var(--ps-borda)", background: "var(--ps-superficie)", color: "var(--ps-texto)" };
  const rotulo = "mb-1 flex items-center gap-1 text-xs font-medium";
  const corRotulo = { color: "var(--ps-texto-suave)" };

  return (
    <div className="rounded-xl border p-4" style={{ borderColor: "var(--ps-borda)", background: "var(--ps-fundo)" }}>
      <h3 className="mb-1 flex items-center gap-1 text-sm font-semibold" style={{ color: "var(--ps-estrutura)" }}>
        Criar contrato do par <AjudaCampo chave="mutuo.contrato.criar" rota={ROTA} testid="mutuo.contrato.criar.form" />
      </h3>
      <p className="mb-3 text-xs" style={corRotulo}>Sem valor: o valor vem de cada transferência que você registrar depois, com as contas bancárias.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={rotulo} style={corRotulo}>Quem empresta (sai o dinheiro) <AjudaCampo chave="mutuo.empresa_emprestou" rota={ROTA} /></span>
          <select value={emprestou} onChange={(e) => { setEmprestou(e.target.value); setRecebeu(""); }} className={campo} style={estilo} data-testid="mutuo-emprestou">
            <option value="">Selecione a empresa…</option>
            {empresas.map((e) => <option key={e.id} value={e.id}>{nomeEmpresa(e)}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Quem recebe (entra o dinheiro) <AjudaCampo chave="mutuo.empresa_recebeu" rota={ROTA} /></span>
          <select value={recebeu} onChange={(e) => setRecebeu(e.target.value)} className={campo} style={estilo} data-testid="mutuo-recebeu" disabled={!emprestou}>
            <option value="">Selecione a empresa…</option>
            {opcoesRecebeu.map((e) => <option key={e.id} value={e.id}>{nomeEmpresa(e)}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Data do contrato <AjudaCampo chave="mutuo.data_contrato" rota={ROTA} /></span>
          <input type="date" value={dataContrato} onChange={(e) => setDataContrato(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Juros <AjudaCampo chave="mutuo.juros" rota={ROTA} /></span>
          <span className="flex items-center gap-2 text-sm" style={{ color: "var(--ps-texto)" }}>
            <input type="checkbox" checked={semJuros} onChange={(e) => setSemJuros(e.target.checked)} className="h-4 w-4" data-testid="mutuo-sem-juros" data-ajuda="mutuo.juros" />
            sem juros
            {!semJuros && (
              <input value={juros} onChange={(e) => setJuros(e.target.value)} inputMode="decimal" placeholder="% ao mês" className="w-28 rounded-lg border px-2 py-2 text-sm" style={estilo} data-ajuda="mutuo.juros" />
            )}
          </span>
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Limite (opcional) <AjudaCampo chave="mutuo.contrato.limite" rota={ROTA} /></span>
          <input value={limite} onChange={(e) => setLimite(e.target.value)} inputMode="decimal" placeholder="sem limite" className={campo} style={estilo} data-testid="mutuo-limite" />
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Prazo de devolução (opcional) <AjudaCampo chave="mutuo.contrato.prazo" rota={ROTA} /></span>
          <input type="date" value={prazo} onChange={(e) => setPrazo(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Quem assina por quem empresta (opcional) <AjudaCampo chave="mutuo.contrato.signatarios" rota={ROTA} /></span>
          <input value={sigA} onChange={(e) => setSigA(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={corRotulo}>Quem assina por quem recebe (opcional) <AjudaCampo chave="mutuo.contrato.signatarios" rota={ROTA} testid="mutuo.contrato.signatarios.recebe" /></span>
          <input value={sigB} onChange={(e) => setSigB(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block sm:col-span-2">
          <span className={rotulo} style={corRotulo}>Finalidade <AjudaCampo chave="mutuo.finalidade" rota={ROTA} /></span>
          <input value={finalidade} onChange={(e) => setFinalidade(e.target.value)} placeholder="Ex.: capital de giro" className={campo} style={estilo} />
        </label>
        <label className="block sm:col-span-2">
          <span className={rotulo} style={corRotulo}>Contrato anexado (opcional) <AjudaCampo chave="mutuo.contrato.anexo" rota={ROTA} /></span>
          <input type="file" accept="application/pdf,image/*" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-xs" />
        </label>
      </div>

      {mesmo && (
        <p className="mt-3 rounded-lg px-3 py-2 text-xs" style={{ background: "var(--ps-superficie)", color: "var(--ps-texto)" }}>
          A mesma pessoa assina pelas duas empresas. É permitido; o comunicado legal traz o aviso do Código Civil, art. 117 (contrato consigo mesmo).
        </p>
      )}
      {erro && <p className="mt-2 text-xs" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button onClick={onCancelar} className="rounded-lg border px-4 py-2 text-sm font-medium" style={{ borderColor: "var(--ps-borda)", color: "var(--ps-texto)" }}>Cancelar</button>
        <button
          disabled={!podeAbrir || busy}
          onClick={() => setCienciaAberta(true)}
          data-testid="mutuo-registrar"
          className="rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          style={{ background: "var(--ps-estrutura)", color: "var(--ps-superficie)" }}
        >
          Criar contrato
        </button>
      </div>

      <CardCienciaMutuo aberto={cienciaAberta} onCancelar={() => setCienciaAberta(false)} onConfirmar={(c) => void criar(c)} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Aba 2 — converter histórico lançado como receita/despesa em mútuo
// ─────────────────────────────────────────────────────────────────────────────
type TituloHist = { id: string; tabela: "erp_receber" | "erp_pagar"; descricao: string; valor: number; data_vencimento: string; company_id: string };

function AbaConverter({ empresas, onFeito }: { empresas: Empresa[]; onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void }) {
  const { companyIds } = useCompanyIds();
  const [busca, setBusca] = useState("");
  const [resultados, setResultados] = useState<TituloHist[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [sel, setSel] = useState<TituloHist | null>(null);
  const [contraparte, setContraparte] = useState("");
  const [cienciaAberta, setCienciaAberta] = useState(false);
  const [busy, setBusy] = useState(false);

  const buscar = async () => {
    if (!companyIds.length || busca.trim().length < 2) return;
    setBuscando(true);
    const termo = `%${busca.trim()}%`;
    const [{ data: rec }, { data: pag }] = await Promise.all([
      supabase.from("erp_receber").select("id, descricao, valor, data_vencimento, company_id").in("company_id", companyIds).is("mutuo_id", null).ilike("descricao", termo).limit(15),
      supabase.from("erp_pagar").select("id, descricao, valor, data_vencimento, company_id").in("company_id", companyIds).is("mutuo_id", null).ilike("descricao", termo).limit(15),
    ]);
    const r: TituloHist[] = [
      ...((rec || []) as any[]).map((x) => ({ ...x, tabela: "erp_receber" as const })),
      ...((pag || []) as any[]).map((x) => ({ ...x, tabela: "erp_pagar" as const })),
    ];
    setResultados(r);
    setBuscando(false);
  };

  const converter = async (ciencia: CienciaMutuo) => {
    if (!sel || !contraparte) return;
    setBusy(true);
    const papel = sel.tabela === "erp_receber" ? "mutuante" : "mutuaria"; // a receber = quem emprestou; a pagar = quem recebeu
    const { data, error } = await supabase.rpc("fn_mutuo_converter", {
      p_input: {
        titulo_tabela: sel.tabela,
        titulo_id: sel.id,
        papel_do_titulo: papel,
        empresa_contraparte_id: contraparte,
        ciencia,
      },
    });
    setBusy(false); setCienciaAberta(false);
    if (error || !data?.ok) { onFeito({ tipo: "erro", texto: erroAmigavel(data?.erro, data?.mensagem) }); return; }
    setSel(null); setContraparte(""); setResultados([]); setBusca("");
    onFeito({ tipo: "ok", texto: "Convertido em empréstimo entre empresas. Saiu de receita/despesa e entrou no bloco de empréstimos." });
  };

  const campo = "w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-amber-600 focus:ring-amber-600";

  return (
    <div>
      <p className="mb-3 text-sm text-stone-600">
        Movimentações entre empresas do grupo que foram lançadas como receita ou despesa podem ser corrigidas aqui:
        procure o lançamento, escolha a outra empresa e converta em empréstimo.
      </p>
      <div className="flex gap-2">
        <label className="block flex-1">
          <span className="mb-1 flex items-center gap-1 text-xs font-medium text-stone-600">Buscar lançamento <AjudaCampo chave="mutuo.converter" rota={ROTA} /></span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void buscar()} placeholder="Parte da descrição…" className={campo} data-testid="mutuo-busca-hist" />
        </label>
        <button onClick={() => void buscar()} disabled={buscando} className="mt-5 h-[38px] rounded-lg bg-stone-800 px-4 text-sm font-medium text-white hover:bg-stone-900 disabled:opacity-50">Buscar</button>
      </div>

      <ul className="mt-4 space-y-2">
        {resultados.map((t) => (
          <li key={t.tabela + t.id} className={"rounded-lg border p-3 text-sm " + (sel?.id === t.id ? "border-amber-400 bg-amber-50" : "border-stone-200 bg-white")}>
            <button onClick={() => setSel(t)} className="flex w-full items-center justify-between gap-2 text-left">
              <span className="min-w-0">
                <span className={"mr-2 rounded px-1.5 py-0.5 text-xs " + (t.tabela === "erp_receber" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800")}>
                  {t.tabela === "erp_receber" ? "entrada (a receber)" : "saída (a pagar)"}
                </span>
                <span className="text-stone-800">{t.descricao}</span>
              </span>
              <span className="shrink-0 font-medium text-stone-700">{brl(t.valor)}</span>
            </button>

            {sel?.id === t.id && (
              <div className="mt-3 border-t border-amber-200 pt-3">
                <p className="mb-2 text-xs text-stone-600">
                  {t.tabela === "erp_receber"
                    ? "Este lançamento é de quem emprestou (a receber). Escolha a empresa do grupo que recebeu o dinheiro:"
                    : "Este lançamento é de quem recebeu (a pagar). Escolha a empresa do grupo que emprestou o dinheiro:"}
                </p>
                <div className="flex flex-col gap-2 sm:flex-row" data-ajuda="mutuo.converter">
                  <select value={contraparte} onChange={(e) => setContraparte(e.target.value)} className={campo} data-testid="mutuo-contraparte">
                    <option value="">Selecione a outra empresa…</option>
                    {empresas.filter((e) => e.id !== t.company_id).map((e) => <option key={e.id} value={e.id}>{nomeEmpresa(e)}</option>)}
                  </select>
                  <button
                    disabled={!contraparte || busy}
                    onClick={() => setCienciaAberta(true)}
                    data-testid="mutuo-converter"
                    className="shrink-0 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white enabled:hover:bg-amber-800 disabled:opacity-50"
                  >
                    Converter em empréstimo
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
        {!buscando && busca.trim().length >= 2 && resultados.length === 0 && (
          <li className="rounded-lg border border-dashed border-stone-300 p-4 text-center text-sm text-stone-500">Nenhum lançamento encontrado com essa descrição.</li>
        )}
      </ul>

      <CardCienciaMutuo aberto={cienciaAberta} valor={sel?.valor} onCancelar={() => setCienciaAberta(false)} onConfirmar={(c) => void converter(c)} />
    </div>
  );
}
