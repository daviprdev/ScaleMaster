# agente-win — Worker Local Windows

Worker local para criar e montar contas Instagram em Chromium com Patchright.
Perfil isolado por conta, proxy com sessão fixa, fingerprint coerente, janela visível.

## Instalação

```powershell
cd agente-win
npm install
npx patchright install chromium
```

## Configuração

Copiar `config.exemplo.json` → `config.json` e editar:

| Campo          | Obrigatório | Descrição                              |
| -------------- | ----------- | -------------------------------------- |
| token          | Sim         | Token smag_... do SaaS                 |
| saasUrl        | Sim         | URL do SaaS (default scalemaster.tech) |
| proxyPool      | Sim         | Array de URLs de proxy HTTP            |
| perfilAlvo     | Sim         | @ do perfil alvo (sem @)               |
| nomeDestaque   | Sim         | Nome do destaque no perfil alvo        |
| linkSaas       | Sim         | Link de conexão do SaaS                |
| linkSticker    | Não         | URL do sticker de link no story        |
| legendaSticker | Não         | Legenda do sticker                     |
| bio            | Não         | Bio da conta criada                    |
| portalLink     | Sim         | URL do portal de email                 |
| codigoResgate  | Não         | Código de resgate do portal            |
| mediaPerfil    | Não         | Pasta de fotos de perfil               |
| mediaStory     | Não         | Pasta de mídias de story (1080×1920)   |
| maxContextos   | Não         | Máximo de janelas simultâneas (10)     |
| ramMinimaGb    | Não         | RAM livre mínima em GB (3)             |

## Iniciar

Duplo clique em `iniciar.bat` ou:

```powershell
npm start
```

## Comandos

| Comando          | Descrição           |
| ---------------- | ------------------- |
| `npm start`      | Inicia o worker     |
| `npm test`       | Roda testes Vitest  |

## Estrutura

```
agente-win/
├── supervisor.mjs        # Loop principal, polling de jobs
├── iniciar.bat            # Lançador Windows
├── config.json            # Configuração (não versionado)
├── config.exemplo.json    # Template
├── lib/
│   ├── util.mjs           # Nomes, senhas, delays
│   ├── input.mjs          # Helpers de input Playwright
│   ├── proxy.mjs          # Proxy: sessão fixa, teste, verificação
│   ├── perfil.mjs         # Perfis persistentes + fingerprint
│   ├── fingerprint.mjs    # Script de injeção (addInitScript)
│   ├── semaforo.mjs       # Semáforo + guarda de RAM
│   ├── totp.mjs           # TOTP (otplib)
│   ├── email.mjs          # Adapter de portal + Gmail alias
│   └── sync.mjs           # Sync com SaaS
├── fluxos/
│   ├── criar-conta.mjs    # Criação de conta IG
│   ├── montar-conta.mjs   # Montagem (conexão ao SaaS)
│   └── nova-conta.mjs     # Orquestrador (criar + montar)
├── testes/                # Vitest
├── perfis/                # Dados persistentes por conta (runtime)
├── midias/                # Fotos e stories (usuário coloca)
└── debug/                 # Prints de cada etapa (runtime)
```

## Limites

- **Semáforo:** 10 contextos simultâneos (configurável)
- **RAM:** Não abre novo contexto com menos de 3 GB livres
- **Proxy:** Obrigatória. Sessão fixa derivada do hash da conta. Teste antes de abrir. Verifica IP no browser
- **Captcha/challenge:** Para a conta, marca, segue para a próxima
- **Story:** Exige mídia 1080×1920 na pasta
- **Erro de rede:** Reagenda com nova sessão, até 3 tentativas

## Fluxo por conta

1. Gera fingerprint determinístico (ou carrega do perfil)
2. Testa proxy e deriva sessão fixa
3. Abre `chromium.launchPersistentContext` com args anti-detecção
4. Injeta fingerprint via `addInitScript`
5. Verifica IP no browser
6. Cria conta: email (portal), nome, usuário (retry 5x), senha, nascimento, OTP
7. Pós-criação: foto, bio, conta Criador, aquecimento
8. Monta no mesmo contexto: perfil alvo → destaque → link → Permitir
9. Verifica @ antes de Permitir
10. Exporta cookies e dados
11. Fecha contexto (sempre, inclusive em erro)

## 2FA

Secret TOTP gerado na criação, salvo em `perfis/<conta>/dados.json`.
Exibido no card do SaaS.
