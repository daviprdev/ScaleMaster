import { describe, it, expect } from "vitest";

describe("classificação de challenge", () => {
  function classificarChallenge(mensagem) {
    const msg = String(mensagem).toLowerCase();
    if (/captcha|recaptcha|hcaptcha/.test(msg)) return "CAPTCHA";
    if (/verificação.*sms|sms.*verif|phone.*verif|confirmar.*telefone/.test(msg)) return "SMS_VERIFICACAO";
    if (/verificação.*email|email.*verif|confirm.*email|confirmar.*email/.test(msg)) return "EMAIL_VERIFICACAO";
    if (/suspicious|suspeita|unusual.*activity|atividade.*incomum/.test(msg)) return "ATIVIDADE_SUSPEITA";
    if (/checkpoint|segurança|security/.test(msg)) return "CHECKPOINT";
    if (/rate.?limit|muitas.*tentativas|too.*many|tente.*novamente/.test(msg)) return "RATE_LIMIT";
    if (/age.*verif|verificar.*idade|confirm.*age/.test(msg)) return "VERIFICACAO_IDADE";
    return "DESCONHECIDO";
  }

  it("detecta captcha", () => {
    expect(classificarChallenge("Resolva o captcha")).toBe("CAPTCHA");
    expect(classificarChallenge("Complete the reCAPTCHA")).toBe("CAPTCHA");
    expect(classificarChallenge("hCaptcha challenge")).toBe("CAPTCHA");
  });

  it("detecta verificação SMS", () => {
    expect(classificarChallenge("Verificação por SMS necessária")).toBe("SMS_VERIFICACAO");
    expect(classificarChallenge("Phone verification required")).toBe("SMS_VERIFICACAO");
  });

  it("detecta verificação email", () => {
    expect(classificarChallenge("Confirmar seu email")).toBe("EMAIL_VERIFICACAO");
    expect(classificarChallenge("Email verification")).toBe("EMAIL_VERIFICACAO");
  });

  it("detecta checkpoint", () => {
    expect(classificarChallenge("Checkpoint de segurança")).toBe("CHECKPOINT");
    expect(classificarChallenge("Security check")).toBe("CHECKPOINT");
  });

  it("detecta rate limit", () => {
    expect(classificarChallenge("Muitas tentativas, tente novamente")).toBe("RATE_LIMIT");
    expect(classificarChallenge("Too many requests")).toBe("RATE_LIMIT");
  });

  it("retorna desconhecido para texto normal", () => {
    expect(classificarChallenge("Bem-vindo ao Instagram")).toBe("DESCONHECIDO");
    expect(classificarChallenge("")).toBe("DESCONHECIDO");
  });
});
