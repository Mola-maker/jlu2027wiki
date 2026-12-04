/** Which layer the page runs: L0 is the text and stills only, L1 adds the 3D storyboard. */
export type Layer = "l0" | "l1";
/** Initial rendering quality preset chosen from device hints. */
export type QualityProfile = "full" | "lite";

export interface Capabilities {
  reducedMotion: boolean;
  webgl2: boolean;
  coarsePointer: boolean;
  narrow: boolean;
  saveData: boolean;
  lowMemory: boolean;
  /** The `3d` URL parameter: "off" forces L0, "on" asks for L1 on any device that has WebGL 2. */
  override: string | null;
}

/** Viewport width breakpoint (CSS px) between the side-by-side desktop layout and the vertical-split mobile/narrow layout. */
export const MIN_WIDTH = 960;

export function chooseLayer(c: Capabilities): Layer {
  if (!c.webgl2 || c.override === "off") return "l0";
  return "l1";
}

export function chooseProfile(c: Capabilities): QualityProfile {
  return c.coarsePointer || c.saveData || c.lowMemory ? "lite" : "full";
}

/** The bench can run whenever WebGL 2 does; on L0 the reader starts it with a button. */
export function canRunBench(c: Capabilities): boolean {
  return c.webgl2 && c.override !== "off";
}

let webgl2: boolean | null = null;

/** Probed once: every probe costs a GL context, and the answer does not change while the page is open. */
function hasWebgl2(): boolean {
  if (webgl2 !== null) return webgl2;
  webgl2 = probeWebgl2();
  return webgl2;
}

function probeWebgl2(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

export function readCapabilities(win: Window = window): Capabilities {
  const nav = win.navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return {
    reducedMotion: win.matchMedia("(prefers-reduced-motion: reduce)").matches,
    webgl2: hasWebgl2(),
    coarsePointer: win.matchMedia("(pointer: coarse)").matches && !win.matchMedia("(pointer: fine)").matches,
    narrow: win.innerWidth < MIN_WIDTH,
    saveData: Boolean(nav.connection?.saveData),
    lowMemory: typeof nav.deviceMemory === "number" && nav.deviceMemory <= 4,
    override: new URLSearchParams(win.location.search).get("3d"),
  };
}
