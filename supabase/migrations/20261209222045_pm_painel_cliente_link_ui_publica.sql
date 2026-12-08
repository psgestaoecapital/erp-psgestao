-- P&M · tela 122 (/dashboard/pm/painel-cliente) · req 10bb6cf1 fatia 3 (3b + 3c) — LINK PÚBLICO: leitura por token + UI
--
-- Fatia 3a (banco) já criou o ciclo de vida do link (tabela agency_painel_cliente_link + gerar/revogar/listar,
-- só authenticated) na migration 20261209221045 (PR #8021, F1 deste redo). Esta fatia FECHA o requisito 10bb6cf1 (o cliente vê o próprio
-- painel por um LINK): (3c) a leitura PÚBLICA por token — a única função aberta ao anon desta história — e as
-- chaves de "?" (RD-95) dos controles novos da tela de gestão (3b, no .tsx).
--
-- SEGURANÇA (igual ao aceite público do job, 20261108130240): a guarda NÃO é a empresa do usuário (o cliente é
-- anon e não tem empresa) — é o TOKEN OPACO (sha256, 64 chars). A função devolve APENAS o painel do token e só
-- dados que o cliente já veria no painel white-label (nome, marca para o cabeçalho, contagem de trabalhos/peças
-- no período); nunca lista outro cliente, nunca expõe os campos sensíveis do kit (termos, exemplos, observações).
-- Link revogado ou vencido não abre. O único write é atualizar ultimo_acesso_em do próprio link (trilha de acesso)
-- — por isso a função leva o escape consciente da régua de guarda (a guarda é o token). RD-38: as contagens vêm
-- das mesmas tabelas/consulta de fn_pm_painel_cliente_resumo, para o número público bater com o painel interno.
-- RD-52: arquivo em supabase/migrations + PR; versão acima da main e no máximo agora + 2 dias (faixa de segundos :45).

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3c) LEITURA PÚBLICA do painel por token (anon). Confere o token, recusa revogado/vencido, deriva empresa+cliente
--     da PRÓPRIA linha do link (nunca por parâmetro), calcula o resumo do período e devolve só a marca do cabeçalho.
--     Atualiza ultimo_acesso_em (trilha de acesso). Nada de outro cliente/empresa jamais sai daqui.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_pm_painel_por_token(p_token text, p_dias integer DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_link    agency_painel_cliente_link%ROWTYPE;
  v_comp    uuid;
  v_cli     uuid;
  v_dias    integer := GREATEST(1, LEAST(COALESCE(p_dias, 90), 365));
  v_desde   date;
  v_jobs    integer;
  v_pecas   integer;
  v_ultima  timestamptz;
  v_cliente text;
  v_agencia text;
  v_marca   agency_cliente_marca%ROWTYPE;
  v_cor     text := NULL;
  v_logo    text := NULL;
BEGIN
  IF p_token IS NULL OR length(p_token) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'invalido');
  END IF;

  SELECT * INTO v_link FROM agency_painel_cliente_link WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'nao_encontrado');
  END IF;
  IF v_link.revogado_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'revogado');
  END IF;
  IF v_link.expira_em IS NOT NULL AND v_link.expira_em < now() THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'vencido', 'expira_em', v_link.expira_em);
  END IF;

  v_comp := v_link.company_id;
  v_cli  := v_link.cliente_id;
  v_desde := (now() - make_interval(days => v_dias))::date;

  -- nome do cliente (só o deste link) e da agência (para o rodapé "painel mantido por …")
  SELECT COALESCE(NULLIF(nome_fantasia, ''), nome) INTO v_cliente
    FROM agency_clientes WHERE id = v_cli AND excluido_em IS NULL;
  IF v_cliente IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'nao_encontrado');
  END IF;
  SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) INTO v_agencia
    FROM companies WHERE id = v_comp;

  -- resumo do período — MESMA consulta de fn_pm_painel_cliente_resumo (para o número público bater com o interno)
  SELECT count(*) INTO v_jobs
    FROM agency_jobs
   WHERE company_id = v_comp AND cliente_id = v_cli AND created_at::date >= v_desde;

  SELECT count(*), max(pf.created_at) INTO v_pecas, v_ultima
    FROM agency_job_peca_final pf
   WHERE pf.company_id = v_comp AND pf.created_at::date >= v_desde
     AND pf.job_id IN (SELECT id FROM agency_jobs WHERE company_id = v_comp AND cliente_id = v_cli);

  -- marca do cabeçalho: só o 1º hex válido e a 1ª logo http(s) — nada dos campos sensíveis do kit
  SELECT * INTO v_marca FROM agency_cliente_marca WHERE cliente_id = v_cli;
  IF FOUND THEN
    SELECT c->>'hex' INTO v_cor
      FROM jsonb_array_elements(COALESCE(v_marca.cores, '[]'::jsonb)) c
     WHERE (c->>'hex') ~ '^#[0-9a-fA-F]{6}$' LIMIT 1;
    SELECT l->>'url' INTO v_logo
      FROM jsonb_array_elements(COALESCE(v_marca.logos, '[]'::jsonb)) l
     WHERE (l->>'url') ~* '^https?://' LIMIT 1;
  END IF;

  -- trilha de acesso do link (único write; guarda = token)
  -- ci-sem-guarda: fn_pm_painel_por_token — a guarda é o TOKEN opaco do link (cliente é anon, sem empresa);
  -- só grava o ultimo_acesso_em do PRÓPRIO link conferido, nunca por parâmetro de empresa/id.
  UPDATE agency_painel_cliente_link SET ultimo_acesso_em = now() WHERE id = v_link.id;

  RETURN jsonb_build_object(
    'ok', true,
    'cliente', v_cliente,
    'agencia', v_agencia,
    'dias', v_dias,
    'jobs', COALESCE(v_jobs, 0),
    'pecas', COALESCE(v_pecas, 0),
    'ultima_entrega', v_ultima,
    'expira_em', v_link.expira_em,
    'marca', jsonb_build_object('cor', v_cor, 'logo', v_logo)
  );
END;
$function$;

-- ci-allow-anon: rota PÚBLICA do painel do cliente (/p/painel/[token]) — o token é conferido no corpo e só o painel
-- do token é devolvido; é a única função desta história aberta a quem não está logado (consta de anon-funcoes-aprovadas.ts).
REVOKE ALL ON FUNCTION public.fn_pm_painel_por_token(text, integer) FROM public;
GRANT EXECUTE ON FUNCTION public.fn_pm_painel_por_token(text, integer) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3b) "?" (RD-95) dos controles novos da tela de gestão do link público (na page.tsx).
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.painel_cliente.link_secao', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Link público do painel',
   'Não preenche: aqui você gera e controla o link que o cliente abre para ver o próprio painel, sem precisar de login.',
   'Cria um endereço com uma chave secreta (token) que mostra ao cliente só o painel dele. Você pode dar prazo de validade, copiar para enviar e revogar quando quiser — o link revogado ou vencido para de abrir na hora.',
   'Gerar um link com validade de 30 dias e enviar ao cliente pelo WhatsApp para ele acompanhar os resultados do mês.',
   'O link mostra os mesmos números do painel interno; se o cliente vê "link não disponível", confira se ele foi revogado ou já venceu.',
   'pm', 10, 'publicado'),
  ('pm.painel_cliente.link_dias', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Validade do link',
   'Escolha por quantos dias o link deve funcionar (1 a 365). Depois desse prazo o link vence e para de abrir.',
   'Protege o acesso: o cliente vê o painel só durante o prazo combinado. Precisa de mais tempo? Gere um link novo (o anterior é revogado automaticamente — um link ativo por cliente).',
   '30 dias para acompanhar a campanha do mês; 90 para o trimestre.',
   'Gerar um link novo revoga o anterior; se já enviou o link antigo ao cliente, mande o novo.',
   'pm', 11, 'publicado'),
  ('pm.painel_cliente.link_gerar', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Gerar link',
   'Não preenche: é o botão que cria o link com a validade escolhida.',
   'Gera o endereço público do painel deste cliente. A chave só aparece neste momento — copie e envie na hora; depois a lista mostra a situação do link, mas não a chave de novo.',
   'Clicar em Gerar link, copiar o endereço e enviar ao cliente.',
   'Se perder o endereço sem copiar, gere outro — por segurança a chave não é mostrada de novo.',
   'pm', 12, 'publicado'),
  ('pm.painel_cliente.link_copiar', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Copiar link',
   'Não preenche: copia o endereço recém-gerado para a área de transferência.',
   'Facilita enviar o link ao cliente: copia o endereço completo para você colar no WhatsApp, e-mail ou mensagem.',
   'Copiar e colar o link na conversa com o cliente.',
   'Se o navegador bloquear a cópia automática, selecione o endereço mostrado e copie manualmente.',
   'pm', 13, 'publicado'),
  ('pm.painel_cliente.link_lista', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Links deste cliente',
   'Não preenche: é a lista dos links já gerados para este cliente, com a situação de cada um.',
   'Mostra quando o link foi criado, quando vence, se já foi revogado e quando o cliente abriu pela última vez — para você acompanhar e revogar o que não deve mais valer.',
   'Ver que o link ativo foi acessado ontem e vence em 20 dias.',
   'A chave (token) não aparece na lista por segurança; só a situação e as datas.',
   'pm', 14, 'publicado'),
  ('pm.painel_cliente.link_revogar', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Revogar link',
   'Não preenche: é o botão que invalida o link na hora.',
   'Corta o acesso do cliente ao painel por aquele link — útil se o endereço vazou ou o contrato encerrou. O link revogado nunca mais abre; se precisar, gere um novo.',
   'Revogar o link de um cliente que encerrou o contrato.',
   'A revogação é imediata e não tem volta; para dar acesso de novo, gere um link novo.',
   'pm', 15, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status;

COMMIT;
