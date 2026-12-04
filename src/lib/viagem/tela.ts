// Regras puras da tela de viagem (as mesmas do banco, para avisar antes de enviar; o banco continua sendo o juiz).
export type LancamentoForm = {
  tipo: 'despesa' | 'abastecimento'; data: string; fornecedor_nome: string; categoria: string; forma_pagamento: string
  valor: string; obra_id: string; pago_colaborador: boolean; litros: string; hodometro: string
  // tipo da despesa em linguagem do usuário (hospedagem, refeição, EPI…), além da conta contábil (categoria) — #viagem-despesas
  tipo_despesa: string
  // #viagem-rateio: dividir esta despesa entre as obras da viagem (pelos pesos); senão vai para a obra do cupom
  ratear: boolean
  // abastecimento: completou até travar a bomba — é o ponto da conta de consumo (km/l) da fn_viagem_consumo
  tanque_cheio: boolean
}

// Tipos de despesa de viagem em linguagem do usuário (slug salvo em erp_viagem_lancamento.tipo_despesa; a conta
// contábil continua na "categoria"). Abastecimento é sempre combustível. CEO 01/12: hospedagem, refeições, EPIs,
// utensílios, manutenção, imprevistos e outros gastos de viagem, cada um um evento separado.
export const TIPOS_DESPESA_OPCOES: { slug: string; label: string }[] = [
  { slug: 'hospedagem', label: 'Hospedagem' },
  { slug: 'alimentacao', label: 'Refeição / alimentação' },
  { slug: 'diaria', label: 'Diária' },
  { slug: 'pedagio', label: 'Pedágio' },
  { slug: 'estacionamento', label: 'Estacionamento' },
  { slug: 'passagem', label: 'Passagem / transporte' },
  { slug: 'epi', label: 'EPI (equipamento de proteção)' },
  { slug: 'utensilios', label: 'Utensílios / ferramentas' },
  { slug: 'material_obra', label: 'Material de obra' },
  { slug: 'manutencao', label: 'Manutenção' },
  { slug: 'imprevisto', label: 'Imprevisto de viagem' },
  { slug: 'combustivel', label: 'Combustível' },
  { slug: 'outras', label: 'Outras despesas' },
]
const MAPA_TIPO_DESPESA: Record<string, string> = Object.fromEntries(TIPOS_DESPESA_OPCOES.map((t) => [t.slug, t.label]))
export const rotuloTipoDespesa = (slug: string | null | undefined): string => (slug ? (MAPA_TIPO_DESPESA[slug] ?? slug) : '')

export function validarLancamento(f: LancamentoForm, ini: string, fim: string): string[] {
  const e: string[] = []
  if (!f.data || f.data < ini || f.data > fim) e.push('data fora do período da viagem')
  if (!f.fornecedor_nome.trim()) e.push('fornecedor obrigatório')
  if (!(Number(f.valor) > 0)) e.push('valor maior que zero')
  if (f.tipo === 'despesa' && !f.categoria) e.push('escolha a categoria')
  if (f.tipo === 'abastecimento') {
    if (!(Number(f.litros) > 0)) e.push('litros maior que zero')
    if (f.hodometro.trim() === '' || Number.isNaN(Number(f.hodometro))) e.push('hodômetro obrigatório')
  }
  return e
}

// saldo = adiantamento − pago pelo colaborador (mesma conta do fn_viagem_resumo)
export function resumoTexto(saldo: number): string {
  if (saldo > 0) return 'Colaborador devolve à empresa'
  if (saldo < 0) return 'Empresa reembolsa o colaborador'
  return 'Acertado'
}

// R$/litro do abastecimento (valor ÷ litros); null quando não há litros
export function precoLitro(valor: number, litros: number | null): number | null {
  return litros && litros > 0 ? Math.round((valor / litros) * 1000) / 1000 : null
}

// km final não pode ser menor que o inicial (o fn_viagem_resumo ignora o km nesse caso)
export function validarKm(kmIni: string, kmFim: string): string[] {
  const i = kmIni.trim() === '' ? null : Number(kmIni), f = kmFim.trim() === '' ? null : Number(kmFim)
  const e: string[] = []
  if ((i != null && Number.isNaN(i)) || (f != null && Number.isNaN(f))) e.push('km em número')
  else if (i != null && f != null && f < i) e.push('km final menor que o inicial')
  return e
}
