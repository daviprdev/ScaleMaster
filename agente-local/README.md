# agente-local

Agente de contas Instagram no PC do dono (WSL2 Ubuntu 24.04).  
Chromium isolado (patchright) com proxy sticky por conta, anti-fingerprint e Xvfb por slot.

## Pré-requisitos

- Node.js 20+
- WSL2 Ubuntu 24.04
- Xvfb (`sudo apt install xvfb`)
- patchright browsers (`npx patchright install chromium`)

## Setup

```bash
cd agente-local
npm install
cp .env.example .env.local
# Preencher SCALEMASTER_AGENT_TOKEN e SCALEMASTER_AGENT_ID
```

## Uso

```bash
# Rodar o agente (loop de sync com o SaaS)
node agente.mjs rodar

# Dry-run: abre 2 contas de teste, health check, print, fecha
node agente.mjs dry-run

# Parar
node agente.mjs parar
```

## Estrutura

```
agente-local/
├── agente.mjs        # Ponto de entrada (CLI)
├── sync.mjs          # Loop 3s com backoff exponencial
├── supervisor.mjs    # Semáforo, stagger, Xvfb, reciclagem
├── worker.mjs        # Executa comando numa conta
├── lib/
│   ├── perfil.mjs    # Chromium persistente por conta
│   ├── proxy.mjs     # Health check (ipinfo + IG 429)
│   ├── evento.mjs    # Registra passo + print no SaaS
│   └── tela.mjs      # Espera seletor/texto com timeout
└── fluxos/           # Etapas 2-4: cadastro, perfil, aquecimento
```

## Segurança

- Token `smag_` no `.env.local` (fora do git)
- Proxy sticky: uma proxy por conta, para sempre
- WebRTC desativado (anti-leak)
- Perfil isolado em `~/.agente-local/perfis/<conta_id>`
- Nenhum segredo logado (senha, proxy, OTP, token)
