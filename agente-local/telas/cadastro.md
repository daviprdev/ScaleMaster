# Telas do Cadastro Instagram (Mobile Web)

## Fluxo real (passos 1–14)

### 1. Home (`/`)
- Botão "Cadastre-se" ou "Sign up" → link para `/accounts/emailsignup/`

### 2. Signup (`/accounts/emailsignup/`)
- Campo: "Mobile Number or Email" (name="emailOrPhone")
- Campo: "Full Name" (name="fullName")
- Campo: "Username" (name="username")
- Campo: "Password" (name="password")
- Botão "Sign up" / "Cadastre-se" (type="submit")

### 3. Birthday (`/accounts/birthday/`)
- Select: Month/Mês (title contém "Month" ou "Mês")
- Select: Day/Dia (title contém "Day" ou "Dia")
- Select: Year/Ano (title contém "Year" ou "Ano")
- Botão "Next" / "Avançar"

### 4. Confirmation Code (tela de OTP)
- Texto: "Enter the confirmation code" / "código de confirmação"
- Campo: code input (name="email_confirmation_code" ou "confirmationCode")
- Botão "Next" / "Confirm" / "Avançar" / "Confirmar"

### 5. Captcha (pode aparecer antes ou depois do OTP)
- iframe com src contendo "funcaptcha" ou "arkoselabs"
- Sitekey no parâmetro "pkey" ou "public_key" da URL do iframe

### 6. Challenge / ALERTA_ROBO
- URL contém "/challenge/"
- Texto: "Suspicious", "suspicious", "We detected an unusual login"
- Decisão: 2 retries com nova proxy, depois falha

### 7. Welcome / Boas-vindas
- URL não contém "/accounts/" nem "/challenge/"
- Conta criada, pronto para configurar perfil

## Ordem variável

O Instagram pode apresentar as telas 3, 4, 5 em qualquer ordem.
O fluxo tenta cada uma em sequência e se adapta ao que aparece na tela.
A tela de nascimento pode vir antes ou depois do submit do formulário principal.
