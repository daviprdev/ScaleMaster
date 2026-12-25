# Fila automática do Postar

Desde 25/12/2026 toda distribuição normal do Postar é uma fila sem fim, com métrica obrigatória de views. Modo Ciclo e fila ideal do Raio-X continuam com começo e fim.

Código: `lib/fila/auto.ts` (regras puras), `lib/fila/auto-run.ts` (motor), `app/api/cron/fila-automatica` (cron, a cada 2 min), `app/api/fila/auto/[id]` (aba Fila). SQL manual: `supabase/fila_automatica.sql` — aplicar **antes** do deploy.

## Como roda

- A sequência (`fila_videos`) nasce na criação, na ordem escolhida. "Mais visualizados" = média de views nas contas do usuário, por qualquer fila (`fila_medias_da_pasta`); vídeo sem média vem depois, pelas views da origem.
- Cada conta tem **um** post agendado por vez. O próximo sai no horário do último + intervalo (1440 ÷ posts por dia).
- **Teste:** cada vídeo é postado 20 vezes (`TEST_POSTS`) em contas diferentes, uma por intervalo; no mesmo horário cada conta posta um vídeo diferente. Com 23 contas de 30 em 30 min, os 23 primeiros da sequência terminam em 9h30 e entram os seguintes. Fila com menos de 20 contas: uma postagem por conta, no mínimo 5 (`MIN_TEST_POSTS`). Com 40 contas ou mais, o fim do teste usa mais de uma por horário.
- Postagem que falha, ou que passa 24 h sem leitura válida (`UNREAD_HOURS`), não conta: outra conta posta no lugar.
- **Depois do teste** a conta alterna entre os aprovados, sempre o que ela postou há mais tempo (empate: maior média). Vídeo já testado e esperando a medição também roda, para a conta não parar. O mesmo só sai duas vezes seguidas se for o único. Sem vídeo ativo, a fila não posta.
- Legendas, processamento e posição no feed vêm da configuração da fila. Legenda acima do limite da Meta deixa o vídeo de fora ("bloqueado"), sem corte.
- Vídeo novo na pasta entra em teste no fim da sequência quando a fila usa "Todos" (`video_count = -1`).

## Métrica (`min_views`)

- Média = soma das views ÷ postagens, nas 20 mais recentes do vídeo nesta fila que já têm leitura de views feita 6 h ou mais depois de publicadas (`MATURE_HOURS`). Medido em 247 posts acompanhados por ~30 h (24 e 25/12/2026): com 6 h o post já tem 83% das views. O sync relê de 4 em 4 h depois disso, então cada postagem entra na média entre 6 e 10 h depois de sair.
- O vídeo só é julgado com as postagens do teste medidas. Antes disso fica "em teste", qualquer que seja a média: uma conta fraca não derruba vídeo bom. Com 20 postagens, uns 11% dos bons sairiam por engano; com 1, 51% (sorteio sobre os posts reais, métrica 50).
- A média segue sendo recalculada com as postagens novas: aprovado que cai abaixo da métrica também sai.
- Média **abaixo** da métrica: o vídeo sai e os posts já agendados dele são trocados. **Igual ou acima**: fica.
- Descartado volta sozinho se a média alcança a métrica (as views subiram ou a métrica baixou).
- Religar à mão um descartado zera a conta (`count_from`): só valem os posts dali em diante, e o teste recomeça.
- O motor e a aba Fila leem a mesma função (`fila_auto_videos`) e a mesma regra (`judgeVideo`, `compareQueue`): o que aparece na tela é o que a fila faz.

## Contas

- Pasta de contas inteira selecionada → `account_folder_ids`: conta nova na pasta entra na rodada seguinte e é ativada. Contas escolhidas uma a uma → `account_ids`.
- Não entram: conta com erro, conta que já posta por outra fila, conta que já estava na fila e foi desativada pelo dono.
- Conta que sai da pasta ou cai: o post agendado dela é apagado.

## Travas

- `syncing_at`: duas rodadas da mesma fila nunca correm juntas (trava esquecida vence em 3 min).
- Erro numa fila não para as outras; a rota responde 500 e a execução do cron aparece como falha.
- "Zerar fila" do dashboard pausa as filas automáticas; sem isso o cron recriaria os posts.
