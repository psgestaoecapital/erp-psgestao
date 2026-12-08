-- Tela 321 · Diário de obra / Visitas técnicas (req ab86a094 · Hub de Projetos)
-- Fatia BANCO do cronômetro da visita (iniciar/pausar/encerrar) + localização com
-- consentimento LGPD do próprio titular. A UI e a RPC de gravação (SECURITY DEFINER)
-- vêm em fatias seguintes; esta só prepara a estrutura.
--
-- ADITIVA PURA e IDEMPOTENTE: apenas ADD COLUMN IF NOT EXISTS; defaults constantes
-- (sem reescrita de tabela, sem backfill de dado de cliente). A tabela
-- public.projetos_obra_visita já tem RLS por company_id (policy projetos_obra_visita_ler)
-- e NÃO concede nada a anon — nenhuma policy/grant é alterada aqui.

ALTER TABLE public.projetos_obra_visita
  ADD COLUMN IF NOT EXISTS inicio_em             timestamptz,
  ADD COLUMN IF NOT EXISTS fim_em                timestamptz,
  ADD COLUMN IF NOT EXISTS pausas                jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS duracao_minutos       integer,
  ADD COLUMN IF NOT EXISTS geo_lat               numeric(9,6),
  ADD COLUMN IF NOT EXISTS geo_lng               numeric(9,6),
  ADD COLUMN IF NOT EXISTS geo_precisao_m        numeric,
  ADD COLUMN IF NOT EXISTS geo_consentimento_em  timestamptz;

COMMENT ON COLUMN public.projetos_obra_visita.inicio_em            IS 'Início do cronômetro da visita (quando o responsável começou em campo).';
COMMENT ON COLUMN public.projetos_obra_visita.fim_em               IS 'Fim do cronômetro da visita (quando encerrou em campo).';
COMMENT ON COLUMN public.projetos_obra_visita.pausas               IS 'Lista de pausas do cronômetro: [{"inicio":"...","fim":"..."}]; o tempo pausado não conta na duração.';
COMMENT ON COLUMN public.projetos_obra_visita.duracao_minutos      IS 'Duração efetiva da visita em minutos (fim - início - pausas); gravada pela RPC na fatia seguinte.';
COMMENT ON COLUMN public.projetos_obra_visita.geo_lat              IS 'Latitude registrada no início da visita — SÓ com consentimento do titular (LGPD).';
COMMENT ON COLUMN public.projetos_obra_visita.geo_lng              IS 'Longitude registrada no início da visita — SÓ com consentimento do titular (LGPD).';
COMMENT ON COLUMN public.projetos_obra_visita.geo_precisao_m       IS 'Precisão da localização em metros, informada pelo dispositivo.';
COMMENT ON COLUMN public.projetos_obra_visita.geo_consentimento_em IS 'Momento em que o próprio titular consentiu em registrar a localização (LGPD); sem isto, geo_lat/geo_lng ficam nulos.';

-- Ajuda de campo (RD-95) dos campos novos da tela 321 · Visitas técnicas.
-- Idempotente por chave (UNIQUE). A UI que exibe o "?" entra na fatia de tela.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('projetos.obra_visita.cronometro', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Cronômetro da visita',
   'Toque em Iniciar ao chegar na obra, Pausar se precisar interromper e Encerrar ao sair.',
   'Mede o tempo real da visita técnica — a duração entra no registro e no relatório ao cliente, sem você anotar à mão.',
   'Iniciar 09:10 · Pausar 09:40–09:55 · Encerrar 10:30 → 65 min',
   'Esquecer de encerrar: a visita fica com o cronômetro aberto e a duração não fecha.',
   'hub_projetos', 31, 1, 'publicado'),
  ('projetos.obra_visita.duracao', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Duração da visita',
   'Preenche sozinho pelo cronômetro (início até o fim, descontando as pausas). Não precisa digitar.',
   'Mostra quanto tempo a visita durou de fato, para o histórico técnico e o relatório.',
   '65 min',
   'Digitar um valor diferente do cronômetro: a duração vem do tempo medido.',
   'hub_projetos', 32, 1, 'publicado'),
  ('projetos.obra_visita.localizacao', '/dashboard/projetos/obras/[id]/rdo', 'Visitas técnicas',
   'Localização da visita',
   'Autorize o uso da sua localização para registrar onde a visita começou. É opcional e só grava com a sua autorização.',
   'Comprova que a visita aconteceu no local da obra. Sem autorização, a visita é salva normalmente, só sem o ponto no mapa.',
   '-23.5614, -46.6565 (±12 m)',
   'Negar a localização e esperar o ponto no mapa: sem autorização nada de localização é guardado (LGPD).',
   'hub_projetos', 33, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
