"use client";
// src/components/financeiro/HistoricoMutuoGrupo.tsx
//
// Mútuo V2 — "Trazer histórico entre as empresas" (CEO, erp_contexto_projeto 23a2dd57).
// No histórico real, o dinheiro que uma empresa do grupo passou para outra ficou lançado como
// DESPESA (a pagar, pago e conciliado) em quem emprestou e RECEITA (a receber, pago e conciliado)
// em quem recebeu. Aqui o sistema sugere os pares (saída × entrada de mesmo valor, datas até 2 dias,
// citando a outra empresa), o usuário confere, escolhe guarda-chuva/por par e juros, vê o efeito no
// resultado e confirma com o card de ciência legal. NÃO cria caixa nem mexe na conciliação.
//
// RD-95: "?" em todo campo/ação. RD-106: cores só por tokens var(--ps-…); amarelo só como alerta (sem par).

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CardCienciaMutuo, type CienciaMutuo } from "@/components/financeiro/CardCienciaMutuo";
import { AlertTriangle, ArrowRight, History, Loader2, X } from "lucide-react";

const ROTA = "/dashboard/financeiro/mutuo";
const brl = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d?: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("pt-BR") : "—");

type Lado = {
  id: string; company_id: string; empresa_nome: string; descricao: string | null; contraparte_nome: string | null;
  valor: number; data: string; categoria: string | null; categoria_nome: string | null; conciliado: boolean;
  tem_baixa?: boolean; // no regime de caixa só entra o que tem baixa registrada
};
type Par = {
  valor: number; diferenca_dias: number; mutuante_id: string; mutuaria_id: string; pagar: Lado; receber: Lado; motivo: string;
  bloqueado?: boolean; bloqueio?: string | null; // RD-107: empresa com integração/lançamentos importados → não dá para trazer aqui
};
type SemPar = {
  tabela: string; id: string; company_id: string; empresa_nome: string; papel: "saida" | "entrada";
  contraparte_nome: string; descricao: string | null; valor: number; data: string; motivo: string;
};
export type GrupoMutuo = { id: string; nome: string };
type Msg = { tipo: "ok" | "erro"; texto: string };

const cor = {
  texto: "var(--ps-texto)",
  suave: "var(--ps-texto-suave)",
  borda: "var(--ps-borda)",
  superficie: "var(--ps-superficie)",
  fundo: "var(--ps-fundo)",
  estrutura: "var(--ps-estrutura)",
  destaque: "var(--ps-destaque)",
  alerta: "var(--ps-amarelo)",
};

export function HistoricoMutuoGrupo({
  grupos, onFechar, onFeito, onNovo,
}: {
  grupos: GrupoMutuo[];
  onFechar: () => void;
  onFeito: (m: Msg) => void;
  onNovo: () => void;
}) {
  const [grupoId, setGrupoId] = useState(grupos.length === 1 ? grupos[0].id : "");
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pares, setPares] = useState<Par[]>([]);
  const [semPar, setSemPar] = useState<SemPar[]>([]);
  const [confira, setConfira] = useState<SemPar[]>([]);
  const [buscou, setBuscou] = useState(false);
  const [sentido, setSentido] = useState("");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [modo, setModo] = useState<"guarda_chuva" | "por_par">("guarda_chuva");
  const [dataContrato, setDataContrato] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [juros, setJuros] = useState<"" | "sem" | "com">("");
  const [jurosPct, setJurosPct] = useState("");
  const [cienciaAberta, setCienciaAberta] = useState(false);
  const [busy, setBusy] = useState(false);

  const buscar = useCallback(async (gid: string) => {
    if (!gid) return;
    setCarregando(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_mutuo_reclassificar_sugerir", { p_group_id: gid });
    setCarregando(false); setBuscou(true);
    if (error || !data?.ok) {
      setPares([]); setSemPar([]); setConfira([]);
      setErro(data?.mensagem || "Não foi possível buscar o histórico agora. Tente de novo em instantes.");
      return;
    }
    const ps = (data.pares || []) as Par[];
    setPares(ps);
    setSemPar((data.sem_par || []) as SemPar[]);
    setConfira((data.confira || []) as SemPar[]);
    // par bloqueado (empresa com integração) nunca vem marcado e não pode ser marcado
    setMarcados(new Set(ps.filter((p) => !p.bloqueado).map((p) => p.pagar.id)));
    setSentido(ps.length ? `${ps[0].mutuante_id}>${ps[0].mutuaria_id}` : "");
  }, []);

  useEffect(() => { if (grupoId) void buscar(grupoId); }, [grupoId, buscar]);

  // sentidos (quem emprestou → quem recebeu): o banco aceita um sentido por vez
  const sentidos = useMemo(() => {
    const m = new Map<string, { chave: string; de: string; para: string; qtd: number; total: number }>();
    for (const p of pares) {
      const k = `${p.mutuante_id}>${p.mutuaria_id}`;
      const s = m.get(k) || { chave: k, de: p.pagar.empresa_nome, para: p.receber.empresa_nome, qtd: 0, total: 0 };
      s.qtd += 1; s.total += Number(p.valor); m.set(k, s);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [pares]);

  const paresSentido = useMemo(() => pares.filter((p) => `${p.mutuante_id}>${p.mutuaria_id}` === sentido), [pares, sentido]);
  const escolhidos = useMemo(() => paresSentido.filter((p) => marcados.has(p.pagar.id)), [paresSentido, marcados]);
  const total = useMemo(() => escolhidos.reduce((s, p) => s + Number(p.valor), 0), [escolhidos]);
  // regime de caixa: só o que tem baixa registrada muda o caixa da DRE
  const caixaSaida = useMemo(() => escolhidos.filter((p) => p.pagar.tem_baixa).reduce((s, p) => s + Number(p.valor), 0), [escolhidos]);
  const caixaEntrada = useMemo(() => escolhidos.filter((p) => p.receber.tem_baixa).reduce((s, p) => s + Number(p.valor), 0), [escolhidos]);
  const semBaixa = useMemo(() => escolhidos.reduce((n, p) => n + (p.pagar.tem_baixa ? 0 : 1) + (p.receber.tem_baixa ? 0 : 1), 0), [escolhidos]);
  const catsSaida = useMemo(() => [...new Set(escolhidos.map((p) => p.pagar.categoria_nome || p.pagar.categoria || "sem categoria"))], [escolhidos]);
  const catsEntrada = useMemo(() => [...new Set(escolhidos.map((p) => p.receber.categoria_nome || p.receber.categoria || "sem categoria"))], [escolhidos]);

  const alternar = (id: string) => setMarcados((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const jurosNum = Number((jurosPct || "").replace(",", "."));
  const jurosOk = juros === "sem" || (juros === "com" && jurosNum > 0);
  const podeConfirmar = escolhidos.length > 0 && jurosOk && !busy;

  const trazer = async (ciencia: CienciaMutuo) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_mutuo_reclassificar", {
      p_input: {
        pares: escolhidos.map((p) => ({ pagar_id: p.pagar.id, receber_id: p.receber.id })),
        modo,
        data_contrato: dataContrato || null,
        vencimento: vencimento || null,
        sem_juros: juros === "sem",
        juros_percent_mes: juros === "com" ? jurosNum : null,
        ciencia,
      },
    });
    setBusy(false); setCienciaAberta(false);
    if (error || !data?.ok) {
      onFeito({ tipo: "erro", texto: data?.mensagem || "Não foi possível trazer o histórico. Nada foi alterado. Tente de novo." });
      return;
    }
    const nMutuos = (data.mutuos || []).length;
    const nSem = (data.sem_par || []).length;
    const falhasDre = (data.dre_falhas || []).length;
    onFeito({
      tipo: "ok",
      texto:
        `CRIOU ${nMutuos} empréstimo(s) com ${data.reclassificados} liberação(ões) — ${brl(data.valor_total)}. ` +
        `ALTEROU a categoria de ${data.reclassificados * 2} lançamento(s) (saem de receita/despesa e vão para o bloco de empréstimos). ` +
        `Caixa e conciliação não mudaram. Pendências: anexar o contrato e confirmar o IOF com o contador.` +
        (nSem ? ` ${nSem} par(es) não entraram — veja o motivo na lista.` : "") +
        (falhasDre ? " O resultado (DRE) de algum mês não foi recalculado agora; ele se atualiza no próximo recálculo." : ""),
    });
    onFechar();
  };

  const campo = "w-full rounded-lg border px-3 py-2 text-sm";
  const estiloCampo = { borderColor: cor.borda, background: cor.superficie, color: cor.texto };
  const rotulo = "mb-1 flex items-center gap-1 text-xs font-medium";

  return (
    <section className="rounded-xl border p-4" style={{ borderColor: cor.destaque, background: cor.superficie }} data-testid="mutuo-historico">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: cor.estrutura }}>
            <History className="h-4 w-4" style={{ color: cor.destaque }} /> Trazer histórico entre as empresas
            <AjudaCampo chave="mutuo.historico" rota={ROTA} />
          </h3>
          <p className="mt-1 text-xs" style={{ color: cor.suave }}>
            PIX e transferências já pagos e conciliados entre as empresas do grupo que foram lançados como despesa numa e
            receita na outra. O caixa e a conciliação não mudam: só a classificação.
          </p>
        </div>
        <button onClick={onFechar} aria-label="Fechar" className="rounded-lg p-1" style={{ color: cor.suave }}><X className="h-5 w-5" /></button>
      </div>

      {grupos.length !== 1 && (
        <label className="mb-3 block max-w-sm">
          <span className={rotulo} style={{ color: cor.suave }}>Grupo <AjudaCampo chave="mutuo.historico.grupo" rota={ROTA} /></span>
          <select value={grupoId} onChange={(e) => setGrupoId(e.target.value)} className={campo} style={estiloCampo} data-testid="mutuo-historico-grupo">
            <option value="">Selecione o grupo…</option>
            {grupos.map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
          </select>
        </label>
      )}

      {grupos.length === 0 && (
        <p className="text-sm" style={{ color: cor.suave }}>
          Você não tem duas ou mais empresas de um mesmo grupo. Empréstimo entre empresas só existe dentro do mesmo grupo.
        </p>
      )}

      {carregando && (
        <p className="flex items-center gap-2 text-sm" style={{ color: cor.suave }}><Loader2 className="h-4 w-4 animate-spin" /> Procurando lançamentos entre as empresas…</p>
      )}
      {erro && <p className="text-sm" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}

      {!carregando && buscou && !erro && pares.length === 0 && semPar.length === 0 && (
        <div className="rounded-lg border border-dashed p-6 text-center" style={{ borderColor: cor.borda }}>
          <p className="text-sm" style={{ color: cor.texto }}>Não achamos lançamentos pagos entre as empresas deste grupo nos últimos 24 meses.</p>
          <p className="mt-1 text-xs" style={{ color: cor.suave }}>Se o empréstimo ainda vai acontecer (ou não foi lançado), registre um novo.</p>
          <button onClick={onNovo} className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold" style={{ background: cor.estrutura, color: cor.superficie }}>
            Novo empréstimo entre empresas
          </button>
        </div>
      )}

      {!carregando && pares.length > 0 && (
        <>
          {sentidos.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-2" role="tablist" data-ajuda="mutuo.historico.par">
              {sentidos.map((s) => (
                <button key={s.chave} onClick={() => setSentido(s.chave)} role="tab" aria-selected={sentido === s.chave}
                  className="rounded-full border px-3 py-1 text-xs font-medium"
                  style={sentido === s.chave ? { background: cor.estrutura, color: cor.superficie, borderColor: cor.estrutura } : { borderColor: cor.borda, color: cor.texto }}>
                  {s.de} → {s.para} · {s.qtd} · {brl(s.total)}
                </button>
              ))}
            </div>
          )}

          <div className="mb-2 flex items-center gap-1 text-xs font-medium" style={{ color: cor.suave }}>
            Pares sugeridos ({paresSentido.length}) — saída de quem emprestou × entrada de quem recebeu
            <AjudaCampo chave="mutuo.historico.par" rota={ROTA} />
          </div>
          <ul className="space-y-2" data-ajuda="mutuo.historico.par" data-testid="mutuo-historico-pares">
            {paresSentido.map((p) => {
              const on = marcados.has(p.pagar.id) && !p.bloqueado;
              return (
                <li key={p.pagar.id} className="rounded-lg border p-3" style={{ borderColor: on ? cor.destaque : cor.borda, background: on ? cor.fundo : cor.superficie, opacity: p.bloqueado ? 0.85 : 1 }}>
                  {p.bloqueado && (
                    <p className="mb-2 flex items-start gap-1 rounded-md border-l-4 px-2 py-1 text-xs" style={{ borderColor: cor.alerta, color: cor.texto, background: cor.superficie }} data-testid="mutuo-historico-bloqueio">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: cor.alerta }} />
                      <span>{p.bloqueio}</span>
                      <AjudaCampo chave="mutuo.historico.integracao" rota={ROTA} />
                    </p>
                  )}
                  <label className={"flex items-start gap-3 " + (p.bloqueado ? "cursor-not-allowed" : "cursor-pointer")} data-ajuda="mutuo.historico.par">
                    <input type="checkbox" checked={on} disabled={!!p.bloqueado} onChange={() => alternar(p.pagar.id)} className="mt-1 h-4 w-4" aria-label={`Trazer o par de ${brl(p.valor)}`} />
                    <span className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                      <span className="min-w-0">
                        <span className="block text-[11px] uppercase tracking-wide" style={{ color: cor.suave }}>Saiu de {p.pagar.empresa_nome}</span>
                        <span className="block text-sm font-semibold" style={{ color: cor.texto }}>{brl(p.valor)} · {dataBR(p.pagar.data)}</span>
                        <span className="block truncate text-xs" style={{ color: cor.suave }}>{p.pagar.descricao || "—"} · hoje em: {p.pagar.categoria_nome || p.pagar.categoria || "sem categoria"}</span>
                      </span>
                      <ArrowRight className="hidden h-4 w-4 sm:block" style={{ color: cor.destaque }} />
                      <span className="min-w-0">
                        <span className="block text-[11px] uppercase tracking-wide" style={{ color: cor.suave }}>Entrou em {p.receber.empresa_nome}</span>
                        <span className="block text-sm font-semibold" style={{ color: cor.texto }}>{brl(p.receber.valor)} · {dataBR(p.receber.data)}</span>
                        <span className="block truncate text-xs" style={{ color: cor.suave }}>{p.receber.descricao || "—"} · hoje em: {p.receber.categoria_nome || p.receber.categoria || "sem categoria"}</span>
                      </span>
                    </span>
                  </label>
                  <p className="mt-1 pl-7 text-[11px]" style={{ color: cor.suave }}>{p.motivo}</p>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {!carregando && semPar.length > 0 && (
        <div className="mt-4 rounded-lg border-l-4 p-3" style={{ borderColor: cor.alerta, background: cor.fundo }} data-testid="mutuo-historico-sem-par">
          <p className="flex items-center gap-1 text-sm font-semibold" style={{ color: cor.texto }}>
            <AlertTriangle className="h-4 w-4" style={{ color: cor.alerta }} /> Trazem o CNPJ ou o nome da outra empresa, mas estão sem par ({semPar.length}) — NÃO serão alterados
            <AjudaCampo chave="mutuo.historico.sem_par" rota={ROTA} />
          </p>
          <ul className="mt-2 space-y-2">
            {semPar.map((s) => (
              <li key={s.tabela + s.id} className="text-xs" style={{ color: cor.texto }}>
                <strong>{s.papel === "saida" ? "Saída" : "Entrada"} de {brl(s.valor)}</strong> em {s.empresa_nome} · {dataBR(s.data)} · {s.descricao || "—"}
                <span className="block" style={{ color: cor.suave }}>{s.motivo}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!carregando && confira.length > 0 && (
        <div className="mt-4 rounded-lg border p-3" style={{ borderColor: cor.borda, background: cor.superficie }} data-testid="mutuo-historico-confira">
          <p className="flex items-center gap-1 text-sm font-semibold" style={{ color: cor.texto }}>
            Pode ter relação — confira ({confira.length})
            <AjudaCampo chave="mutuo.historico.confira" rota={ROTA} />
          </p>
          <p className="text-xs" style={{ color: cor.suave }}>Aparece só parte do nome de outra empresa do grupo (sem CNPJ nem nome completo). Pode ser só um sobrenome igual. Nada aqui é alterado.</p>
          <ul className="mt-2 space-y-2">
            {confira.map((s) => (
              <li key={s.tabela + s.id} className="text-xs" style={{ color: cor.texto }}>
                <strong>{s.papel === "saida" ? "Saída" : "Entrada"} de {brl(s.valor)}</strong> em {s.empresa_nome} · {dataBR(s.data)} · {s.descricao || "—"}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!carregando && paresSentido.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <fieldset className="sm:col-span-2" data-ajuda="mutuo.historico.modo">
            <legend className={rotulo} style={{ color: cor.suave }}>Como registrar <AjudaCampo chave="mutuo.historico.modo" rota={ROTA} /></legend>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="flex items-center gap-2 text-sm" style={{ color: cor.texto }} data-ajuda="mutuo.historico.modo">
                <input type="radio" name="mutuo-modo" checked={modo === "guarda_chuva"} onChange={() => setModo("guarda_chuva")} />
                Um empréstimo com todas as liberações
              </label>
              <label className="flex items-center gap-2 text-sm" style={{ color: cor.texto }} data-ajuda="mutuo.historico.modo">
                <input type="radio" name="mutuo-modo" checked={modo === "por_par"} onChange={() => setModo("por_par")} />
                Um empréstimo para cada par
              </label>
            </div>
          </fieldset>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Data do contrato (opcional) <AjudaCampo chave="mutuo.historico.data_contrato" rota={ROTA} /></span>
            <input type="date" value={dataContrato} onChange={(e) => setDataContrato(e.target.value)} className={campo} style={estiloCampo} />
          </label>
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Vencimento da devolução (opcional) <AjudaCampo chave="mutuo.historico.vencimento" rota={ROTA} /></span>
            <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} className={campo} style={estiloCampo} />
          </label>
          <fieldset className="sm:col-span-2" data-ajuda="mutuo.historico.juros">
            <legend className={rotulo} style={{ color: cor.suave }}>Juros (escolha obrigatória) <AjudaCampo chave="mutuo.historico.juros" rota={ROTA} /></legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="flex items-center gap-2 text-sm" style={{ color: cor.texto }} data-ajuda="mutuo.historico.juros">
                <input type="radio" name="mutuo-juros" checked={juros === "sem"} onChange={() => setJuros("sem")} data-testid="mutuo-historico-sem-juros" />
                Sem juros
              </label>
              <label className="flex items-center gap-2 text-sm" style={{ color: cor.texto }} data-ajuda="mutuo.historico.juros">
                <input type="radio" name="mutuo-juros" checked={juros === "com"} onChange={() => setJuros("com")} />
                Com juros
              </label>
              {juros === "com" && (
                <input value={jurosPct} onChange={(e) => setJurosPct(e.target.value)} inputMode="decimal" placeholder="% ao mês"
                  className="w-28 rounded-lg border px-2 py-2 text-sm" style={estiloCampo} />
              )}
            </div>
          </fieldset>

          <div className="rounded-lg border p-3 sm:col-span-2" style={{ borderColor: cor.borda, background: cor.fundo }} data-testid="mutuo-historico-previa">
            <p className="flex items-center gap-1 text-xs font-semibold" style={{ color: cor.estrutura }}>
              Efeito no resultado (DRE) <AjudaCampo chave="mutuo.historico.previa_dre" rota={ROTA} />
            </p>
            {escolhidos.length === 0 ? (
              <p className="mt-1 text-xs" style={{ color: cor.suave }}>Marque pelo menos um par para ver o efeito.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-xs" style={{ color: cor.texto }}>
                <li>• <strong>Competência:</strong> <strong>{escolhidos[0].pagar.empresa_nome}</strong> (emprestou) — sai {brl(total)} de despesas ({catsSaida.join(", ")}); <strong>{escolhidos[0].receber.empresa_nome}</strong> (recebeu) — sai {brl(total)} de receitas ({catsEntrada.join(", ")}).</li>
                <li>• <strong>Caixa:</strong> sai {brl(caixaSaida)} de despesas em quem emprestou e {brl(caixaEntrada)} de receitas em quem recebeu — no caixa só entra o que tem baixa registrada.
                  {semBaixa > 0 && <> {semBaixa} título(s) estão pagos sem registro de baixa: eles mudam só a competência.</>}</li>
                <li>• Os dois lados vão para o bloco <strong>Empréstimos entre empresas do grupo</strong>, fora do resultado operacional; no consolidado do grupo eles se anulam.</li>
                <li>• Fica {modo === "guarda_chuva" ? "1 empréstimo" : `${escolhidos.length} empréstimos`} a devolver de {brl(total)}: a receber em quem emprestou e a pagar em quem recebeu. Saldo bancário e conciliação <strong>não mudam</strong>.</li>
              </ul>
            )}
          </div>
        </div>
      )}

      {!carregando && paresSentido.length > 0 && (
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button onClick={onFechar} className="rounded-lg border px-4 py-2 text-sm font-medium" style={{ borderColor: cor.borda, color: cor.texto }}>Cancelar</button>
          <button
            disabled={!podeConfirmar}
            onClick={() => setCienciaAberta(true)}
            data-testid="mutuo-historico-confirmar"
            className="rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: cor.estrutura, color: cor.superficie }}
            title={!jurosOk ? "Escolha se tem juros (sem juros ou % ao mês)" : undefined}
          >
            Trazer {escolhidos.length} par(es) · {brl(total)}
          </button>
        </div>
      )}

      <CardCienciaMutuo aberto={cienciaAberta} valor={total} onCancelar={() => setCienciaAberta(false)} onConfirmar={(c) => void trazer(c)} />
    </section>
  );
}
