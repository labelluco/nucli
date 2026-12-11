# Decisions tècniques

Una línia per decisió, la més recent a dalt: data — decisió — perquè.

- 2026-12-11 — Botó Enrere d'Android (`js/ui/sortirAmbEnrere.js`): tanca diàlegs (com Esc) i el botó de tornar visible que passi l'app; si no hi ha res, avís «Torna a prémer Enrere per sortir» i surt al segon toc; amb feina en curs (enCurs) deixa l'app en segon pla — comentari dels provadors; auditat per Codex
- 2026-11-29 — Pas exacte del MDT de l'IGN (ServeiMDT.pasExacte, font.pasExacte): generarModel i ajustarPas fan servir múltiples exactes de la cobertura (5/25/200 m) — el WCS remostreja pel veí més proper i amb altres passos el relleu surt amb graons regulars; la textura artística (texturaArtistica.js) suavitza el MDT, l'interpola bicúbicament i ombreja píxel a píxel
- 2026-11-20 — Exportador 3MF (js/exportadors/3mf.js): rep els mateixos triangles solts que l'STL (en mm), ajunta els vèrtexs iguals en una malla amb índexs, descarta els triangles degenerats i escriu cada objecte amb el seu desplaçament al <build>; ZIP sense compressió amb zip.js — sense dependències; un sol fitxer pot portar totes les peces d'un mosaic, amb les unitats dites (mm)
- 2026-11-16 — Base comuna dels informes PDF a js/ui/informePdf.js (jsPDF 2.5.1 per CDN) — Anàlisi, Camp i Reg en repetien la mateixa base; les apps hi passaran quan es toquin, no de cop
- 2026-11-17 — ProveidorPolar en lloc de ProveidorLemonSqueezy: pagament web sense servidor propi (checkout de Polar + API pública de llicències activate/validate/deactivate, sense clau secreta); només accepta claus de la nostra organització i del benefit de l'app; 'auto' el tria a la web quan l'app passa `polar`, mai dins d'una app nativa — Lemon Squeezy tanca i no accepta botigues noves; Polar fa de venedor (IVA) i la seva API de llicències funciona igual des del navegador
- 2026-11-13 — La IA es pot fer servir per desenvolupar el nucli — el projecte de NLnet no està aprovat; si l'aproven, el nucli es refarà amb IA només en mode lectura
