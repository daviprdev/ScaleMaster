# Fila automática do Postar

Desde 25/12/2026 toda distribuição normal do Postar é uma fila sem fim. Quem tira vídeo ruim é o dono, na aba Fila. Modo Ciclo e fila ideal do Raio-X continuam com começo e fim.

Código: `lib/fila/auto.ts` (regras puras), `lib/fila/auto-run.ts` (motor), `app/api/cron/fila-automatica` (cron, a cada 2 min), `app/api/fila/auto/[id]` (aba Fila). SQL manual: `supabase/fila_automatica.sql` — aplicar **antes** do deploy.

## Como roda

- A sequência (`fila_videos`) nasce na criação, na ordem escolhida. "Mais visualizados" = média de views nas contas do usuário, por qualquer fila (`fila_medias_da_pasta`); vídeo sem média vem depois, pelas views da origem.
- Cada conta tem **um** post agendado por vez. O próximo sai no horário do último + intervalo (1440 ÷ posts por dia).
- A conta posta sempre o vídeo ativo que ela postou há mais tempo (nunca postado vem antes; empate, a sequência): passa por todos antes de repetir, sem fim. No mesmo horário cada conta posta um vídeo diferente; repete no horário só quando há mais contas do que vídeos ativos. O mesmo só sai duas vezes seguidas se for o único. Sem vídeo ativo, a fila não posta.
- Legendas, processamento e posição no feed vêm da configuração da fila. Legenda acima do limite da Meta deixa o vídeo de fora ("bloqueado").
- Vídeo novo na pasta entra sozinho quando a fila usa "Todos" (`video_count = -1`).

## Aba Fila

- "Ordenar por" vale nas duas listas: média/post, views ou posts, do maior ou do menor. Ativos abre na menor média; Desativados, na maior. Sem média fica no fim.
- Desligar (`paused_at`) tira o vídeo só desta fila: o post já agendado dele é trocado na hora. Religar em Desativados devolve.
- Média = views ÷ postagens, contando as que têm leitura feita 6 h ou mais depois de publicadas (`MATURE_HOURS`; com 6 h o post já tem 83% das views). É só informação: nada sai da fila por ela.
- **Métrica obrigatória:** existiu de 25 a 28/12/2026 (vídeo com média abaixo de `min_views` saía sozinho depois de 20 postagens) e foi removida a pedido do dono. Os que ela tirou têm `cut_at` e ficam em Desativados até serem religados. `min_views` preenchida continua sendo o que marca a campanha como fila automática (`AUTO_QUEUE_MARK`); o valor não é usado. No banco, `count_from`, `cut_avg`, `cut_posts` e as colunas `test_*` de `fila_auto_videos` ficaram sem uso.

## Contas

- Pasta de contas inteira selecionada → `account_folder_ids`: conta nova na pasta entra na rodada seguinte e é ativada. Contas escolhidas uma a uma → `account_ids`.
- Não entram: conta com erro, conta que já posta por outra fila, conta que já estava na fila e foi desativada pelo dono.
- Conta que sai da pasta ou cai: o post agendado dela é apagado.

## Travas

- `syncing_at`: duas rodadas da mesma fila nunca correm juntas (trava esquecida vence em 3 min).
- Erro numa fila não para as outras; a rota responde 500 e a execução do cron aparece como falha.
- "Zerar fila" do dashboard pausa as filas automáticas; sem isso o cron recriaria os posts.
