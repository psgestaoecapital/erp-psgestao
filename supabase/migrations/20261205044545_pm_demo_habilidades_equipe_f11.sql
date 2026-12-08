-- P&M · Tela 121 (Habilidades e alocação) · F9/F11 (auditoria Eng. Chefe 02/12, erp_contexto_projeto bce6fe9a).
-- Achado F11: a DEMO da P&M não tinha NENHUMA habilidade cadastrada na equipe, então a tela "Habilidades e
-- alocação" e a sugestão de quem alocar ficavam vazias — a alocação não era demonstrável.
-- Esta migration SÓ-DEMO semeia habilidades coerentes para os 4 membros da equipe da agência DEMO, para a
-- jornada de alocação ficar demonstrável. Nível segue a régua da tela: 1 Básico · 2 Intermediário · 3 Avançado.
--
-- Segurança: SÓ-DEMO. Toda escrita é guardada DUAS vezes — pela companies.is_demo = true E pelo id fixo da DEMO
-- da P&M (b0700000-0000-4000-a000-000000000002). Não cria nem altera estrutura; não toca dado de empresa real.
-- A chave da habilidade é o par (equipe_id, habilidade), então se um membro for renomeado depois (limpeza F9) a
-- habilidade continua válida (é presa ao id do membro, não ao nome).
-- Aditiva e idempotente: WHERE NOT EXISTS por (equipe_id, habilidade) ativa — re-rodar não duplica.
-- RLS/anon da agency_equipe_habilidade já definidas (SELECT por company_id; escrita via RPC com guarda).

WITH demo AS (
  SELECT e.id AS equipe_id, e.nome, e.cargo
  FROM public.agency_equipe e
  JOIN public.companies co ON co.id = e.company_id AND co.is_demo = true
  WHERE e.company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
    AND e.excluido_em IS NULL
),
map(padrao_nome, padrao_cargo, habilidade, nivel) AS (
  VALUES
    ('%designer%'::text, '%design%'::text, 'Design gráfico', 3),
    ('%designer%',       '%design%',       'Edição de vídeo', 2),
    ('%designer%',       '%design%',       'Ilustração', 2),
    ('%social%',         '%social%',       'Social media', 3),
    ('%social%',         '%social%',       'Copywriting', 2),
    ('%social%',         '%social%',       'Gestão de tráfego', 2),
    ('%assistente%',     '%atend%',        'Atendimento ao cliente', 3),
    ('%assistente%',     '%atend%',        'Planejamento de conteúdo', 2),
    (NULL,               '%diret%',        'Direção de arte', 3),
    (NULL,               '%diret%',        'Estratégia de marca', 3)
)
INSERT INTO public.agency_equipe_habilidade (company_id, equipe_id, habilidade, nivel)
SELECT 'b0700000-0000-4000-a000-000000000002'::uuid, d.equipe_id, m.habilidade, m.nivel
FROM demo d
JOIN map m ON ((m.padrao_nome  IS NOT NULL AND d.nome  ILIKE m.padrao_nome)
            OR (m.padrao_cargo IS NOT NULL AND d.cargo ILIKE m.padrao_cargo))
WHERE NOT EXISTS (
  SELECT 1 FROM public.agency_equipe_habilidade h
  WHERE h.equipe_id = d.equipe_id AND h.habilidade = m.habilidade AND h.excluido_em IS NULL
);
