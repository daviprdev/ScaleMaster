# agente-vps-v2

Agente de criação e montagem automática de contas Instagram, rodando Patchright (Playwright anti-detecção) em VPS Linux com Xvfb.

## Arquitetura

```
supervisor.mjs          loop principal: sync → fetchJobs → novaConta (semáforo)
  └─ fluxos/
      ├─ nova-conta.mjs   orquestrador: browser context → criar → montar → exportar
      ├─ criar-conta.mjs  signup IG (clássico / multi-etapas) + OTP via portal
      └─ montar-conta.mjs story + sticker link + destaque + convite Meta + OAuth
lib/
  ├─ util.mjs        sleep, nomes BR, username, senha, birthday
  ├─ proxy.mjs       pool, sessão fixa (SHA-256), verificação de IP
  ├─ perfil.mjs      diretórios, viewport, fingerprint por conta
  ├─ fingerprint.mjs script JS injetado (navigator, WebGL, screen)
  ├─ semaforo.mjs    concorrência limitada + RAM guard
  ├─ totp.mjs        TOTP (otplib)
  ├─ email.mjs       portal de e-mail temporário (OTP)
  ├─ input.mjs       digitação verificada, clicks, captcha, intersticiais
  └─ sync.mjs        API do SaaS (sync, jobs, status, convite, waitContinue)
```

## Fluxo completo

```
1. criarConta
   ├─ Aquecimento: scroll no feed
   ├─ Signup (clássico ou multi-etapas Meta)
   │   ├─ Portal de e-mail → OTP
   │   ├─ Nome, @, senha, nascimento
   │   └─ Retry de username (5x) e senha fraca
   ├─ Captcha check → erro se detectado
   ├─ Ler @ real em /accounts/edit/
   ├─ Foto de perfil (upload)
   ├─ Bio
   ├─ Trocar para Criador
   └─ Aquecimento pós: feed + 2 perfis

2. montarConta
   ├─ Story com sticker de link (upload + sticker Link + URL + legenda)
   ├─ Destaque (selecionar story → nome → criar)
   ├─ Pedir convite de teste ao SaaS (POST /api/ads/contas/{id}/convite)
   ├─ Aguardar sinal "continuar" (poll reply, até 15 min)
   ├─ Aceitar convite — developers.facebook.com + instagram.com/accounts/manage_access/
   ├─ OAuth via link mágico (/add/<token>) → Allow → "Conta conectada"
   └─ Configurar arquivamento automático de stories
```

## Setup na VPS

```bash
sudo bash setup-vps.sh
# Editar /opt/agente-vps-v2/config.json
# Colocar mídias em midias/perfil/ e midias/story/
sudo systemctl start agente-vps-v2
sudo journalctl -fu agente-vps-v2
```

## Config

Copiar `config.exemplo.json` para `config.json`:

| Campo           | Tipo     | Descrição                                     |
|-----------------|----------|-----------------------------------------------|
| token           | string   | Token Bearer do agente no SaaS                |
| saasUrl         | string   | URL do SaaS (https://scalemaster.tech)        |
| proxyPool       | string[] | Lista de proxies (http://user:pass@host:port) |
| perfilAlvo      | string   | @ do perfil alvo (aquecimento futuro)         |
| nomeDestaque    | string   | Nome do destaque (ex: "Link")                 |
| linkSaas        | string   | Link mágico OAuth (/add/<token>)              |
| linkSticker     | string   | URL do sticker de link no story               |
| legendaSticker  | string   | Texto do sticker (ex: "Acesse")               |
| bio             | string   | Bio da conta                                  |
| portalLink      | string   | URL do portal de e-mail temporário            |
| codigoResgate   | string   | Código de resgate do portal (opcional)         |
| mediaPerfil     | string   | Pasta com fotos de perfil                     |
| mediaStory      | string   | Pasta com mídias de story                     |
| maxContextos    | number   | Browsers simultâneos (default: 6)             |
| ramMinimaGb     | number   | RAM mínima livre para lançar (default: 2)     |
| headless        | boolean  | Rodar sem tela (default: true)                |
| xvfbDisplay     | string   | Display do Xvfb (default: ":99")              |

## Status por perfil

| Status           | Significado                                    |
|------------------|------------------------------------------------|
| fila             | Aguardando na fila                             |
| criando          | Browser aberto, signup em andamento            |
| aguardando_otp   | Esperando OTP do portal                        |
| convite          | Conta criada, aguardando convite de teste Meta |
| conectando       | Aceitou convite, fazendo OAuth                 |
| conectada        | OAuth completo, conta ativa no SaaS            |
| caida            | Erro — ver motivo                              |
| removida         | Marcada para remoção                           |
