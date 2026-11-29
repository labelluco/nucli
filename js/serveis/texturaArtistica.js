// Textura «artística»: un mapa de relleu il·lustrat fet només amb el MDT,
// a l'estil dels mapes de relleu ombrejat clàssics. No vol imitar la foto
// sinó fer-se entendre d'un cop d'ull:
//   - color per altitud (tintes hipsomètriques), amb la paleta repartida
//     entre les cotes de la zona: una serra de 400 m també té tot el degradat;
//   - ombrejat amb llum rasant del nord-oest i el relleu exagerat;
//   - ombres projectades (sense arribar a negre: el relleu s'ha de llegir
//     també a l'ombra);
//   - oclusió del cel: les valls estretes i els barrancs fosquegen;
//   - realç de la curvatura: a petita escala, les carenes s'aclareixen i
//     els barrancs s'enfosqueixen (el relleu queda «gravat», més nítid).
// Com que no fa servir l'ortofoto, surt igual a tot el món.
//
// Càlcul pur, sense UI: rep la graella del MDT i torna els píxels (RGBA).
// El relleu s'interpola (bicúbica) fins a la mida de la textura i l'ombrejat
// es calcula a cada píxel: les carenes i els barrancs queden nets, sense el
// desenfocament d'interpolar la llum. Les ombres projectades i l'oclusió,
// que són de mida més gran i costen més, es calculen a la resolució del MDT
// i s'interpolen.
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
// És la convenció dels mapes de relleu (amb la llum de baix, el relleu es
// llegeix invertit) i la del visor a totes les capes. Es va provar el
// sud-oest, més real (obagues fosques), i Mario va preferir la coherència
// amb les altres capes (2026-11-29).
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
// Realç de la curvatura: força, radis (píxels de la textura) i pes de cada
// escala, i límits del factor de llum. Provat amb Mario: 1,5 era suau i 2,
// massa marcat en zones planes (2026-11-29).
const CURVATURA = 1.75;
const RADIS_CURVATURA = [3, 10];
const PESOS_CURVATURA = [0.6, 0.4];
const LIMITS_CURVATURA = [0.6, 1.35];

/**
 * @param {{ncols: number, nrows: number, xll: number, yll: number, cellsize: number, valors: ArrayLike<number>}} graella
 *   El MDT (com més fi, més detall), en el sistema del requadre; fila 0 al nord.
 * @param {{minX: number, minY: number, maxX: number, maxY: number}} requadre Zona que cobreix la textura
 * @param {{maxPixels?: number}} [opcions] Costat més llarg de la textura
 * @returns {{amplada: number, alcada: number, pixels: Uint8ClampedArray}} RGBA, fila 0 al nord
 */
export function pintarArtistica(graellaOriginal, requadre, { maxPixels = 1536 } = {}) {
  // El servei de l'IGN redueix el MDT agafant un punt de cada n, sense fer
  // la mitjana: queda un soroll que l'ombrejat píxel a píxel faria visible
  // (esglaons als cingles). Una passada suau (1-2-1) el treu.
  const graella = { ...graellaOriginal, valors: suavitzar(graellaOriginal) };
  const ample = requadre.maxX - requadre.minX;
  const alt = requadre.maxY - requadre.minY;
  // Més de quatre píxels per cel·la del MDT ja no es noten.
  const costat = Math.min(maxPixels, (4 * Math.max(ample, alt)) / graella.cellsize);
  const amplada = Math.max(2, Math.round((costat * ample) / Math.max(ample, alt)));
  const alcada = Math.max(2, Math.round((costat * alt) / Math.max(ample, alt)));

  const [zBaix, zAlt] = rangCotes(graella, requadre);
  const { ombra, cel } = campsDeLlum(graella);
  const paleta = PALETA.map(([t, color]) => [t, [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)]);
  const mostrejar = mostrejador(graella);

  // El relleu a la resolució de la textura (amb una vora d'un píxel per a
  // les derivades) i el pas d'un píxel en metres.
  const bicubica = mostrejadorBicubic(graella);
  const pasX = ample / amplada;
  const pasY = alt / alcada;
  const ampleZ = amplada + 2;
  const z = new Float32Array(ampleZ * (alcada + 2));
  for (let fila = -1; fila <= alcada; fila++) {
    const y = requadre.maxY - (fila + 0.5) * pasY;
    for (let col = -1; col <= amplada; col++) {
      z[(fila + 1) * ampleZ + col + 1] = bicubica(requadre.minX + (col + 0.5) * pasX, y);
    }
  }
  const sol = vectorSol();
  // Curvatura a cada escala: l'altitud menys la mitjana del voltant, en
  // forma de pendent (dividida pel radi en metres), perquè valgui igual
  // per a zones petites i grans.
  const curvatures = RADIS_CURVATURA.map((radi) => {
    const mitjana = difuminarCaixa(z, ampleZ, alcada + 2, radi);
    return z.map((valor, i) => (EXAGERACIO * (valor - mitjana[i])) / (radi * pasX));
  });

  const pixels = new Uint8ClampedArray(amplada * alcada * 4);
  for (let fila = 0; fila < alcada; fila++) {
    const y = requadre.maxY - ((fila + 0.5) / alcada) * alt;
    for (let col = 0; col < amplada; col++) {
      const x = requadre.minX + ((col + 0.5) / amplada) * ample;
      const j = (fila + 1) * ampleZ + col + 1;
      const base = colorPaleta(paleta, (z[j] - zBaix) / (zAlt - zBaix));
      // Pendent (Horn) d'aquest píxel, amb el relleu exagerat.
      const dzdx = (EXAGERACIO * (z[j - ampleZ + 1] + 2 * z[j + 1] + z[j + ampleZ + 1] - z[j - ampleZ - 1] - 2 * z[j - 1] - z[j + ampleZ - 1])) / (8 * pasX);
      const dzdy = (EXAGERACIO * (z[j - ampleZ - 1] + 2 * z[j - ampleZ] + z[j - ampleZ + 1] - z[j + ampleZ - 1] - 2 * z[j + ampleZ] - z[j + ampleZ + 1])) / (8 * pasY);
      const lambert = Math.max(0, (-dzdx * sol[0] - dzdy * sol[1] + sol[2]) / Math.hypot(dzdx, dzdy, 1)) / sol[2];
      const directa = lambert * (LLUM_OMBRA + (1 - LLUM_OMBRA) * mostrejar(ombra, x, y));
      const curvatura = PESOS_CURVATURA[0] * curvatures[0][j] + PESOS_CURVATURA[1] * curvatures[1][j];
      const realc = Math.max(LIMITS_CURVATURA[0], Math.min(LIMITS_CURVATURA[1], 1 + CURVATURA * curvatura));
      const l = (AMBIENT + DIRECTA * directa) * Math.pow(mostrejar(cel, x, y), OCLUSIO) * realc;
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

// Direcció del sol: [est, nord, amunt].
function vectorSol() {
  return [Math.sin(AZIMUT) * Math.cos(ELEVACIO), Math.cos(AZIMUT) * Math.cos(ELEVACIO), Math.sin(ELEVACIO)];
}

// A cada cel·la del MDT: si hi arriba el sol (1) o és a l'ombra d'una altra
// muntanya (0, amb la vora suau) i la part del cel que es veu (1 = tot).
function campsDeLlum({ ncols, nrows, cellsize, valors }) {
  const sol = vectorSol();
  const z = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))] * EXAGERACIO;
  // Passos (fila, columna) per unitat de distància cap al sol i en 8 direccions.
  const cosEl = Math.cos(ELEVACIO);
  const capAlSol = [-sol[1] / cosEl, sol[0] / cosEl];
  const direccions = Array.from({ length: 8 }, (_, k) => [-Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)]);

  const ombra = new Float32Array(ncols * nrows);
  const cel = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      const z0 = z(f, c);
      // Ombra projectada: l'horitzó cap al sol, amb la vora suau (±3°).
      let horitzo = -Infinity;
      for (const d of DISTANCIES) {
        horitzo = Math.max(horitzo, (z(f + Math.round(d * capAlSol[0]), c + Math.round(d * capAlSol[1])) - z0) / (d * cellsize));
      }
      const marge = ((ELEVACIO - Math.atan(horitzo)) * 180) / Math.PI;
      ombra[f * ncols + c] = Math.max(0, Math.min(1, (marge + 2) / 6));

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
  // La vora de l'ombra es calcula cel·la a cel·la i fa esglaons: es
  // difumina una mica (també és més real, la penombra).
  return { ombra: difuminar3x3(ombra, ncols, nrows), cel };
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

// Mitjana ponderada (1-2-1 en cada direcció) de cada cel·la amb les veïnes.
function suavitzar({ ncols, nrows, valors }) {
  const valor = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))];
  const sortida = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      let suma = 0;
      for (let df = -1; df <= 1; df++) {
        for (let dc = -1; dc <= 1; dc++) suma += (2 - Math.abs(df)) * (2 - Math.abs(dc)) * valor(f + df, c + dc);
      }
      sortida[f * ncols + c] = suma / 16;
    }
  }
  return sortida;
}

// Mitjana mòbil (quadrat de costat 2r+1) d'un camp de w x h, en dues
// passades (files i columnes) amb sumes acumulades.
function difuminarCaixa(valors, w, h, r) {
  const files = new Float32Array(w * h);
  const sortida = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let suma = 0;
    for (let k = -r; k <= r; k++) suma += valors[y * w + Math.max(0, Math.min(w - 1, k))];
    for (let x = 0; x < w; x++) {
      files[y * w + x] = suma / n;
      suma += valors[y * w + Math.min(w - 1, x + r + 1)] - valors[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let suma = 0;
    for (let k = -r; k <= r; k++) suma += files[Math.max(0, Math.min(h - 1, k)) * w + x];
    for (let y = 0; y < h; y++) {
      sortida[y * w + x] = suma / n;
      suma += files[Math.min(h - 1, y + r + 1) * w + x] - files[Math.max(0, y - r) * w + x];
    }
  }
  return sortida;
}

// Mitjana de cada cel·la amb les seves veïnes (3 x 3).
function difuminar3x3(camp, ncols, nrows) {
  const sortida = new Float32Array(camp.length);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      let suma = 0;
      for (let df = -1; df <= 1; df++) {
        const ff = Math.max(0, Math.min(nrows - 1, f + df));
        for (let dc = -1; dc <= 1; dc++) suma += camp[ff * ncols + Math.max(0, Math.min(ncols - 1, c + dc))];
      }
      sortida[f * ncols + c] = suma / 9;
    }
  }
  return sortida;
}

// Mostreig bicúbic (Catmull-Rom) de l'altitud a la posició (x, y): una
// superfície suau, sense les arestes de la bilineal a cada cel·la.
function mostrejadorBicubic({ ncols, nrows, xll, yll, cellsize, valors }) {
  const yTop = yll + nrows * cellsize;
  const valor = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))];
  const pesos = (t) => [
    ((-t + 2) * t - 1) * t / 2,
    ((3 * t - 5) * t * t + 2) / 2,
    ((-3 * t + 4) * t + 1) * t / 2,
    (t - 1) * t * t / 2,
  ];
  return (x, y) => {
    const fc = (x - xll) / cellsize - 0.5;
    const ff = (yTop - y) / cellsize - 0.5;
    const c0 = Math.floor(fc);
    const f0 = Math.floor(ff);
    const px = pesos(fc - c0);
    const py = pesos(ff - f0);
    let suma = 0;
    for (let j = 0; j < 4; j++) {
      const fila = f0 - 1 + j;
      suma += py[j] * (px[0] * valor(fila, c0 - 1) + px[1] * valor(fila, c0) + px[2] * valor(fila, c0 + 1) + px[3] * valor(fila, c0 + 2));
    }
    return suma;
  };
}
