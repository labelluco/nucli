// Textura «de relleu»: una imatge sintètica però versemblant del terreny,
// calculada només a partir del MDT (sense ortofoto ni cap altra dada).
// Càlcul pur, sense UI: torna els píxels (RGBA); fer-ne un canvas és cosa
// de qui la fa servir.
//
// Cada píxel combina, en aquest ordre:
//   1. Color base per altitud absoluta (en metres, no relativa a la zona):
//      verds a baix, més secs a mitja muntanya, prats alpins i pedra a dalt.
//      Sota el nivell del mar, aigua (més fosca com més fonda).
//   2. Pendent: a partir d'uns 30° la vegetació deixa pas a la roca.
//   3. Orientació: les obagues (cara nord), més verdes i fosques; les
//      solanes, més seques.
//   4. Posició al relleu (TPI: altitud menys la mitjana del voltant): les
//      valls i els barrancs, més foscos i verds; les carenes, més clares.
//   5. Neu per damunt d'una cota (més baixa a les obagues), opcional.
//   6. Soroll en coordenades del terreny (el mateix lloc es veu sempre
//      igual), perquè les superfícies no quedin llises.
//   7. Un ombrejat molt suau: el visor 3D ja il·lumina el model, i un
//      ombrejat fort a la textura el faria veure ombrejat dues vegades.
//
// Les xifres (cotes, angles, intensitats) són de prototip: ajustar-les
// mirant zones reals.

// Color de la vegetació segons l'altitud (metres), interpolat entre parades.
const PARADES_VEGETACIO = [
  [0, [0.62, 0.68, 0.45]],
  [400, [0.58, 0.65, 0.40]],
  [900, [0.50, 0.59, 0.34]],
  [1400, [0.42, 0.52, 0.29]],
  [1900, [0.54, 0.55, 0.36]],
  [2400, [0.62, 0.59, 0.47]],
  [3000, [0.67, 0.64, 0.58]],
  [4000, [0.74, 0.72, 0.68]],
];
const ROCA_BAIXA = [0.56, 0.51, 0.45];
const ROCA_ALTA = [0.63, 0.61, 0.58];
const VERD_OBAGA = [0.33, 0.44, 0.25];
const OCRE_SOLANA = [0.71, 0.65, 0.43];
const VERD_VALL = [0.31, 0.42, 0.23];
const NEU = [0.95, 0.96, 0.97];
const AIGUA_SOMA = [0.50, 0.69, 0.80];
const AIGUA_FONDA = [0.24, 0.44, 0.58];

// Pendent (graus) on comença i on acaba el pas de vegetació a roca (el
// soroll el mou uns graus amunt o avall, perquè la vora no sigui una línia).
const ROCA_DES_DE = 24;
const ROCA_FINS_A = 46;
// La neu no s'aguanta en parets molt dretes.
const NEU_FINS_A_PENDENT = 50;
// A les obagues la neu baixa fins a aquests metres per sota de la cota.
const NEU_OBAGA_METRES = 300;

// Radi (metres) del voltant amb què es compara cada punt per saber si és
// vall o carena (TPI), i límits en cel·les de la graella.
const RADI_TPI_METRES = 150;
const RADI_TPI_CELLES = [2, 12];

// Sol per a l'ombrejat suau: el mateix que el del visor (nord-oest, 45°).
const SOL = [-0.5, 0.5, Math.SQRT1_2]; // [est, nord, amunt]
const OMBREJAT = 0.3;

/**
 * @param {{ncols: number, nrows: number, xll: number, yll: number, cellsize: number, valors: ArrayLike<number>}} graella
 *   La del MDT (vegeu Terreny), en el mateix sistema que el requadre.
 * @param {{minX: number, minY: number, maxX: number, maxY: number}} requadre Zona que cobreix la imatge
 * @param {{maxPixels?: number, neu?: number|null}} [opcions]
 *   maxPixels: costat més llarg de la imatge; neu: cota de neu en metres
 *   (null, sense neu).
 * @returns {{amplada: number, alcada: number, pixels: Uint8ClampedArray}}
 *   pixels en RGBA, la fila 0 al nord (com un canvas).
 */
export function pintarRelleu(graellaMdt, requadre, { maxPixels = 1024, neu = null } = {}) {
  // El servei de l'IGN remostreja el MDT pel veí més proper i deixa valors
  // repetits en un patró regular, que el pendent converteix en una
  // quadrícula visible. Per a la textura (no per al model) se suavitza.
  const graella = { ...graellaMdt, valors: suavitzar(graellaMdt) };
  const ample = requadre.maxX - requadre.minX;
  const alt = requadre.maxY - requadre.minY;
  const escala = maxPixels / Math.max(ample, alt);
  const amplada = Math.max(1, Math.round(ample * escala));
  const alcada = Math.max(1, Math.round(alt * escala));
  const metresPerPixel = ample / amplada;

  // Camps de la graella que després s'interpolen a cada píxel: interpolar
  // les derivades (i no el pendent i l'orientació) dona transicions suaus.
  const { dzdx, dzdy } = derivades(graella);
  const tpi = posicioRelleu(graella);
  const camps = [graella.valors, dzdx, dzdy, tpi];
  const valors = new Float64Array(camps.length);
  const mostra = mostrejador(graella);
  const radiTpi = radiTpiCelles(graella.cellsize) * graella.cellsize;
  // Desnivell (m) que es considera «molt» vall o «molt» carena.
  const escalaTpi = Math.max(4, radiTpi * 0.1);

  // Longituds d'ona del soroll: mai més petites que uns quants píxels
  // (si no, en zones grans quedaria com a gra).
  const onaGran = Math.max(80, metresPerPixel * 12);
  const onaPetita = Math.max(20, metresPerPixel * 3);

  const pixels = new Uint8ClampedArray(amplada * alcada * 4);
  const color = [0, 0, 0];
  for (let fila = 0; fila < alcada; fila++) {
    const y = requadre.maxY - (fila + 0.5) / escala;
    for (let col = 0; col < amplada; col++) {
      const x = requadre.minX + (col + 0.5) / escala;
      mostra(camps, x, y, valors);
      const [z, gx, gy, tpiPunt] = valors;
      const soroll = soroll2(x, y, onaGran, onaPetita);

      // Aigua (mar; el MDT mundial porta batimetria). Les altituds arriben
      // arrodonides al metre: la vora es fa gradual entre -0,5 i 1 m perquè
      // la costa no surti esglaonada.
      const aigua = 1 - suau(-0.5, 1, z);
      if (aigua >= 1) {
        colorAigua(z, soroll, color);
      } else {
        const tangent = Math.hypot(gx, gy);
        const pendentGraus = (Math.atan(tangent) * 180) / Math.PI;
        // Cap on baixa l'aigua: (-gx, -gy). "Nordor" 1 = mira al nord, -1 = al sud,
        // amb menys pes com més pla és el terreny.
        const nordor = tangent > 1e-6 ? (-gy / tangent) * Math.min(tangent / 0.3, 1) : 0;

        // 1. Vegetació per altitud.
        colorPerAltitud(z, color);
        // 3. Orientació (només a la vegetació; la roca es posa després).
        if (nordor > 0) barrejar(color, VERD_OBAGA, 0.25 * nordor, color);
        else barrejar(color, OCRE_SOLANA, -0.2 * nordor, color);
        // 4. Valls i carenes.
        const k = Math.max(-1, Math.min(1, tpiPunt / escalaTpi));
        if (k < 0) barrejar(color, VERD_VALL, -0.25 * k, color);
        // 2. Roca en pendents forts (i, una mica, a gran altitud).
        const roca = Math.max(suau(ROCA_DES_DE, ROCA_FINS_A, pendentGraus + 16 * soroll), 0.5 * suau(2500, 3300, z));
        if (roca > 0) {
          const pedra = barrejar(ROCA_BAIXA, ROCA_ALTA, suau(1000, 3000, z), [0, 0, 0]);
          // La roca té més variació de to que la vegetació.
          aclarir(pedra, 1 + 0.08 * soroll);
          barrejar(color, pedra, roca, color);
        }
        aclarir(color, 1 + (k > 0 ? 0.06 : 0.12) * k);
        // 6. Soroll.
        aclarir(color, 1 + 0.14 * soroll);
        // 5. Neu.
        if (neu != null) {
          const cota = neu - NEU_OBAGA_METRES * Math.max(0, nordor);
          const quantaNeu = suau(cota - 80, cota + 80, z + 60 * soroll) * (1 - suau(NEU_FINS_A_PENDENT - 10, NEU_FINS_A_PENDENT, pendentGraus));
          if (quantaNeu > 0) barrejar(color, NEU, quantaNeu, color);
        }
        // 7. Ombrejat suau (normal de la superfície · direcció del sol).
        const llum = (-gx * SOL[0] - gy * SOL[1] + SOL[2]) / Math.sqrt(gx * gx + gy * gy + 1);
        aclarir(color, 1 + OMBREJAT * (llum - SOL[2]));
        if (aigua > 0) barrejar(color, colorAigua(z, soroll, [0, 0, 0]), aigua, color);
      }

      const i = (fila * amplada + col) * 4;
      pixels[i] = color[0] * 255;
      pixels[i + 1] = color[1] * 255;
      pixels[i + 2] = color[2] * 255;
      pixels[i + 3] = 255;
    }
  }
  return { amplada, alcada, pixels };
}

/**
 * Funció que interpola (bicúbica, Catmull-Rom) diversos camps de la graella
 * en un punt. La bilineal deixa veure les cel·les quan la imatge té molts
 * més píxels que la graella; la bicúbica no fa arestes.
 * Els valors de cada cel·la són al seu centre (com a Terreny).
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

/** Filtre 3x3 (1-2-1 en cada direcció) de la graella. */
function suavitzar({ ncols, nrows, valors }) {
  const v = (f, c) => valors[Math.max(0, Math.min(nrows - 1, f)) * ncols + Math.max(0, Math.min(ncols - 1, c))];
  const sortida = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      sortida[f * ncols + c] =
        (v(f - 1, c - 1) + 2 * v(f - 1, c) + v(f - 1, c + 1) +
          2 * v(f, c - 1) + 4 * v(f, c) + 2 * v(f, c + 1) +
          v(f + 1, c - 1) + 2 * v(f + 1, c) + v(f + 1, c + 1)) / 16;
    }
  }
  return sortida;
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

function radiTpiCelles(cellsize) {
  const [minim, maxim] = RADI_TPI_CELLES;
  return Math.max(minim, Math.min(maxim, Math.round(RADI_TPI_METRES / cellsize)));
}

/** TPI: altitud de cada cel·la menys la mitjana d'un quadrat al voltant (negatiu a les valls). */
function posicioRelleu({ ncols, nrows, cellsize, valors }) {
  const r = radiTpiCelles(cellsize);
  // Mitjana mòbil separable: primer per files, després per columnes.
  const perFiles = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      let suma = 0;
      for (let k = -r; k <= r; k++) suma += valors[f * ncols + Math.max(0, Math.min(ncols - 1, c + k))];
      perFiles[f * ncols + c] = suma / (2 * r + 1);
    }
  }
  const tpi = new Float32Array(ncols * nrows);
  for (let f = 0; f < nrows; f++) {
    for (let c = 0; c < ncols; c++) {
      let suma = 0;
      for (let k = -r; k <= r; k++) suma += perFiles[Math.max(0, Math.min(nrows - 1, f + k)) * ncols + c];
      tpi[f * ncols + c] = valors[f * ncols + c] - suma / (2 * r + 1);
    }
  }
  return tpi;
}

function colorAigua(z, soroll, sortida) {
  barrejar(AIGUA_SOMA, AIGUA_FONDA, suau(0, 60, -z), sortida);
  aclarir(sortida, 1 + 0.04 * soroll);
  return sortida;
}

function colorPerAltitud(z, sortida) {
  const parades = PARADES_VEGETACIO;
  if (z <= parades[0][0]) return copiar(parades[0][1], sortida);
  for (let i = 1; i < parades.length; i++) {
    if (z <= parades[i][0]) {
      const [z0, c0] = parades[i - 1];
      const [z1, c1] = parades[i];
      return barrejar(c0, c1, (z - z0) / (z1 - z0), sortida);
    }
  }
  return copiar(parades[parades.length - 1][1], sortida);
}

/** 0 per sota de a, 1 per sobre de b, i una corba suau entremig. */
function suau(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function barrejar(a, b, t, sortida) {
  sortida[0] = a[0] + (b[0] - a[0]) * t;
  sortida[1] = a[1] + (b[1] - a[1]) * t;
  sortida[2] = a[2] + (b[2] - a[2]) * t;
  return sortida;
}

function aclarir(color, factor) {
  color[0] *= factor;
  color[1] *= factor;
  color[2] *= factor;
}

function copiar(origen, sortida) {
  sortida[0] = origen[0];
  sortida[1] = origen[1];
  sortida[2] = origen[2];
  return sortida;
}

/** Nombre pseudoaleatori (0-1) fix per a cada punt enter de la quadrícula del soroll. */
function atzar(ix, iy) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Soroll (-0.5 a 0.5) de tres octaves, cadascuna girada un angle diferent
 * perquè no es noti la quadrícula del soroll de valor.
 */
function soroll2(x, y, onaGran, onaPetita) {
  const a = sorollValor((0.8 * x - 0.6 * y) / onaGran, (0.6 * x + 0.8 * y) / onaGran);
  const ona = Math.sqrt(onaGran * onaPetita);
  const b = sorollValor((0.28 * x + 0.96 * y) / ona + 17.3, (-0.96 * x + 0.28 * y) / ona);
  const c = sorollValor((-0.5 * x + 0.87 * y) / onaPetita + 41.7, (0.87 * x + 0.5 * y) / onaPetita);
  return 0.5 * a + 0.3 * b + 0.2 * c - 0.5;
}

/** Soroll de valor (0-1): atzar a cada punt enter, interpolat suaument entremig. */
function sorollValor(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = x - ix;
  const ty = y - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = atzar(ix, iy);
  const b = atzar(ix + 1, iy);
  const c = atzar(ix, iy + 1);
  const d = atzar(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
