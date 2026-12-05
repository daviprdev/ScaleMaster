import { authenticator } from "otplib";

export function gerarSecret() {
  return authenticator.generateSecret();
}

export function gerarToken(secret) {
  return authenticator.generate(secret);
}
