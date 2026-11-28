// Frota (SPEC v2 · PR-F1): listas compartilhadas entre a tela de Frota e a visão Tabela.
export const USOS = [
  ["entrega", "Entrega"], ["boiadeiro", "Boiadeiro"], ["obra", "Obra"], ["transferencia", "Transferência"], ["apoio", "Apoio"], ["outro", "Outro"],
] as const;
export const TIPOS_VEICULO = [["carro", "Carro"], ["caminhonete", "Caminhonete"], ["caminhao", "Caminhão"], ["moto", "Moto"]] as const;
export const COMBUSTIVEIS = ["Diesel", "Gasolina", "Flex", "Etanol", "Elétrico"];
// Valor digitado em reais ("1.250,00" / "R$ 1.250,00") → decimal que o banco aceita ("1250.00").
export const decimalBR = (s: string) => { const t = (s ?? "").replace(/[^\d,.-]/g, ""); return t ? t.replace(/\./g, "").replace(",", ".") : ""; };
