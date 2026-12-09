"use client";
// Rodapé OBRIGATÓRIO (não desligável) dos relatórios financeiros, explicando como o
// empréstimo entre empresas do grupo (mútuo) aparece: em bloco próprio, fora do
// resultado operacional / EBITDA / receita bruta, e anulado no consolidado (os dois
// lados se cancelam). Vale para DRE, fluxo de caixa, extrato, a pagar, a receber e
// consolidado — tela, PDF e exportação. Mantê-lo visível é o combinado com o CEO.

export function RodapeMutuo({ className = "" }: { className?: string }) {
  return (
    <p
      data-testid="rodape-mutuo"
      className={
        "mt-6 border-t border-stone-200 pt-3 text-xs leading-relaxed text-stone-500 " + className
      }
    >
      Empréstimos entre empresas do mesmo grupo (mútuo) são mostrados em um bloco próprio, separado do resultado
      operacional (não entram em receita bruta, EBITDA nem no lucro operacional). No consolidado do grupo, o valor
      emprestado e o valor a devolver se anulam. Pontos legais (contrato, juros e IOF) devem ser confirmados com o
      contador.
    </p>
  );
}
