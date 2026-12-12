# Plan de prueba: escucha en vivo en el firmware 3.10 (MS-50G OS)

Estado: **ejecutado el 2026-12-12** con la aprobación de Renán (resultados al final). Nada de esto se envía al pedal sin aprobación en el chat (CLAUDE.md, regla 1).

## Qué hay que saber

La escucha en vivo del 60B (2.10) funciona así (`docs/protocol.md` §9.3):

- cada cambio de un parámetro de los efectos 1–3 va con `0x31` (Parameter Edit);
- todo lo demás (efecto 4, encender/apagar, tipo, orden, nombre) va con `0x28` (el patch entero al buffer);
- el pedal guarda el buffer en el slot al salir del patch, así que el editor siempre manda el original con `0x28` antes de salir sin guardar (al cambiar de patch, Revert o cerrar).

En el 3.10 falta saber:

| # | Pregunta | Por qué importa |
|---|---|---|
| P1 | ¿`0x31` funciona y en qué slots (1–6)? | Si no, todo va con `0x28`: más lento y el pedal recarga los efectos en cada cambio. |
| P2 | ¿`0x31` cambia solo ese parámetro en el buffer? | Para que el editor sepa qué tiene el pedal sin releer. |
| P3 | ¿Mandar el original con `0x28`, salir y volver deja el slot como estaba? | Es la restauración al salir sin guardar. |
| P4 | ¿El pedal envía `0x31` cuando se gira una perilla en él? | Es cómo el editor detecta cambios hechos en el pedal (conflictos). |

Ya se sabe (ms-tests):

- el 3.10 acepta `0x28` en el buffer y tarda en cargar los efectos (hasta varios segundos); se lee con `0x29` hasta que coincide (LOG 3.2);
- muy probablemente el 3.10 también guarda el buffer al salir del patch: el slot 50 terminó con la cadena de prueba D6, que solo se había mandado al buffer (LOG 4.5). Por eso P3 se prueba siempre restaurando el original antes de salir, nunca dejando un cambio.

## Patch de prueba

**Patch 24 «Compressor»** (solo RackComp). Propuesto por ser el que menos efectos tiene; Renán puede elegir otro y se recalculan los bytes.

Bytes actuales del 24 según el último respaldo (`ms-tests/backup/post-restore-poweroff/bank-20261206-225903.json`). La prueba se detiene si el pedal no tiene exactamente estos bytes:

```
ORIG = f0 52 00 5f 28 00 21 00 00 02 05 14 00 00 32 60 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 40 18 0f 43 00 6f 6d 70 72 65 73 73 00 6f 72 00 f7
```

Para probar los 6 slots hace falta una cadena de 6 efectos reales. **C6** = el 24 con RackComp igual y, detrás, Ba GEQ, Ba PEQ, M Comp, ZNR y Ba Boost con sus valores por defecto; nombre «LiveTest6». DSP estimado 0,76 (el límite medido es ≈1,07, LOG 3.4a). Lo armó `encodePatchOS50G`:

```
C6 = f0 52 00 5f 28 00 21 00 00 02 05 14 00 00 32 60 00 00 00 00 00 00 00 00 00 00 31 00 00 43 04 01 30 00 06 40 40 60 40 40 40 06 00 00 00 00 00 49 00 00 04 01 04 10 00 0a 70 10 40 41 06 00 00 00 00 00 00 41 00 00 00 02 05 0c 00 32 00 00 00 00 00 00 00 00 00 10 00 00 21 00 00 22 01 00 04 00 32 00 00 00 00 00 00 00 00 00 00 00 31 20 00 00 66 04 28 00 04 40 60 04 00 00 00 00 00 00 00 00 00 40 18 0f 4c 00 69 76 65 54 65 73 74 00 36 20 00 f7
```

**Nunca se envía Store (`0x32`)** en este plan. Todo es buffer de edición.

## Pruebas

Antes de empezar: la otra sesión (ms-tests) no debe estar usando el pedal, y el editor tiene que estar cerrado.

### T0 — Lectura (sin escritura; Program Change con aviso)

1. Identity Request: debe responder 0x5F, «3.10».
2. `0x50` (editor on), `0x33`: se anota el patch activo para volver al final.
3. `C0 17` (patch 24), esperar 1 s, `0x29`: debe ser igual a ORIG. Si no, se para.

### T1 — Cadena de 6 en el buffer (1 escritura: `0x28` C6)

4. Enviar C6. Leer `0x29` cada 0,5 s hasta que sea igual a C6 (máx. 10 s). Si no coincide: enviar ORIG, esperar a que coincida y parar.

### T2 — `0x31` en los 6 slots (12 escrituras, P1 y P2)

Para cada slot, perilla 1: subir 1, leer, volver al valor original, leer.

| Slot | Efecto | Valor | Subir 1 | Volver |
|---|---|---|---|---|
| 1 | RackComp | 40 → 41 | `f0 52 00 5f 31 00 02 29 00 f7` | `f0 52 00 5f 31 00 02 28 00 f7` |
| 2 | Ba GEQ | 12 → 13 | `f0 52 00 5f 31 01 02 0d 00 f7` | `f0 52 00 5f 31 01 02 0c 00 f7` |
| 3 | Ba PEQ | 8 → 9 | `f0 52 00 5f 31 02 02 09 00 f7` | `f0 52 00 5f 31 02 02 08 00 f7` |
| 4 | M Comp | 40 → 41 | `f0 52 00 5f 31 03 02 29 00 f7` | `f0 52 00 5f 31 03 02 28 00 f7` |
| 5 | ZNR | 9 → 10 | `f0 52 00 5f 31 04 02 0a 00 f7` | `f0 52 00 5f 31 04 02 09 00 f7` |
| 6 | Ba Boost | 35 → 36 | `f0 52 00 5f 31 05 02 24 00 f7` | `f0 52 00 5f 31 05 02 23 00 f7` |

Después de cada mensaje: esperar 0,3 s y leer `0x29`.

- **Funciona** si tras «subir» el buffer es C6 con solo ese parámetro cambiado (lo que daría `encodePatchOS50G` con ese valor), y tras «volver» es C6 otra vez.
- **No funciona** si el buffer no cambia. Se anota y se sigue con el siguiente slot.
- **Se para** si cambia otra cosa: enviar ORIG, esperar a que coincida, volver al patch activo.
- Se anota todo lo que el pedal mande sin que se le pida.

### T3 — Restaurar y salir (1 escritura: `0x28` ORIG; P3)

5. Enviar ORIG. Leer `0x29` hasta que coincida (máx. 10 s).
6. `C0 18` (patch 25), esperar 1 s; `C0 17` (patch 24), esperar 1 s; `0x29`: debe ser **igual a ORIG**.
   - Si no lo es, el slot 24 quedó cambiado. Para arreglarlo hace falta una escritura con Store (`0x28` ORIG + `0x32` slot 24, el procedimiento validado de Save), que se pide aparte en el chat.

### T4 — Perilla girada en el pedal (lectura; P4)

7. Con el patch 24 activo, el editor escucha 15 s. Renán gira una perilla de RackComp en el pedal y la deja como estaba.
8. Se anota lo que llegue (se espera `0x31 00 pp vL vM`).
9. Enviar ORIG con `0x28` (1 escritura) y esperar a que coincida, por si el valor no volvió exacto.

### Fin

10. `C0 <patch activo de T0>`.
11. Leer los 50 patches (solo lectura) y compararlos con el respaldo: tienen que ser iguales, salvo el slot seleccionado (bytes 125, 129 y 130) en el patch donde Renán haya navegado.

## Total que se pide aprobar

- T1: 1 × `0x28` C6.
- T2: 12 × `0x31`, los de la tabla.
- T3: 1 × `0x28` ORIG.
- T4: 1 × `0x28` ORIG.
- En caso de fallo: 1 × `0x28` ORIG extra.
- Store `0x32`: **ninguno**. Si T3 falla, se pide aparte.

## Cómo se ejecuta

`msmidi.py` (ms-tests) nunca envía `0x31`, y la página S3 del editor solo admite el firmware de fábrica. Por eso está la página de prueba **S4** del editor (`#/s4`, `src/ui/S4LiveTestPage.tsx` y `src/protocol/s4LiveTest.ts`; una prueba comprueba que sus bytes son los de este documento). La página:

- solo corre en el 3.10 y con el patch 24 igual a ORIG;
- muestra los bytes de cada paso antes de enviarlos;
- envía exactamente los mensajes de arriba con `withApprovedWrites` (un permiso por paso, en orden, una vez cada uno);
- antes de empezar respalda los 50 patches (solo lectura) y obliga a descargar el respaldo;
- si T2 tiene que parar, manda ORIG con una aprobación aparte (las ediciones que faltan no se envían);
- guarda un registro de todo en un JSON para descargar.

## Qué cambia en el editor según el resultado

- `0x31` funciona en los 6 slots → la escucha en vivo usa `0x31` para los parámetros de los 6 slots y `0x28` para lo demás.
- Solo en algunos slots (como el 60B, 1–3) → `0x31` en esos y `0x28` en los demás.
- No funciona → todo con `0x28`, con la espera hasta que el buffer coincida y fusionando cambios rápidos.
- T3 bien → se activan la restauración al salir, Revert, cerrar y el aviso de restauración pendiente, como en el 60B.
- T4 → la detección de cambios hechos en el pedal (conflictos), como en el 60B.

## Resultado (2026-12-12, página S4, log `os50g-s4-log-2026-12-12T16-29-15-733Z.json`)

El primer intento paró en T0: el byte 129 del patch 24 era `00` en el pedal y `40` en el respaldo, solo el bit del slot seleccionado. Se corrigió T0 para ignorar esos bits, como los demás pasos, y se repitió desde el principio.

| Prueba | Resultado |
|---|---|
| T0 | Patch 24 = ORIG (salvo el slot seleccionado). Patch activo: 24. |
| T1 | C6 cargado en 500 ms (primera lectura). |
| T2 (P1, P2) | `0x31` **funciona en los slots 1–3** (RackComp, Ba GEQ, Ba PEQ): cambia solo esa perilla y vuelve. **No hace nada en los slots 4–6** (M Comp, ZNR, Ba Boost): el buffer no cambia. El pedal no envió nada por su cuenta. |
| T3 (P3) | ORIG cargado en 500 ms. Al salir al 25 y volver, el patch 24 = ORIG. |
| T4 (P4) | Al girar la perilla 3 de RackComp (Level) en el pedal, este **envía `0x31 00 04 vL vM`** por cada paso (30 mensajes; terminó en 100, el valor original). |
| T4b | ORIG de vuelta en el buffer en 500 ms. |
| Fin | Los 50 patches iguales al respaldo (bits del slot seleccionado aparte). |

**Conclusión:** en el 3.10 la escucha en vivo funciona como en el 60B. Se puede usar la misma regla: `0x31` para los parámetros de los slots 1–3, y `0x28` para todo lo demás, que ahora incluye los slots 4–6. La restauración al salir con `0x28` del original funciona. Los cambios hechos en el pedal llegan como `0x31`, igual que en el 60B.

Diferencia con el 60B: un `0x28` tarda en cargarse (aquí 500 ms; hasta varios segundos en cadenas pesadas, ms-tests LOG 3.2). La escucha en vivo debe fusionar los `0x28` seguidos y no dar por cargado el buffer hasta leerlo con `0x29`.

