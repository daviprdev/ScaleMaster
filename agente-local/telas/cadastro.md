# Mapa de Telas — Cadastro Instagram (patchright)

Atualizado com seletores reais após Gate 2.

## Fluxo

```
home → signup → email → nome → usuario → senha → nascimento → submit → captcha → otp → boas_vindas
```

## Telas e Seletores

### home
- URL: `https://www.instagram.com/`
- Botão cadastro: `a[href*="/accounts/emailsignup"]` ou texto "Sign up" / "Cadastre-se"

### signup
- URL: `https://www.instagram.com/accounts/emailsignup/`
- Campo e-mail: `input[name="emailOrPhone"]`
- Campo nome: `input[name="fullName"]`
- Campo usuário: `input[name="username"]`
- Campo senha: `input[name="password"]`
- Botão submit: `button[type="submit"]` ou texto "Sign up" / "Cadastre-se"

### nascimento
- Select mês: `select[title*="Month"]` / `select[title*="Mês"]`
- Select dia: `select[title*="Day"]` / `select[title*="Dia"]`
- Select ano: `select[title*="Year"]` / `select[title*="Ano"]`
- Botão avançar: texto "Next" / "Avançar"

### captcha
- Iframe Arkose: `iframe[src*="funcaptcha"]` / `iframe[src*="arkoselabs"]`
- Sitekey: query param `pkey` ou `public_key` da URL do iframe
- Token injetado: `#fc-token` / `input[name='fc-token']`

### otp
- Campo código: `input[name="email_confirmation_code"]` / `input[name="confirmationCode"]` / `input[aria-label*="code"]`
- Botão confirmar: texto "Next" / "Confirm" / "Avançar" / "Confirmar"

### boas_vindas
- URL: não contém `/accounts/` nem `/challenge/`
- Conta criada com sucesso

### bloqueio
- URL: contém `/challenge/`
- Texto: "Suspicious" ou "suspicious"
- Resultado: `ALERTA_ROBO`

### tela_desconhecida
- Qualquer tela não mapeada
- Dump salvo em `telas/desconhecida_<passo>_<timestamp>.txt`
- Resultado: `TELA_DESCONHECIDA`

## Notas

- Seletores podem mudar a qualquer momento — atualizar após cada rodada de Gate
- O IG alterna entre inglês e português dependendo da proxy/locale
- Nascimento pode aparecer antes ou depois do submit
