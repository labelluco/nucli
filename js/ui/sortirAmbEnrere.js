// Botó Enrere d'Android: en lloc de tancar l'app de cop, el primer toc
// avisa «Torna a prémer Enrere per sortir» i només el segon (abans de 2 s)
// la tanca, com fan moltes apps (comentari dels provadors, 2026-12).
//
// Abans d'avisar, Enrere tanca el que hi hagi obert: primer el que digui
// l'app (opció tancar), després el diàleg <dialog> obert de més amunt, i si
// la WebView té historial, hi torna enrere.
//
// Sense bundler: es crida pel pont natiu de Capacitor (window.Capacitor)
// amb nativeCallback i nativePromise, com serveis/enllacNatiu.js de les
// apps (connector App, @capacitor/app). A la web no fa res: el navegador
// ja té el seu botó Enrere.

import { t } from '../i18n/i18n.js';
import { mostrarAvis } from './avisos.js';

const CONNECTOR = 'App';
const MARGE_MS = 2000;

function esNatiu() {
  return Boolean(globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor.isPluginAvailable?.(CONNECTOR));
}

function tancarDialeg() {
  const oberts = [...document.querySelectorAll('dialog[open]')];
  const dialeg = oberts.at(-1);
  if (!dialeg) return false;
  dialeg.close();
  return true;
}

/**
 * Amb un escoltador de backButton, Capacitor ja no fa la seva acció per
 * defecte: tot el que passa en prémer Enrere ho decideix aquesta funció.
 * @param {{tancar?: () => boolean}} [opcions] tancar(): l'app tanca el seu
 *   panell o mode obert i torna true; si no hi havia res, torna false.
 */
export function inicialitzarSortirAmbEnrere({ tancar } = {}) {
  if (!esNatiu()) return;
  let darrerToc = 0;
  globalThis.Capacitor.nativeCallback(CONNECTOR, 'addListener', { eventName: 'backButton' }, (dades) => {
    try {
      if (tancar?.()) return;
    } catch (error) {
      console.error(error);
    }
    if (tancarDialeg()) return;
    if (dades?.canGoBack) {
      history.back();
      return;
    }
    const ara = Date.now();
    if (ara - darrerToc < MARGE_MS) {
      globalThis.Capacitor.nativePromise(CONNECTOR, 'exitApp', {}).catch((error) => console.error(error));
      return;
    }
    darrerToc = ara;
    mostrarAvis(t('Torna a prémer Enrere per sortir'), { durada: MARGE_MS });
  });
}
