import { authenticator } from "otplib";

export function gerarSecret() {
  return authenticator.generateSecret();
}

export function gerarCodigo(secret) {
  return authenticator.generate(secret);
}

export function verificarCodigo(secret, token) {
  return authenticator.verify({ token, secret });
}
