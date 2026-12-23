# Telas do Portal Gmail (OTP)

## Visão Geral

O portal é uma aplicação web (URL configurável em `AGENTE_PORTAL_URL` / `portal_url` do lote)
que fornece endereços Gmail temporários e recebe os códigos de confirmação do Instagram.

## Fluxo (passos A–F)

### A. Acesso inicial
- GET `{portal_url}` — tela de código de acesso
- Campo: "Código de acesso" / "Access code"
- Valor: `portal_codigo` da conta (1 código por conta no lote)

### B. Sessão iniciada
- Após código válido, portal mostra:
  - Endereço Gmail gerado (ex: `nome.aleatorio1234@gmail.com`)
  - Status: "Aguardando e-mail..." / "Waiting for email..."

### C. Envio do e-mail pelo Instagram
- Após preencher o e-mail no formulário do IG e submeter:
  - Instagram manda código de 6 dígitos para o Gmail

### D. Portal recebe o código
- Portal mostra: "Código recebido: XXXXXX"
- Ou via API: GET `{portal_url}/api/codigo?session_id={session_id}`
  - Retorna: `{ "codigo": "123456", "email": "...@gmail.com" }`

### E. Preenchimento no Instagram
- O agente lê o código do portal e preenche no campo de OTP do IG

### F. Confirmação
- Instagram confirma o código → segue para boas-vindas ou próxima tela

## Interação programática

```javascript
// 1. Abrir sessão
const sessao = await iniciarSessao(portalUrl, codigoPortal);
// sessao = { session_id, email }

// 2. Ler endereço Gmail
const gmail = sessao.email;

// 3. Aguardar código
const codigo = await esperarCodigoConfirmacao(portalUrl, sessao.session_id, timeout);
// codigo = "123456" ou null (timeout)
```
