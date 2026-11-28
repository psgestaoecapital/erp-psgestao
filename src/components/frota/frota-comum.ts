// Frota (SPEC v2 · PR-F1): listas compartilhadas entre a tela de Frota e a visão Tabela.
export const USOS = [
  ["entrega", "Entrega"], ["boiadeiro", "Boiadeiro"], ["obra", "Obra"], ["transferencia", "Transferência"], ["apoio", "Apoio"], ["outro", "Outro"],
] as const;
export const TIPOS_VEICULO = [["carro", "Carro"], ["caminhonete", "Caminhonete"], ["caminhao", "Caminhão"], ["moto", "Moto"]] as const;
export const COMBUSTIVEIS = ["Diesel", "Gasolina", "Flex", "Etanol", "Elétrico"];
// Valor digitado em reais ("1.250,00" / "R$ 1.250,00") → decimal que o banco aceita ("1250.00").
export const decimalBR = (s: string) => { const t = (s ?? "").replace(/[^\d,.-]/g, ""); return t ? t.replace(/\./g, "").replace(",", ".") : ""; };

// Km informado fora do esperado (decisão do CEO 28/11): MENOR que o km atual calculado, ou mais de 5.000 km ACIMA dele,
// pede confirmação na tela antes de gravar (km digitado errado passa a valer sobre as leituras anteriores).
export const KM_SALTO_MAX = 5000;
export function avisoKmInformado(km: number, atual: number | null | undefined): string | null {
  if (!Number.isFinite(km) || atual == null || !Number.isFinite(atual) || atual <= 0) return null;
  const f = (n: number) => Math.round(n).toLocaleString("pt-BR");
  if (km < atual) return `O km ${f(km)} é menor que o km atual calculado (${f(atual)}). É esse mesmo?`;
  if (km > atual + KM_SALTO_MAX) return `O km ${f(km)} está ${f(km - atual)} km acima do atual calculado (${f(atual)}). É esse mesmo?`;
  return null;
}
