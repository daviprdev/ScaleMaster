import { describe, it, expect, vi } from "vitest";
import { Semaforo } from "../lib/semaforo.mjs";

describe("semaforo", () => {
  it("permite até max aquisições simultâneas", async () => {
    const sem = new Semaforo(3, 0); // RAM guard desligado (0 GB)
    await sem.adquirir();
    await sem.adquirir();
    await sem.adquirir();
    expect(sem.corrente).toBe(3);
  });

  it("liberar reduz o contador", () => {
    const sem = new Semaforo(5, 0);
    sem._corrente = 3;
    sem.liberar();
    expect(sem.corrente).toBe(2);
  });

  it("liberar não vai abaixo de zero", () => {
    const sem = new Semaforo(5, 0);
    sem.liberar();
    expect(sem.corrente).toBe(0);
  });

  it("guarda de RAM: ramOk retorna false se memória insuficiente", () => {
    const sem = new Semaforo(10, 999); // 999 GB — nunca vai ter
    expect(sem.ramOk()).toBe(false);
  });

  it("guarda de RAM: ramOk retorna true com exigência zero", () => {
    const sem = new Semaforo(10, 0);
    expect(sem.ramOk()).toBe(true);
  });

  it("ramLivre retorna número positivo", () => {
    const sem = new Semaforo(10, 0);
    expect(sem.ramLivre()).toBeGreaterThan(0);
  });

  it("adquirir bloqueia quando cheio e desbloqueia ao liberar", async () => {
    const sem = new Semaforo(1, 0);
    await sem.adquirir();
    expect(sem.corrente).toBe(1);

    let adquiriu = false;
    const promise = sem.adquirir().then(() => { adquiriu = true; });

    // Ainda não adquiriu
    await new Promise((r) => setTimeout(r, 50));
    expect(adquiriu).toBe(false);

    // Liberar deve desbloquear
    sem.liberar();
    await promise;
    expect(adquiriu).toBe(true);
    expect(sem.corrente).toBe(1);
  });
});
