import { randomInt } from "crypto";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function randomDelay(min, max) {
  return sleep(min + Math.floor(Math.random() * (max - min)));
}

export function ts() {
  return new Date().toISOString().slice(11, 23);
}

export function maskEmail(msg) {
  return String(msg).replace(/\/\/[^/@]+@/g, "//***@");
}

const NOMES_M = ["Lucas", "Pedro", "Gabriel", "Rafael", "Matheus", "Bruno", "Daniel", "Felipe", "Gustavo", "Henrique", "Arthur", "Thiago", "Leonardo", "Diego", "Caio"];
const NOMES_F = ["Ana", "Julia", "Maria", "Beatriz", "Larissa", "Amanda", "Fernanda", "Carolina", "Isabela", "Gabriela", "Leticia", "Camila", "Mariana", "Bruna", "Raquel"];
const SOBRENOMES = ["Silva", "Santos", "Oliveira", "Souza", "Lima", "Pereira", "Costa", "Rodrigues", "Almeida", "Nascimento", "Ferreira", "Carvalho", "Araújo", "Melo", "Ribeiro", "Gomes", "Martins", "Rocha", "Vieira", "Monteiro"];

export function randomName() {
  const isFem = Math.random() < 0.5;
  const pool = isFem ? NOMES_F : NOMES_M;
  const nome = pool[randomInt(pool.length)];
  const sobrenome = SOBRENOMES[randomInt(SOBRENOMES.length)];
  return { nome, sobrenome, full: `${nome} ${sobrenome}` };
}

export function randomUsername(nome, sobrenome) {
  const base = `${nome}${sobrenome}`.toLowerCase().replace(/[^a-z]/g, "");
  const suffix = randomInt(100, 9999);
  const separators = ["_", ".", ""];
  const sep = separators[randomInt(separators.length)];
  return `${base}${sep}${suffix}`;
}

export function randomPassword() {
  const chars = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%";
  let pwd = "";
  for (let i = 0; i < 14; i++) pwd += chars[randomInt(chars.length)];
  if (!/[A-Z]/.test(pwd)) pwd = pwd.slice(0, -1) + "A";
  if (!/[0-9]/.test(pwd)) pwd = pwd.slice(0, -1) + "7";
  if (!/[!@#$%]/.test(pwd)) pwd = pwd.slice(0, -1) + "!";
  return pwd;
}

export function randomBirthday() {
  const year = 1990 + randomInt(0, 10);
  const month = 1 + randomInt(0, 12);
  const day = 1 + randomInt(0, 28);
  return { year, month, day };
}
