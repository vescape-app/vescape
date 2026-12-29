import type { MetroInspector } from './metroInspector.ts'
import { assert } from './smokeCore.ts'

export interface LngLat {
  longitude: number
  latitude: number
}

const FIND_EXPORT = `
  const findExport = (name) => {
    for (const [, module] of globalThis.__r.getModules()) {
      if (!module.isInitialized) continue;
      const exported = module.publicModule.exports;
      if (exported && typeof exported === "object" && Object.keys(exported).includes(name) && exported[name]) {
        return exported[name];
      }
    }
    throw new Error("The app has no loaded export " + name);
  };
`

export function hasOpeningPosition(inspector: MetroInspector): Promise<boolean> {
  return inspector.eval<boolean>(`
    ${FIND_EXPORT}
    return Boolean(findExport("useSettingsStore").getState().lastGpsLocation);
  `)
}

export function openingPosition(inspector: MetroInspector): Promise<LngLat> {
  return inspector.eval<LngLat>(`
    ${FIND_EXPORT}
    const { lastGpsLocation } = findExport("useSettingsStore").getState();
    if (!lastGpsLocation) throw new Error("No saved GPS position");
    return { longitude: lastGpsLocation.longitude, latitude: lastGpsLocation.latitude };
  `)
}

export async function recordCamera(inspector: MetroInspector): Promise<void> {
  await inspector.eval(`
    const module = [...globalThis.__r.getModules().values()].find(
      (item) => item.isInitialized && item.verboseName?.includes("NativeRNMBXCameraModule"),
    );
    if (!module) throw new Error("The map camera module is not loaded");
    const camera = module.publicModule.exports.default;
    const write = camera.setCameraDirect.bind(camera);
    const centers = [];
    globalThis.__connectCameraCenters = centers;
    camera.setCameraDirect = (handle, longitude, latitude, ...rest) => {
      if (Number.isFinite(longitude)) centers.push({ longitude, latitude });
      return write(handle, longitude, latitude, ...rest);
    };
    return true;
  `)
}

export async function waitForCameraMove(
  inspector: MetroInspector,
  timeoutMs: number,
): Promise<LngLat[]> {
  const deadline = Date.now() + timeoutMs
  let settledCount = 0
  while (Date.now() < deadline) {
    const count = await inspector.eval<number>(`return globalThis.__connectCameraCenters.length`)
    if (count > 0 && count === settledCount) break
    settledCount = count
    await Bun.sleep(1_000)
  }
  const centers = await inspector.eval<LngLat[]>(`return globalThis.__connectCameraCenters`)
  assert(centers.length > 0, `The map camera never moved within ${timeoutMs} ms`)
  return centers
}
