import { freemem } from "os";

export class Semaforo {
  constructor(max, ramMinimaGb) {
    this.max = max;
    this.ramMinima = ramMinimaGb * 1024 * 1024 * 1024;
    this.corrente = 0;
    this._fila = [];
  }

  ramLivre() {
    return freemem();
  }

  ramOk() {
    return this.ramLivre() >= this.ramMinima;
  }

  async acquire() {
    if (this.corrente < this.max && this.ramOk()) {
      this.corrente++;
    } else {
      await new Promise((resolve) => this._fila.push(resolve));
      this.corrente++;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.corrente--;
      if (this._fila.length > 0 && this.corrente < this.max && this.ramOk()) {
        const next = this._fila.shift();
        next();
      }
    };
  }
}
