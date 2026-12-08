// oficina-consulta-placa · consulta GRATUITA de dados do VEÍCULO por placa (pedido Jordana).
// Camada de provedor TROCÁVEL por env — NUNCA bloqueia o cadastro/OS: se estiver desligada, sem provedor,
// com erro ou timeout, devolve { ok:false, manual:true, motivo } e o front preenche à mão.
//
// Regras atendidas:
//  (a) nunca bloquear: timeout curto (4s) + sempre devolve algo; o front preenche à mão em qualquer falha;
//  (b) cache por placa (fn_oficina_placa_consulta_ler, 30 dias) + limite por empresa (300/30d);
//  (c) só dados do VEÍCULO — nenhum dado pessoal do proprietário é lido/gravado;
//  (d) chave do provedor só em segredo do servidor (PLACA_PROVEDOR_URL / PLACA_PROVEDOR_KEY), nunca no código;
//  (e) desligável por empresa (erp_oficina_parametros.consulta_placa_ativa, lido pela fn_*_ler).
//
// PROVEDOR: por padrão NENHUM provedor é configurado (não se contrata nada pago sem autorização da sócia).
// Com um provedor gratuito escolhido, configure PLACA_PROVEDOR_URL (use {placa} no lugar da placa) e, se exigir,
// PLACA_PROVEDOR_KEY (enviado em Authorization: Bearer). O mapeamento abaixo pega só campos do veículo do JSON.
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const PROVEDOR_URL = Deno.env.get("PLACA_PROVEDOR_URL") ?? ""
const PROVEDOR_KEY = Deno.env.get("PLACA_PROVEDOR_KEY") ?? ""
const PROVEDOR_NOME = Deno.env.get("PLACA_PROVEDOR_NOME") ?? "provedor"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}
const resp = (s: number, b: unknown) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } })

// mapeia a resposta do provedor para SÓ os campos do veículo (sem nada do proprietário)
function soVeiculo(j: Record<string, unknown>): Record<string, unknown> {
  const g = (...ks: string[]) => { for (const k of ks) { const v = j?.[k]; if (v != null && v !== "") return v } return null }
  return {
    marca: g("marca", "MARCA", "brand"),
    modelo: g("modelo", "MODELO", "model"),
    versao: g("versao", "submodelo", "versaoModelo"),
    ano: g("ano", "anoFabricacao", "ano_fabricacao"),
    ano_modelo: g("anoModelo", "ano_modelo"),
    cor: g("cor", "COR", "color"),
    combustivel: g("combustivel", "COMBUSTIVEL", "fuel"),
    chassi: g("chassi", "CHASSI"),
    // NÃO copiamos proprietário/nome/cpf/endereço — só veículo (regra c)
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })
  try {
    const { company_id, placa } = (await req.json()) as { company_id?: string; placa?: string }
    if (!company_id || !placa) return resp(400, { ok: false, manual: true, motivo: "faltam_parametros" })

    // roda os RPCs como o USUÁRIO (JWT repassado) → guarda de empresa funciona
    const auth = req.headers.get("Authorization") ?? ""
    const sb = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })

    // cache + toggle (b)/(e)
    const { data: cacheData, error: cacheErr } = await sb.rpc("fn_oficina_placa_consulta_ler", { p_company_id: company_id, p_placa: placa })
    if (cacheErr) return resp(200, { ok: false, manual: true, motivo: "sem_acesso" })
    const c = (cacheData ?? {}) as { ativa?: boolean; cache?: boolean; dados?: unknown; placa?: string; usos_30d?: number; limite_30d?: number }
    if (c.ativa === false) return resp(200, { ok: false, manual: true, motivo: "desligada" })
    if (c.cache && c.dados) return resp(200, { ok: true, cache: true, placa: c.placa, dados: c.dados })
    if ((c.usos_30d ?? 0) >= (c.limite_30d ?? 300)) return resp(200, { ok: false, manual: true, motivo: "limite_atingido" })

    // (d) sem provedor configurado → não bloqueia; preenche à mão
    if (!PROVEDOR_URL) return resp(200, { ok: false, manual: true, motivo: "sem_provedor" })

    // (a) timeout curto; qualquer falha → manual
    const placaNorm = String(c.placa ?? placa)
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 4000)
    let dados: Record<string, unknown> | null = null
    try {
      const url = PROVEDOR_URL.replace("{placa}", encodeURIComponent(placaNorm))
      const r = await fetch(url, {
        signal: ctrl.signal,
        headers: PROVEDOR_KEY ? { Authorization: `Bearer ${PROVEDOR_KEY}` } : {},
      })
      if (!r.ok) return resp(200, { ok: false, manual: true, motivo: "provedor_erro", http: r.status })
      const j = (await r.json()) as Record<string, unknown>
      dados = soVeiculo(j)
    } catch {
      return resp(200, { ok: false, manual: true, motivo: "timeout_ou_rede" })
    } finally {
      clearTimeout(t)
    }

    // (b) grava cache (só veículo); nunca falha a resposta por causa do cache
    try { await sb.rpc("fn_oficina_placa_consulta_gravar", { p_company_id: company_id, p_placa: placaNorm, p_provedor: PROVEDOR_NOME, p_dados: dados }) } catch { /* best-effort */ }
    return resp(200, { ok: true, cache: false, placa: placaNorm, provedor: PROVEDOR_NOME, dados })
  } catch (e) {
    return resp(200, { ok: false, manual: true, motivo: "erro_interno", detalhe: (e as Error)?.message })
  }
})
