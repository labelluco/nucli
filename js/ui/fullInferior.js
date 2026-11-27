// Full inferior: el panell de les apps (.panell) es plega i es desplega
// al mòbil com el de Google Maps.
//
//   - Lliscar el dit cap avall des de la franja de dalt (la barreta i el
//     títol) el plega; cap amunt, el desplega. Plegat, també es pot
//     lliscar cap amunt des de qualsevol punt del panell.
//   - Tocar la franja de dalt el plega o el desplega.
//   - Si el contingut està desplaçat, lliscar cap avall primer el torna a
//     dalt de tot: el panell només es plega quan ja hi és.
//
// Només al mòbil: a partir de 900 px d'ample (css/nucli.css) el panell no
// es plega i la barreta està amagada, i aquí no es fa res.
//
// La zona de la barreta (.panell__ansa) i el touch-action que deixa
// lliscar sense desplaçar la pàgina són a css/nucli.css.
//
// Ús:  inicialitzarFullInferior(document.getElementById('panell'));

const PLEGAT = 'panell--plegat';
// Distància (px) que ha de recórrer el dit perquè compti com a lliscar.
const LLINDAR = 30;
const MOBIL = window.matchMedia('(max-width: 899.98px)');

/** @param {HTMLElement} panell */
export function inicialitzarFullInferior(panell) {
  // Gest en curs: on ha començat i si ja s'ha resolt.
  /** @type {{id: number, y: number, resolt: boolean} | null} */
  let gest = null;
  // Després de lliscar, el navegador pot enviar un clic: s'ignora.
  let ignorarClic = false;

  const esPlegat = () => panell.classList.contains(PLEGAT);
  const esFranja = (element) => element.closest('.panell__ansa, .panell__titol');
  // Els camps (per exemple, un control lliscant) fan servir el dit per a ells.
  const esCamp = (element) => element.closest('input, select, textarea, [contenteditable]');

  function plegar() {
    panell.scrollTop = 0;
    panell.classList.add(PLEGAT);
  }
  function desplegar() {
    panell.classList.remove(PLEGAT);
  }

  panell.addEventListener('pointerdown', (e) => {
    ignorarClic = false;
    gest = null;
    if (!MOBIL.matches || !e.isPrimary || e.button !== 0) return;
    const element = /** @type {Element} */ (e.target);
    if (esFranja(element) || (esPlegat() && !esCamp(element))) {
      gest = { id: e.pointerId, y: e.clientY, resolt: false };
    }
  });

  panell.addEventListener('pointermove', (e) => {
    if (!gest || gest.resolt || e.pointerId !== gest.id) return;
    const dy = e.clientY - gest.y;
    if (Math.abs(dy) < LLINDAR) return;
    gest.resolt = true;
    ignorarClic = true;
    if (dy < 0) desplegar();
    else if (panell.scrollTop > 0) panell.scrollTo({ top: 0, behavior: 'smooth' });
    else plegar();
  });

  const acabar = (e) => {
    if (gest && e.pointerId === gest.id) gest = null;
  };
  panell.addEventListener('pointerup', acabar);
  panell.addEventListener('pointercancel', acabar);

  // En fase de captura, perquè cap botó rebi el clic d'un gest de lliscar.
  panell.addEventListener('click', (e) => {
    if (!ignorarClic) return;
    ignorarClic = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // Tocar la franja de dalt.
  panell.addEventListener('click', (e) => {
    if (!MOBIL.matches || !esFranja(/** @type {Element} */ (e.target))) return;
    if (esPlegat()) desplegar();
    else plegar();
  });
}
