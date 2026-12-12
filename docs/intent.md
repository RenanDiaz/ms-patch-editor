# Intent: MS-60B Patch Editor

- **Estado:** borrador v5. Decisiones: web app primero, guardado explícito con botón.
- **Dispositivo:** Zoom MS-60B (MultiStomp para bajo), 50 patches, 4 efectos por patch
- **Referencia de protocolo:** [zoom-ms-utility](https://github.com/g200kg/zoom-ms-utility) de g200kg, licencia MIT. Se reutiliza con atribución.
- **Referencia de UX:** AX8-Edit (Fractal). Se toma el modelo de edición, no el código ni los assets.
- **Uso:** personal

## 1. Hallazgos que definen el proyecto

- El pedal controla por USB con MIDI. El manual no lo documenta, pero la utilidad de g200kg lo usa: lee los 50 patches, edita parámetros, refleja cambios hechos en el pedal y exporta a archivo.
- El protocolo es código abierto con licencia MIT. No hay ingeniería inversa que hacer.
- Web MIDI no existe en Safari. La versión web requiere Chromium.

## 2. Objetivo

Una interfaz de edición de patches para el MS-60B, inspirada en AX8-Edit:

- Cadena de los 4 bloques visible de punta a punta.
- Panel de parámetros del bloque seleccionado.
- Lista de los 50 patches. (Arrastrar y soltar patches quedó fuera de v1.)
- Indicador de DSP por bloque.
- Edición en un buffer local, con guardado explícito al pedal mediante un botón.

## 3. Modelo de guardado

Esto sigue a AX8-Edit y reemplaza el auto guardado de la utilidad de g200kg.

- Cada patch tiene dos copias: la del pedal y la de trabajo en la app. La de trabajo puede tener cambios sin guardar.
- Un indicador muestra cuando el patch tiene cambios sin guardar.
- **Guardar** escribe el patch de trabajo en su ranura del pedal. **Revertir** descarta los cambios y vuelve a leer del pedal.
- Cambiar de patch con cambios sin guardar pide confirmación: guardar, descartar o cancelar.
- Si el usuario cambia algo en el pedal mientras hay cambios sin guardar en la app, la app muestra el conflicto y deja elegir cuál copia conservar.
- **Verificado en S3 (ver `docs/protocol.md` §9.2), firmware 2.10:** el pedal guarda en la ranura todo patch que recibe por `0x28` (Send Patch), con AUTO SAVE encendido o apagado, y el cambio sobrevive un reinicio. Store (`0x32`) responde con un ack `F0 52 00 5F 00 00 F7` unos 2,5 s después. Lo que corrige de S0: `0x28` no es solo buffer de edición, y AUTO SAVE no influye en lo que llega por MIDI.
- **Escucha en vivo (decisión del usuario, 2026-11-10):** lo que se edita en la app se envía al pedal para escucharlo al momento. Solo Guardar deja el cambio como permanente. Al salir de un patch sin guardar (cambiar de patch, Revertir, desconectar), la app vuelve a enviar el patch original y relee la ranura para comprobarlo.
- **Guardar** envía `C0 pp`, `0x28` y `0x32`, espera el ack (hasta 4 s), relee la ranura y solo limpia el indicador si la relectura coincide con lo escrito. Guardar cambia el patch activo del pedal; al terminar, la app vuelve al patch que estaba activo.
- **Mecanismo de la escucha en vivo (probado, `docs/protocol.md` §9.3):** `0x28` y `0x31` cambian el buffer del patch activo, y el pedal lo guarda en la ranura al salir del patch, con AUTO SAVE ON u OFF. `0x31` funciona en los efectos 1-3, no en el 4.
  - Parámetros de los efectos 1-3: `0x31`. Efecto 4 y cambios de cadena: `0x28`.
  - Al salir sin guardar, la app envía el patch original por `0x28` antes del cambio de patch, y relee la ranura.
  - Si el usuario cambia de patch en el pedal mientras edita en vivo, la app lo detecta sondeando el patch activo (`0x33` cada 250 ms; el pedal no lo anuncia) y restaura la ranura anterior. Cambios que el pedal tampoco anuncia (por ejemplo encender el efecto 4) se detectan releyendo su buffer (`0x29`) cada segundo.
  - Si la app se cierra de golpe: el cambio solo queda si luego se cambia de patch en el pedal. La app guarda en el navegador la ranura y sus bytes originales antes del primer cambio, y al reconectar ofrece restaurarla.
- **Advertencia al usuario:** lo que se mueve en el propio pedal con AUTO SAVE encendido lo guarda el pedal.
- **Cambios hechos en el pedal:** con AUTO SAVE encendido los guarda el pedal por su cuenta. La app los detecta (`0x31` que emite el pedal al girar perillas, sondeo de `0x33` y relectura del buffer) y, sin escucha en vivo, los muestra como conflicto.
- **Otras herramientas:** la utilidad de g200kg envía `0x28` en cada clic, así que escribe en el pedal aunque su AutoSave esté apagado. Ningún mensaje conocido lee los ajustes globales del pedal; el único sin descifrar, `0x60`, está prohibido.

## 4. Alcance v1

- Leer y mostrar los 50 patches y el patch activo al conectar.
- Cadena de hasta 4 bloques: activar o bypass, reordenar, agregar, quitar, cambiar tipo.
- Parámetros del bloque seleccionado, con nombre, rango y valor por defecto.
- Editar valores con arrastre, teclado y rueda, con control fino.
- Indicador de DSP por bloque. Si el patch excede la capacidad, Guardar se bloquea y explica por qué.
- Modelo de guardado de la sección 3.
- Respaldo y restauración del banco completo como archivo local. El respaldo vuelve a leer los 50 patches; la restauración muestra las ranuras que difieren, escribe solo las elegidas y verifica cada una. Ambos se rechazan si hay cambios sin guardar.

## 5. No objetivos v1

- Firmware: no tocar nunca.
- Tempo, tuner y configuración global del pedal, salvo que S0 lo confirme.
- Auto guardado.
- Móvil, otros pedales de Zoom, navegadores que no sean Chromium (en la versión web).

## 6. Fuentes de datos

- **Protocolo y tablas de parámetros:** código MIT de g200kg. Cada parámetro se verifica contra el pedal real en S1.
- **Nombres de efectos y categorías:** manual de Zoom, sección "Effect Types", y la lista oficial "Effect Types and Parameters (Ver.2)" (`docs/E_MS-60B_FX-list_v2.pdf`) para los efectos de firmware 2. Los 142 nombres coinciden con g200kg (verificado el 2026-11-22).
- **Nunca desde memoria.** Si un valor no está en una de estas fuentes, no entra en la UI.

## 7. Spikes

Todos sin escrituras, salvo S3, que usa un patch de prueba respaldado antes.

### S0: Lectura del código de g200kg
- **Preguntas:**
  - ¿Qué mensajes usa para leer patches, leer parámetros y escribir un patch?
  - ¿Hay un mensaje para cambiar un parámetro en vivo sin persistirlo? Esto define si la sección 3 puede escuchar cambios antes de guardar.
- **Salida:** documento de protocolo con bytes, fuente y atribución.

### S1: Lectura desde TypeScript
- **Pregunta:** ¿un módulo TypeScript que implementa la lectura reproduce los datos de la utilidad?
- **Método:** leer los 50 patches con el módulo y comparar con la utilidad en Chrome, patch por patch.
- **Criterio de salida:** coincidencia completa.

### S2: Prototipo de UI con datos falsos
- **Pregunta:** ¿la cadena, el panel y el modelo de guardado se entienden con 4 efectos?
- **Método:** prototipo web con Vite y React, sin pedal, probado con 2 o 3 patches de referencia.
- **Criterio de salida:** tiempo para armar un patch y guardar, comparado con la utilidad de g200kg.

### S3: Escritura controlada
- **Pregunta:** ¿guardar desde la app deja el pedal en el estado esperado?
- **Método:** respaldar el banco, escribir un patch de prueba en una ranura elegida (no hay ranuras libres; se usó la 33, "Empty"), leerlo de vuelta, restaurar.
- **Criterio de salida:** lectura idéntica al patch escrito y banco restaurado.
- **Resultado (2026-11-10):** cumplido. Lectura idéntica y ranura restaurada a los bytes de la captura de S1. Detalle en `docs/protocol.md` §9.

## 8. Criterios de aceptación v1 (borrador)

- Dado el pedal conectado, cuando se abre la app, entonces muestra los 50 patches y el patch activo.
- Dado un patch, cuando el usuario reordena la cadena o mueve un parámetro, entonces la UI cambia y aparece el indicador de cambios sin guardar.
- Dado un patch con cambios, cuando el usuario presiona Guardar, entonces el pedal refleja el patch y el indicador se limpia.
- Dado un patch con cambios, cuando el usuario presiona Revertir, entonces la app vuelve al patch del pedal.
- Dado un patch con cambios, cuando el usuario cambia de patch, entonces la app pide confirmación.
- Dado un patch que excede el DSP, cuando el usuario intenta guardar, entonces la app bloquea la escritura y explica el motivo.
- Dado un respaldo, cuando se restaura, entonces el banco queda igual al respaldo.

## 9. Riesgos

- **Escrituras no intencionales.** Cualquier `0x28` queda guardado. Mitigado con `withApprovedWrites()` como único camino de escritura y sin envíos fuera de Guardar.
- **Conflictos con el pedal.** Cambios hechos en el pedal mientras la app tiene cambios sin guardar. Mitigado con la regla de conflicto de la sección 3.
- **Parámetros incorrectos.** Mitigado con la verificación en S1 y S2.
- **Límites de Chromium.** La versión web no corre en Safari.

## 10. Plataforma: web primero, Electron después

- **Desarrollo y prototipo como web app** con Vite, React y TypeScript. Es lo más rápido para iterar en S1 y S2, y no hay empaquetado de por medio.
- **Empaquetado con Electron** cuando el prototipo sea estable. Solo cambia el contenedor. Hay que configurar el manejador de permisos para MIDI en Electron, o el navegador incrustado pedirá permiso en cada inicio.
- **Diseño del código:** el acceso a MIDI va detrás de una interfaz pequeña (`MidiTransport`). Así la web app y la versión Electron usan la misma lógica, y el código de protocolo no depende del contenedor.
- **Swift + CoreMIDI** se descarta para v1.

## 11. Preguntas abiertas

1. ~~¿Empaquetas con Electron desde el inicio?~~ Respondida: web primero; Electron cuando v1 esté cerrada.
2. ¿Qué patches de referencia debe replicar el prototipo primero?

## 12. Pendientes (ideas por implementar)

### P1: Copiar y pegar un efecto entre patches — implementado (2026-11-22)
- **Idea (usuario, 2026-11-20):** copiar un efecto con sus parámetros de un patch y pegarlo en el patch que se edita.
- **Copiar:** botón ⧉ en cada bloque (o Cmd/Ctrl+C sobre el bloque seleccionado). Guarda en el portapapeles de la app el efecto, ON/OFF y los 9 parámetros. Solo lee. El portapapeles se mantiene al cambiar de patch.
- **Pegar:** una barra muestra lo copiado y de dónde viene. "Reemplazar bloque N" (Cmd/Ctrl+V) cambia el bloque seleccionado; "Insertar antes/después de N" (Shift+Cmd/Ctrl+V = después) lo agrega. Un THRU solo se reemplaza. Con 4 bloques, insertar desplaza la cadena y quita el último; el botón dice cuál se quita.
- **Escrituras:** pegar es una edición más del patch de trabajo. Con escucha en vivo se envía al pedal (`0x28`) y se revierte si no se guarda; solo Guardar la deja permanente. No hace falta una aprobación aparte.
- **DSP:** si el pegado excede la capacidad estimada, Guardar se bloquea con la explicación, como con cualquier otro cambio.
- **Efectos repetidos: verificado (2026-11-22).** Con aprobación del usuario, en la ranura 33 se armó Delay + Delay copiando y pegando, se guardó y la relectura coincidió byte por byte. El pedal mostró los dos Delay encendidos y el usuario confirmó que suenan ambos. La app permite el mismo efecto en varias ranuras. La 33 se restauró a "Empty" (verificada).

### P2: Sincronizar cambios por MIDI a través de la app
- **Idea (usuario, 2026-11-22):** sincronizar cambios de efectos o patches por MIDI a través de la app con el pedal conectado.
- **Por aclarar con el usuario antes de diseñar:** qué se sincroniza y con qué (otro dispositivo o software MIDI, otro pedal, la app en otra computadora), en qué dirección, y si los cambios deben guardarse o solo escucharse.
- **Reglas que aplican:** cualquier envío al pedal pasa por `withApprovedWrites()`; solo Guardar deja un cambio permanente (CLAUDE.md, reglas 1 y 3).

### P3: Dirección de THRSH y Bal, y Level del SVT — hecho (2026-12-12)
- **Por qué:** el reporte de Nancho Bass (2026-11-22) pidió saber hacia dónde va cada parámetro, y la lista oficial de Zoom solo dice qué controla (`docs/param-info-sources.md`).
- **Prueba 1, THRSH (M Comp):** M Comp solo, Ratio 10, ATTCK 1, Level 100. Comparar THRSH 0 y 50 tocando notas fuertes y suaves: ¿en cuál comprime más?
- **Prueba 2, Bal (Ba Squeak):** Ba Squeak solo, Gain 100, Level 100. Comparar Bal 0 y 100: ¿en cuál suena limpio?
- **Prueba 3, Level del SVT (agregada el 2026-12-12):** SVT solo, el resto de sus parámetros en el valor por defecto. Alternar Bypass y On y subir Level hasta que On suene igual de fuerte que Bypass: ¿en qué valor? El reporte pedía una referencia del tipo «≈ ganancia unitaria»; solo se anota en el SVT y con este dato.
- **Firmware:** el pedal ahora corre el OS del MS-50G (3.10). M Comp, Ba Squeak y SVT existen en los dos firmwares, y la ayuda se comparte por `ms60bIdOf`; el registro dice en qué firmware se escuchó.
- **Cómo:** en la ranura 33 con escucha en vivo y sin guardar (Revert al final), o el usuario mueve las perillas y la app solo lee. Escribir en el pedal requiere la aprobación del usuario.
- **Registro:** actualizar `help` de esos parámetros en `src/model/paramInfo.ts` con la fuente "prueba de oído del usuario" y la fecha, solo para los efectos probados.
- **Resultado (usuario, 2026-12-12, firmware 3.10):** THRSH 50 comprime más que 0. Bal 0 suena limpio. El SVT suena igual que en Bypass con Level ≈ 100 tocando fuerte; tocando suave el SVT comprime y el Bypass tiene mucha más dinámica, así que no hay un valor que iguale en todo. Anotado en `src/model/paramInfo.ts` solo para M Comp, Ba Squeak y SVT.

### P4: Faders en lugar de knobs para los ecualizadores gráficos — implementado (2026-11-28)
- **Idea (usuario, 2026-11-28):** evaluar si Ba GEQ puede mostrarse con faders (deslizadores verticales) en vez de knobs, y si el cambio aplicaría a otros efectos.
- **Qué hace:** Ba GEQ y St Bs GEQ muestran sus 8 parámetros como faders en una fila: las 7 bandas (−12 a +12, con la línea de 0 en el centro y el relleno desde esa línea) y Level (0–150, relleno desde abajo). El resto de los efectos sigue con knobs.
- **Fuente (regla 4):** nombres y rangos de las bandas comprobados contra la lista oficial de Zoom Ver.2 (`docs/E_MS-60B_FX-list_v2.pdf`): 50Hz, 120Hz, 400Hz, 500Hz, 800Hz, 4.5kHz, 10kHz a −12–12, en los dos efectos. Coinciden con g200kg.
- **Componente:** `ParamFader` (`src/ui/ParamFader.tsx`), con las mismas props, escala y gestos que `ParamKnob`: arrastre vertical (el control sigue al puntero; Shift = fino), rueda, flechas, Page Up/Down, Home/End, doble clic / Alt+clic / Supr = valor por defecto, clic en el valor para escribirlo, y la marca de "en el pedal". Los gestos compartidos están en `src/ui/useParamControl.ts`.
- **Pista de presentación:** por parámetro, en `src/ui/paramDisplay.ts` (id de efecto → índices con fader), no un `if` por nombre de efecto ni en la tabla generada (esa tabla es dato portado de g200kg; la presentación es de la UI). Agregar faders a otro efecto es una línea ahí.
- **Criterio para otros efectos:** fader para una cantidad lineal que sube y baja (dB, nivel) cuando una fila de ellos se lee como una curva. No para frecuencias ni Q. Ba PEQ queda con knobs: `Gain1`/`Gain2` son solo dos y van intercalados con Freq y Q.
- **375 px:** los 8 faders caben en una fila (probado en navegador, sin desplazamiento horizontal); ahí se oculta el texto del rango.
- **Protocolo y escrituras:** sin cambios.

### P5: Comparar: revertir cambios temporalmente — implementado (2026-11-28)
- **Idea (usuario, 2026-11-28):** poder revertir los cambios temporalmente, para comparar el sonido con el original, de tres modos:
  1. **Alternar (Toggle):** tocar el botón lo deja revertido hasta que se vuelva a tocar.
  2. **Mantener (Hold):** revertido mientras se mantiene presionado el botón (puntero, Espacio o Enter); al soltar, vuelven los cambios.
  3. **Alternar por tiempo (Auto):** tocar el botón alterna automáticamente entre revertido y no revertido, con lapsos de 1 a 10 segundos, iguales para los dos lados. Otro toque lo detiene.
- **Qué es "revertido":** se escucha y se muestra la copia guardada en el pedal; el patch de trabajo no se toca, así que comparar nunca pierde ediciones. Mientras se muestra la copia guardada la edición queda en pausa (lo que está en pantalla no es la copia que se edita). Guardar y Revertir terminan la comparación y siguen con su acción.
- **Alcance:** un selector "Patch | Effect" junto al botón. Patch (por defecto) = todo el patch guardado. Effect = solo el bloque seleccionado vuelve a su copia guardada (parámetros y ON/OFF); el resto sigue como está editado. Si ese bloque no tiene cambios o es nuevo (sin copia guardada), no hay nada que comparar y el botón lo dice.
- **Controles:** fila "Compare with saved" sobre la cadena: botón, selector de alcance y lista de modo (Toggle, Hold, Auto 1–10 s). La línea de estado dice qué lado suena.
- **Preferencias:** modo, lapso y alcance se guardan de forma global (no por patch) en `localStorage` (`ms60b.compare`, con try/catch; sin eso la app funciona con los valores por defecto).
- **Escrituras (decisión del usuario, 2026-11-28):**
  - **Con escucha en vivo**, Toggle y Hold envían la copia a escuchar al buffer del patch activo por el mismo camino que una edición (`PedalSession.sendLive` → `withApprovedWrites()`: `0x31` si solo cambian parámetros de los efectos 1-3, `0x28` en otro caso). Cada envío responde a un toque del usuario. No hay `0x32`: nada queda guardado.
  - **Con escucha en vivo, Auto también envía (decisión del usuario, 2026-11-28, tercera ronda; reemplaza la de "desactivado o aprobación por vuelta"):** el caso de uso es tocar con las dos manos mientras el pedal alterna solo. Arrancar Auto es la aprobación del usuario para sus envíos hasta que lo detenga: van solo al buffer del patch activo, sin `0x32`, uno por vuelta (lapso mínimo 1 s). Se detiene con otro toque, al salir del patch, al cambiar Live, al cerrar, y ante cualquier error del pedal.
  - **Sin escucha en vivo** (y en el demo) no se envía nada: la comparación solo cambia lo que se muestra. El pedal ya está tocando su patch guardado.
- **Al salir (regla 3):** cambiar de patch, Revertir, apagar Live o cerrar terminan la comparación y cancelan el temporizador; la restauración del original al salir de un patch sin guardar es la de siempre. Si el buffer ya tiene el original (comparando el patch completo), no queda nada pendiente de restaurar.
- **Cambios en el pedal mientras se compara (Live):** una perilla movida en el pedal no reemplaza las ediciones; al terminar la comparación vuelve el patch de trabajo.
- **Código:** `src/model/compare.ts` (`savedView`), `src/ui/comparePrefs.ts`, `usePedalSync` (parámetro `heard`), controles en `EditorPage`. `PedalSession` no cambió: no hay un camino de escritura nuevo.
- **Probado:** con el pedal simulado (`src/test/fakePedal.ts`) y en navegador con el demo. **No probado en el pedal real** (requiere aprobación del usuario).

### P6: Comparar con otro patch, de oído y lado a lado — implementado (2026-12-12)
- **Idea:** reporte de Nancho Bass, sección 4 («33 contra 34 para ver que solo cambia el drive»). Pedido por el usuario el 2026-12-12. Aclaración del usuario: comparar «como el compare with saved automático», o sea **de oído**.
- **De oído (fila Compare):** la fila «Compare with saved» pasa a ser «Compare with [Saved version | otro patch]». Con otro patch, el botón alterna entre el patch abierto y el otro con los mismos modos (Toggle, Hold, Auto 1–10 s) y alcances que P5. Con Patch suena el otro patch completo. Con Effect, solo el efecto seleccionado toma los ajustes del mismo efecto en el otro patch, emparejado como en P5; si el otro patch no lo tiene, el botón lo dice. No hacen falta cambios sin guardar. Mientras suena el otro patch, la cadena y el panel lo muestran, la edición queda en pausa y el encabezado sigue con el número y el nombre del patch abierto.
- **Escrituras (pedido del usuario, 2026-12-12; extiende la decisión de P5):** con escucha en vivo, el otro patch se envía al **buffer del patch abierto**, por el mismo camino que una edición (`sendLive` → `withApprovedWrites()`), codificado sobre los bytes leídos del slot abierto. En 3.10 se rellena a 6 con THRU, como Save. No hay Program Change ni `0x32`: nada queda guardado, y la memoria de los dos slots no se toca. Auto envía por su temporizador, con la misma aprobación y las mismas paradas que P5. Al terminar, salir del patch, revertir o cerrar, vuelve el original como siempre. Sin Live (y en el demo) solo cambia lo que se muestra.
- **Lado a lado (menú Bank → «Compare this patch with…»):** un diálogo de solo lectura con los dos patches en una tabla. Los bloques se emparejan por posición. Si es el mismo efecto, compara ON/OFF y cada parámetro; si son efectos distintos, la posición cuenta como una diferencia. Los THRU cuentan como vacíos. Trae una línea de resumen («3 differences, all in block 2 · Ba Squeak.»), filas marcadas con ≠ y la casilla «Only differences». El botón «Compare with NN» pone ese patch en la fila Compare para oírlo. El diálogo compara las copias de trabajo y avisa si alguna tiene cambios sin guardar.
- **Código:** `src/model/patchCompare.ts` y `src/ui/PatchCompareDialog.tsx`. En `EditorPage`, `cmpWith` y `savedView` con el otro patch. `usePedalSync` y `PedalSession` no cambiaron: no hay un camino de escritura nuevo.
- **Probado:** modelo, demo y pedal simulado (fw 2.10 y 3.10, Toggle y Auto, solo `0x28` al buffer y memoria intacta). Lo revisé en el navegador. **No probado en el pedal real** (requiere aprobación del usuario).

## 13. Rediseño (decisiones del usuario, 2026-11-22)

- **Dirección visual:** A "Escenario" (`docs/design/direcciones/a-escenario.html`) como base, con dos ideas de B "Banco de trabajo": la lista de cambios frente al pedal con deshacer por cambio, y la cadena de cada patch como cuadritos de color en la lista de patches. Insumos: `docs/design/auditoria-2026-11-22.md` y `docs/ux/usuario-real-2026-11-22.md`.
- **Idioma de la interfaz: inglés**, toda. La documentación del proyecto sigue en español.
- **Textos auxiliares por efecto** (`src/model/effectInfo.ts`): nombre completo sin abreviar, referencia real (el equipo que modela, sobre todo amps y gabinetes) y una descripción corta. Fuente: la lista oficial de Zoom Ver.2 y g200kg; nada de memoria (regla 4). Las descripciones se redactan con palabras propias.
- **Búsqueda de efectos:** coincide con el nombre del pedal, el nombre completo, la referencia, alias (p. ej. "delay" encuentra AnalogDly) y la categoría. **No** busca en la descripción. Enter elige el primer resultado.
- **Categorías:** las del manual (DYN/FLTR, OD/DIST, AMP, MOD/SFX, DLY/REV), no nombres inventados.
