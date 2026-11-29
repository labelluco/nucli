// Textura «natural»: l'ortofoto feta servir com a dada, no com a imatge.
// Cada píxel es classifica (bosc, matoll, roca, terra nua, aigua) i es torna a
// pintar amb colors propis, nets i sense les ombres de la foto; a sobre hi
// va el gra fi de l'ortofoto (arbres, mates i pedres soltes) i el relleu fi
// del MDT (valls, carenes i un ombrejat suau). Surt una imatge que s'assembla
// al lloc però que té l'aspecte d'un mapa il·lustrat.
//
// Càlcul pur, sense UI: rep els píxels de l'ortofoto i la graella del MDT i
// torna els píxels de la textura (RGBA). Carregar les dades i fer-ne un
// canvas és cosa de generadorModel.js.
//
// Passos:
//   1. A cada píxel de la textura (en el sistema del model), el color de
//      l'ortofoto i l'altitud i les derivades del MDT.
//   2. Les ombres de la foto: es busca d'on venia el sol el dia del vol (la
//      direcció amb què la lluminositat de la foto s'assembla més a la
//      il·luminació calculada amb el relleu) i es compensen. Sense això, les
//      obagues es confondrien amb bosc.
//   3. Pesos de cada classe (no una classe única: les vores queden suaus)
//      a partir de la lluminositat sense ombres i del to (verd, rogenc, blau).
//   4. Color: la mitjana dels colors de les classes, pel relleu fi i pel
//      detall de l'ortofoto (la seva lluminositat respecte a la del voltant).
//
// Els llindars estan ajustats amb la PNOA (Penyagolosa, 2026-11-29): amb
// altres paisatges o amb Sentinel-2 caldrà revisar-los.

// Colors de cada classe (RGB, 0-1).
const COLORS = {
  bosc: [0.16, 0.25, 0.12],
  matoll: [0.49, 0.5, 0.38],
  roca: [0.8, 0.78, 0.72],
  terra: [0.67, 0.52, 0.39],
  aigua: [0.3, 0.45, 0.55],
};
const CLASSES = ['bosc', 'roca', 'terra', 'aigua'];

// Sol del visor (nord-oest, 45°) per a l'ombrejat suau: [est, nord, amunt].
const SOL_VISOR = [-0.5, 0.5, Math.SQRT1_2];
// Força de l'ombrejat: el visor ja il·lumina el model, i un ombrejat fort a
// la textura el faria veure ombrejat dues vegades.
const OMBREJAT = 0.3;
// Força del detall de l'ortofoto (0: cap; 1: tal qual).
const DETALL = 0.75;

// Radis (metres) dels difuminats: per classificar, per suavitzar les vores
// de les classes, per mesurar el detall i per a les valls i carenes.
const RADI_CLASSIFICAR = 3;
const RADI_ROIG = 5;
const RADI_VORES = 5;
const RADI_DETALL = 7;
const RADI_VALLS = [12, 40];

// Cada quants píxels de la textura es calcula exactament la coordenada a
// l'ortofoto (que pot ser en Web Mercator); entremig s'interpola.
const PAS_UV = 16;

/**
 * @param {{amplada: number, alcada: number, dades: Uint8ClampedArray}} orto Píxels RGBA de l'ortofoto
 * @param {(x: number, y: number) => [number, number]} aUV Coordenada (0-1, v cap amunt) a l'ortofoto d'un punt del terreny
 * @param {{ncols: number, nrows: number, xll: number, yll: number, cellsize: number, valors: ArrayLike<number>}} graella
 *   El MDT (com més fi, més detall), en el sistema del requadre.
 * @param {{minX: number, minY: number, maxX: number, maxY: number}} requadre Zona que cobreix la textura
 * @param {{maxPixels?: number}} [opcions] Costat més llarg de la textura
 * @returns {{amplada: number, alcada: number, pixels: Uint8ClampedArray}} RGBA, la fila 0 al nord
 */
export function pintarNatural(orto, aUV, graella, requadre, { maxPixels = 1536 } = {}) {
  const ample = requadre.maxX - requadre.minX;
  const alt = requadre.maxY - requadre.minY;
  const escala = maxPixels / Math.max(ample, alt);
  const amplada = Math.max(1, Math.round(ample * escala));
  const alcada = Math.max(1, Math.round(alt * escala));
  const metresPerPixel = ample / amplada;
  const radi = (metres) => Math.max(1, Math.round(metres / metresPerPixel));
  const n = amplada * alcada;
  const mida = [amplada, alcada];

  // 1. Ortofoto i MDT a cada píxel.
  const L = new Float32Array(n);
  const verd = new Float32Array(n);
  const roig = new Float32Array(n);
  const blau = new Float32Array(n);
  const Z = new Float32Array(n);
  const GX = new Float32Array(n);
  const GY = new Float32Array(n);
  const { dzdx, dzdy } = derivades(graella);
  const camps = [graella.valors, dzdx, dzdy];
  const valors = new Float64Array(3);
  const mostra = mostrejador(graella);
  const uv = coordenadesOrto(aUV, requadre, amplada, alcada, escala);
  const rgb = [0, 0, 0];
  for (let fila = 0; fila < alcada; fila++) {
    const y = requadre.maxY - (fila + 0.5) / escala;
    for (let col = 0; col < amplada; col++) {
      const x = requadre.minX + (col + 0.5) / escala;
      const p = fila * amplada + col;
      mostra(camps, x, y, valors);
      Z[p] = valors[0];
      GX[p] = valors[1];
      GY[p] = valors[2];
      const [u, v] = uv(col, fila);
      colorOrto(orto, u, v, rgb);
      const [r, g, b] = rgb;
      L[p] = (r + g + b) / 3;
      verd[p] = g - (r + b) / 2;
      roig[p] = r - g;
      blau[p] = b - Math.max(r, g);
    }
  }

  // 2. Lluminositat sense les ombres del relleu.
  const sol = solDelVol(L, GX, GY);
  const ombra = new Float32Array(n);
  let Lc = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const norma = Math.sqrt(GX[p] * GX[p] + GY[p] * GY[p] + 1);
    ombra[p] = (-GX[p] * SOL_VISOR[0] - GY[p] * SOL_VISOR[1] + SOL_VISOR[2]) / norma;
    if (sol) {
      const llum = Math.max(0.05, (-GX[p] * sol[0] - GY[p] * sol[1] + sol[2]) / norma);
      Lc[p] = L[p] / (0.5 + (0.5 * llum) / sol[2]);
    } else {
      Lc[p] = L[p];
    }
  }

  // 3. Pesos de cada classe, amb els trets difuminats perquè no manin els píxels solts.
  Lc = difuminar(Lc, mida, radi(RADI_CLASSIFICAR));
  const verdD = difuminar(verd, mida, radi(RADI_CLASSIFICAR));
  const roigD = difuminar(roig, mida, radi(RADI_ROIG));
  const blauD = difuminar(blau, mida, radi(RADI_ROIG));
  let pesos = CLASSES.map(() => new Float32Array(n));
  for (let p = 0; p < n; p++) {
    const aigua = suau(0.01, 0.05, blauD[p]) * suau(0.45, 0.3, Lc[p]);
    const bosc = suau(0.3, 0.19, Lc[p]) * suau(-0.01, 0.02, verdD[p]) * (1 - aigua);
    const roca = suau(0.4, 0.56, Lc[p]) * (1 - suau(0.03, 0.07, verdD[p])) * (1 - aigua);
    const terra = suau(0.015, 0.05, roigD[p]) * (1 - bosc) * (1 - aigua);
    const total = Math.max(1, bosc + roca + terra + aigua);
    pesos[0][p] = bosc / total;
    pesos[1][p] = roca / total;
    pesos[2][p] = terra / total;
    pesos[3][p] = aigua / total;
  }
  // Vores netes entre classes. El matoll és el que queda.
  pesos = pesos.map((p) => difuminar(p, mida, radi(RADI_VORES)));

  // 4. Color: classes x relleu fi x detall de l'ortofoto.
  const Ld = difuminar(L, mida, radi(RADI_DETALL));
  const [r1, r2] = RADI_VALLS;
  const zVall1 = difuminar(Z, mida, radi(r1));
  const zVall2 = difuminar(Z, mida, radi(r2));
  const escalaVall1 = Math.max(6, radi(r1) * metresPerPixel * 0.5);
  const escalaVall2 = Math.max(20, radi(r2) * metresPerPixel * 0.5);
  const colors = CLASSES.map((c) => COLORS[c]);
  const pixels = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < n; p++) {
    let matoll = 1;
    const c = [0, 0, 0];
    for (let k = 0; k < CLASSES.length; k++) {
      const w = pesos[k][p];
      matoll -= w;
      c[0] += w * colors[k][0];
      c[1] += w * colors[k][1];
      c[2] += w * colors[k][2];
    }
    matoll = Math.max(0, matoll);
    const k1 = Math.max(-1, Math.min(1, (Z[p] - zVall1[p]) / escalaVall1));
    const k2 = Math.max(-1, Math.min(1, (Z[p] - zVall2[p]) / escalaVall2));
    const relleu = (1 + 0.1 * k1 + 0.08 * k2) * (1 + OMBREJAT * (ombra[p] - SOL_VISOR[2]));
    const detall = Math.max(0.55, Math.min(1.5, L[p] / Math.max(0.02, Ld[p])));
    const factor = relleu * (1 + DETALL * (detall - 1)) * 255;
    const i = p * 4;
    pixels[i] = (c[0] + matoll * COLORS.matoll[0]) * factor;
    pixels[i + 1] = (c[1] + matoll * COLORS.matoll[1]) * factor;
    pixels[i + 2] = (c[2] + matoll * COLORS.matoll[2]) * factor;
    pixels[i + 3] = 255;
  }
  return { amplada, alcada, pixels };
}

/**
 * Direcció del sol el dia del vol ([est, nord, amunt]), o null si la foto no
 * hi té prou relació (cel tapat, terreny pla...). Es prova una quadrícula
 * d'azimuts i alçades i es tria la que fa que la il·luminació calculada amb
 * el relleu s'assembli més (correlació) a la lluminositat de la foto.
 */
function solDelVol(L, GX, GY) {
  let millor = null;
  let millorCorrelacio = 0.1;
  for (const alcada of [35, 50, 65]) {
    for (let azimut = 90; azimut <= 270; azimut += 30) {
      const a = (azimut * Math.PI) / 180;
      const e = (alcada * Math.PI) / 180;
      const sol = [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, m = 0;
      for (let p = 0; p < L.length; p += 37) {
        const llum = (-GX[p] * sol[0] - GY[p] * sol[1] + sol[2]) / Math.sqrt(GX[p] * GX[p] + GY[p] * GY[p] + 1);
        sx += llum; sy += L[p]; sxx += llum * llum; syy += L[p] * L[p]; sxy += llum * L[p]; m++;
      }
      const correlacio = (sxy - (sx * sy) / m) / Math.sqrt((sxx - (sx * sx) / m) * (syy - (sy * sy) / m) || 1);
      if (correlacio > millorCorrelacio) {
        millorCorrelacio = correlacio;
        millor = sol;
      }
    }
  }
  return millor;
}

/**
 * Funció (col, fila) -> [u, v] a l'ortofoto. aUV es calcula exactament cada
 * PAS_UV píxels (pot fer una projecció per punt) i s'interpola entremig:
 * la deformació entre sistemes és suau a aquesta escala.
 */
function coordenadesOrto(aUV, requadre, amplada, alcada, escala) {
  const nx = Math.ceil(amplada / PAS_UV) + 1;
  const ny = Math.ceil(alcada / PAS_UV) + 1;
  const nodes = new Float64Array(nx * ny * 2);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [u, v] = aUV(requadre.minX + (i * PAS_UV) / escala, requadre.maxY - (j * PAS_UV) / escala);
      nodes[(j * nx + i) * 2] = u;
      nodes[(j * nx + i) * 2 + 1] = v;
    }
  }
  const sortida = [0, 0];
  return (col, fila) => {
    const fx = (col + 0.5) / PAS_UV;
    const fy = (fila + 0.5) / PAS_UV;
    const i = Math.min(nx - 2, Math.floor(fx));
    const j = Math.min(ny - 2, Math.floor(fy));
    const tx = fx - i;
    const ty = fy - j;
    for (let k = 0; k < 2; k++) {
      const a = nodes[(j * nx + i) * 2 + k];
      const b = nodes[(j * nx + i + 1) * 2 + k];
      const c = nodes[((j + 1) * nx + i) * 2 + k];
      const d = nodes[((j + 1) * nx + i + 1) * 2 + k];
      sortida[k] = a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
    }
    return sortida;
  };
}

/** Color (0-1) de l'ortofoto a la coordenada (u, v), interpolat (bilineal). */
function colorOrto({ amplada, alcada, dades }, u, v, sortida) {
  const x = Math.max(0, Math.min(amplada - 1.001, u * amplada - 0.5));
  const y = Math.max(0, Math.min(alcada - 1.001, (1 - v) * alcada - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const i = (y0 * amplada + x0) * 4;
  const j = i + amplada * 4;
  for (let k = 0; k < 3; k++) {
    sortida[k] =
      (dades[i + k] * (1 - tx) * (1 - ty) + dades[i + 4 + k] * tx * (1 - ty) + dades[j + k] * (1 - tx) * ty + dades[j + 4 + k] * tx * ty) / 255;
  }
}

/**
 * Mitjana mòbil d'un camp d'amplada x alçada en un quadrat de costat 2r+1
 * (separable, amb sumes acumulades: el cost no depèn del radi).
 */
function difuminar(valors, [amplada, alcada], r) {
  const files = new Float32Array(valors.length);
  const sortida = new Float32Array(valors.length);
  const costat = 2 * r + 1;
  for (let y = 0; y < alcada; y++) {
    const fila = y * amplada;
    let suma = 0;
    for (let k = -r; k <= r; k++) suma += valors[fila + Math.max(0, Math.min(amplada - 1, k))];
    for (let x = 0; x < amplada; x++) {
      files[fila + x] = suma / costat;
      suma += valors[fila + Math.min(amplada - 1, x + r + 1)] - valors[fila + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < amplada; x++) {
    let suma = 0;
    for (let k = -r; k <= r; k++) suma += files[Math.max(0, Math.min(alcada - 1, k)) * amplada + x];
    for (let y = 0; y < alcada; y++) {
      sortida[y * amplada + x] = suma / costat;
      suma += files[Math.min(alcada - 1, y + r + 1) * amplada + x] - files[Math.max(0, y - r) * amplada + x];
    }
  }
  return sortida;
}

/**
 * Funció que interpola (bicúbica, Catmull-Rom) diversos camps de la graella
 * en un punt: la bilineal deixaria veure les cel·les quan la textura té més
 * píxels que la graella. Els valors de cada cel·la són al seu centre (com a Terreny).
 */
function mostrejador({ ncols, nrows, xll, yll, cellsize }) {
  const yTop = yll + nrows * cellsize;
  const pesX = new Float64Array(4);
  const pesY = new Float64Array(4);
  const columnes = new Int32Array(4);
  const files = new Int32Array(4);
  return (camps, x, y, sortida) => {
    const fc = (x - xll) / cellsize - 0.5;
    const ff = (yTop - y) / cellsize - 0.5;
    const c0 = Math.floor(fc);
    const f0 = Math.floor(ff);
    pesosCatmullRom(fc - c0, pesX);
    pesosCatmullRom(ff - f0, pesY);
    for (let k = 0; k < 4; k++) {
      columnes[k] = Math.max(0, Math.min(ncols - 1, c0 - 1 + k));
      files[k] = Math.max(0, Math.min(nrows - 1, f0 - 1 + k)) * ncols;
    }
    for (let i = 0; i < camps.length; i++) {
      const v = camps[i];
      let suma = 0;
      for (let j = 0; j < 4; j++) {
        const fila = files[j];
        suma += pesY[j] * (pesX[0] * v[fila + columnes[0]] + pesX[1] * v[fila + columnes[1]] + pesX[2] * v[fila + columnes[2]] + pesX[3] * v[fila + columnes[3]]);
      }
      sortida[i] = suma;
    }
  };
}

function pesosCatmullRom(t, pes) {
  const t2 = t * t;
  const t3 = t2 * t;
  pes[0] = 0.5 * (-t3 + 2 * t2 - t);
  pes[1] = 0.5 * (3 * t3 - 5 * t2 + 2);
  pes[2] = 0.5 * (-3 * t3 + 4 * t2 + t);
  pes[3] = 0.5 * (t3 - t2);
}

/** dz/dx (cap a l'est) i dz/dy (cap al nord) de cada cel·la, pel mètode de Horn (vegeu gradients.js). */
function derivades({ ncols, nrows, cellsize, valors }) {
  const dzdx = new Float32Array(ncols * nrows);
  const dzdy = new Float32Array(ncols * nrows);
  const z = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))];
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      const a = z(f - 1, c - 1), b = z(f - 1, c), cc = z(f - 1, c + 1);
      const d = z(f, c - 1), ff = z(f, c + 1);
      const g = z(f + 1, c - 1), h = z(f + 1, c), i = z(f + 1, c + 1);
      dzdx[f * ncols + c] = (cc + 2 * ff + i - (a + 2 * d + g)) / (8 * cellsize);
      dzdy[f * ncols + c] = (a + 2 * b + cc - (g + 2 * h + i)) / (8 * cellsize);
    }
  }
  return { dzdx, dzdy };
}

/** 0 quan x és a (o abans), 1 quan és b (o després), i una corba suau entremig. a pot ser més gran que b. */
function suau(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
