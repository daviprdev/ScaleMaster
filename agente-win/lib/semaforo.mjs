import { freemem } from "os";

export class Semaforo {
  constructor(max = 10, ramMinimaGb = 3) {
    this._max = max;
    this._ramMinimaBytes = ramMinimaGb * 1024 * 1024 * 1024;
    this._corrente = 0;
    this._fila = [];
  }

  get corrente() { return this._corrente; }
  get max() { return this._max; }

  ramLivre() {
    return freemem();
  }

  ramOk() {
    return this.ramLivre() >= this._ramMinimaBytes;
  }

  async adquirir() {
    while (this._corrente >= this._max || !this.ramOk()) {
      await new Promise((resolve) => {
        this._fila.push(resolve);
        setTimeout(resolve, 5000);
      });
    }
    this._corrente++;
  }

  liberar() {
    this._corrente = Math.max(0, this._corrente - 1);
    const proximo = this._fila.shift();
    if (proximo) proximo();
  }
}
