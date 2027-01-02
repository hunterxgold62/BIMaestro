import {defineConfig} from 'vitest/config';
export default defineConfig({
  // GeoTIFF's web-worker dependency expects a Node main thread.
  test:{environment:'node',include:['scripts/site-250/*.test.mjs'],testTimeout:110000,pool:'forks',maxWorkers:1},
});
