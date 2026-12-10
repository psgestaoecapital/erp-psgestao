-- Gestão Empresarial · Fiscal · RD-107 · NT 2026.005 v1.01 (Simples Nacional no RTC) · PL_010i v1.02.
-- PR D fatia 2: origem do cAtivSN (I17d, código de atividade do Simples Nacional por item) no cadastro do produto.
-- Norma: docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf (item 2.2 e leiaute I17d).
-- Domínio fechado pelo XSD oficial do pacote: docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd
-- (enumeração 01, 02, 03, 04, 90). Agente code-desenvolvedor-3 (faixa :35).
--
-- PROVA (RD-38, lida no banco antes desta migration):
--   * erp_produtos não tem coluna codigo_atividade_simples (information_schema.columns);
--   * a chave de ajuda cadastros.produtos.atividade_simples não existe em erp_ajuda_campo.
--
-- SEGURANÇA / ESCOPO:
--   * ADITIVA e IDEMPOTENTE: ADD COLUMN IF NOT EXISTS, nullable, SEM default — nenhuma linha existente muda
--     (o ERP não deduz o código; a empresa escolhe, RD-107 item 2). CHECK só aceita o domínio do XSD ou NULL.
--   * RLS/policies de erp_produtos inalteradas (a coluna herda as da tabela). Nenhum dado de cliente alterado.
--   * Ajuda RD-95: INSERT ... ON CONFLICT DO NOTHING. RD-100: nenhum nome de sistema de terceiro.

ALTER TABLE public.erp_produtos
  ADD COLUMN IF NOT EXISTS codigo_atividade_simples text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'erp_produtos_codigo_atividade_simples_chk'
      AND conrelid = 'public.erp_produtos'::regclass
  ) THEN
    ALTER TABLE public.erp_produtos
      ADD CONSTRAINT erp_produtos_codigo_atividade_simples_chk
      CHECK (codigo_atividade_simples IS NULL OR codigo_atividade_simples IN ('01','02','03','04','90'))
      NOT VALID;
  END IF;
END $$;
-- Coluna nova = toda linha é NULL; validar é imediato e não trava a tabela por tempo relevante.
ALTER TABLE public.erp_produtos VALIDATE CONSTRAINT erp_produtos_codigo_atividade_simples_chk;

COMMENT ON COLUMN public.erp_produtos.codigo_atividade_simples IS
  'cAtivSN (I17d) da NF-e/NFC-e · NT 2026.005 v1.01 · domínio do XSD PL_010i v1.02: 01, 02, 03, 04, 90. '
  'Informado só por emitente do Simples Nacional (CRT 1/2) ou com opção pendente. NULL = não informado; o ERP não deduz.';

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES (
  'cadastros.produtos.atividade_simples', 'Produto · Fiscal', 'Atividade no Simples Nacional',
  'Só para empresa do Simples Nacional: escolha a atividade deste produto na tabela da nota fiscal (01 revenda ou venda de mercadoria industrializada pela empresa · 02 demais bens sem ICMS · 03 e 04 industrialização incentivada na Zona Franca de Manaus · 90 operação não tributável). Na dúvida, confirme com o seu contador.',
  'A partir de 14/12/2026 a nota da empresa do Simples informa, em cada item, o código de atividade (NT 2026.005), usado no cálculo do IBS e da CBS do Simples. O sistema não escolhe por você: o código sai daqui.',
  'Loja do Simples que revende tinta: 01.',
  'Deixar em branco em empresa do Simples: o item sai sem o código. Empresa do Lucro Presumido ou Real não preenche (o campo não vai na nota).',
  14, '/dashboard/cadastros/produtos', 'gestao_empresarial', 'publicado'
)
ON CONFLICT (chave) DO NOTHING;
