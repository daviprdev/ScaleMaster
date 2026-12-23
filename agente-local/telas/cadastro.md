# Telas do Cadastro Instagram — Mobile Web (v3)

Ordem fixa, sem "nascimento pós". Captcha entra só se aparecer, entre enviar e OTP.

## Fluxo (passos 1–16)

### 1. home — instagram.com
- Botão "Criar nova conta" / "Sign up"
- Seletor: `a[href*="/accounts/emailsignup"]`
- Fallback texto: `text="Sign up"`, `text="Cadastre-se"`

### 2. signup — /accounts/emailsignup/
- Formulário com 4 campos + botão submit
- Ordem de preenchimento: senha → nascimento → usuário → nome → (email vazio)

### 3. senha
- Seletor: `input[name="password"]`
- Valor: senha aleatória 16 chars (base64url + "Aa1!")
- Criptografada com AES-256-GCM antes de salvar

### 4. nascimento
- Selects: mês, dia, ano (18–30 anos)
- Seletores:
  - Mês: `select[title*="Month"], select[title*="Mês"]`
  - Dia: `select[title*="Day"], select[title*="Dia"]`
  - Ano: `select[title*="Year"], select[title*="Ano"]`
- Botão avançar: `button:has-text("Next"), button:has-text("Avançar")`

### 5. usuario
- Seletor: `input[name="username"]`
- Valor: nome feminino aleatório (`nome.sobrenome###` ou `nome_sobrenome###`)
- 8–18 chars, sem ponto/underscore nas pontas
- Até 5 retries em "isn't available" / "não está disponível" / "already taken"

### 6. nome
- Seletor: `input[name="fullName"]`
- Valor: nome do modelo, se existir
- Campo pode não existir

### 7. checar_email_vazio
- Seletor: `input[name="emailOrPhone"]`
- Validação: `value === ''`
- Se preenchido → erro `CADASTRO_EMAIL_PREENCHIDO`

### 8. portal_abrir
- Abre segunda aba: `context.newPage()` → navega para `portalUrl`
- Mesmo contexto de browser (mesmo IP, mesmo fingerprint)

### 9. portal_codigo
- Valida formato: `^[A-Z0-9]{8}$` (após normalização)
- Digita no `input[name="code"]` com atraso 40–140 ms
- Clica `button.btn.btn-primary[type="submit"]`
- Marca `portal_codigo_usado = true` no instante do clique

### 10. portal_sessao → gmail
- Espera `#email` ou `.addr` aparecer (timeout 30s)
- Lê innerText → regex `[\w.+-]+@[\w-]+\.[\w.]+`
- Sem endereço em 30s → `{ aguardando: "gmail" }`

### 11. email
- Volta para aba do Instagram
- Digita o Gmail no `input[name="emailOrPhone"]` (keyboard, 40–140 ms por char)
- NÃO usa fill(), usa digitação com atraso

### 12. enviar
- Mouse move aleatório + scroll antes de clicar
- Seletor: `button[type="submit"]`
- Fallback: `button:has-text("Sign up"), button:has-text("Cadastre-se")`

### 13. captcha (condicional)
- Aparece SÓ SE o Instagram exigir, entre enviar e OTP
- Seletor iframe: `iframe[src*="funcaptcha"], iframe[src*="arkoselabs"]`
- Sitekey: param `pkey` ou `public_key` da URL do iframe
- Cascata: CapSolver → 2Captcha → manual (`{ aguardando: "captcha" }`)

### 14. portal_email
- Volta para aba do portal
- Espera email do Instagram:
  - `#breeze-code` com texto `\d{6}` (timeout 90s, reload a cada 5s)
  - Fallback: regex `\b(\d{6})\b` no innerText
- Sem código em 90s → `{ aguardando: "codigo_confirmacao" }`

### 15. codigo
- Volta para aba do Instagram
- Preenche o código no campo OTP
- Seletores (em ordem): `input[name="email_confirmation_code"]`, `input[name="confirmationCode"]`, `input[aria-label*="code"]`, `input[aria-label*="código"]`
- Confirma: `button:has-text("Next")`, `button:has-text("Confirm")`, ou Enter

### 16. boas_vindas
- URL não contém `/accounts/` nem `/challenge/`
- Conta criada com sucesso

## Erros

| Código | Causa |
|--------|-------|
| `PORTAL_NAO_CONFIGURADO` | Sem `portal_url` ou `portal_codigo` |
| `PORTAL_CODIGO_INVALIDO` | Código fora do formato `^[A-Z0-9]{8}$` |
| `PORTAL_CODIGO_USADO` | Código já consumido em outra conta |
| `PORTAL_SESSAO_FALHOU` | Portal não exibiu inbox após código |
| `CADASTRO_EMAIL_PREENCHIDO` | Campo email não está vazio |
| `CADASTRO_USUARIO_OCUPADO` | 5 tentativas esgotadas |
| `CAPTCHA_FALHOU` | Solvers falharam e manual timeout |
| `OTP_PORTAL_TIMEOUT` | Código de 6 dígitos não chegou em 90s |
| `ALERTA_ROBO` | Checkpoint/suspicious (2 retries proxy) |
| `TELA_DESCONHECIDA` | Fluxo caiu em tela não mapeada |
