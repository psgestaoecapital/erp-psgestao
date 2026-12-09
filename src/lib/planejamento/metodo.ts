// Planejamento estratégico — o MÉTODO (passo a passo), o calendário de encontros e o ciclo PDCA.
// Conteúdo próprio, em linguagem do dono do negócio (RD-96): nada decalcado de concorrente. As referências
// de método são citadas sem marca registrada (GPD/PDCA, BSC, FOFA/SWOT, PESTEL, S&OP, orçamento base zero, SMART).
// Usado pela tela do planejamento (drawer "Como fazer esta etapa", card "Próximo passo" e roteiro das etapas).

export type RoteiroEtapa = {
  n: number
  titulo: string
  paraQueServe: string
  quemParticipa: string
  tempo: string
  oQueOSistemaTraz: string[]
  passoAPasso: string[]
  perguntas: string[]
  oQueSai: string[]
  prontoQuando: string
  exemplos: { ramo: string; texto: string }[]
  metodo?: string
}

// 13 etapas (0 a 12), na ordem da jornada. Texto curto e direto, pensado para ler em voz alta na reunião.
export const ROTEIRO: RoteiroEtapa[] = [
  {
    n: 0, titulo: 'Preparar o ciclo',
    paraQueServe: 'Montar o time do planejamento e marcar os encontros, para ninguém chegar perdido.',
    quemParticipa: 'Quem decide (dono/direção) define os papéis; o facilitador conduz.',
    tempo: '30 a 60 minutos.',
    oQueOSistemaTraz: ['O ciclo do ano já criado, com você como quem decide', 'A agenda sugerida de encontros (E1 a E7)'],
    passoAPasso: ['Confirme quem decide, quem preenche, quem facilita e quem consulta', 'Marque as datas dos encontros', 'Avise o time do objetivo de cada encontro'],
    perguntas: ['Quem precisa estar na sala para a decisão valer?', 'Em quantas semanas queremos fechar o plano?'],
    oQueSai: ['Time e papéis definidos', 'Calendário dos encontros'],
    prontoQuando: 'Há pelo menos um responsável por decidir e as datas dos primeiros encontros.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Direção, gerente industrial, comercial e controladoria na sala; 6 encontros semanais.' },
      { ramo: 'Serviços', texto: 'Sócios + líderes de operação e comercial; 4 encontros quinzenais.' },
    ],
  },
  {
    n: 1, titulo: 'Diagnóstico e FOFA',
    paraQueServe: 'Enxergar onde a empresa está, com o número real, antes de decidir para onde ir.',
    quemParticipa: 'Todos; quem decide valida; quem preenche traz o contexto de cada área.',
    tempo: '1 a 2 horas.',
    oQueOSistemaTraz: ['O retrato dos últimos 12 meses (receita, produção, pessoas, logística) com variação e "dado até"', 'A FOFA que nasce do próprio número (virar ponto da FOFA)'],
    passoAPasso: ['Leia os cartões de 12 meses em grupo, do maior para o menor número', 'Transforme os destaques em forças/fraquezas; o externo em oportunidades/ameaças', 'Priorize os 3 pontos mais fortes de cada quadrante'],
    perguntas: ['O que melhorou e o que piorou nos últimos 6 meses?', 'O que, fora da empresa, pode ajudar ou atrapalhar o ano que vem?'],
    oQueSai: ['FOFA preenchida, cada ponto com a evidência', 'Fatores do ambiente externo mapeados'],
    prontoQuando: 'Cada quadrante da FOFA tem pelo menos um ponto com evidência.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Força: R$/@ acima da média da região. Ameaça: arroba em alta na entressafra.' },
      { ramo: 'Comércio', texto: 'Fraqueza: concentração nos 10 maiores clientes. Oportunidade: canal online.' },
    ],
    metodo: 'Diagnóstico pelo número (GPD/PDCA — conhecer antes de agir), FOFA/SWOT para forças e fraquezas e PESTEL para o ambiente externo.',
  },
  {
    n: 2, titulo: 'Identidade',
    paraQueServe: 'Deixar claro por que a empresa existe, aonde quer chegar e o que não se negocia.',
    quemParticipa: 'Quem decide escreve; o time ajusta.',
    tempo: '1 hora.',
    oQueOSistemaTraz: ['Campos de missão, visão (com prazo), valores e proposta de valor', 'A visão como régua das metas lá na frente'],
    passoAPasso: ['Escreva a missão em uma frase (o que fazemos e para quem)', 'Defina a visão com prazo (onde queremos estar em X anos)', 'Liste de 3 a 5 valores que guiam decisões'],
    perguntas: ['Se a empresa sumisse, o que faria falta ao cliente?', 'Como queremos ser reconhecidos em 3 anos?'],
    oQueSai: ['Missão, visão, valores e proposta de valor registrados'],
    prontoQuando: 'A missão está escrita e a visão tem um prazo.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Visão: ser a carne de maior rendimento e menor devolução do estado até 2029.' },
      { ramo: 'Indústria', texto: 'Valor: palavra cumprida — prazo prometido é prazo entregue.' },
    ],
    metodo: 'Missão, visão e valores como base do plano (GPD) e topo do mapa estratégico (BSC).',
  },
  {
    n: 3, titulo: 'Mapa estratégico',
    paraQueServe: 'Organizar os objetivos em quatro perspectivas e mostrar como um sustenta o outro.',
    quemParticipa: 'Quem decide prioriza; o time propõe objetivos.',
    tempo: '1 a 2 horas.',
    oQueOSistemaTraz: ['As quatro perspectivas (Financeira, Clientes, Processos, Pessoas)', 'As ligações causa → efeito entre objetivos'],
    passoAPasso: ['Para cada perspectiva, escreva de 1 a 3 objetivos', 'Ligue os de baixo (Pessoas/Processos) aos de cima (Clientes/Financeira)', 'Dê um código curto a cada objetivo (F1, C1...)'],
    perguntas: ['O que precisa dar certo nas pessoas e nos processos para o cliente e o resultado melhorarem?'],
    oQueSai: ['Mapa com objetivos nas 4 perspectivas e as ligações entre eles'],
    prontoQuando: 'Há pelo menos um objetivo em cada uma das quatro perspectivas.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Pessoas: reduzir rotatividade → Processos: menos parada de linha → Financeira: mais @/dia.' },
      { ramo: 'Serviços', texto: 'Processos: reduzir retrabalho → Clientes: NPS maior → Financeira: churn menor.' },
    ],
    metodo: 'Mapa estratégico em quatro perspectivas e relações de causa e efeito (BSC).',
  },
  {
    n: 4, titulo: 'Metas e KPIs',
    paraQueServe: 'Dar um número e um prazo a cada objetivo, para saber se está dando certo.',
    quemParticipa: 'Quem decide aprova a meta; quem preenche traz a linha de base.',
    tempo: '1 a 2 horas.',
    oQueOSistemaTraz: ['Indicadores do catálogo ligados ao objetivo', 'Linha de base dos últimos 12 meses e a meta do ano'],
    passoAPasso: ['Para cada objetivo, escolha 1 ou 2 indicadores', 'Olhe a linha de base e defina a meta do ano', 'Diga se maior é melhor ou menor é melhor'],
    perguntas: ['Qual número prova que o objetivo foi atingido?', 'A meta é ousada e possível ao mesmo tempo?'],
    oQueSai: ['Metas do ano por objetivo, com indicador e sentido'],
    prontoQuando: 'Todo objetivo tem ao menos um indicador com meta.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'R$/@: base 312 → meta 330. Devolução: base 1,8% → meta 1,2% (menor é melhor).' },
      { ramo: 'Comércio', texto: 'Ticket médio: base R$ 480 → meta R$ 540.' },
    ],
    metodo: 'Metas SMART (específicas, mensuráveis, com prazo) ligadas aos indicadores do BSC.',
  },
  {
    n: 5, titulo: 'Premissas e cenários',
    paraQueServe: 'Combinar as apostas do ano (preços, câmbio, reajustes) e testar o que muda o resultado.',
    quemParticipa: 'Controladoria e direção.',
    tempo: '1 hora.',
    oQueOSistemaTraz: ['Campos de premissa por cenário (base, otimista, cauteloso)', 'Sensibilidade: quanto cada premissa mexe na margem'],
    passoAPasso: ['Liste as premissas que mais pesam no seu ramo', 'Defina um valor para cada cenário', 'Veja o impacto na margem antes de escolher o cenário base'],
    perguntas: ['Quais três números, se mudarem, viram o ano de cabeça para baixo?'],
    oQueSai: ['Cenários com premissas e o cenário base escolhido'],
    prontoQuando: 'Há um cenário base com premissas registradas.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Arroba, dólar e diesel por cenário; "+R$ 10/@ → −R$ X de margem".' },
      { ramo: 'Indústria', texto: 'Aço, energia e dissídio; cenário base no meio.' },
    ],
    metodo: 'Premissas e análise de cenários; sensibilidade das variáveis-chave.',
  },
  {
    n: 6, titulo: 'Plano de volumes (S&OP)',
    paraQueServe: 'Alinhar quanto vamos vender, produzir e comprar, mês a mês, sem descasar as áreas.',
    quemParticipa: 'Comercial, produção e suprimentos.',
    tempo: '1 a 2 horas.',
    oQueOSistemaTraz: ['Plano de vendas → produção → compras conectados', 'Equilíbrio por família/produto, mês a mês'],
    passoAPasso: ['Projete as vendas por família e mês', 'Converta em produção e em compras', 'Ajuste onde a conta não fecha'],
    perguntas: ['O que o comercial promete bate com o que a fábrica consegue?'],
    oQueSai: ['Plano de volumes mensal integrado'],
    prontoQuando: 'Vendas, produção e compras estão conciliadas por mês.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Equilíbrio de carcaça por corte; compra de gado casada ao abate planejado.' },
      { ramo: 'Comércio', texto: 'Curva de vendas por linha; pedido de compra antecipado na alta.' },
    ],
    metodo: 'Planejamento integrado de vendas e operações (S&OP).',
  },
  {
    n: 7, titulo: 'Capacidade × necessidade',
    paraQueServe: 'Ver se a estrutura aguenta o plano de volumes ou onde vai faltar.',
    quemParticipa: 'Produção e engenharia.',
    tempo: '1 hora.',
    oQueOSistemaTraz: ['Capacidade instalada × necessidade do S&OP', 'O gargalo em destaque, com as opções'],
    passoAPasso: ['Compare a necessidade do plano com a capacidade atual', 'Marque os meses de gargalo', 'Liste as saídas (turno extra, terceirizar, investir)'],
    perguntas: ['Em que mês a demanda passa da nossa capacidade?'],
    oQueSai: ['Mapa de gargalos e as opções para cada um'],
    prontoQuando: 'Os meses de gargalo estão identificados com uma saída para cada.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Câmara fria no limite em julho → turno extra ou locação.' },
      { ramo: 'Indústria', texto: 'Prensa gargalo no 2º semestre → terceirizar parte.' },
    ],
    metodo: 'Capacidade × necessidade do S&OP; teoria das restrições (gargalo).',
  },
  {
    n: 8, titulo: 'Pessoas',
    paraQueServe: 'Dimensionar o time que o plano exige e projetar a folha, sem surpresa.',
    quemParticipa: 'RH e líderes de área.',
    tempo: '1 hora.',
    oQueOSistemaTraz: ['Quadro por setor a partir da necessidade (HH)', 'Admissões e folha projetada mês a mês'],
    passoAPasso: ['Converta a necessidade de produção em quadro por setor', 'Planeje admissões e treinamentos', 'Projete a folha pelo quadro'],
    perguntas: ['Quantas pessoas, com qual qualificação, em cada mês?'],
    oQueSai: ['Quadro de pessoal e folha projetada'],
    prontoQuando: 'O quadro por setor e a folha projetada estão definidos.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Mais 8 na desossa no pico; treinamento antes da alta.' },
      { ramo: 'Serviços', texto: 'Dois consultores a mais no 2º trimestre conforme a carteira.' },
    ],
    metodo: 'Dimensionamento por necessidade (HH) e projeção de folha.',
  },
  {
    n: 9, titulo: 'Investimentos (CAPEX)',
    paraQueServe: 'Decidir onde colocar dinheiro de longo prazo e provar que o retorno vale.',
    quemParticipa: 'Direção e controladoria.',
    tempo: '1 hora.',
    oQueOSistemaTraz: ['Lista de investimentos com payback, VPL e TIR', 'A depreciação que entra no orçamento'],
    passoAPasso: ['Liste os investimentos candidatos', 'Calcule retorno e prazo de cada um', 'Priorize pelos que pagam o plano'],
    perguntas: ['Em quanto tempo esse investimento se paga?', 'Ele destrava um gargalo ou uma meta?'],
    oQueSai: ['Carteira de investimentos priorizada'],
    prontoQuando: 'Cada investimento tem retorno calculado e uma decisão (entra/não entra).',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Nova câmara fria: payback 2,5 anos, destrava o gargalo de julho.' },
      { ramo: 'Indústria', texto: 'Prensa nova: TIR acima do custo de capital.' },
    ],
    metodo: 'Avaliação de investimentos: payback, valor presente líquido (VPL) e TIR.',
  },
  {
    n: 10, titulo: 'Orçamento',
    paraQueServe: 'Transformar tudo em números financeiros: DRE, caixa e ponto de equilíbrio.',
    quemParticipa: 'Controladoria consolida; direção aprova.',
    tempo: '1 a 2 horas.',
    oQueOSistemaTraz: ['DRE projetado mensal, fluxo de caixa e ponto de equilíbrio', 'Comparação com o realizado quando o ano começar'],
    passoAPasso: ['Monte o orçamento partindo do que cada iniciativa exige (base zero)', 'Consolide em DRE e caixa mensal', 'Cheque o ponto de equilíbrio e ajuste'],
    perguntas: ['O plano cabe no caixa em todos os meses?', 'Qual o faturamento mínimo para não ter prejuízo?'],
    oQueSai: ['Orçamento anual: DRE, caixa e ponto de equilíbrio'],
    prontoQuando: 'DRE e caixa fecham mês a mês sem furo de caixa.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Caixa aperta em agosto → antecipar recebíveis ou segurar compra.' },
      { ramo: 'Comércio', texto: 'Ponto de equilíbrio em R$ X/mês; metas acima disso.' },
    ],
    metodo: 'Orçamento base zero; DRE projetada, fluxo de caixa e ponto de equilíbrio.',
  },
  {
    n: 11, titulo: 'Plano de ação',
    paraQueServe: 'Quebrar os objetivos em iniciativas e ações com dono, prazo e como fazer.',
    quemParticipa: 'Cada dono de ação; o facilitador acompanha.',
    tempo: 'Contínuo durante o ano.',
    oQueOSistemaTraz: ['Iniciativas 5W2H ligadas ao objetivo e ao indicador', 'Status e atraso de cada ação'],
    passoAPasso: ['Para cada objetivo, crie as iniciativas', 'Em cada ação defina o quê, quem, quando, como', 'Acompanhe status e atraso nas reuniões'],
    perguntas: ['Quem é o dono de cada ação e até quando?'],
    oQueSai: ['Plano de ação 5W2H por objetivo'],
    prontoQuando: 'Todo objetivo prioritário tem ao menos uma ação com dono e prazo.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Reduzir devolução: ação de inspeção na expedição, dona a qualidade, até março.' },
      { ramo: 'Serviços', texto: 'Reduzir churn: ligação de pós-venda no 30º dia, dono o CS.' },
    ],
    metodo: 'Desdobramento em ações 5W2H (GPD); acompanhamento do PDCA.',
  },
  {
    n: 12, titulo: 'Aprovar e acompanhar',
    paraQueServe: 'Fechar a versão do plano e acompanhar orçado × realizado o ano todo.',
    quemParticipa: 'Quem decide aprova; o time acompanha mês a mês.',
    tempo: '1 hora para aprovar; depois, reuniões mensais.',
    oQueOSistemaTraz: ['A baseline aprovada (versão congelada)', 'Orçado × realizado mensal e a tendência (forecast)'],
    passoAPasso: ['Revise o plano inteiro no último encontro', 'Aprove a baseline', 'Marque a reunião mensal de acompanhamento'],
    perguntas: ['Todos assumem as metas e as ações?', 'Quando e como vamos revisar?'],
    oQueSai: ['Plano aprovado e rotina de acompanhamento'],
    prontoQuando: 'A baseline está aprovada e a primeira reunião mensal marcada.',
    exemplos: [
      { ramo: 'Abatedouro', texto: 'Aprovação na diretoria; acompanhamento na 1ª semana de cada mês.' },
      { ramo: 'Indústria', texto: 'Baseline congelada; forecast revisto a cada trimestre.' },
    ],
    metodo: 'Aprovação da baseline e ciclo de acompanhamento (verificar e agir do PDCA).',
  },
]

export type EncontroRoteiro = { codigo: string; titulo: string; objetivo: string; etapas: number[]; entrega: string }

// Calendário sugerido — do primeiro alinhamento à aprovação. Serve de pauta pronta para cada reunião.
export const ENCONTROS: EncontroRoteiro[] = [
  { codigo: 'E1', titulo: 'Diagnóstico', objetivo: 'Ler os 12 meses e montar a FOFA.', etapas: [1], entrega: 'FOFA com evidência e ambiente externo.' },
  { codigo: 'E2', titulo: 'Rumo', objetivo: 'Fechar identidade e mapa estratégico.', etapas: [2, 3], entrega: 'Missão/visão/valores e mapa nas 4 perspectivas.' },
  { codigo: 'E3', titulo: 'Metas', objetivo: 'Definir metas e KPIs por objetivo.', etapas: [4], entrega: 'Metas do ano com indicador e sentido.' },
  { codigo: 'E4', titulo: 'Volumes', objetivo: 'Premissas, cenários e plano de volumes.', etapas: [5, 6], entrega: 'Cenário base e plano de volumes mensal.' },
  { codigo: 'E5', titulo: 'Estrutura', objetivo: 'Capacidade, pessoas e investimentos.', etapas: [7, 8, 9], entrega: 'Gargalos, quadro de pessoal e CAPEX.' },
  { codigo: 'E6', titulo: 'Orçamento', objetivo: 'Consolidar DRE, caixa e equilíbrio.', etapas: [10], entrega: 'Orçamento anual fechado.' },
  { codigo: 'E7', titulo: 'Aprovação', objetivo: 'Rever, aprovar a baseline e combinar o acompanhamento.', etapas: [11, 12], entrega: 'Plano aprovado e rotina mensal.' },
]

export type FasePDCA = { fase: string; o_que: string; etapas: number[] }

// O planejamento é um ciclo PDCA: planejar (etapas), executar (plano de ação), verificar e agir (acompanhamento).
export const PDCA: FasePDCA[] = [
  { fase: 'Planejar (P)', o_que: 'Diagnóstico, rumo, metas e orçamento.', etapas: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  { fase: 'Executar (D)', o_que: 'Rodar o plano de ação com dono e prazo.', etapas: [11] },
  { fase: 'Verificar (C)', o_que: 'Orçado × realizado e metas nas reuniões mensais.', etapas: [12] },
  { fase: 'Agir (A)', o_que: 'Corrigir o rumo e alimentar o próximo ciclo.', etapas: [12] },
]

export function roteiroDa(n: number): RoteiroEtapa | undefined {
  return ROTEIRO.find((r) => r.n === n)
}
// Próxima etapa ainda não concluída (para o card "Próximo passo").
export function proximaEtapa(concluidas: number[]): RoteiroEtapa {
  const feitas = new Set(concluidas)
  return ROTEIRO.find((r) => !feitas.has(r.n)) ?? ROTEIRO[ROTEIRO.length - 1]
}
