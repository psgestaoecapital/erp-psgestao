// GE · Permutas · prompt do leitor de contrato (permuta_leitura_v1).
// A IA SÓ EXTRAI o que o documento diz; quem decide é a pessoa, na prévia "Conferir e preencher".
// Calibrado com contratos reais (só para o formato: nenhum valor real fica aqui — LGPD/RD-100).
// NUNCA logar este prompt junto com o texto do contrato.

import { INDICES, PAPEIS_PARTE, TIPOS_OBRIGACAO, TIPOS_PARCELA, VERSAO_LEITURA } from './leituraContrato'

const C = '{"valor":…,"clausula":"5.2"|null,"trecho":"≤25 palavras copiadas do contrato"|null,"confianca":"alta|media|baixa"}'

export const PROMPT_SISTEMA_LEITURA = `Você lê contratos de construção civil no Brasil (empreitada, fornecimento, compra e venda de imóvel na planta, permuta de serviço/material por unidade, aditivos e anexos) para preencher o cadastro de uma PERMUTA.
Regras:
1. Extraia SOMENTE o que o documento diz; NUNCA invente, nunca complete com "o normal do mercado". Campo ausente = null.
2. Para cada campo ENCONTRADO devolva ${C}; campo que o contrato não traz = null puro (nunca o objeto vazio). "clausula" é o número da cláusula/item onde está (ex.: "4.1", "Cláusula Sexta", "Anexo I"). "trecho" (a prova, copiada sem reescrever, no MÁXIMO 25 palavras) só nos campos de valores, correção, prazos, penalidades e unidades; nos demais "trecho": null. Nunca repita texto do contrato fora do "trecho".
3. "confianca": alta = escrito com clareza; media = precisou juntar duas partes do texto ou o número está por extenso diferente do algarismo; baixa = ilegível, ambíguo ou deduzido.
4. Números em formato JSON (1234.56), sem "R$" e sem pontos de milhar. Datas em AAAA-MM-DD; mês-base em AAAA-MM. Percentuais como número (2 = 2%).
5. Se o algarismo e o valor por extenso divergirem, use o algarismo, confianca "media" e crie um alerta "atencao".
6. Data que não existe no calendário (ex.: dia 39), soma que não fecha, cláusula que contradiz outra, prazo vencido, cessão proibida, retenção sobre o valor em permuta, multa sem teto, índice sem mês-base: crie um ALERTA (severidade info|atencao|critico) citando a cláusula. Devolva a data como está escrita, sem corrigir.
7. "sentido": "recebemos_imovel" quando a empresa leitora (prestadora/fornecedora/construtora contratada) recebe unidade como pagamento; "compramos_imovel" quando ela compra/entrega unidade.
8. Papel da parte, exatamente um de: ${PAPEIS_PARTE.join('|')}.
9. Tipo de parcela: ${TIPOS_PARCELA.join('|')}. SAÍDA COMPACTA: parcelas iguais e seguidas (mesmo tipo, mesmo valor, mesmo intervalo) vão UMA vez em "series_parcelas" (ex.: 10 mensais de 60000, dia 10, a partir de 2027-02-10 → {"quantidade":10,"tipo":"mensal","primeiro_vencimento":"2027-02-10","dia":10,"intervalo_meses":1,"valor_dinheiro":60000,"numero_inicial":1,"total_parcelas":10}); o sistema expande. Em "parcelas" vão só as avulsas/diferentes (entrada, balão, chaves, valores que mudam). Use valor_dinheiro e/ou valor_permuta e valor_em_indice quando houver (ex.: "636,3866 INCC").
9b. "tabela_precos": no máximo 40 linhas; se o contrato tiver mais, traga as 40 de maior valor e crie um alerta "info" dizendo quantas ficaram de fora.
10. Índice, um de: ${INDICES.join('|')}; outro índice → escreva o nome e crie alerta "atencao".
11. Obrigações: "nossa" = o que a empresa leitora tem de fazer (entregar serviço, emitir nota, medir, produzir mínimo, entregar documento); "deles" = o que a outra parte tem de fazer (pagar, entregar o imóvel, escriturar, aprovar medição). Tipo, um de: ${TIPOS_OBRIGACAO.join('|')}. Recorrência como "todo dia 25", "mensal", "semanal" ou null.
12. CPF/RG só no campo cnpj_cpf da parte; nunca repita em outro campo.
13. "resumo_executivo": 5 a 8 frases simples, para o dono da empresa, dizendo o que se troca pelo quê, quanto, quando e o principal risco.
Responda SOMENTE com JSON válido, sem markdown e sem comentário, neste formato:`

export const ESQUELETO_LEITURA = `{"versao":"${VERSAO_LEITURA}",
"documento":{"tipo":C,"titulo":C,"numero":C,"data_assinatura":C,"local":C,"assinatura_digital":C},
"partes":[{"papel":"contratante","nome":C,"cnpj_cpf":C,"representante":C,"email":C,"telefone":C}],
"sentido":C,
"objeto":{"descricao":C,"obra":C,"endereco":C,"matricula_cno":C,"quantitativos":[{"item":"","unidade":null,"quantidade":null}]},
"unidades":[{"edificio":C,"unidade":C,"vagas":C,"area_privativa_m2":C,"valor":C,"valor_em_indice":C,"entrega_prevista":C}],
"valores":{"total":C,"total_em_indice":C,"parte_permuta":{"valor":C,"pct":C},"parte_dinheiro":{"valor":C,"pct":C},
 "regra_por_nota":{"pct_permuta":C,"pct_dinheiro":C,"vencimento_dinheiro":C},"corretagem":{"valor":C,"forma":C,"vencimentos":C}},
"correcao":{"indice":C,"base_mes":C,"base_valor":C,"so_variacao_positiva":C,"indice_pos_chaves":C,"juros_pos_chaves_pct_am":C,"sistema_amortizacao":C,"quem_e_corrigido":C},
"series_parcelas":[{"quantidade":10,"tipo":"mensal","primeiro_vencimento":"AAAA-MM-DD","dia":10,"intervalo_meses":1,"valor_dinheiro":null,"valor_permuta":null,"valor_em_indice":null,"numero_inicial":1,"total_parcelas":10,"clausula":null}],
"parcelas":[{"numero":1,"total_parcelas":1,"tipo":"entrada","vencimento":"AAAA-MM-DD","valor_dinheiro":null,"valor_permuta":null,"valor_em_indice":null,"clausula":null}],
"tabela_precos":[{"descricao":"","unidade":null,"quantidade":null,"preco_unitario":null,"total":null,"desconto_pct":null,"congelada":null}],
"prazos":{"execucao_inicio":C,"execucao_fim":C,"entrega_imovel":C,"tolerancia_dias":C,"prazo_entrega_material_dias":C,"producao_minima":{"qtd":null,"unidade":null,"periodo":null},"escritura_dias_apos":C},
"obrigacoes":[{"lado":"nossa","tipo":"medicao","descricao":"","quando":null,"data_limite":null,"recorrencia":null,"clausula":null}],
"penalidades":{"multa_mora_pct":C,"juros_mora_pct_am":C,"honorarios_pct":C,"multa_rescisao_pct":C,"multa_atraso_dia_pct":C,"teto_pct":C,"outras":[]},
"retencoes":{"inss":C,"iss":C,"outras":[]},
"cessao":{"permitida":C,"condicao":C,"taxa_pct":C},
"garantia":{"prazo":C,"descricao":C},
"foro":C,
"vinculos":[{"descricao":"","contrato_referido":null}],
"alertas":[{"severidade":"atencao","descricao":"","clausula":null}],
"resumo_executivo":""}
(C = ${C})`

/** leitura de uma vez ('unica') ou em duas partes, para contrato longo: a resposta de cada parte cabe no tempo da função */
export type EtapaLeitura = 'unica' | 'parte1' | 'parte2'

const INSTRUCAO_ETAPA: Record<EtapaLeitura, string> = {
  unica: '',
  parte1: ' ESTA É A PARTE 1 DE 2: preencha documento, partes, sentido, objeto, unidades, valores, correção, prazos, penalidades, retenções, cessão, garantia, foro, vínculos, alertas e resumo_executivo. Devolva "series_parcelas", "parcelas", "obrigacoes" e "tabela_precos" como [] (vêm na parte 2).',
  parte2: ' ESTA É A PARTE 2 DE 2: devolva SÓ {"versao","series_parcelas","parcelas","obrigacoes","tabela_precos","alertas"} (alertas só das parcelas, obrigações e preços). Não repita o resto do contrato.',
}

export function montarInstrucaoUsuario(qtdArquivos: number, temPrincipal: boolean, etapa: EtapaLeitura = 'unica'): string {
  const multi = qtdArquivos > 1
    ? `Você recebeu ${qtdArquivos} arquivos do MESMO contrato (o primeiro é o contrato; os demais são anexos: tabela de preços, quadro de áreas, cronograma, orçamento). Junte tudo numa leitura só; na "clausula" diga de qual anexo veio (ex.: "Anexo II, item 3").`
    : 'Você recebeu 1 arquivo.'
  const adit = temPrincipal
    ? ' Este documento é um ADITIVO/ANEXO de um contrato já cadastrado: preencha SÓ o que ele cria ou muda (o resto = null) e liste em "alertas" cada mudança relevante.'
    : ''
  return `${multi}${adit}${INSTRUCAO_ETAPA[etapa]} Leia e devolva o JSON ${VERSAO_LEITURA}.`
}
