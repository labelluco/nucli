// Botó Enrere d'Android: en lloc de tancar l'app de cop, el primer toc
// avisa «Torna a prémer Enrere per sortir» i només el segon (abans de 2 s)
// la tanca, com fan moltes apps (comentari dels provadors, 2026-12).
//
// Abans d'avisar, Enrere desfà el que hi hagi obert, en aquest ordre:
//  1. el que digui l'app (opció tancar);
//  2. el diàleg <dialog> obert (com la tecla Esc: amb l'event cancel, que
//     l'app pot impedir, i sense returnValue, perquè no compti com a «Desar»);
//  3. el primer botó visible de la llista botons (Tancar el 3D, Tornar a la
//     llista...): fa el mateix que tocar-lo, confirmacions incloses;
//  4. l'historial de la WebView, si n'hi ha.
// Si hi ha feina en curs (opció enCurs: una gravació, una mesura), el segon
// toc deixa l'app en segon pla en lloc de tancar-la, i la feina continua.
//
// Sense bundler: es crida pel pont natiu de Capacitor (window.Capacitor)
// amb nativeCallback i nativePromise, com serveis/enllacNatiu.js de les
// apps (connector App, @capacitor/app). A la web no fa res: el navegador
// ja té el seu botó Enrere.

import { t } from '../i18n/i18n.js';
import { mostrarAvis } from './avisos.js';

const CONNECTOR = 'App';
const MARGE_MS = 2000;

let inicialitzat = false;

function esNatiu() {
  return Boolean(globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor.isPluginAvailable?.(CONNECTOR));
}

function visible(element) {
  return Boolean(element && !element.disabled && element.getClientRects().length > 0);
}

function tancarDialeg() {
  const oberts = document.querySelectorAll('dialog[open]');
  if (!oberts.length) return false;
  // El modal és el de davant encara que no sigui l'últim del DOM.
  const dialeg = document.querySelector('dialog[open]:modal') ?? oberts[oberts.length - 1];
  const cancel = new Event('cancel', { cancelable: true });
  if (dialeg.dispatchEvent(cancel)) {
    dialeg.returnValue = '';
    dialeg.close();
  }
  return true;
}

function tocarBoto(ids) {
  for (const id of ids) {
    const boto = document.getElementById(id);
    if (visible(boto)) {
      boto.click();
      return true;
    }
  }
  return false;
}

function cridar(funcio) {
  try {
    return Boolean(funcio?.());
  } catch (error) {
    console.error(error);
    return false;
  }
}

/**
 * Amb un escoltador de backButton, Capacitor ja no fa la seva acció per
 * defecte: tot el que passa en prémer Enrere ho decideix aquesta funció.
 * Crida-la tan aviat com es pugui en arrencar (abans d'esperar cap consulta):
 * les funcions de les opcions només s'executen en prémer Enrere.
 * @param {{
 *   tancar?: () => boolean,
 *   botons?: string[],
 *   enCurs?: () => boolean,
 * }} [opcions]
 *   tancar(): l'app tanca el seu panell o mode obert i torna true; si no hi
 *     havia res, torna false.
 *   botons: ids dels botons de tornar o tancar, per ordre de prioritat.
 *   enCurs(): true si hi ha feina que ha de continuar en segon pla.
 */
export function inicialitzarSortirAmbEnrere({ tancar, botons = [], enCurs } = {}) {
  if (!esNatiu() || inicialitzat) return;
  inicialitzat = true;
  let darrerToc = 0;
  globalThis.Capacitor.nativeCallback(CONNECTOR, 'addListener', { eventName: 'backButton' }, (dades, error) => {
    if (error) {
      console.error(error);
      return;
    }
    if (cridar(tancar) || tancarDialeg() || tocarBoto(botons)) {
      darrerToc = 0;
      return;
    }
    if (dades?.canGoBack) {
      darrerToc = 0;
      history.back();
      return;
    }
    const segonPla = cridar(enCurs);
    const ara = Date.now();
    if (ara - darrerToc < MARGE_MS) {
      darrerToc = 0;
      globalThis.Capacitor.nativePromise(CONNECTOR, segonPla ? 'minimizeApp' : 'exitApp', {})
        .catch((errorSortir) => console.error(errorSortir));
      return;
    }
    darrerToc = ara;
    const text = segonPla ? 'Torna a prémer Enrere per deixar l\'app en segon pla' : 'Torna a prémer Enrere per sortir';
    mostrarAvis(t(text), { durada: MARGE_MS });
  });
}
