// Moteur MEP (.NET WebAssembly) hors du fil de la page : un calcul de plusieurs
// secondes ne fige plus la maquette. Mêmes sources C# que l'iframe de secours.
type EngineExports = { CalculateInWorker(json: string): string };
type Runtime = { getAssemblyExports(assembly: string): Promise<{ MepBrowserEngine: EngineExports }> };
type DotnetModule = { dotnet: { withConfigSrc(src: string): { create(): Promise<Runtime> } } };

// dotnet.js prend tout Worker pour un fil secondaire de son propre runtime et
// attend alors indéfiniment son fil principal. Ce drapeau le déclare autonome.
(self as unknown as { dotnetSidecar: boolean }).dotnetSidecar = true;

let engine: Promise<EngineExports> | null = null;
function start(version: string): Promise<EngineExports> {
  engine ??= (async () => {
    const base = `${self.location.origin}/mep-engine/_framework/`;
    const { dotnet } = await import(/* @vite-ignore */ `${base}dotnet.js?v=${encodeURIComponent(version)}`) as DotnetModule;
    const runtime = await dotnet.withConfigSrc(`${base}blazor.boot.json`).create();
    return (await runtime.getAssemblyExports('BIMaestro.MepEngine.Browser')).MepBrowserEngine;
  })();
  return engine;
}

self.onmessage = async ({ data }: MessageEvent<{ type: 'start'; version: string } | { type: 'calculate'; id: number; json: string; version: string }>) => {
  if (data.type === 'start') {
    try { await start(data.version); self.postMessage({ type: 'ready' }); }
    catch (error) { self.postMessage({ type: 'failed', error: String(error) }); }
    return;
  }
  try {
    const exports = await start(data.version);
    self.postMessage({ type: 'result', id: data.id, result: exports.CalculateInWorker(data.json) });
  } catch (error) {
    self.postMessage({ type: 'result', id: data.id, error: String(error) });
  }
};
