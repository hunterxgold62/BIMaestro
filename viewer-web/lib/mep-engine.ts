import type { MepGraph, MepSourceOverride, MepAnalysisSettings, MepAnalysisReference } from './mep-contract';

export const MEP_ENGINE_VERSION = 'mep-topology-2.0.4';
export type CalculationResult = { graph: MepGraph; reportText: string };
export type CalculationRequest = { graph: MepGraph; valves?: Record<string, boolean>; sources?: Record<string, MepSourceOverride>; reference?: MepAnalysisReference; setReference?: boolean } & MepAnalysisSettings;
type Transport = (id: number, json: string) => void;
let send: Transport | null = null;
let startup: Promise<void> | null = null;
let sequence = 0;
const pending = new Map<number, { resolve: (value: CalculationResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function finish(id: number, result?: string, error?: string) {
  const item = pending.get(id); if (!item) return;
  clearTimeout(item.timer); pending.delete(id);
  if (error) { item.reject(new Error(`Calcul MEP impossible : ${error}`)); return; }
  try {
    const parsed = JSON.parse(result ?? '') as CalculationResult;
    if (parsed.graph.engineVersion !== MEP_ENGINE_VERSION) throw new Error('Version du moteur incompatible. Rechargez la page.');
    item.resolve(parsed);
  } catch (failure) { item.reject(failure instanceof Error ? failure : new Error('Résultat MEP invalide')); }
}
function failAll(error: Error) {
  for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear();
}

// Calcul dans un Worker : la page reste fluide pendant les quelques secondes du calcul.
function startWorker(): Promise<Transport> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = new Worker(new URL('./mep-engine.worker.ts', import.meta.url), { type: 'module' }); }
    catch (error) { reject(error instanceof Error ? error : new Error(String(error))); return; }
    let ready = false;
    const stop = (error: Error) => {
      clearTimeout(timeout); worker.terminate();
      if (!ready) { reject(error); return; }
      send = null; startup = null; failAll(error);
    };
    const timeout = setTimeout(() => stop(new Error('Le moteur MEP ne répond pas.')), 60000);
    worker.onmessage = ({ data }: MessageEvent<{ type: 'ready' } | { type: 'failed'; error: string } | { type: 'result'; id: number; result?: string; error?: string }>) => {
      if (data.type === 'ready') { ready = true; clearTimeout(timeout); resolve((id, json) => worker.postMessage({ type: 'calculate', id, json, version: MEP_ENGINE_VERSION })); }
      else if (data.type === 'failed') stop(new Error(data.error));
      else finish(data.id, data.result, data.error);
    };
    worker.onerror = event => { event.preventDefault(); stop(new Error('Le moteur MEP s’est arrêté. Rechargez pour réessayer.')); };
    worker.postMessage({ type: 'start', version: MEP_ENGINE_VERSION });
  });
}

// Secours : même moteur dans une iframe, qui calcule sur le fil de la page.
function startFrame(): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.hidden = true; iframe.title = 'Calcul local du réseau MEP'; iframe.src = `/mep-engine/index.html?v=${MEP_ENGINE_VERSION}`;
    let ready = false;
    const timeout = setTimeout(() => fail(new Error('Le moteur MEP ne répond pas. Rechargez pour réessayer.')), 90000);
    const fail = (error: Error) => {
      clearTimeout(timeout); window.removeEventListener('message', onMessage); iframe.remove(); send = null; startup = null;
      failAll(error); if (!ready) reject(error);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== iframe.contentWindow) return;
      if (event.data?.type === 'mep-ready') { ready = true; clearTimeout(timeout); resolve((id, json) => iframe.contentWindow?.postMessage({ type: 'mep-calculate', id, json }, location.origin)); }
      if (event.data?.type === 'mep-error') fail(new Error('Chargement du moteur MEP impossible. Rechargez pour réessayer.'));
      if (event.data?.type === 'mep-result') finish(event.data.id, event.data.result, event.data.error);
    };
    window.addEventListener('message', onMessage); document.body.appendChild(iframe);
  });
}

function start(): Promise<void> {
  startup ??= startWorker().catch(() => startFrame()).then(transport => { send = transport; });
  return startup;
}

// Both interfaces execute the same linked C# sources. Never fabricate a
// distance-based result when the runtime is unavailable.
export async function calculateMep(request: CalculationRequest): Promise<CalculationResult> {
  await start();
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Calcul trop long : résultat indisponible.')); }, 120000);
    pending.set(id, { resolve, reject, timer });
    send!(id, JSON.stringify(request));
  });
}
export function pendingGraph(graph: MepGraph): MepGraph {
  return { ...graph, impactReport: undefined, diagnostics: [], valves: graph.valves.map(valve => ({ ...valve, upstreamState: 0, downstreamState: 0 })), elements: graph.elements.map(element => ({ ...element, flowState: 0, connectedToInlet: false, connectedToReturn: false,
    paths: element.paths.map(path => ({ ...path, flowState: 0, hasCirculation: false, directionState: 0, directionReason: '', directionExplanation: undefined })) })) };
}
export function canAnimate(path: { flowState?: string | number; hasCirculation?: boolean; directionState?: string | number } | undefined): boolean {
  return !!path && (path.flowState === 2 || String(path.flowState).toLowerCase() === 'supplied') && path.hasCirculation === true &&
    (path.directionState === 1 || String(path.directionState).toLowerCase() === 'resolved');
}
export function connectionLabel(element: { connectedToInlet?: boolean; connectedToReturn?: boolean }): string {
  return element.connectedToInlet ? element.connectedToReturn ? 'Relié à une arrivée et à un retour' : 'Relié à une arrivée'
    : element.connectedToReturn ? 'Relié à un retour uniquement' : 'Aucune arrivée ni retour accessible';
}
