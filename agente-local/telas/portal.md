# Telas do Portal Gmail — portalapi.shop/mail

Dump feito em 22/12/2026 pelo browser do Claude no DOM real.
Todos os seletores abaixo são usados em `lib/portal.mjs`.

## Tela 1 — Login (redeem code)

**URL:** `https://portalapi.shop/mail`

```
┌────────────────────────────────────┐
│ Portal Code                        │
│ Open your OTP session              │
│ Enter your redeem code...          │
│ ┌──────────────────────────────┐   │
│ │ ENTER REDEEM CODE            │   │
│ └──────────────────────────────┘   │
│ [ Continue to Inbox → ]            │
│ Keep your Portal Code private.     │
└────────────────────────────────────┘
```

| Elemento | Seletor | Atributos |
|----------|---------|-----------|
| Form | `form[method="post"]` | action=`/mail` |
| Input do código | `input[name="code"]` | maxlength=16, placeholder="ENTER REDEEM CODE" |
| Botão submit | `button.btn.btn-primary[type="submit"]` | texto "Continue to Inbox →" |

**Comportamento:** POST `/mail` com `code=<valor>`. Código válido → redireciona para inbox. Código inválido → recarrega com erro (toast ou alert).

## Tela 2 — Inbox (sessão ativa)

Após código válido, o JS inline reorganiza o DOM:

```
┌────────────────────────────────────┐
│ GMAIL OTP BOT · PORTAL             │
│                                    │
│ ┌──────────────────────────────┐   │
│ │ Your email                   │   │
│ │ xxxxxx@gmail.com             │   │  ← #email (.addr)
│ │ [Copy email]                 │   │
│ └──────────────────────────────┘   │
│                                    │
│ ┌──────────────────┐ ┌──────────┐  │
│ │ Latest code (OTP)│ │Time left │  │
│ │ — / 123456       │ │ 19:42    │  │  ← #breeze-code
│ │ [Copy code]      │ │          │  │
│ └──────────────────┘ └──────────┘  │
│                                    │
│ ┌──────────────────────────────┐   │
│ │ Incoming messages [Refresh]  │   │  ← #mails (.breeze-inbox)
│ │ ┌────────────────────────┐   │   │
│ │ │ mail-card              │   │   │  ← .mail-card
│ │ │ from: Instagram        │   │   │
│ │ │ subject: ...           │   │   │
│ │ └────────────────────────┘   │   │
│ └──────────────────────────────┘   │
└────────────────────────────────────┘
```

| Elemento | Seletor | Notas |
|----------|---------|-------|
| Endereço Gmail | `#email` | Classe `.addr`. innerText = endereço puro |
| Valor OTP | `#breeze-code` | Classe `.breeze-code`. Texto "—" enquanto aguarda, `\d{6}` quando chega |
| Botão copy OTP | `#copy-otp` | `button.btn.btn-secondary`, disabled enquanto sem código |
| Timer | `#timer-box` → dentro de `#breeze-timer-slot` | Dentro de `.breeze-clock` |
| Container de emails | `#mails` | Dentro de card `.breeze-inbox` |
| Email individual | `.mail-card` | Dentro de `#mails` |
| Botão refresh | `button.btn.btn-secondary` dentro de `.breeze-inbox .section-head` | Texto "Refresh inbox" |
| Seção OTP | `.breeze-otp` | Contém `#breeze-code` e `#copy-otp` |
| Seção timer | `.breeze-clock` | Contém `#breeze-timer-slot` |
| Grid principal | `.breeze-grid` | Contém o layout após login |
| Hero | `.breeze-hero` | Título e descrição |
| Sessão | `.breeze-session` | Contém OTP + timer |

## Seletores para o código (3 estratégias, em ordem)

1. **`#breeze-code`** — elemento dedicado ao OTP, texto `\d{6}` quando pronto
2. **`.breeze-code`** — classe equivalente ao id
3. **Fallback regex:** `page.evaluate(() => document.body.innerText)` → `\b(\d{6})\b`

## Seletores para o endereço Gmail (3 estratégias, em ordem)

1. **`#email`** — elemento dedicado, innerText = endereço puro
2. **`.addr`** — classe do mesmo elemento
3. **Fallback regex:** `innerText` da página → `[\w.+-]+@[\w-]+\.[\w.]+`

## Código: validação

Formato: exatamente 8 caracteres, `^[A-Z0-9]{8}$`.
Normalização obrigatória: `trim()`, remover espaços internos, `toUpperCase()`.
Uso único: após clique em "Continue to Inbox →", o código está queimado.

## Sessão

Duração: 20 minutos para Instagram/gmail.com (conforme "Session · 20 minutes").
Auto-refresh: o portal recarrega mensagens automaticamente.
O agente pode forçar refresh via `page.reload()` ou clique no botão Refresh.
