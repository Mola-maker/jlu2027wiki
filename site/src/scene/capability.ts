/** Which layer the page runs: L0 is the text and stills only, L1 adds the 3D storyboard. */
export type Layer = "l0" | "l1";

export interface Capabilities {
  reducedMotion: boolean;
  webgl2: boolean;
  coarsePointer: boolean;
  narrow: boolean;
  saveData: boolean;
  /** The `3d` URL parameter: "off" forces L0, "on" asks for L1 on any device that has WebGL 2. */
  override: string | null;
}

/** The narrowest viewport, in CSS pixels, that gets the storyboard: below it the text column fills the screen. */
export const MIN_WIDTH = 960;

export function chooseLayer(c: Capabilities): Layer {
  if (!c.webgl2 || c.override === "off") return "l0";
  if (c.override === "on") return "l1";
  if (c.reducedMotion || c.coarsePointer || c.narrow || c.saveData) return "l0";
  return "l1";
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
  const connection = (win.navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return {
    reducedMotion: win.matchMedia("(prefers-reduced-motion: reduce)").matches,
    webgl2: hasWebgl2(),
    coarsePointer: win.matchMedia("(pointer: coarse)").matches && !win.matchMedia("(pointer: fine)").matches,
    narrow: win.innerWidth < MIN_WIDTH,
    saveData: Boolean(connection?.saveData),
    override: new URLSearchParams(win.location.search).get("3d"),
  };
}
