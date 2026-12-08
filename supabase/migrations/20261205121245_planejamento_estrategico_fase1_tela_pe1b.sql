-- PR PE-1b (CEO 02/12) — tela da jornada guiada do Planejamento estratégico (Fase 1).
-- Aditiva/idempotente (RD-52). NÃO toca dado de cliente. Empilha sobre a fundação (044946) e os savers (044947/045045/051045).
-- 1) Liga o menu da Indústria agora que a rota existe (a fundação entrou com ativo=false para não dar 404).
-- 2) Marca o estado real da tela como 'parcial' (Fase 1 cobre identidade/FOFA/mapa/metas; diagnóstico automático,
--    FOFA por IA, desdobramento mês a mês e iniciativas automáticas são a próxima fatia do banco).
-- 3) Ajuda "?" (RD-95) dos campos novos da tela — alias de 8 colunas (chave..ordem) + rota/vertical/status fixos,
--    exatamente como a fundação (o deploy já quebrou por alias errado). ON CONFLICT (chave) DO NOTHING: idempotente.

-- 1) MENU
UPDATE public.module_catalog SET ativo = true WHERE id = 'industrial_planejamento';

-- 2) ESTADO DA TELA
UPDATE public.system_screens SET estado_real = 'parcial'
WHERE id IN ('industrial_planejamento', 'compartilhado_planejamento');

-- 3) AJUDA "?" DOS CAMPOS NOVOS
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/_compartilhado/planejamento', 'industrial', 'publicado'
FROM (VALUES
 ('pe.swot.texto', 'Diagnóstico', 'Ponto da FOFA',
  'A força, fraqueza, oportunidade ou ameaça, em uma frase curta e concreta.',
  'Monta a FOFA que sustenta os objetivos do mapa estratégico.',
  'Concentração alta nos 10 maiores clientes.',
  'Escrever um parágrafo: a FOFA é feita de pontos curtos.',
  30),
 ('pe.ambiente.dimensao', 'Diagnóstico', 'Dimensão do ambiente',
  'A que área o fator externo pertence: econômico, político, mercado, concorrência, fornecedores, legal e outras.',
  'Organiza o ambiente externo para ninguém esquecer uma frente.',
  'Preço da arroba = Econômico.',
  'Pôr tudo como "mercado": separar ajuda a enxergar.',
  31),
 ('pe.ambiente.fator', 'Diagnóstico', 'Fator externo',
  'O que, fora da empresa, pode ajudar ou atrapalhar o plano.',
  'Entra na análise de cenários e nas ameaças/oportunidades da FOFA.',
  'Arroba do boi em alta na entressafra.',
  'Descrever um problema interno aqui: isto é ambiente externo.',
  32),
 ('pe.identidade.visao_prazo', 'Identidade', 'Prazo da visão',
  'O horizonte da visão (até quando a empresa quer chegar lá).',
  'Dá um prazo claro para a visão virar meta.',
  '2027–2030.',
  'Deixar sem prazo: a visão precisa de um horizonte.',
  33),
 ('pe.identidade.proposta_valor', 'Identidade', 'Proposta de valor',
  'Por que o cliente escolhe a empresa — o que ela entrega melhor que os outros.',
  'Guia os objetivos de clientes no mapa estratégico.',
  'Carne com rastreabilidade e entrega no prazo combinado.',
  'Repetir a missão: a proposta é sobre o cliente, não sobre a empresa.',
  34),
 ('pe.objetivo.titulo', 'Mapa estratégico', 'Objetivo',
  'O que a empresa quer alcançar nessa perspectiva, em uma frase de resultado.',
  'É a linha do mapa estratégico que os KPIs vão medir.',
  'Aumentar a margem por arroba.',
  'Escrever uma tarefa em vez de um resultado (tarefa é ação, não objetivo).',
  35),
 ('pe.kpi.peso', 'Metas e KPIs', 'Peso',
  'Quanto este indicador vale no objetivo quando há mais de um (deixe 1 se todos valem igual).',
  'Equilibra a nota do objetivo entre vários indicadores.',
  'Rendimento com peso 2 e devolução com peso 1.',
  'Somar pesos que não fazem sentido: use números simples (1, 2, 3).',
  36)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
