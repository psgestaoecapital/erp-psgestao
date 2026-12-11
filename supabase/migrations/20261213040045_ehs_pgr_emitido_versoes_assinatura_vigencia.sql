-- PS EHS · M2 Gerenciamento de riscos ocupacionais (GRO e PGR, NR-1)
-- Requisito do blueprint vivo (vertical 'ehs', tela 2 /dashboard/ehs/matriz · req f2f08945):
--   "PGR emitido: Versões, assinatura e vigência"
--
-- Esta fatia entrega o BACKEND do documento PGR emitido: cada versão do Programa de
-- Gerenciamento de Riscos (NR-1) com elaborador/responsável técnico, datas de emissão e
-- VIGÊNCIA (início/fim), situação (rascunho/emitido/vigente/substituída/revogada) e os dados
-- da ASSINATURA (quem assinou, cargo, data e a referência do documento assinado). A UI na tela
-- /dashboard/ehs/matriz (listar versões, abrir o emitido vigente) vem na próxima fatia -> por
-- isso o blueprint fica 'parcial' (RD-38: só o que realmente entregou).
--
-- Company-scoped (RLS por empresa via get_user_company_ids(), mesmo padrão de ehs_cipa / ehs_apr).
-- ADITIVA: 1 tabela nova, RLS ligada, REVOKE anon, exclusão rastreável (RD-98 p4: quem + quando +
-- motivo, sem apagar) e SEED FICTÍCIO só na DEMO EHS (b0700000-...-000b). Não toca nenhuma
-- estrutura existente. Nenhum dado de cliente real. Sem coluna de salário/custo (sem GRANT por coluna).

-- 1) Tabela ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ehs_pgr (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL,
  versao               integer NOT NULL DEFAULT 1,       -- nº sequencial da versão do PGR por empresa
  titulo               text NOT NULL,                    -- identificação do documento (ex.: "PGR 2026 · Unidade Matriz")
  abrangencia          text,                             -- unidade/estabelecimento/setor abrangido
  elaborado_por        text,                             -- responsável técnico que elaborou (nome)
  elaborado_registro   text,                             -- registro profissional do responsável (ex.: CREA/MTE), opcional
  emitido_em           date,                             -- data de emissão da versão
  vigencia_inicio      date,                             -- início da vigência
  vigencia_fim         date,                             -- fim da vigência (NR-1: revisão a cada 2 anos ou por gatilho)
  situacao             text NOT NULL DEFAULT 'rascunho'
                         CHECK (situacao IN ('rascunho','emitido','vigente','substituido','revogado')),
  -- Assinatura do documento emitido
  assinado             boolean NOT NULL DEFAULT false,
  assinado_por_nome    text,                             -- quem assinou (nome)
  assinado_cargo       text,                             -- cargo/função de quem assinou
  assinado_em          date,                             -- data da assinatura
  assinatura_ref       text,                             -- referência/hash do documento assinado (evidência)
  arquivo_ref          text,                             -- referência do PDF/arquivo do PGR emitido
  observacao           text,
  ativo                boolean NOT NULL DEFAULT true,
  -- Exclusão rastreável (RD-98 p4): desativar guarda quem/quando/por quê, sem apagar o histórico.
  excluido_em          timestamptz,
  excluido_por         uuid,
  excluido_motivo      text,
  criado_por           uuid DEFAULT auth.uid(),
  criado_em            timestamptz NOT NULL DEFAULT now(),
  atualizado_em        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ehs_pgr_empresa   ON public.ehs_pgr (company_id, ativo, vigencia_fim);
CREATE INDEX IF NOT EXISTS idx_ehs_pgr_situacao  ON public.ehs_pgr (company_id, situacao);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ehs_pgr_empresa_versao ON public.ehs_pgr (company_id, versao) WHERE ativo;

-- 2) RLS por empresa (mesmo padrão de ehs_cipa: get_user_company_ids()) ───────────────────────────────
ALTER TABLE public.ehs_pgr ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ehs_pgr_select ON public.ehs_pgr;
DROP POLICY IF EXISTS ehs_pgr_insert ON public.ehs_pgr;
DROP POLICY IF EXISTS ehs_pgr_update ON public.ehs_pgr;
DROP POLICY IF EXISTS ehs_pgr_delete ON public.ehs_pgr;
CREATE POLICY ehs_pgr_select ON public.ehs_pgr FOR SELECT
  USING (company_id IN (SELECT get_user_company_ids()));
CREATE POLICY ehs_pgr_insert ON public.ehs_pgr FOR INSERT
  WITH CHECK (company_id IN (SELECT get_user_company_ids()));
CREATE POLICY ehs_pgr_update ON public.ehs_pgr FOR UPDATE
  USING (company_id IN (SELECT get_user_company_ids()))
  WITH CHECK (company_id IN (SELECT get_user_company_ids()));
CREATE POLICY ehs_pgr_delete ON public.ehs_pgr FOR DELETE
  USING (company_id IN (SELECT get_user_company_ids()));

REVOKE ALL ON public.ehs_pgr FROM anon;
REVOKE ALL ON public.ehs_pgr FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ehs_pgr TO authenticated;
GRANT ALL ON public.ehs_pgr TO service_role;

-- 3) Ajuda de campo (RD-95) — chaves da seção "PGR emitido" da tela /dashboard/ehs/matriz ─────────────
--    Semeadas agora para a próxima fatia (UI) já nascer com o "?" em todo campo.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ehs.pgr.versao','/dashboard/ehs/matriz','PGR emitido','Versão',
   'O número da versão do PGR. A primeira é 1; cada revisão vira uma versão nova.',
   'Mantém o histórico de revisões do programa e indica qual é a atual.',
   '"1" na emissão inicial; "2" na primeira revisão.',
   'Reusar o mesmo número ao revisar e perder o histórico.',
   'compliance',10,1,'publicado'),
  ('ehs.pgr.titulo','/dashboard/ehs/matriz','PGR emitido','Título',
   'Identifique o documento (ano e unidade/estabelecimento abrangido).',
   'Ajuda a achar e reconhecer o PGR entre as versões e unidades.',
   '"PGR 2026 · Unidade Matriz".',
   'Dar títulos iguais a documentos de unidades diferentes.',
   'compliance',20,1,'publicado'),
  ('ehs.pgr.abrangencia','/dashboard/ehs/matriz','PGR emitido','Abrangência',
   'Informe a unidade, estabelecimento ou setores cobertos por esta versão.',
   'Deixa claro o alcance do programa (uma planta pode ter mais de um PGR).',
   '"Planta de Abate — setores de produção e expedição".',
   'Emitir um PGR sem dizer o que ele cobre.',
   'compliance',30,1,'publicado'),
  ('ehs.pgr.elaborado_por','/dashboard/ehs/matriz','PGR emitido','Elaborado por',
   'Nome do responsável técnico que elaborou o PGR.',
   'Registra a autoria técnica exigida pela NR-1.',
   '"Eng. de Segurança do Trabalho responsável".',
   'Deixar sem responsável técnico identificado.',
   'compliance',40,1,'publicado'),
  ('ehs.pgr.elaborado_registro','/dashboard/ehs/matriz','PGR emitido','Registro do responsável',
   'Opcional: o registro profissional de quem elaborou (ex.: CREA, MTE).',
   'Guarda a evidência da habilitação do responsável para a fiscalização.',
   '"CREA-XX 000000".',
   'Confundir com a matrícula interna do colaborador.',
   'compliance',50,1,'publicado'),
  ('ehs.pgr.emitido_em','/dashboard/ehs/matriz','PGR emitido','Emitido em',
   'Data em que esta versão do PGR foi emitida.',
   'Marca quando o documento passou a valer como emitido.',
   'A data da assinatura do responsável técnico.',
   'Informar a data de criação do rascunho em vez da emissão.',
   'compliance',60,1,'publicado'),
  ('ehs.pgr.vigencia_inicio','/dashboard/ehs/matriz','PGR emitido','Início da vigência',
   'Data em que o PGR começa a valer.',
   'Base para controlar a validade do programa.',
   'Normalmente a data de emissão.',
   'Deixar o início em branco e não saber desde quando o PGR vale.',
   'compliance',70,1,'publicado'),
  ('ehs.pgr.vigencia_fim','/dashboard/ehs/matriz','PGR emitido','Fim da vigência',
   'Data em que o PGR precisa ser revisado (NR-1: no máximo a cada 2 anos, ou antes por mudança/acidente).',
   'Dispara o alerta de revisão antes de o programa vencer.',
   'Dois anos após o início, salvo revisão por gatilho.',
   'Perder o prazo de revisão por não registrar o fim da vigência.',
   'compliance',80,1,'publicado'),
  ('ehs.pgr.situacao','/dashboard/ehs/matriz','PGR emitido','Situação',
   'A situação da versão: rascunho, emitido, vigente, substituído ou revogado.',
   'Diz de relance qual versão está valendo hoje.',
   '"Vigente" para a versão atual; "Substituído" para a anterior.',
   'Deixar duas versões como "vigente" ao mesmo tempo.',
   'compliance',90,1,'publicado'),
  ('ehs.pgr.assinado','/dashboard/ehs/matriz','PGR emitido','Assinado',
   'Marque quando o documento emitido foi assinado pelo responsável.',
   'Separa o que é documento formalizado do que ainda é rascunho.',
   'Marcar após o responsável técnico assinar o PGR.',
   'Tratar como emitido um PGR que ninguém assinou.',
   'compliance',100,1,'publicado'),
  ('ehs.pgr.assinado_por_nome','/dashboard/ehs/matriz','PGR emitido','Assinado por',
   'Nome de quem assinou o documento emitido.',
   'Guarda a evidência de quem formalizou o programa.',
   'O nome do responsável técnico ou do representante legal.',
   'Deixar sem o nome de quem assinou.',
   'compliance',110,1,'publicado'),
  ('ehs.pgr.assinado_cargo','/dashboard/ehs/matriz','PGR emitido','Cargo de quem assinou',
   'Opcional: o cargo ou função de quem assinou.',
   'Contextualiza a assinatura (responsável técnico, diretor etc.).',
   '"Engenheiro de Segurança do Trabalho".',
   'Confundir o cargo com o registro profissional.',
   'compliance',120,1,'publicado'),
  ('ehs.pgr.assinado_em','/dashboard/ehs/matriz','PGR emitido','Data da assinatura',
   'Data em que o documento foi assinado.',
   'Registra quando a formalização aconteceu.',
   'A data que consta na assinatura do PGR.',
   'Informar a data de emissão quando a assinatura foi em outro dia.',
   'compliance',130,1,'publicado'),
  ('ehs.pgr.assinatura_ref','/dashboard/ehs/matriz','PGR emitido','Referência da assinatura',
   'Opcional: a referência, protocolo ou código do documento assinado.',
   'Liga o registro ao documento assinado guardado (evidência).',
   '"PGR-2026-ASS-0001".',
   'Deixar sem referência e depois não achar o documento assinado.',
   'compliance',140,1,'publicado'),
  ('ehs.pgr.arquivo_ref','/dashboard/ehs/matriz','PGR emitido','Arquivo do PGR',
   'Opcional: a referência do arquivo/PDF do PGR emitido.',
   'Deixa à mão o documento completo para consulta e fiscalização.',
   'O nome ou link do PDF guardado.',
   'Esquecer de anexar o PDF do programa emitido.',
   'compliance',150,1,'publicado'),
  ('ehs.pgr.observacao','/dashboard/ehs/matriz','PGR emitido','Observação',
   'Opcional: qualquer observação sobre a versão (motivo da revisão, ressalvas).',
   'Guarda o contexto da versão para quem for consultar depois.',
   '"Revisão por mudança de layout do setor de abate".',
   'Registrar a observação e esquecer de atualizar a situação.',
   'compliance',160,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo, o_que_preencher=EXCLUDED.o_que_preencher,
  para_que_serve=EXCLUDED.para_que_serve, exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum,
  vertical=EXCLUDED.vertical, ordem=EXCLUDED.ordem, status=EXCLUDED.status, atualizado_em=now();

-- 4) Blueprint vivo — refletir o que esta fatia atende (RD-38: UI na próxima fatia) ───────────────────
UPDATE public.blueprint_tela_requisito
   SET status_baseline='parcial',
       evidencia_baseline='Backend ehs_pgr (versões, elaborador, emissão/vigência, situação e assinatura) com RLS por empresa · /dashboard/ehs/matriz (UI de listagem/consulta na próxima fatia)'
 WHERE id='f2f08945-f241-462b-b16d-4abe1d198b44';

-- 5) SEED DE DEMONSTRAÇÃO — SÓ na DEMO EHS b0700000-...-000b (fictício; NUNCA cliente real) ────────────
INSERT INTO public.ehs_pgr
  (company_id, versao, titulo, abrangencia, elaborado_por, elaborado_registro, emitido_em,
   vigencia_inicio, vigencia_fim, situacao, assinado, assinado_por_nome, assinado_cargo, assinado_em,
   assinatura_ref, arquivo_ref, observacao)
SELECT v.company_id, v.versao, v.titulo, v.abrangencia, v.elaborado_por, v.elaborado_registro, v.emitido_em,
       v.vigencia_inicio, v.vigencia_fim, v.situacao, v.assinado, v.assinado_por_nome, v.assinado_cargo,
       v.assinado_em, v.assinatura_ref, v.arquivo_ref, v.observacao
FROM (VALUES
  ('b0700000-0000-4000-a000-00000000000b'::uuid, 1, 'PGR 2024 · Unidade Matriz', 'Planta de Abate e Expedição',
     'Responsável Técnico de Segurança', 'CREA (demonstração)', DATE '2024-11-01',
     DATE '2024-11-01', DATE '2026-10-31', 'substituido', true, 'Responsável Técnico de Segurança',
     'Engenheiro de Segurança do Trabalho', DATE '2024-11-01', 'PGR-2024-ASS-0001', 'pgr-2024-matriz.pdf',
     'Versão inicial — substituída pela revisão de 2026'),
  ('b0700000-0000-4000-a000-00000000000b'::uuid, 2, 'PGR 2026 · Unidade Matriz', 'Planta de Abate e Expedição',
     'Responsável Técnico de Segurança', 'CREA (demonstração)', DATE '2026-11-01',
     DATE '2026-11-01', (CURRENT_DATE + 540), 'vigente', true, 'Responsável Técnico de Segurança',
     'Engenheiro de Segurança do Trabalho', DATE '2026-11-01', 'PGR-2026-ASS-0002', 'pgr-2026-matriz.pdf',
     'Revisão bienal · vigente'),
  ('b0700000-0000-4000-a000-00000000000b'::uuid, 3, 'PGR 2026 · Unidade Filial (rascunho)', 'Centro de Distribuição',
     'Responsável Técnico de Segurança', NULL, NULL,
     NULL, NULL, 'rascunho', false, NULL, NULL, NULL, NULL, NULL,
     'Em elaboração para a nova filial — ainda não emitido')
) AS v(company_id, versao, titulo, abrangencia, elaborado_por, elaborado_registro, emitido_em,
       vigencia_inicio, vigencia_fim, situacao, assinado, assinado_por_nome, assinado_cargo, assinado_em,
       assinatura_ref, arquivo_ref, observacao)
WHERE NOT EXISTS (
  SELECT 1 FROM public.ehs_pgr e
   WHERE e.company_id = v.company_id AND e.versao = v.versao
);
