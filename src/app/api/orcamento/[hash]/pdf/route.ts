// Orçamento (CEO 24/11; Eng. Chefe 04/12) — PDF REAL da proposta (arquivo .pdf que o usuário baixa).
// Gera a partir dos MESMOS dados da proposta pública (hash_publico, service-role como a rota pública).
// O desenho do PDF fica em src/lib/orcamento/propostaPdf.ts (função pura, sem banco): texto quebrado pela
// largura real da fonte (nunca corte por nº de caracteres), Apresentação + itens + totais (desconto visível)
// + condições comerciais + Observações, na mesma ordem do link público.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { gerarPropostaPdf, type LogoBytes } from "@/lib/orcamento/propostaPdf";

const HASH_RE = /^[a-f0-9]{16,64}$/i;

async function baixarLogo(url: string | null | undefined): Promise<LogoBytes> {
  if (!url) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    const ct = (r.headers.get("content-type") || "").toLowerCase();
    return { bytes, tipo: ct.includes("png") ? "png" : ct.includes("jpeg") || ct.includes("jpg") ? "jpg" : "?" };
  } catch { return null; }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ hash: string }> }) {
  const { hash } = await ctx.params;
  if (!HASH_RE.test(hash)) return NextResponse.json({ erro: "Link inválido" }, { status: 400 });

  const { data: orc } = await supabaseAdmin.from("erp_orcamentos").select("*").eq("hash_publico", hash).maybeSingle();
  if (!orc) return NextResponse.json({ erro: "Proposta não encontrada" }, { status: 404 });
  const { data: itens } = await supabaseAdmin.from("erp_orcamentos_itens").select("*").eq("orcamento_id", orc.id).is("excluido_em", null).order("ordem");
  const { data: empresa } = await supabaseAdmin.from("companies").select("razao_social, nome_fantasia, cnpj, logo_url").eq("id", orc.company_id).maybeSingle();

  const [prestadora, gestora, cliente] = await Promise.all([
    baixarLogo(empresa?.logo_url), baixarLogo(orc.gestora_logo_url), baixarLogo(orc.cliente_logo_url),
  ]);
  const bytes = await gerarPropostaPdf({ orc, itens: itens || [], empresa, logos: { prestadora, gestora, cliente } });

  const nomeArq = `proposta-${(orc.numero || "orcamento").toString().replace(/[^\w.-]+/g, "_")}.pdf`;
  return new NextResponse(bytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomeArq}"`,
      "Cache-Control": "no-store",
    },
  });
}
