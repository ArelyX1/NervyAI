# Stack visual de la web

Catálogo de herramientas para hacer la página lo más visual posible, verificadas contra el
registro de npm el **2026-12-15**. No hay que instalar todo: al final está la combinación
recomendada y las reglas para no matar el rendimiento.

## Ya instalado (núcleo)

| Paquete | Versión | Para qué |
| --- | --- | --- |
| `astro` | 7.5.1 | Framework base |
| `@astrojs/react` | 7.1.10 | Islas de React dentro de Astro |
| `react` / `react-dom` | 19.3.1 | UI |
| `three` | 0.187.0 | Motor 3D/WebGL |
| `@types/three` | 0.187.0 | Tipos |
| `@react-three/fiber` | 9.8.2 | Three.js declarativo en React |
| `@react-three/drei` | 10.7.9 | Helpers: controles, textos, entornos, scroll 3D, HTML en escena |
| `@react-three/postprocessing` | 3.2.2 | Efectos de postprocesado en R3F |
| `postprocessing` | 6.39.6 | Bloom, DOF, glitch, aberración cromática, etc. |
| `motion` | 15.0.3 | Animación de UI (sucesor de Framer Motion) |

## 1. Núcleo 3D y utilidades de escena

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `three` | 0.187.0 | Motor WebGL | Siempre que haya 3D real |
| `@react-three/fiber` | 9.8.2 | Renderer declarativo | Base de toda escena 3D en React |
| `@react-three/drei` | 10.7.9 | Cientos de helpers | Siempre con R3F |
| `three-stdlib` | 2.36.1 | Utilidades y loaders extra | Cuando drei no cubra algo |
| `maath` | 0.10.8 | Matemáticas, aleatoriedad, suavizado | Movimiento orgánico de objetos |
| `camera-controls` | 3.1.2 | Control de cámara avanzado | Navegación tipo órbita/pan con inercia |
| `troika-three-text` | 0.54.0 | Texto 3D nítido (SDF) | Títulos 3D con tipografía propia |
| `three-mesh-bvh` | 0.10.1 | Raycasting/aceleración de mallas | Escenas complejas con interacción precisa |

## 2. Shaders y efectos

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `three-custom-shader-material` | 6.4.0 | GLSL encima de materiales estándar | Conservar luces/sombras y añadir shader propio |
| `glsl-noise` | 0.0.0 | Ruido simplex/Perlin en GLSL | Fondos, distorsiones, terreno |
| `@react-three/postprocessing` | 3.2.2 | Efectos listos para R3F | Bloom, viñeta, glitch, grano |
| `postprocessing` | 6.39.6 | Efectos a bajo nivel | Efectos fuera de R3F o personalizados |
| `shader-doodle` | 0.0.5 | Web component para shaders rápidos | Prototipos de fragment shaders sin montar 3D |

## 3. Alternativas 2D / WebGL / Canvas

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `pixi.js` | 8.23.0 | Renderer 2D WebGL muy rápido | Miles de sprites/partículas 2D |
| `@pixi/react` | 9.0.0 | Pixi en React | Lo anterior con componentes |
| `ogl` | 1.0.11 | Mini librería WebGL | Shaders ligeros sin Three |
| `regl` | 2.1.1 | WebGL funcional minimalista | Control total de shaders |
| `twgl` | 7.0.3 | Helpers WebGL crudos | WebGL sin Three, con menos boilerplate |
| `curtainsjs` | 8.1.6 | Efectos WebGL sobre imágenes/video | Imágenes con distorsión al hacer scroll |
| `p5` | 2.4.0 | Creative coding | Bocetos generativos rápidos |
| `@p5-wrapper/react` | 5.0.5 | p5 en React | Bocetos p5 como componente |
| `two.js` | 0.8.26 | Dibujo 2D vectorial | Geometría animada plana |
| `paper` | 0.17.0 | Vectorial con lógica de escena | Ilustraciones interactivas |
| `roughjs` | 4.6.6 | Estilo dibujado a mano | Detalles orgánicos/garabato |
| `canvas-sketch` | 0.7.8 | Arte generativo y export | Exploración visual offline |

## 4. Fondos y partículas

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `tsparticles` | 4.6.0 | Motor de partículas | Lluvia, constelaciones, confeti |
| `@tsparticles/react` | 4.6.0 | Wrapper React | Uso con componentes |
| `vanta` | 0.5.24 | Fondos animados listos | Fondo WebGL en minutos sin diseño propio |

## 5. Animación, scroll y gestos

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `motion` | 15.0.3 | Animaciones de UI, layout, gestures | Animación principal de la interfaz |
| `gsap` | 3.15.1 | Timelines y animación de alta precisión | Secuencias complejas, scroll-trigger |
| `@gsap/react` | 2.1.2 | Integración con el ciclo de React | Usar GSAP dentro de componentes |
| `animejs` | 5.0.1 | Animación ligera con easing | Alternativa simple a GSAP |
| `lenis` | 1.3.30 | Scroll suave | Scroll cinematográfico |
| `@use-gesture/react` | 10.3.1 | Drag, pinch, hover, rueda | Interacción física con la UI |
| `@react-spring/three` | 10.1.2 | Física de resortes en 3D | Transiciones suaves de escena |

## 6. Audio reactivo

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `butterchurn` | 2.6.7 | Milkdrop 2 en WebGL | Visualizador tipo Winamp |
| `butterchurn-presets` | 2.4.7 | Presets de Milkdrop | Arrancar con arte ya hecho |
| `wavesurfer.js` | 8.1.2 | Formas de onda de audio | Mostrar/reproducir audio |
| `tone` | 15.1.22 | Síntesis y scheduling | Generar sonido reactivo |

## 7. Interacción, física, XR y accesibilidad

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `@react-three/rapier` | 2.2.0 | Física 3D (Rapier) | Objetos que caen/chocan |
| `@react-three/xr` | 6.6.32 | VR/AR | Experiencias inmersivas |
| `@react-three/a11y` | 3.0.0 | Accesibilidad en escenas 3D | Contenido 3D navegable |

## 8. UI, estilos e iconografía

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `tailwindcss` | 4.3.5 | Utilidades CSS | Base de estilos |
| `@tailwindcss/vite` | 4.3.5 | Tailwind 4 en Astro/Vite | Integración recomendada |
| `lucide-react` | 1.92.0 | Iconos | Iconografía consistente |
| `clsx` | 2.1.1 | Clases condicionales | Composición simple |
| `tailwind-merge` | 3.7.3 | Resolver conflictos de clases | Junto a `clsx` |
| `leva` | 0.10.1 | Panel de parámetros | Solo desarrollo/prototipado |

## 9. Assets, diagnóstico y rendimiento

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `gltfjsx` | 6.5.3 | Convierte GLTF en componentes R3F | Importar modelos |
| `@gltf-transform/cli` | 4.5.1 | Comprimir/optimizar GLTF | Producción |
| `@monogrid/gainmap-js` | 3.7.5 | HDR/LDR correcto | Entornos con imagen HDR |
| `detect-gpu` | 5.0.70 | Detecta GPU/calidad | Decidir nivel gráfico |
| `r3f-perf` | 7.2.3 | Monitor de FPS/memoria | Desarrollo |
| `stats.js` | 0.17.0 | Panel FPS clásico | Desarrollo |

## 10. Visualización de datos

| Paquete | Versión | Qué aporta | Cuándo usarlo |
| --- | --- | --- | --- |
| `d3` | 7.9.2 | Escalas, datos, geometría | Datos y layouts generativos |

## Combinación recomendada

**Página principal (+ visual del hero):**

```bash
npm install three @react-three/fiber @react-three/drei @react-three/postprocessing postprocessing
npm install motion lenis
npm install tailwindcss @tailwindcss/vite lucide-react clsx tailwind-merge
```

**Añadir después, según el efecto que se quiera:**

- Partículas sin 3D: `tsparticles` + `@tsparticles/react`.
- Imágenes con distorsión al scroll: `curtainsjs` o shader propio en R3F.
- Shaders personalizados: `three-custom-shader-material` + `glsl-noise`.
- Audio reactivo (guiño a Webamp): `butterchurn` + `butterchurn-presets` + `wavesurfer.js`.
- Física: `@react-three/rapier`.
- Un segundo estilo 2D muy rápido: `pixi.js` + `@pixi/react`.

## Experiencia neuronal (implementación actual)

La página es una secuencia de ~20 s:

1. **Cerebro ASCII.** El glTF de `public/twia_brain/` se centra y la cámara se le
   acerca. Un pase de postprocesado propio (`AsciiEffect`) convierte la escena en
   glifos de arte pop (atlas de letras generado en canvas), tinta verde oscura
   sobre papel claro. El material del cerebro usa sombreado por normales para que
   los pliegues tengan profundidad real al pasar por ASCII.
2. **Entrada al tejido.** El ASCII se disuelve mientras la cámara atraviesa el
   cerebro y aparecen capas de neuronas con dendritas, sinapsis y pulsos.
3. **Cluster detallado.** Seis neuronas procedurales (soma deformado, árbol
   dendrítico, axón con mielina, terminales sinápticos) se conectan entre sí con
   sinapsis curvas y pulsos viajeros. Cada una flota, respira y gira lentamente.
   Las anotaciones matemáticas están integradas en la neurona central: texto con
   halo (sin tarjeta), flotación animada y un punto de señal que recorre la línea
   hacia la parte anotada.
4. **Overlay de detección.** Cuadros estilo visión por computadora que se mueven
   sobre la escena con `mix-blend-mode: difference`: el interior de cada cuadro
   invierte los colores de lo que queda debajo.

Generación determinista en `src/components/neuralField.ts` con muestreo
Poisson-disk (separación garantizada, espacio para imágenes), sinapsis por
vecino más cercano con curvas suaves y pulsos viajeros.

Parámetros de depuración: `?t=12` salta a un segundo de la secuencia y
`?noascii=1` desactiva el pase ASCII.

Referencias investigadas con una idea similar (nodos + sinapsis + pulsos):
`DEVELOPER-MANISH007/Personal-Portfolio`, `Yashwant-Rangrej/Portfolio`,
`Sebatron777/portfolio-3d` y `ShaluPandey-12/shalupandey-12.github.io`. Se tomó
la idea general, no su código.

## Reglas para que se vea bien y no vaya lento

1. **Un solo renderer principal.** Three/R3F para 3D. Pixi solo si de verdad hace falta 2D masivo.
2. **Islas de cliente.** Los componentes WebGL no se renderizan en servidor: usar
   `client:only="react"` en Astro (o `client:load` si son seguros en SSR).
3. **Límite de DPR.** En R3F: `<Canvas dpr={[1, 1.75]}>`. Nunca dejar `devicePixelRatio` sin tope.
4. **`frameloop="demand"`** cuando no haya animación continua; `invalidate()` al cambiar.
5. **Lazy + Suspense.** Cargar la escena 3D aparte para no bloquear el primer render.
6. **`prefers-reduced-motion`.** Apagar animaciones para quien lo pida; también es accesibilidad.
7. **Pausar fuera de viewport.** IntersectionObserver para detener el loop cuando la escena no se ve.
8. **Elegir una sola librería de animación dominante.** `motion` para UI; `gsap` solo para timelines.
9. **Texturas y modelos optimizados.** GLTF comprimido, texturas en KTX2/WebP, `gltf-transform`.
10. **Presupuesto de efectos.** Bloom + DOF + glitch + grano a la vez suele costar caro; activar por calidad detectada (`detect-gpu`).
