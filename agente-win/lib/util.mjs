import { randomInt, createHash } from "crypto";

const NOMES = [
  "Ana", "Beatriz", "Camila", "Daniela", "Eduarda", "Fernanda", "Gabriela",
  "Helena", "Isabela", "Juliana", "Karen", "Larissa", "Mariana", "Natalia",
  "Olivia", "Patricia", "Rafaela", "Sabrina", "Tatiana", "Vanessa",
  "Alice", "Bianca", "Carolina", "Diana", "Elisa", "Fabiana", "Giovanna",
  "Heloisa", "Iris", "Joana", "Karina", "Laura", "Melissa", "Nicole",
  "Priscila", "Renata", "Sofia", "Thais", "Valentina", "Yasmin",
  "Amanda", "Bruna", "Clara", "Debora", "Erica", "Flavia", "Gisele",
  "Hannah", "Ingrid", "Julia", "Leticia", "Luiza", "Manuela", "Nadia",
  "Paula", "Regina", "Simone", "Teresa", "Victoria", "Zara",
];

const SOBRENOMES = [
  "Silva", "Santos", "Oliveira", "Souza", "Rodrigues", "Ferreira", "Alves",
  "Pereira", "Lima", "Gomes", "Costa", "Ribeiro", "Martins", "Carvalho",
  "Almeida", "Lopes", "Soares", "Fernandes", "Vieira", "Barbosa",
  "Rocha", "Dias", "Nascimento", "Andrade", "Moreira", "Nunes", "Marques",
  "Machado", "Mendes", "Freitas", "Cardoso", "Ramos", "Teixeira", "Araujo",
  "Pinto", "Correia", "Monteiro", "Campos", "Pires", "Melo",
];

export function randomName() {
  const nome = NOMES[randomInt(NOMES.length)];
  const sobrenome = SOBRENOMES[randomInt(SOBRENOMES.length)];
  return { nome, sobrenome, full: `${nome} ${sobrenome}` };
}

export function randomUsername(nome, sobrenome) {
  const clean = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const digits = String(randomInt(100, 999));
  return `${clean(nome)}${clean(sobrenome)}${digits}`;
}

export function randomPassword() {
  const len = randomInt(14, 19);
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const numbers = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + numbers + symbols;
  let pwd = "";
  pwd += upper[randomInt(upper.length)];
  pwd += lower[randomInt(lower.length)];
  pwd += numbers[randomInt(numbers.length)];
  pwd += symbols[randomInt(symbols.length)];
  for (let i = 4; i < len; i++) pwd += all[randomInt(all.length)];
  return pwd.split("").sort(() => Math.random() - 0.5).join("");
}

export function randomBirthday() {
  return { day: randomInt(1, 29), month: randomInt(1, 13), year: randomInt(1980, 2008) };
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function randomDelay(min, max) {
  return sleep(randomInt(min, max + 1));
}

export function hashSeed(str) {
  return createHash("sha256").update(str).digest();
}

export function maskEmail(msg) {
  return String(msg).replace(/\/\/[^/@]+@/g, "//***@");
}

export function ts() {
  return new Date().toISOString().slice(11, 23);
}
