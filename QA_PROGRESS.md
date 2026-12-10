# QA · Gravedad (extensión CEP para After Effects)

Documento vivo de calidad. Al retomar: leer «Siguiente acción», contrastar con `git log` y ejecutar `npm test`.

## Arquitectura (resumen)

- Panel CEP (`src/index.html`, `app.js`, `meter.js`, `style.css`) con Node activado (`--enable-nodejs`).
- Motor de física en el panel: `src/engine/sim.js` (planck.js/Box2D), `scene.js` (capa → cuerpo), `pipeline.js` (flujo
  completo), `raster.js` (contorno desde PNG).
- Host ExtendScript ES3: `src/host/gravedad.jsx` (lectura de escena, controles nativos, escritura de claves),
  `geometry.jsx` (contornos vectoriales). Comunicación por `evalScript` con JSON; el resultado se pasa por archivo `.jsx`.
- Empaquetado: `node tools/pack.js` → `dist/Gravedad-<versión>.zxp` firmado; verificación `python3 tools/verify_zxp.py --strict`.
- Repositorio solo de Gravedad: **no contiene** herramientas MTN (duplicar precomps, copiar keyframes/estilos, texto,
  curvas, autocrop, deshacer precomp, renombrado, secuencias). Fuera de alcance aquí.

## Matriz de compatibilidad (provisional)

| Elemento | Declarado | Verificado aquí | Pendiente |
|---|---|---|---|
| After Effects | 2022 (22.0) a 99.9 (`manifest.xml`), incluye **2027 (27.x)** | Modelo simulado del DOM de scripting; `test/compat.test.js` (rango 22–28, sin números de comando de menú ni `app.version`) | Probar panel instalado en AE 2022, 2025 y **2027** |
| CEP / CSXS | 11.0 mínimo | Chromium (Playwright) con CEP simulado | Carga real en CEP 11/12 y en el CEP de AE 2027 |
| macOS | Sí (paquete sin binarios) | — | Instalación con ZXP Installer y UPIA |
| Windows | Sí (paquete sin binarios) | — | Instalación con ZXP Installer y UPIA |
| Instalación | `.zxp` firmado (autofirmado) y carpeta | Firma verificada (lxml + cryptography), mimetype primero | Actualizar desde 0.5.0 (`com.eneko.gravedad`) en AE real |

After Effects 2027 (27.0, noviembre de 2026), según lo publicado: sigue cargando extensiones CEP; Adobe anuncia CEP
desactivado por defecto en diciembre de 2028 y su retirada desde diciembre de 2029; los plugins UXP están en beta (27.1)
con disponibilidad general prevista para el 2.º trimestre de 2027. Gravedad no usa nada propio de una versión concreta:
capas 3D (incluidos modelos 3D) se rechazan con aviso, el texto y las imágenes se leen con `sourceRectAtTime` y
`saveFrameToPng`. Plan a medio plazo: versión UXP del panel antes de diciembre de 2028 (el motor es JS puro y se reutiliza).

## Reglas de comportamiento definidas (F1)

- **Claves de Gravedad**: una clave se considera generada si cae en un fotograma que escribió la simulación y conserva el
  valor escrito (huella a 0,01 px / 0,01°; las claves se escriben ya redondeadas a centésimas). Todo lo demás es del usuario.
- **Registro**: por capa simulada, en marcadores `Gravedad · datos` del nulo de mundo (viaja con el `.aep` y con Deshacer):
  tramo y huellas de las claves generadas; copia completa de las claves originales sustituidas (valor, interpolación,
  suavizado, tangentes espaciales, itinerante); valor estático; expresión activa; padre.
- **Borrar**: quita solo claves generadas, restaura las originales y el padre. Claves añadidas o editadas después se quedan.
  Sin registro (proyecto 1.1.1, capa duplicada, nulo de mundo borrado) **no se borra** y se avisa con los nombres.
- **Fijo** (tras simular): si la capa tenía animación propia, la recupera y la sigue (cuerpo animado). Si no, se congela en
  la pose visible en el **instante actual** del cursor (limitado al tramo simulado) y recupera su padre con compensación.
- **Desactivado**: vuelve a como estaba antes de simular y deja de participar.
- **Vías**: desde el panel (botones e inspector) el cambio es inmediato. Desde Controles de efectos surte efecto al pulsar
  Simular (paso de deshacer propio «Aplicar cambios de tipo», con aviso) o Borrar; mientras tanto el panel indica
  «Tipo cambiado en …». El instante usado para Fijo es el del cursor al pulsar Simular.

## Flujos y casos

| Flujo | Caso | Resultado | Evidencia (automatizada, After simulado) | Pendiente en After real |
|---|---|---|---|---|
| F1 Asignar tipo | Dinámico → Fijo tras simular, cursor al inicio (A con claves propias) | OK: recupera su animación propia; B se apoya en A | `qa-regressions` «Fijo con el cursor al inicio» | AE-1 |
| F1 | Dinámico → Fijo, cursor a mitad (B sin animación) | OK: congelado en la pose visible; colisiona ahí | «Fijo con el cursor a mitad» | AE-1 |
| F1 | Dinámico → Desactivado (inspector) | OK: vuelve a como estaba; A ya no choca con B | «Desactivado: B vuelve…» | AE-1 |
| F1 | Cambio en Controles de efectos → Simular / Borrar | OK: se aplica al simular con aviso y al borrar; panel avisa antes | «mismo cambio desde Controles…», «también se aplica al Borrar» | AE-2 |
| F1 | Borrar restaura claves propias (valor, HOLD, suavizado, tangentes) | OK | «Borrar restaura las claves propias…» | AE-1 |
| F1 | Claves añadidas/editadas tras simular | OK: sobreviven | «claves que el usuario añade o edita…» | AE-1 |
| F1 | Re-simular 2 veces y borrar | OK: no se confunden claves generadas con originales | «re-simular dos veces…» | — |
| F1 | Cerrar/reabrir (contexto ExtendScript nuevo, mismo proyecto) | OK: el registro persiste | «cerrar y reabrir…» | AE-3 (guardar `.aep`, cerrar AE, reabrir) |
| F1 | Duplicar capa simulada | OK: limpiar una no toca la otra; la copia no se borra a ciegas | «duplicar una capa simulada…» | AE-1 |
| F1 | Proyecto 1.1.1 (solo ids) | OK: no borra a ciegas, avisa | «proyecto de la 1.1.1…» | AE-3 |
| F1 | Capa con padre: Desactivado / Fijo a mitad | OK: padre recuperado sin saltos | «capa con padre…» (2 pruebas) | AE-1 |
| F1 | Deshacer tras Simular / Fijo / Borrar | OK: cada paso vuelve exactamente al estado anterior (claves, valores, registro); deshacer no mueve el cursor | `flows` «deshacer Simular, Fijo y Borrar…» (el modelo simulado tiene Deshacer desde la sesión 2) | AE-4 (Rehacer, y que el registro acompañe en After real) |
| F1 | Fijo / Desactivado con el cursor al principio, a mitad, al final y después del área de trabajo, por panel y por Controles de efectos | OK: pose y rotación congeladas = pose visible = pose del motor; 8 controles con los mismos valores; otro cuerpo choca con la pose congelada | `flows` (8 casos + Desactivado ×2 vías) | AE-1, AE-2, AE-8 |
| F1 | Fijo sobre una capa con animación propia | OK: recupera sus claves con interpolación y pasa a animada (empuja) | `flows` «Fijo con animación propia…» | AE-1 |
| F1 | Fijo → Dinámico (cursor a mitad) | OK: arranca desde la pose congelada; la primera clave escrita = pose que se ve = pose del motor | `flows` «Fijo → Dinámico…» | AE-8 |
| F1 | Simular → cambiar inicio del área → re-simular → editar clave (valor + HOLD) y añadir otra → Cancelar → Borrar → Deshacer → reabrir → Borrar | OK: Cancelar no toca nada; Borrar conserva lo editado y lo añadido y devuelve lo original con su interpolación; tras Deshacer y reabrir, Borrar da el mismo resultado | `flows` «secuencia: …» | AE-3, AE-4 |
| F2 Partículas | Dos clics sin selección | OK: una sola forma de ejemplo reutilizada | «F2 · dos clics sin selección» | AE-5 |
| F2 | Doble clic (emisor recién creado seleccionado) | OK: no duplica; explica qué hacer | «F2 · doble clic…» | AE-5 |
| F2 | Emisor + capas seleccionadas | OK: se añaden como formas sin repetir | «F2 · emisor + capas…» | AE-5 |
| F3 Colisiones | Bola 3–8 px a 3000–15000 px/s contra tabla dinámica de 3 px | OK (antes atravesaba en 5 de 6) | «F3 · bola de radio…» (3) | — |
| F3 | 60 partículas a 6000 px/s dentro de anillo dinámico de 4 px | OK (antes escapaban 31) | «F3 · partículas…» | — |
| F3 | Pesado sobre ligero (7,8:0,2 y 100:0,1), pila de 15 cajas | OK sin cambios (solape < 0,4 px) | `f3.js` | — |
| F4 Mundo | Luna → Espacio → Tierra | OK: vuelve a 160 | «F4 · Luna → Espacio → Tierra» | AE-6 |
| F4 | Techo + Paredes off/on; memoria tras Simular/Borrar | OK | «F4 · …» (5) | AE-6 |
| F5 Fuerzas | Por defecto afecta a todas | OK (comportamiento anterior) | «F5 · por defecto…» | — |
| F5 | «Solo a la capa»; capa borrada; acotada a un emisor | OK: solo esa capa; sin capa no se aplica y avisa | «F5 · …» (3) | AE-6 |
| Integridad | Fallo a mitad de escribir; reintento | OK: registro guardado; Borrar restaura; reintento limpio | «fallo a mitad…», «reintento…» | — |
| Integridad | Fallo a mitad al crear partículas; reintento | OK: sin claves, capas, controladores ni marcadores duplicados; Borrar deja la escena limpia | `flows` «fallo a mitad: …» | — |
| Integridad | Cambiar de composición durante el cálculo | OK: se escribe en la simulada | «cambiar de composición mientras…» | AE-6 |
| Uso | Doble clic en Simular | OK: no cancela (antes sí) | `panel.test.js` «doble clic» | — |
| Uso | Refrescos ligeros y completos alternados | OK: «Tipo cambiado…» / «Desactualizada» se mantienen y desaparecen al simular | `panel-sync` | — |
| Uso | Respuestas fuera de orden (una lenta llega después de cambiar de composición o de una acción) | OK: se descarta; no vuelve el aviso de la composición o el área anterior (antes sí) | `panel-sync` «respuesta tardía…» (falla con el código anterior) | — |
| Uso | Puntero quieto sobre Simular; un clic = una simulación | OK: la ayuda no tapa «Simulado en…» ni los errores | `panel` | — |

## Rendimiento (medido)

| Medida | Escena | Antes | Después | Herramienta |
|---|---|---|---|---|
| Llamadas al DOM · resumen ligero | 300 cuerpos + 40 capas | 4 880 | 2 780 (−43 %) | `scratchpad/hostbench.js` (contador en el modelo simulado) |
| Llamadas al DOM · resumen completo (cada ≥ 4 s) | ídem | 27 574 | 16 634 (−40 %) | ídem |
| Llamadas al DOM · leer escena | ídem | 83 462 | 36 732 (−56 %) | ídem |
| Llamadas al DOM · re-simular (sin contar las internas de `setValuesAtTimes`) | 300 cuerpos, 150 fot. | 170 473 | 64 033 (−62 %) | `scratchpad/applybench.js` |
| Llamadas al DOM · Borrar | ídem | 119 757 | 84 577 (−29 %) | ídem |
| Motor · 500 cuerpos, 300 fot. | — | 10,0 s | 10,8 s (+8 %, coste de F3) | `scratchpad/bench.js` (mediana de 3) |
| Motor · 400 partículas, 300 fot. | — | 4,2 s | 4,8 s (+14 %, coste de F3) | ídem |
| Motor 1.2.1 → 1.3.0 (B1–B7) · 500 cuerpos, 300 fot. | — | 7,2 / 5,9 s | 7,0 / 6,2 s (igual, dentro del ruido) | `scratchpad/bench.js`, 2 pasadas alternas, CPU libre |
| ídem · 400 partículas, 300 fot. | — | 5,8 / 6,9 s | 6,5 / 6,2 s (igual, dentro del ruido) | ídem |
| ídem · pila 12 cajas densidad 1000 : 0,001 | — | 81 ms (resultado falso: la pila se hunde) | 170 ms (×2: calidad subida a propósito, B2) | ídem |
| ídem · 100 cuerpos, 600 fot. | — | 139 ms | 156 ms (+12 %: limitador B7 y comprobaciones B5) | ídem |
| Motor 1.3.0 → 1.4.0 · 500 cuerpos, 300 fot. | — | 6,4 / 6,6 s | 3,6 / 3,7 s (−44 %) | `scratchpad/bench.js`, 2 pasadas alternas, CPU libre |
| ídem · 400 partículas, 300 fot. | — | 6,3 / 6,2 s | 3,8 / 3,9 s (−38 %) | ídem |
| ídem · pila 12 cajas densidad 1000 : 0,001 | — | 247 / 285 ms | 393 / 453 ms (+0,15 s) | ídem |
| ídem · 100 cuerpos, 600 fot. | — | 220 / 250 ms | 360 / 389 ms (+0,14 s, ≈0,23 ms/fot.: balance de energía por subpaso, M23) | ídem |
| P1 · escenas atascadas (familia `aleatorias`) | — | ~4,7 s/escena de media (1.3.0) | 0,69 s/escena (1.4.0, lote 5; aros sellados y margen de 1 px en el árbol de colisiones) | batería, columna ms/escena |

Los scripts de medición están en la carpeta temporal de la sesión; su contenido está descrito en el registro para rehacerlos
(`hostbench.js`: escena de 300 rectángulos dinámicos, contador envolviendo `property`, `valueAtTime`, `keyTime`, `keyValue`).

## Procedimientos pendientes en After Effects real (no disponible en este entorno)

Proyecto de prueba: composición 1280×720, 25 fps, 4 s. Capa de forma «suelo» (1200×40, y=700, Fijo), «A» (elipse 80,
x=400 y=200, claves propias de Posición en 0 s y 1,5 s con suavizado y salida HOLD), «B» (rect 60, x=400 y=40). A y B Dinámico.

- **AE-1** Simular. Cursor en 0 s → A a Fijo desde el panel: A recupera sus 2 claves con su interpolación. Cursor en 0,8 s →
  B a Fijo: B queda sin claves en su pose de 0,8 s. Simular: B no se mueve y A choca con él. B a Desactivado: B vuelve a
  x=400 y=40. Borrar: A recupera sus claves originales exactas. Duplicar B antes de Borrar: la copia no cambia.
- **AE-2** Repetir con el desplegable «Gravedad · Tipo» en Controles de efectos: el panel muestra «Tipo cambiado en B».
  Pulsar Simular: aviso y dos pasos de deshacer («Aplicar cambios de tipo» y «Simular»).
- **AE-3** Tras simular, guardar el `.aep`, cerrar After, reabrir y Borrar: las claves originales vuelven. Abrir un proyecto
  simulado con 1.1.1 y Borrar: no se tocan sus claves y se avisa.
- **AE-4** Tras cada acción (Fijo, Desactivado, Borrar, Simular), Ctrl/Cmd+Z deja el proyecto exactamente como antes y
  Ctrl/Cmd+Shift+Z lo rehace; el registro (marcadores del nulo de mundo) acompaña.

- **AE-5** Sin selección pulsar Partículas dos veces: una sola «Forma de partícula» y el segundo clic explica que hay un
  emisor seleccionado. Seleccionar emisor + 2 capas y pulsar: aparecen «Capa de partícula 2/3».
- **AE-6** Ajustes del mundo: Luna → interruptor Espacio → Tierra: 160 px/s². Activar Techo, quitar y poner Paredes: el techo
  vuelve. Ventilador con «A todas las capas» apagado y «Solo a la capa» = A: solo A se mueve; borrar A: aviso.
  Cambiar de composición mientras simula una escena larga: las claves aparecen en la composición original.

- **AE-7 · Duplicar a mano un círculo con Gravedad aplicada.** Capa de forma «bola» (elipse 80, x=640 y=200), Dinámico.
  1. Antes de simular, Ctrl/Cmd+D. Resultado esperado: la copia tiene los mismos 8 controles «Gravedad ·» con los mismos
     valores; Controles de efectos de la copia no muestra controles repetidos.
  2. Sin mover la copia, Simular. Esperado, aviso literal: `«bola» (capa 1) y «bola» (capa 2) empiezan en el mismo sitio con la misma
     forma: se moverán como un solo cuerpo. Mueve una de ellas antes de simular.` (F6, corregido en el motor: las dos capas
     son dos cuerpos independientes; el aviso explica por qué se ven como uno).
  3. Mover la copia a x=800 en el fotograma inicial y Simular: dos círculos que caen y chocan entre sí sin solaparse.
  4. Simular, después duplicar la bola ya simulada (la copia lleva sus claves), mover la copia en 0 s a x=900 y re-simular:
     la copia cae desde x=900.
  5. Borrar: la bola original queda sin claves en su pose de partida; la copia recupera las claves que heredó (Gravedad no
     sabe que eran de la simulación). El aviso no la nombra como «no tocada» y cada nombre lleva su número de capa (F7,
     corregido).
  6. Dos círculos idénticos «bola» en x=400 y x=900, un rectángulo Fijo bajo el de x=900. Simular: dos trayectorias; solo
     el de x=900 se detiene en el obstáculo. Pasar la copia a Fijo, Borrar, borrar la capa copia: el original no cambia.
     Reordenar las capas (copia arriba) y re-simular: mismo resultado. Guardar, cerrar, reabrir, Borrar: igual.
  7. Ctrl/Cmd+Z tras cada paso deja la composición como estaba.
- **AE-8 · Dinámico → Fijo → Dinámico revisando los controladores.** «bola» Dinámico con Densidad 3, Fricción 0,7,
  Rebote 0,5, Impulso 200, Dirección del impulso 45°, Giro inicial 30. Simular. Repetir tres veces, una por vía:
  botones Fijo/Dinámico del panel, segmento Tipo del inspector, desplegable «Gravedad · Tipo» en Controles de efectos.
  1. Cursor en 0,8 s → pasar a Fijo. Esperado: «Gravedad · Tipo» = Fijo; Posición sin claves, en la pose visible a 0,8 s;
     siguen 8 controles con los mismos valores. Por la vía de Controles de efectos, el cambio de claves ocurre al pulsar
     Simular y el panel muestra antes «Tipo cambiado en bola».
  2. Volver a Dinámico. Esperado: «Gravedad · Tipo» = Dinámico; siguen 8 controles, los valores intactos (también el impulso).
  3. Simular. Esperado: cae desde la pose congelada de 0,8 s (no desde la original, que solo se recupera con Ctrl/Cmd+Z) y con
     el impulso de 200 px/s a 45°.
  4. Repetir el paso 1 con el cursor en 0 s: queda en su pose de partida.
  5. Repetir el paso 1 con el cursor en el último fotograma y después del área de trabajo: queda en la pose final.
  6. Con una segunda capa «tabla» con claves propias de Posición (suavizado + HOLD), pasarla a Fijo: recupera sus claves
     con la misma interpolación; Simular: la bola rebota en la tabla mientras esta se mueve.
  7. El inspector del panel y el medidor reflejan cada estado sin parpadeos («Simulada · al día» / «Tipo cambiado…»), y
     pasar el puntero sobre Simular no tapa «Simulado en…».

## Cobertura de los casos de la lista original (revisión antes de cerrar QA)

| Caso | Procedimiento en After | Cubierto por pruebas automatizadas (modelo de After) | Pendiente dentro de After Effects |
|---|---|---|---|
| Duplicar a mano un círculo con Gravedad aplicada | **AE-7** (nuevo). AE-1 solo duplicaba B, un rectángulo, y solo miraba Borrar | Copia con controles idénticos y dos círculos simulados (`caso 1a`); copia de un círculo ya simulado y movida (`caso 1c`); Borrar no toca una copia sin registro (`F1 · duplicar una capa simulada`, rectángulo); copia con controles, ambas se simulan (`variants-host`) | AE-7 completo (F6 y F7 corregidos: comprobar los textos del aviso en After) |
| Controladores al pasar de Dinámico a Fijo y de vuelta a Dinámico | **AE-8** (nuevo). AE-1/AE-2 solo pasaban a Fijo o Desactivado, sin volver ni revisar los controles | `caso 2` × 3 vías (panel, inspector, Controles de efectos): tipo, 8 controles sin duplicar, valores intactos, pose congelada, impulso conservado; `F1 · pasar a Fijo y volver a Dinámico` (cursor en 0 s); reasignar no duplica controles (`host.test`) | AE-8 completo: menú desplegable real (`setPropertyParameters`), Deshacer, aspecto en Controles de efectos |

### Hallazgos de esta revisión

| # | Hallazgo | Impacto | Estado |
|---|---|---|---|
| F6 | Un círculo duplicado sin mover empieza exactamente sobre el original y ambos caen superpuestos como uno (Box2D no puede separar dos círculos concéntricos idénticos) | Resultado incorrecto silencioso | **Corregido (sesión 2).** La identidad ya era independiente (dos cuerpos, dos trayectorias; el que choca es el único que cambia). Ahora se avisa al simular, con números de capa. `test/f6-duplicates.test.js` (12 pruebas: caso mínimo con obstáculo bajo una copia, Fijo, Borrar, borrar la copia, copias antes/después de simular, varias copias, nombres repetidos, reordenar, reabrir) |
| F7 | Tras Borrar, una copia restaurada aparece también como «no tocada» en el aviso, y con el mismo nombre que el original | Mensaje confuso | **Corregido (sesión 2).** Las capas restauradas no se citan; cada nombre lleva «(capa N)». Regresión en `f6-duplicates` |

### Corregido durante esta revisión (panel)

- El aviso «Desactualizada» / «Tipo cambiado en …» parpadeaba con cada refresco ligero: se conserva el último resumen
  completo de la misma composición y simulación.
- Con el puntero quieto sobre Simular, la ayuda tapaba el resultado («Simulado en…») y los errores: ahora el resultado se
  mantiene visible unos segundos. Regresión `panel: con el puntero quieto sobre Simular…` (falla con el código anterior).

## Batería de escenas del motor (sesión 2)

Comandos:

- Batería completa (retoma desde el último lote guardado en `qa/battery/state/`): `node tools/battery/run.js --workers 3`
- Lote piloto sin guardar (10 escenas por familia): `node tools/battery/run.js --pilot`
- Repetir un caso por semilla (y reducirlo si falla): `node tools/battery/run.js --family <familia> --seed <n>`
- Volver a comprobar con el código actual los fallos guardados: `node tools/battery/recheck.js [pase1/failures]`
- Resumen del progreso guardado: `node tools/battery/run.js --summary`

15 familias con oráculo propio (`tools/battery/families.js`) y comprobaciones genéricas (`lib.js`): valores finitos,
longitud de trayectorias, saltos imposibles, contención con paredes cerradas, penetración entre contornos visibles (SAT).
Determinismo: cada 10.ª escena se repite y se comparan las trayectorias byte a byte. Estrés: 12 escenas extremas aparte.

### Lote 1 (motor de la 1.2.x) — `qa/battery/pase1/summary.json` y `qa/battery/pase1/failures/`

10 800 escenas distintas · 1 080 repeticiones de determinismo (0 discrepancias) · 102 escenas con fallo.

| Grupo | Escenas | Causa | Resolución |
|---|---|---|---|
| Inercia con impulsos ≥ 20000 px/s y giros de 100000°/s (piloto) | — | **Motor**: Box2D recortaba el avance a 2 m y el giro a 90° por subpaso | **B1** (`maxTranslation` 40 m, `maxRotation` 12π) |
| Pilas con densidades muy distintas (piloto) | — | **Motor**: penetración hasta 40 px desde 1000:1 | **B2** calidad mínima según la relación y límite de relación, con aviso |
| Anillo dinámico fino con partículas rápidas (piloto) | — | **Motor**: bala contra bala sin choque continuo; partículas apretadas a través de la pared | **B3** solo cuerpos compactos son bala; calidad mínima pared/velocidad |
| Caída libre con gravedad 1 px/s² | 4 | **Motor**: Box2D duerme cuerpos por debajo de 0,5 px/s | **B4** umbrales de reposo 0,1 px/s y 0,4°/s |
| Inicios superpuestos | 16 | **Motor**: separación a 6000–14000 px/s, peor a más calidad | **B5** corrección de posición limitada a 800 px/s |
| Pilas con densidades 0,01–200 y gravedad 1750–2500 | 3 | **Motor**: umbrales de B2 medidos solo con gravedad terrestre | **B6** calidad y límite escalados con la gravedad |
| Contención en el fotograma 0 | 29 | Generador: formas giradas que empezaban fuera | Generador corregido |
| Fuerza acotada a un cuerpo/emisor | 36 | Generador: el cuerpo empujado cruzaba los carriles de los demás | Generador corregido |
| Dispersión de partículas | 6 | Oráculo: partículas desviadas por otras cercanas | Oráculo corregido |
| Pared fina dinámica | 3 | Oráculo: la tabla gira con el impacto (no hay cruce) | Oráculo: cruce real entre fotogramas |
| Cadena | 1 | Tolerancia: el error crece con g·dt²·eslabones | Tolerancia ajustada |
| Duplicados | 2 | Oráculo: el obstáculo lleva la copia contra el original entre dos fotogramas | Oráculo corregido; la identidad era independiente |
| Contención / pilas (penetración) | 6 | Resueltas por B2–B6 | — |

`node tools/battery/recheck.js pase1/failures` con el código actual: las 102 pasan. Regresiones B1–B6 en
`test/engine-limits.test.js` (16 pruebas: 8 fallan con el motor de la 1.2.x; 4 con el anterior a B4–B6).

### Lote 2 (motor con B1–B6) — `qa/battery/pase2/failures/`

10 800 escenas distintas · 0 discrepancias de determinismo · 29 escenas con fallo, todas `paredFina` con pared animada.

| Grupo | Escenas | Causa | Resolución |
|---|---|---|---|
| Pared animada fina que empuja la bola | 29 | **Oráculo**: medía los dos fotogramas con la pose de la pared del segundo, así que una pared que empuja la bola «la adelantaba». Mínimo: pared de 3 px a 28 px/fot. contra una caja quieta; la caja va siempre por delante | Oráculo: cada fotograma con la pose de su pared. `paredFina` 800/800 (también una pared que tiembla hasta 115 px/fot.). Regresión «pared animada fina» ×2 en `engine-limits` |

El lote se detuvo antes de las escenas de estrés (el oráculo corregido cambia la huella de la batería).

### Lote 3 (motor con B1–B6 y oráculos corregidos) — `qa/battery/pase3/failures/`

Detenido tras ~11 900 escenas al aparecer 2 fallos reales en `aleatorias` (semillas 1119 y 703):

| # | Caso | Esperado | Observado | Causa | Corrección |
|---|---|---|---|---|---|
| **B7** | Cuerpo unido con pivote a una capa animada **y** al mundo (1119: 3 cuerpos, 2 uniones, 640×360); bola de radio 130 con pivote a un trazo animado, gravedad 4126 (703) | Ningún desplazamiento mayor que la composición en un fotograma | Saltos de 1 152 y 4 143 px/fot. en los casos reducidos (hasta 40 587 px/fot. en la escena completa); el cuerpo clavado al mundo se aleja 700 px y vuelve | Las dos uniones no se pueden cumplir a la vez cuando la capa animada se mueve; el corrector de posiciones de las uniones de Box2D no tiene tope (el de contactos sí) y teletransporta el cuerpo | Limitador: ningún cuerpo dinámico supera, en velocidad ni en desplazamiento por subpaso, el doble de la velocidad máxima con causa física (impulsos, emisores, 2× la capa animada más rápida, (gravedad + fuerzas) × duración) + 2000 px/s. Aviso «X (y N capas más) se aceleraba sin causa física… Revisa sus uniones» solo si hay una capa unida a algo que no cede; sin uniones así recorta en silencio picos numéricos (partículas apretadas en un anillo). Fixtures `test/fixtures/b7-aleatorias-*.json`; 3 regresiones (2 fallan con el motor anterior; 1 comprueba que no actúa con impulso de 100 000 px/s, pala rápida ni fuerza de 50 000 px/s²). La batería cuenta en «limitador» las escenas tocadas y falla si avisa sin uniones |

### Lote 4 (definitivo, código final 1.3.0) — `qa/battery/summary.json`

`node tools/battery/run.js --reset && node tools/battery/run.js --workers 3` sobre el código final (motor `5d61857c…`).
**12 700 escenas distintas, 0 fallos · 1 270 repeticiones de determinismo, 0 discrepancias · 12 escenas de estrés, 0 con fallo.**

| Familia | Escenas | Fallos | Determinismo | ms/escena | Limitador |
|---|---|---|---|---|---|
| caida | 800 | 0 | 80 | 1 | 0 |
| inercia | 700 | 0 | 70 | 0 | 0 |
| reposo | 900 | 0 | 90 | 7 | 0 |
| contencion | 800 | 0 | 80 | 189 | 5 |
| paredFina | 800 | 0 | 80 | 1 | 0 |
| anillo | 700 | 0 | 70 | 74 | 146 |
| fuerzas | 700 | 0 | 70 | 1 | 0 |
| emisores | 700 | 0 | 70 | 26 | 1 |
| uniones | 600 | 0 | 60 | 3 | 0 |
| pilas | 600 | 0 | 60 | 83 | 0 |
| animados | 600 | 0 | 60 | 12 | 0 |
| superpuestos | 500 | 0 | 50 | 10 | 15 |
| duplicados | 500 | 0 | 50 | 14 | 0 |
| rejilla | 1 800 | 0 | 180 | 3 | 0 |
| aleatorias | 2 000 | 0 | 200 | 4 728 | 288 |
| **Total** | **12 700** | **0** | **1 270** | | 455 |

«Limitador» = escenas en las que B7 recortó algún cuerpo (en `anillo`, `contencion`, `superpuestos` son picos numéricos de
partículas apretadas, sin aviso; ningún aviso en escenas sin uniones, comprobado en cada escena).
Repetir un caso: `node tools/battery/run.js --family <familia> --seed <n>`.

### Lote 5 (código final 1.4.0) — `qa/battery/summary.json` y `qa/battery/failures/`

12 700 escenas, determinismo 1 270/1 270, estrés 12/12. La primera ejecución dio 65 fallos, 62 de ellos en
`duplicados` («identidad independiente»). No era un fallo del motor: la referencia «sin copias» quitaba también el
obstáculo fijo, y en 1.4.0 ese obstáculo con un trazo fino que cae sube la calidad de toda la escena (regla de paredes
finas). Con más subpasos la trayectoria cambia desde el fotograma 1. El oráculo conserva ahora el obstáculo y solo quita
las copias. Repetido: **3 fallos** (`anillo` 240, `contencion` 619, `duplicados` 23), los tres caóticos. La bisección los
sitúa en b3ea99f y 5487fc1 sin que cambien piezas ni calidad. Con semillas nuevas, 1.4.0 no falla más que 1.3.0:
`anillo` 700–2 699: 0 frente a 1 (y 39 % más rápido); `contencion` 800–1 599: 0 frente a 1.

## Megabatería (sesión 3) — `tools/battery/mega.js`, `node tools/battery/run.js --suite mega`

Objetivo: 1 000 000 de escenas con todas las formas y tipos de capa. Cada familia compara con una referencia independiente:

| Familia | Escenas | Qué prueba | Oráculo |
|---|---|---|---|
| `letras` | 150 000 | Letras reales de 8 fuentes (DejaVu Sans/Serif, FreeSerif cursiva, Inter Black/Thin, JetBrains Mono, Courier, IPA Gothic japonés), 6–260 px, giradas y en espejo, 1–6 por escena | Las piezas cubren el contorno (≤ 1,3 px; 3 px bajo 12 px); reposo con el borde visible en el suelo; sin salirse ni solaparse |
| `pngAlfa` | 150 000 | PNG sin fondo: manchas, aros, islas, estrellas, barras, ruido, líneas de 1 px, letras, degradados, un píxel, vacío, agujeros; RGBA 8/16, gris+alfa, paleta 1/2/4/8 bits, gris/RGB con tRNS; filtros 0–4, IDAT partido, compresión 0–9 | Codificador propio: el alfa decodificado es el esperado píxel a píxel; el contorno cubre lo opaco y deja fuera lo transparente (par-impar); la capa cae y reposa |
| `capasAE` | 100 000 | De extremo a extremo con el After simulado: capas de forma (rectángulo, elipse, estrella, polígono, Bézier, dos piezas, grupos escalados y girados, relleno/trazo/ambos), sólidos con máscaras (expansión, modo restar), texto, precomposiciones, metraje PNG; con obstáculo fijo | Claves escritas y finitas; borde visible (referencia analítica o del alfa) en el suelo; avisos esperados |
| `particulasLetras` | 40 000 | Emisores con 1–5 letras como plantillas, tamaños, vida, giro, dispersión, cubo de trazo | Finitas, dentro de la composición, vida, ventana de emisión y máximo; aviso si no caben |
| `particulasFormas` | 80 000 | Igual con formas (incluidos aros y trazos) | Ídem |
| `rebote` | 200 000 | Círculos, cajas, polígonos y letras con rebote 0–1 | Nunca más alto que de donde cayó (centro de masas); un círculo sube ≈ e²·h |
| `colchon` | 30 000 | Un cuerpo pesado (hasta 200×) cae sobre una cama de 5–40 cuerpos | Sin solapes más allá de lo que avanza un subpaso; nada sale |
| `limites` | 170 000 | Composiciones de 16×16 a 4000×50, gravedad en cualquier dirección hasta 20 000 px/s² | Contención; un cuerpo solo acaba apoyado en la pared hacia la que tira la gravedad |
| `energia` | 80 000 | Sin gravedad, caja cerrada, 2–16 cuerpos con velocidades y rebotes al azar | La energía cinética nunca supera la inicial ×1,1 |

### Fallos encontrados y corregidos (cada uno con regresión que falla con el motor anterior, salvo donde se indica)

| # | Caso mínimo | Esperado | Observado | Causa | Corrección | Prueba |
|---|---|---|---|---|---|---|
| **P1** | 90 aros de 3–5 px (emisor) apilados | Segundos | 24 min (escena 1437), 13 min (432) | Cada aro = 24 piezas; dos aros que se tocan, hasta 576 contactos | Curvas densas simplificadas (≤ 0,3 px); aros sellados si nada cabe por su hueco (misma masa); si algo cabe, grupo de aros que chocan entre sí por el contorno lleno; margen del árbol de colisiones a 1 px | `p1-rings` ×4 (1437: 130 s → 0,3 s) |
| **M1** | Letra «X» de DejaVu Serif | Se simula | Cuelga 5 s y «Invalid array length» | 3+ vértices alineados: la envolvente de planck entra en bucle | Se quitan vértices alineados o casi repetidos antes de crear la pieza | M1 |
| **M2** | Un punto de 2 px en un PNG de 300×300 | Choca el punto | Choca la caja entera (invisible) | Todo eran «motas» y se caía a la caja de la capa | Se queda la mayor; si nada forma contorno, la caja de los píxeles opacos; con alfa parcial bajo el umbral se reintenta | M2 |
| **M3** | Dos zonas que se tocan por una esquina | Dos piezas | Contorno «cruzado» → casco convexo | El trazado pasaba dos veces por el mismo vértice | Contornos pellizcados partidos en lazos (ver M14 para el sentido de giro); triangulación que no se rinde con vértices alineados | M3 (de 44 letras con falso aviso a 12, todas de < 20 px con trazos de décimas de píxel) |
| **M4** | «%» de 8 px | Piezas cubren el contorno | Hueco de 3,3 px | Simplificación fija de 0,75 px | Tolerancia ≤ 4 % del tamaño del contorno; si simplificar cruza el contorno, se simplifica menos | M4 |
| **M5** | Pelota con rebote 1 a 60 fps, calidad Rápida | Misma altura | +2 % por bote (acumulado) | Box2D devuelve la gravedad del subpaso al rebotar | Mínimo 2 subpasos por fotograma; 4 con rebotes ≥ 0,8 (aviso «calidad-rebote») | M5 |
| **M6** | Polígonos con rebote 0,97–1 | Nunca más alto | Hasta un 44 % por encima del inicio | Restitución punto a punto de Box2D 2.x mete energía en cuerpos que giran | Rebote en pasada aparte (como Box2D 3) con reparto simultáneo entre puntos, media gravedad del subpaso y tope de energía por cuerpo | M6 ×2 (la caja recta protege de un fallo intermedio de esta sesión) |
| **M7** | Montón de letras en 64×64 a 60 fps, calidad Rápida | Dentro | Una partícula 9 px fuera durante un fotograma | 1 subpaso por fotograma | Mínimo 2 subpasos | M7 |
| **M8** | Cuerpo 145×/190× más denso que cae sobre otro | Sin solape | 7–16 px metido para siempre | Relación de densidades demasiado alta para un choque | Límite 150:1 (antes 1000:1, medido en pilas quietas) | Caso caótico: ver P2 |
| **M9** | 90 letras a 12 fps desde un emisor puntual | Segundos | 200 s | Varias partículas nacían a la vez en el mismo punto | No nacen una dentro de otra en el mismo fotograma (la que no cabe espera); si van rápidas, cada una nace en su instante dentro del fotograma | M9 (200 s → 2 s) |
| **M10** | Emisor que pide 5× la composición | Aviso | Minutos y partículas unas dentro de otras | — | Aviso «partículas que no caben» antes de calcular | M10 |
| **M11** | «¥» de Inter Thin de 12 px | Ninguna parte en el suelo | 5 px dentro | Astilla de dos vértices descartada (efecto de M1) | Las agujas ≥ 1 px se crean como cajas finas | M11 (protege de M1) |
| **M12** | Trazo en U de 8 px bajo un cuerpo 92× más denso | Nada cruzado | Una pieza cruzada en la pared | Presión, no velocidad | Paredes < 12 px con relación > 20:1 → calidad máxima; la regla de paredes finas cuenta también la caída; un relleno con trazo no es pared fina | M12 |
| **M13** | Dos letras con densidades 115:1 a 240 pasos/s | Sin solape | 11 px una dentro de otra | Con el límite en 150:1 el tramo de calidad 960 (desde 200:1) ya no se alcanzaba | Calidad 960 desde 60:1 | M13 |
| **M14** | Barra diagonal de 2 px y 300 px en una precomposición | Choca entera | Solo choca un trozo de 8 px; el resto atraviesa el suelo (81 px) | Con giro a la derecha, los píxeles en diagonal se separaban en cientos de motas descartadas | Giro a la izquierda (8-vecinos unidos); el motor parte el contorno pellizcado | M14 |
| **M15** | Contorno con una sola púa de ida y vuelta (píxel tocado por la esquina) | Púa quitada | Se devolvía el contorno con la púa | `unpinch` solo usaba los lazos si había 2 o más | Con un solo lazo válido, se usa ese lazo | M15 (1 717 de los 1 749 fallos `pngAlfa` de la 1.ª pasada) |
| **M16** | Isla de 6×7 px en una precomposición de 300 px | La isla choca | Atraviesa el suelo (69 px) | Motas = menos del 0,05 % de la imagen | Motas = menos de 2×2 px; las 64 islas mayores por área (antes por número de vértices) | M16 |
| **M17** | «D» de Inter Black a 32 px (contorno en escalera) | Piezas cubren el contorno | Esquina 1,3 px fuera | Puntos soldados a 0,6 px antes de simplificar (peldaños de 0,59 px) y simplificación medida a la recta infinita | Solo se quitan repetidos exactos antes; simplificación (motor y trazado) medida al segmento | M17 |
| **M18** | Bézier con tiradores más largos que la cuerda (host) | Contorno hasta la punta | Punta ~3 px fuera; el borde visible se mete en el suelo | La planitud del tramo se medía a la recta infinita | Distancia al segmento | M18 (`geometry`) |
| **M19** | Trazado que se cruza (figura en 8, lazo de un Bézier) | Cada lóbulo, como lo rellena After | Casco convexo: se rellenaba el hueco o se perdía una punta de 7 px | — | Se parte en cada cruce y se queda cada lóbulo; solo con más de 64 cruces se usa el casco (con aviso) | Prueba «figura en 8» actualizada (área 12 000, no 24 000) |
| **M20** | Emisor ancho junto al techo de una composición cerrada | Partículas dentro | Hasta 30 px fuera (35 de 52 escenas de partículas fuera de la caja) | Nacían medio metidas en la pared y Box2D las expulsaba hacia fuera | Con el emisor dentro de la composición, cada partícula nace entera dentro | M20 |
| **M21** | «/» de 14 px y 0,4 px de grosor | Cae y se apoya | Desaparece de la simulación (aviso «sin forma»; 26 escenas `rebote`) | Demasiado fina para trocearla: ninguna pieza | Caja orientada (eje principal, ≥ 1 px) por contorno, sin agujeros (M24: «:» diminuta, una caja por punto) | M21, M24 |
| **M22** | Aro de trazo simétrico con rebote 1 | Gira alrededor de su centro | Centro de masas a 15 px del centro; sube 18 px por encima de donde salió | **Fallo de planck.js 1.0.0**: `PolygonShape.computeMass` calculaba la y del centro de masas con la x (`t.y=e.x+i.y`). Afectaba a centro de masas e inercia de toda pieza no centrada (letras, formas compuestas) | Parche de una línea en `src/engine/planck.min.js` (documentado en su cabecera) | M22 |
| **M23** | Trazo con rebote 1 que toca el suelo con dos piezas a la vez | Nunca más alto | +1,4 % de energía en el subpaso del bote | El tope de energía por contacto se tomaba en el paso de impacto (TOI), ya con la gravedad del subpaso | Al final de cada subpaso, un cuerpo que ha rebotado contra algo fijo (sin uniones, fuerzas ni otros cuerpos móviles tocándolo) no acaba con más energía mecánica que al empezar | M23 |
| **M25** | Cuerpo 150× más denso sobre una cama de formas irregulares y letras (`colchon` 1122) | ≤ 9,9 px de hundimiento | 18,1 px | Box2D por defecto: 8 iteraciones de velocidad y 3 de posición por subpaso | 12 de velocidad y 10 de posición; el tope de corrección de B5 (800 px/s) se reparte entre las iteraciones (si no, cadenas de cuerpos solapados al 90 % salían a 10 000 px/s). 16+ de velocidad duplicaban el tiempo con 500 cuerpos | M25 |

Herramienta: `--summary` borraba el progreso guardado si cambiaba la huella del motor (lo hizo durante la 1.ª pasada al subir
la versión en `gravedad.jsx`; el proceso conservaba todo en memoria y el resumen final salió completo). Ahora solo lee.

### 1.ª pasada (motor `268494606012f7b2`) — `qa/battery/mega-pase1/`

1 000 000 de escenas distintas, 7 500 repeticiones de determinismo (0 diferencias), 19 503 s con 4 procesos. 344 con fallo
(0,034 %): `letras` 70, `pngAlfa` 6, `capasAE` 18, `particulasLetras` 3, `particulasFormas` 61, `rebote` 62, `colchon` 101,
`limites` 19, `energia` 4. Con M20–M24 la re-ejecución de esas 344 deja 132 (todas `rebote` resueltas; `colchon` 101 → 56;
`letras` 70 → 34; partículas 64 → 10). Las que quedan son los casos abiertos de abajo.

Descartado tras medir: construir los trazos como banda en inglete (cuadriláteros que comparten lado). Arreglaba el caso
5006 pero un aro grueso que cae sobre una caja la dejaba 17 px dentro (aristas internas de Box2D); se volvió a las cajas.

Oráculos corregidos (no eran fallos del motor): cuerpos colocados medio fuera al girarlos; muestreo por fotograma que no
ve la cima de un bote corto; anclaje frente a centro de masas; trazos con escala no uniforme (media geométrica, ±¼ del
medio grosor); ruido de píxeles (64 islas mayores, sin motas); líneas más finas que un píxel del render; letras < 12 px;
alfa tenue (bajo el umbral se reintenta con alfa ≥ 1); PNG con lo opaco lejos del ancla (se coloca lo visible dentro);
púas sin área (hileras de píxeles en diagonal, sin grosor que chocar); capas tan anchas como la composición (quedan
encajadas entre las paredes); ocupación de partículas medida con la envolvente, como el motor.

### Pasada definitiva (motor `c56ada71de2998e0`, código 1.4.0) — `qa/battery/mega-final/`

1 000 000 de escenas distintas (las mismas semillas que la 1.ª pasada), 7 500 repeticiones de determinismo (0 diferencias),
0 excepciones. Se cortó una vez por reinicio del contenedor (lote 415/1000) y se reanudó desde los lotes guardados.
**256 con fallo (0,026 %)**, frente a 344 en la 1.ª pasada:

| Familia | Escenas | 1.ª pasada | Definitiva | Comunes | Nuevas | ms/escena | Tipos (definitiva) |
|---|---|---|---|---|---|---|---|
| `rebote` | 200 000 | 62 | **0** | 0 | 0 | 10 | — |
| `letras` | 150 000 | 70 | 68 | 34 | 34 | 32 | penetración 61, pieza fuera del contorno 3, reposo 2, contención 2 |
| `pngAlfa` | 150 000 | 6 | 7 | 6 | 1 | 18 | descomposición cubre el contorno 6, pieza fuera 1 |
| `capasAE` | 100 000 | 18 | 18 | 12 | 6 | 27 | borde visible en el suelo 17, capa flotando (precomp) 1 |
| `limites` | 170 000 | 19 | 16 | 11 | 5 | 27 | penetración 9, contención 7 |
| `energia` | 80 000 | 4 | 5 | 3 | 2 | 68 | energía 2, penetración 3 |
| `particulasFormas` | 80 000 | 61 | 28 | 8 | 20 | 207 | contención de partículas 28 |
| `particulasLetras` | 40 000 | 3 | 5 | 2 | 3 | 864 | contención de partículas 5 |
| `colchon` | 30 000 | 101 | 109 | 56 | 53 | 338 | penetración 109 |

Lectura honesta: `rebote` queda resuelto del todo y las partículas bajan a menos de la mitad. En `colchon`, `letras` y
`limites` los fallos son caóticos: cada cambio del motor arregla unas semillas y hace aparecer otras parecidas (mismo tipo,
misma magnitud). En `colchon` la penetración mediana es 1,22× lo tolerado (antes 1,19×) y la peor baja de 6,9× a 2,6×.
Son los casos abiertos de abajo (presión con relaciones de masa altas), no fallos nuevos.

### Sesión 4 (1.4.1): iteraciones del solucionador (M25)

| Prueba | 1.4.0 (8/3) | 1.4.1 (12/10, tope repartido) |
|---|---|---|
| 256 fallos de la pasada definitiva, re-ejecutados | 256 | **107** (`colchon` 109 → 34, `letras` 68 → 34) |
| 19 900 escenas nuevas (semillas 2 000 000+, 9 familias) | 9 | 6 |
| Batería estándar (lote 6, 12 700) | 3 | 3 (otros tres caóticos), determinismo 1 270/1 270 |
| `superpuestos` 0–499 | 0 | 0 (con 12/10 sin repartir el tope: 4) |
| Tiempo (500 cuerpos / 400 partículas, 300 fot.) | 4,1 / 3,8 s | 3,7 / 4,0 s (igual, dentro del ruido) |

Descartado tras medir: 16 o 20 iteraciones de velocidad (menos fallos de colchón, 17–21, pero 500 cuerpos tardan 6–6,8 s
frente a 3,3–3,6 s) y bajar el tope de corrección por iteración a 1–4 px (no cambia nada).

### Casos abiertos

- **P2** (`qa/battery/abiertos/P2-colchon-5006.json`): con trazos gruesos (cajas solapadas en las uniones), un cuerpo
  ligero empujado por otro unas 150× más denso puede quedar encajado ~7 px en una unión. Caótico (depende de la escena
  exacta); la banda en inglete lo arreglaba pero rompía un caso simple y reproducible. Idea: banda con solape mínimo.
- Bézier con tiradores invertidos (punta en cúspide de anchura casi nula): esa punta no tiene grosor que chocar y el
  borde visible puede quedar hasta ~1,2 px por debajo de lo esperado (3 casos de 41 000 capas de forma).
- Letra grande y densa que cae sobre otra pequeña en calidad Rápida/Normal: solape de 3–10 px que se va deshaciendo
  (29 casos de ~61 000 escenas de letras, 0,05 %). Con calidad 960 desaparece; subirla por relación de masas ralentizaría
  la mayoría de escenas con varias letras (la relación de masas no separa los casos malos de los buenos).
- **Presión con relaciones de masa altas** (`colchon` 56, `letras` 28, `limites` 6 de la 1.ª pasada, re-ejecutadas): 34
  `colchon` ya están en calidad 960 con la relación limitada (un cuerpo cientos de veces más pesado aplasta la cama: límite
  de Box2D); el resto se arregla con calidad Alta/Máxima (22 de 56 `colchon` con 960), igual que el caso de letras.
- Partículas apretadas contra la pared por otras o girando rápido (10 de 64): entran 4–14 px en la pared. Box2D no hace
  choque continuo del giro.
- `capasAE` 12: borde visible 3–5 px de lo esperado con trazos de escala no uniforme y Bézier en cúspide (ya abiertos).
- `pngAlfa` 6: vértices a 1,3–2,8 px de las piezas en ruido de píxeles y texto de 33 px (hileras en diagonal).
- Hileras de píxeles que solo se tocan por la esquina (alfa): no tienen grosor y no chocan (como antes).
- Trazos con escala no uniforme: se usa la media geométrica del grosor (error hasta ¼ del medio grosor).

## Registro de trabajo

- Sesión 1 (QA): auditoría, reproducción de F1–F5. F1 corregido con registro de claves por capa; 19 pruebas de regresión
  (`test/qa-regressions.test.js`), 12 de ellas fallan con el código anterior. Batería completa: 228/228.

- Sesión 1 (cont.): F2, F3, F4, F5, integridad (fallo a mitad, cambio de composición), doble clic y rendimiento del host.
  Cada corrección con regresión que falla con el código anterior. Batería completa: 249/249.

- Sesión 2 (1.2.0 → 1.3.0): F6 y F7 corregidos (12 pruebas). Batería de escenas del motor: lote 1 (10 800 escenas) encontró
  B1–B6 en el motor, corregidos con 16 regresiones; lote 2 sobre el motor final (ver abajo). Panel: respuestas fuera de
  orden (corregido, `panel-sync`). Modelo de After con Deshacer real; 14 pruebas de flujos completos (`flows`). Versión 1.3.0.
  Lote 3 encontró B7 (uniones imposibles teletransportan cuerpos), corregido con limitador y 3 regresiones. Lote 4 definitivo
  sobre el código final: 12 700 escenas, 0 fallos. `npm test` 314/314; paquete 1.3.0 verificado.

- Sesión 5 (1.4.1 → 2.0.0): **modo En vivo**. La simulación se escribe como expresiones con los datos dentro (sin
  fotogramas clave ni archivos externos: igual en Mac y Windows, viaja con el `.aep`), interpola entre fotogramas,
  mantiene la pose fuera del tramo, convierte a coordenadas del padre, y las partículas reutilizan sus capas (ranuras)
  al re-simular. El panel sondea `changed` y re-simula solo cuando la huella de la escena cambia y queda quieta ~0,4 s;
  tras Borrar no relanza hasta que algo cambie; una simulación automática fallida no se repite con la misma huella.
  **Hornear claves** usa la ruta de claves anterior. Encontrado y corregido: pasar a vivo tras hornear dejaba las claves
  horneadas debajo de la expresión (regresión en `live.test.js`, falla con el código anterior: 100 claves). Estética
  nueva (oscura, plana, un acento). Pruebas nuevas: `live.test.js` (9) y panel «en vivo» (1).
  **Límite honesto:** no es un plugin C++ nativo (no hay SDK de After ni compiladores de Mac/Windows aquí); el cálculo
  sigue en el panel y After solo evalúa las expresiones. Nada verificado en After real.

- Sesión 6 (2.0.0 → 2.1.0): revisión de riesgos del modo En vivo en After real.
  - **Deshacer atrapado** (encontrado y corregido): con la re-simulación automática, Ctrl/Cmd+Z quitaba «Gravedad · En
    vivo», la escena quedaba desactualizada y el panel volvía a simular al instante: no se podía deshacer el propio cambio.
    Ahora el panel detecta que la simulación guardada cambió sin escribirla él y espera a un cambio real. Prueba de panel
    con Deshacer real del modelo (falla con el código anterior).
  - **Expresión rechazada por After** (corregido): After desactiva una expresión que no puede evaluar; ahora se lee
    `expressionError`, la capa vuelve entera a como estaba (todo o nada) y se avisa. Antes quedaba una expresión rota y
    desactivada que Borrar no reconocía (exigía que estuviera activa). Regresión en `live.test.js`.
  - **Motor de expresiones heredado** (ExtendScript, ES3, el de proyectos antiguos): todas las variantes de expresión
    (posición, dimensiones separadas, padre, rotación, opacidad, escala) se analizan con acorn ES3 y se evalúan: bien.
  - **Sondeo**: sin llamadas a After mientras se reproduce (prueba: antes 4 llamadas en 2 s, ahora 0) e intervalo
    proporcional al coste de la comprobación.
  - **Tamaño de las expresiones** medido: 5 KB por capa (10 s a 30 fps), 25 KB (30 s a 60 fps). No hay límite documentado
    por Adobe; se deja sin comprimir (comprimir obligaría a recorrer la tabla en cada fotograma).
  - Nuevo: partículas con **Crecer al nacer** y **Encoger al morir** (en vivo y horneado con la misma curva, 25 y 30 fps).
  - `npm test` 360/360; `Gravedad-2.1.0.zxp` firma válida, idéntico a `src/`, panel desde el paquete 16/16.

- Sesión 7 (2.1.0 → 2.1.1): **informe del usuario en After real: «nada funciona»** (Dinámico no hace nada, las capas
  no se mueven al reproducir; las partículas como muchas capas no son lo que espera). Sin After aquí no se puede
  reproducir. Hipótesis principal: el script no carga en ExtendScript. Única sintaxis nueva desde la 1.4.1 (la última que
  cargó): una expresión regular literal que empieza por barras dobles; sustituida por indexOf y prueba que lo impide.
  Además: errores del panel visibles en rojo; botón **Diagnóstico** (autoprueba real en After: JSON, motor de expresiones,
  archivo temporal, composición activa, escribir/evaluar/quitar expresiones en una composición temporal que se borra;
  más versiones de After/CEP y últimos errores, para copiar); si En vivo falla en todas las capas se escriben claves y se
  avisa; `?v=` en los archivos del panel y aviso si el HTML y el JS son de versiones distintas (caché de CEP).
  `npm test` 364/364. **Pendiente: informe de Diagnóstico del usuario.**

## Resultados por capa de verificación (2.0.0)

| Capa | Qué | Resultado | Dónde |
|---|---|---|---|
| Modelo de After | Modo en vivo en el modelo (expresiones evaluadas por el mock con `time`, `value`, `parent.fromComp`) | `live.test.js` 9/9 | Contenedor Linux, Node 22 |
| Modelo de After + panel | `npm test` completo (incluye auto re-simulación, hornear, volver a vivo, borrar sin relanzar) | 355/355 | Contenedor Linux, Chromium de Playwright |
| Empaquetado | `dist/Gravedad-2.0.0.zxp` (165 KB, 28 archivos firmados) | Firma válida; contenido idéntico a `src/`; panel desde el `.zxp` extraído 10/10 | `verify_zxp.py --strict`, `diff -r`, `GRAVEDAD_SRC` |
| After Effects real | Evaluación de las expresiones, rendimiento con muchas capas, Deshacer de «Gravedad · En vivo» | **Nada verificado** | — |

## Resultados por capa de verificación (1.4.0 / 1.4.1)

| Capa | Qué | Resultado | Dónde |
|---|---|---|---|
| Motor | Megabatería: 1 000 000 de escenas distintas en 9 familias (letras, PNG con alfa, capas de After, precomposiciones, máscaras, partículas con formas y letras, rebote, colchón, límites, energía) | 256 con fallo (0,026 %), todos en casos abiertos; determinismo 7 500/7 500; 0 excepciones | Contenedor Linux, Node 22 |
| Motor | Batería estándar (lote 5) | 12 700 escenas, 3 fallos caóticos (ver lote 5); determinismo 1 270/1 270; estrés 12/12 | ídem |
| Modelo de After | `npm test` (incluye `compat`: rango de After 22–28) | 345/345 (1.4.1) | Contenedor Linux, Chromium de Playwright |
| Empaquetado | `dist/Gravedad-1.4.1.zxp` (161 KB, 28 archivos firmados) | Firma válida; motor, planck parcheado, host, panel y manifiesto idénticos al código final | `python3 tools/verify_zxp.py --strict`, comparación byte a byte |
| Paquete | Panel ejecutado desde el `.zxp` extraído | 9/9 pruebas de panel (1.4.1) | `GRAVEDAD_SRC=<extraído> node --test test/panel.test.js` |
| After Effects real | Instalación, panel, AE-1 … AE-8 | **Nada verificado** (no hay After en este entorno) | Ver procedimientos y selección corta |

- Sesión 3 (1.3.0 → 1.4.0): megabatería de 1 000 000 de escenas (`--suite mega`, 9 familias). La 1.ª pasada encontró
  M1–M24 (letras, alfa, trazos, aros de partículas, rebote que ganaba energía, centro de masas mal calculado por planck),
  todas corregidas con regresión que falla con el motor anterior. Pasada definitiva: 256 fallos (0,026 %, antes 344),
  todos en casos abiertos. Lote 5 de la batería estándar: 3 fallos caóticos (oráculo de `duplicados` corregido).
  Rendimiento: −38/−44 % en escenas grandes, +0,14 s en escenas pequeñas. `npm test` 341/341; paquete 1.4.0 verificado.

- Sesión 4 (1.4.0 → 1.4.1): compatibilidad con After Effects 2027 revisada (manifiesto 22–99.9, CEP sigue en AE 27;
  prueba `compat`). M25: iteraciones del solucionador 12/10 con el tope de corrección repartido; fallos conocidos 256 → 107,
  escenas nuevas 9 → 6, mismo tiempo. `npm test` 345/345; paquete 1.4.1 verificado.

## Resultados por capa de verificación (1.3.0)

| Capa | Qué | Resultado | Dónde |
|---|---|---|---|
| Motor | Batería de escenas (lote 4) + `engine-limits` y fixtures B7 | 12 700 escenas, 0 fallos; determinismo 1 270/1 270; estrés 12/12 | Contenedor Linux, Node 22 |
| Modelo de After | `npm test`: 314 pruebas (motor, contornos, alfa, host contra After simulado con Deshacer, flujos completos, ES3, regresiones QA, panel en Chromium) | 314/314; pruebas de panel ×5 en lote independiente 65/65 | Contenedor Linux, Chromium de Playwright |
| Empaquetado | `npm run build` → `dist/Gravedad-1.3.0.zxp` (150 KB, 28 archivos firmados) | Firma válida, `mimetype` primero sin comprimir | `python3 tools/verify_zxp.py --strict` |
| Paquete | Panel ejecutado desde el `.zxp` extraído | 9/9 pruebas de panel | `GRAVEDAD_SRC=<extraído> node --test test/panel.test.js` |
| After Effects real | Instalación, carga del panel, AE-1 … AE-8, Deshacer/Rehacer, guardar y reabrir | **Nada verificado** (no hay After en este entorno) | Ver procedimientos y selección corta |

Re-simular usa un atajo cuando la propiedad tiene exactamente las claves escritas (no las recorre); Borrar solo lee valores.
Regresiones: clave añadida entre simulaciones, tramo más corto, punto de entrada más tarde, atajo sin lecturas de valor.

Casos de editor añadidos en esta tanda: metraje con archivo ausente (caja + aviso), nombres con tildes, comillas, barras y
emojis, capa con remapeo de tiempo.

## Experiencia de uso (revisada)

- Mensajes de error del host revisados: cada uno dice qué hacer (composición sin abrir, nulo, capa de audio, control de
  Gravedad seleccionado, fallo al crear controles).
- Panel en 260, 380 y 600 px con avisos, cambio de tipo pendiente y todas las secciones abiertas: sin desbordes ni textos de
  botón cortados; el estado de Simular ya no se corta en 260 px (prueba «tres anchos»).
- Recursos al cerrar: el panel solo mantiene un intervalo de latido (se salta con el panel oculto) y un `ResizeObserver`;
  CEP destruye la página al cerrar el panel. Sin procesos ni archivos abiertos tras cerrar.

## Selección corta para After Effects real (por impacto, de mayor a menor)

0. **2.0 En vivo (lo primero):** Dinámico sobre una bola y Fijo sobre una rampa → la bola cae sin pulsar Simular y sin
   claves; mover la rampa → se recalcula al soltar; reproducir con desenfoque de movimiento; guardar, reabrir en el otro
   sistema (Mac ↔ Windows) y renderizar; 100 partículas: tiempo de reproducción/RAM previa; Hornear claves; Borrar.
   Deshacer tras un recálculo automático (debe quedarse quieto y dejar deshacer el cambio anterior); proyecto antiguo
   con motor de expresiones heredado (Ajustes del proyecto › Expresiones).

1. **AE-8 pasos 1–3** (Dinámico → Fijo a mitad → Dinámico): es el flujo con más lógica propia (congelar, recuperar claves,
   desplegable de Controles de efectos) y el modelo no puede probar `setPropertyParameters` real.
2. **AE-4** Deshacer/Rehacer tras Simular, Fijo y Borrar: el modelo hace instantáneas; After real agrupa por
   `beginUndoGroup` y el registro vive en marcadores (debe acompañar a las claves).
3. **AE-3** Guardar, cerrar After, reabrir y Borrar: persistencia real de los marcadores del nulo de mundo.
4. **AE-7 pasos 2 y 6** (círculo duplicado sin mover → aviso F6; dos círculos y obstáculo bajo uno).
5. Pila de 12 tablas 200×40 alternando Densidad 1000 y 0,001 (escena de estrés «densidades 0,001 y 1000 apiladas»):
   comprobar en After los avisos de calidad subida y relación limitada, y que la pila no se hunde ni salta.
6. Pala animada fina (3 px) que barre una caja a 60 px/fotograma (`engine-limits` «pared animada fina»): la caja va
   siempre por delante.
7. Rendimiento P1: escena 64×64 con ~60 cuerpos atascados; el panel debe seguir respondiendo y Cancelar funcionar.

## Siguiente acción

1. **Necesita intervención (entorno con After Effects):** instalar `dist/Gravedad-2.1.1.zxp` sobre una instalación con 1.3.0 o anterior
   (mismo id `com.eneko.gravedad`) en macOS y Windows con ZXP Installer, comprobar que el panel abre desde
   Ventana › Extensiones › Gravedad y ejecutar la selección corta de arriba y después AE-1 … AE-8 en AE 2022, 2025 y 2027. Anotar aquí cada resultado.
2. Mientras tanto (ejecutable aquí): casos abiertos por orden de frecuencia (fallos conocidos re-ejecutados con 1.4.1):
   presión con relaciones de masa altas (`colchon` 34, `letras` 27, P2), partículas apretadas contra paredes finas (33) y bordes de `capasAE` con
   escala no uniforme o Bézier en cúspide (17). Repetir con `node tools/battery/run.js --suite mega --family colchon --seed N`
   sobre las semillas de `qa/battery/mega-final/fallos/`.
