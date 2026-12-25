# Fila automática do Postar

Desde 25/12/2026 toda distribuição normal do Postar é uma fila sem fim, com métrica obrigatória de views. Modo Ciclo e fila ideal do Raio-X continuam com começo e fim.

Código: `lib/fila/auto.ts` (regras puras), `lib/fila/auto-run.ts` (motor), `app/api/cron/fila-automatica` (cron, a cada 2 min), `app/api/fila/auto/[id]` (aba Fila). SQL manual: `supabase/fila_automatica.sql` — aplicar **antes** do deploy.

## Como roda

- A sequência de vídeos (`fila_videos`) nasce na criação, na ordem da prioridade escolhida, e é a mesma para todas as contas.
- Cada conta tem **um** post agendado por vez. O próximo sai no horário do último + intervalo (1440 ÷ posts por dia), com o vídeo seguinte da sequência. No fim, recomeça. Cada conta começa num vídeo diferente.
- Uma conta não repete o mesmo vídeo em menos de 24 h: com poucos vídeos na fila, ela posta menos.
- Legendas, processamento e posição no feed vêm da configuração da fila. Legenda acima do limite da Meta deixa o vídeo de fora ("bloqueado"), sem corte.
- Vídeo novo na pasta entra no fim da sequência quando a fila usa "Todos" (`video_count = -1`).

## Métrica (`min_views`)

- Média = views ÷ posts do vídeo nesta fila, em todas as contas. Só conta o post cuja leitura de views foi feita 20 h ou mais depois de publicado (`MATURE_HOURS`): post novo tem poucas views e derrubaria vídeo bom.
- Média **abaixo** da métrica: o vídeo sai e os posts já agendados dele são trocados. **Igual ou acima**: fica. Sem nenhuma leitura válida: "em avaliação", continua postando.
- Descartado volta sozinho se a média alcança a métrica (as views subiram ou a métrica baixou).
- Religar à mão um descartado zera a conta (`count_from`): só valem os posts dali em diante.

## Contas

- Pasta de contas inteira selecionada → `account_folder_ids`: conta nova na pasta entra na rodada seguinte e é ativada. Contas escolhidas uma a uma → `account_ids`.
- Não entram: conta com erro, conta que já posta por outra fila, conta que já estava na fila e foi desativada pelo dono.
- Conta que sai da pasta ou cai: o post agendado dela é apagado.

## Travas

- `syncing_at`: duas rodadas da mesma fila nunca correm juntas (trava esquecida vence em 3 min).
- Erro numa fila não para as outras; a rota responde 500 e a execução do cron aparece como falha.
- "Zerar fila" do dashboard pausa as filas automáticas; sem isso o cron recriaria os posts.
