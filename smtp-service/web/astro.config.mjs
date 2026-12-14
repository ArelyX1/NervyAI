// @ts-check
import { defineConfig } from 'astro/config';

// Web estática: el navegador llama directamente a la API configurada.
// La configuración real se inyecta en runtime (ver docker-entrypoint.d) y
// también puede fijarse en build con variables PUBLIC_*.
export default defineConfig({
  output: 'static',
  server: { host: true, port: 4321 },
});
