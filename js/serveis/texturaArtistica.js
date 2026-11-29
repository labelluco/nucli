// Textura «artística»: un mapa de relleu il·lustrat fet només amb el MDT,
// a l'estil dels mapes de relleu ombrejat clàssics. No vol imitar la foto
// sinó fer-se entendre d'un cop d'ull:
//   - color per altitud (tintes hipsomètriques), amb la paleta repartida
//     entre les cotes de la zona: una serra de 400 m també té tot el degradat;
//   - ombrejat amb llum rasant del nord-oest i el relleu exagerat;
//   - ombres projectades (sense arribar a negre: el relleu s'ha de llegir
//     també a l'ombra);
//   - oclusió del cel: les valls estretes i els barrancs fosquegen.
// Com que no fa servir l'ortofoto, surt igual a tot el món.
//
// Càlcul pur, sense UI: rep la graella del MDT i torna els píxels (RGBA).
// Els camps de llum es calculen a la resolució del MDT i cada píxel de la
// textura els interpola.
//
// Paleta i paràmetres triats amb Mario (Penyagolosa, 3 i 20 km, 2026-11-29):
// paleta «atles», ombrejat fort.

// Paleta: [posició entre la cota baixa (0) i l'alta (1), color].
const PALETA = [
  [0, '#4f7a3d'],
  [0.3, '#93aa5c'],
  [0.55, '#dacb8c'],
  [0.8, '#b98656'],
  [1, '#d9d0c2'],
];
// Part de les cotes que queda fora de la paleta per cada extrem: un pic o
// un forat aïllat no s'emporta tot el degradat.
const PERCENTIL = 0.01;

// Sol de la textura: del nord-oest, baix (la llum rasant ressalta el relleu).
const AZIMUT = (315 * Math.PI) / 180;
const ELEVACIO = (32 * Math.PI) / 180;
// Exageració del relleu per a l'ombrejat i les ombres (no per al model).
const EXAGERACIO = 1.5;
// Llum: ambiental + directa, i quant fosqueja l'oclusió.
const AMBIENT = 0.38;
const DIRECTA = 0.72;
const OCLUSIO = 1.6;
// Llum que arriba a les ombres projectades (0: negre).
const LLUM_OMBRA = 0.4;
// Distàncies (en cel·les) on es mira l'horitzó: per a les ombres, fins a
// 200; per a l'oclusió, fins a 40.
const DISTANCIES = [1, 2, 3, 5, 8, 12, 18, 27, 40, 60, 90, 135, 200];
const DISTANCIA_OCLUSIO = 40;

/**
 * @param {{ncols: number, nrows: number, xll: number, yll: number, cellsize: number, valors: ArrayLike<number>}} graella
 *   El MDT (com més fi, més detall), en el sistema del requadre; fila 0 al nord.
 * @param {{minX: number, minY: number, maxX: number, maxY: number}} requadre Zona que cobreix la textura
 * @param {{maxPixels?: number}} [opcions] Costat més llarg de la textura
 * @returns {{amplada: number, alcada: number, pixels: Uint8ClampedArray}} RGBA, fila 0 al nord
 */
export function pintarArtistica(graella, requadre, { maxPixels = 1536 } = {}) {
  const ample = requadre.maxX - requadre.minX;
  const alt = requadre.maxY - requadre.minY;
  // Més de dos píxels per cel·la del MDT no afegeix res.
  const costat = Math.min(maxPixels, 2 * Math.max(ample, alt) / graella.cellsize);
  const amplada = Math.max(2, Math.round((costat * ample) / Math.max(ample, alt)));
  const alcada = Math.max(2, Math.round((costat * alt) / Math.max(ample, alt)));

  const [zBaix, zAlt] = rangCotes(graella, requadre);
  const { llum, cel } = campsDeLlum(graella);
  const paleta = PALETA.map(([t, color]) => [t, [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)]);
  const mostrejar = mostrejador(graella);

  const pixels = new Uint8ClampedArray(amplada * alcada * 4);
  for (let fila = 0; fila < alcada; fila++) {
    const y = requadre.maxY - ((fila + 0.5) / alcada) * alt;
    for (let col = 0; col < amplada; col++) {
      const x = requadre.minX + ((col + 0.5) / amplada) * ample;
      const base = colorPaleta(paleta, (mostrejar(graella.valors, x, y) - zBaix) / (zAlt - zBaix));
      const directa = mostrejar(llum, x, y);
      const l = (AMBIENT + DIRECTA * directa) * Math.pow(mostrejar(cel, x, y), OCLUSIO);
      // Al sol, una mica més càlid; a l'ombra, una mica més blau.
      const tint = [1 + 0.06 * (directa - 0.5), 1, 1 - 0.08 * (directa - 0.5)];
      const i = (fila * amplada + col) * 4;
      for (let k = 0; k < 3; k++) pixels[i + k] = 255 * Math.pow(Math.max(0, base[k] * l * tint[k]), 1 / 1.1);
      pixels[i + 3] = 255;
    }
  }
  return { amplada, alcada, pixels };
}

// Cotes baixa i alta de la zona (percentils), només amb les cel·les de dins.
function rangCotes({ ncols, nrows, xll, yll, cellsize, valors }, requadre) {
  const cotes = [];
  for (let f = 0; f < nrows; f++) {
    const y = yll + (nrows - f - 0.5) * cellsize;
    if (y < requadre.minY || y > requadre.maxY) continue;
    for (let c = 0; c < ncols; c++) {
      const x = xll + (c + 0.5) * cellsize;
      if (x >= requadre.minX && x <= requadre.maxX) cotes.push(valors[f * ncols + c]);
    }
  }
  if (cotes.length === 0) for (let i = 0; i < valors.length; i++) cotes.push(valors[i]);
  cotes.sort((a, b) => a - b);
  const baix = cotes[Math.floor(cotes.length * PERCENTIL)];
  const alt = cotes[Math.floor(cotes.length * (1 - PERCENTIL))];
  return [baix, Math.max(alt, baix + 1)];
}

// A cada cel·la del MDT: la llum directa (1 = terreny pla al sol, amb les
// ombres projectades) i la part del cel que es veu (1 = tot).
function campsDeLlum({ ncols, nrows, cellsize, valors }) {
  const sol = [Math.sin(AZIMUT) * Math.cos(ELEVACIO), Math.cos(AZIMUT) * Math.cos(ELEVACIO), Math.sin(ELEVACIO)]; // est, nord, amunt
  const z = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))] * EXAGERACIO;
  // Passos (fila, columna) per unitat de distància cap al sol i en 8 direccions.
  const cosEl = Math.cos(ELEVACIO);
  const capAlSol = [-sol[1] / cosEl, sol[0] / cosEl];
  const direccions = Array.from({ length: 8 }, (_, k) => [-Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)]);

  const llum = new Float32Array(ncols * nrows);
  const cel = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      const z0 = z(f, c);
      // Pendent (Horn) i Lambert respecte al terreny pla.
      const dzdx = (z(f - 1, c + 1) + 2 * z(f, c + 1) + z(f + 1, c + 1) - z(f - 1, c - 1) - 2 * z(f, c - 1) - z(f + 1, c - 1)) / (8 * cellsize);
      const dzdy = (z(f - 1, c - 1) + 2 * z(f - 1, c) + z(f - 1, c + 1) - z(f + 1, c - 1) - 2 * z(f + 1, c) - z(f + 1, c + 1)) / (8 * cellsize);
      const lambert = Math.max(0, (-dzdx * sol[0] - dzdy * sol[1] + sol[2]) / Math.hypot(dzdx, dzdy, 1)) / sol[2];

      // Ombra projectada: l'horitzó cap al sol, amb la vora suau (±3°).
      let horitzo = -Infinity;
      for (const d of DISTANCIES) {
        horitzo = Math.max(horitzo, (z(f + Math.round(d * capAlSol[0]), c + Math.round(d * capAlSol[1])) - z0) / (d * cellsize));
      }
      const marge = ((ELEVACIO - Math.atan(horitzo)) * 180) / Math.PI;
      const ombra = Math.max(0, Math.min(1, (marge + 2) / 6));
      llum[f * ncols + c] = lambert * (LLUM_OMBRA + (1 - LLUM_OMBRA) * ombra);

      // Oclusió: mitjana del cel que es veu en 8 direccions.
      let suma = 0;
      for (const [df, dc] of direccions) {
        let maxim = 0;
        for (const d of DISTANCIES) {
          if (d > DISTANCIA_OCLUSIO) break;
          maxim = Math.max(maxim, (z(f + Math.round(d * df), c + Math.round(d * dc)) - z0) / (d * cellsize));
        }
        suma += 1 - Math.sin(Math.atan(maxim));
      }
      cel[f * ncols + c] = suma / 8;
    }
  }
  return { llum, cel };
}

function colorPaleta(paleta, t) {
  const u = Math.max(0, Math.min(1, t));
  let i = 1;
  while (i < paleta.length - 1 && u > paleta[i][0]) i++;
  const [t0, c0] = paleta[i - 1];
  const [t1, c1] = paleta[i];
  const s = (u - t0) / (t1 - t0);
  return c0.map((v, k) => v + (c1[k] - v) * s);
}

// Mostreig bilineal d'un camp de la graella a la posició (x, y).
function mostrejador({ ncols, nrows, xll, yll, cellsize }) {
  const yTop = yll + nrows * cellsize;
  return (camp, x, y) => {
    const fc = (x - xll) / cellsize - 0.5;
    const ff = (yTop - y) / cellsize - 0.5;
    const c0 = Math.max(0, Math.min(ncols - 2, Math.floor(fc)));
    const f0 = Math.max(0, Math.min(nrows - 2, Math.floor(ff)));
    const tx = Math.min(1, Math.max(0, fc - c0));
    const ty = Math.min(1, Math.max(0, ff - f0));
    const i = f0 * ncols + c0;
    return (
      camp[i] * (1 - tx) * (1 - ty) +
      camp[i + 1] * tx * (1 - ty) +
      camp[i + ncols] * (1 - tx) * ty +
      camp[i + ncols + 1] * tx * ty
    );
  };
}
