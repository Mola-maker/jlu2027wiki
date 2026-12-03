import type { MeshStandardMaterial } from "three";

export interface ReliefOptions {
  /** Ridges per millimetre of the fine skin texture. */
  frequency: number;
  /** Bump height in millimetres away from the plaque. */
  amplitude: number;
  /** Bump height on the plaque, where scale makes the surface rougher. */
  plaqueAmplitude: number;
  /** Plaque radius in millimetres; the plaque is centred on the object's origin. 0 means no plaque. */
  plaqueRadius: number;
}

/** The skin texture both views use: furrows about 0.2 mm apart, a few micrometres deep. */
export const SKIN_RELIEF = { frequency: 5, amplitude: 0.006, plaqueAmplitude: 0.012 } as const;

/**
 * Adds a procedural micro-relief to a skin material in place of a sculpted normal map: value noise
 * in object space, turned into a bump with screen-space derivatives. Only faces that point up get
 * it, so the cut faces of the cross-section stay smooth.
 */
export function addSkinRelief(material: MeshStandardMaterial, options: ReliefOptions): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.reliefFrequency = { value: options.frequency };
    shader.uniforms.reliefAmplitude = { value: options.amplitude };
    shader.uniforms.reliefPlaqueAmplitude = { value: options.plaqueAmplitude };
    shader.uniforms.reliefPlaqueRadius = { value: options.plaqueRadius };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vReliefPosition;\nvarying vec3 vReliefNormal;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvReliefPosition = transformed;\nvReliefNormal = normalize(objectNormal);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vReliefPosition;
varying vec3 vReliefNormal;
uniform float reliefFrequency;
uniform float reliefAmplitude;
uniform float reliefPlaqueAmplitude;
uniform float reliefPlaqueRadius;

float reliefHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float reliefNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(reliefHash(i), reliefHash(i + vec3(1, 0, 0)), f.x), mix(reliefHash(i + vec3(0, 1, 0)), reliefHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(reliefHash(i + vec3(0, 0, 1)), reliefHash(i + vec3(1, 0, 1)), f.x), mix(reliefHash(i + vec3(0, 1, 1)), reliefHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

// Two octaves of fine texture plus, on the plaque, flakes: a coarser noise pushed through a step.
float reliefHeight(vec3 p) {
  float fine = reliefNoise(p * reliefFrequency) * 0.65 + reliefNoise(p * reliefFrequency * 2.7) * 0.35;
  float rho = length(p.xz);
  float onPlaque = reliefPlaqueRadius > 0.0 ? 1.0 - smoothstep(0.75 * reliefPlaqueRadius, reliefPlaqueRadius, rho) : 0.0;
  float flakes = smoothstep(0.45, 0.6, reliefNoise(p * reliefFrequency * 0.35));
  return fine * mix(reliefAmplitude, reliefPlaqueAmplitude, onPlaque) + flakes * onPlaque * reliefPlaqueAmplitude;
}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{
  float up = smoothstep(0.55, 0.85, vReliefNormal.y);
  if (up > 0.0) {
    float h = reliefHeight(vReliefPosition) * up;
    vec3 dpdx = dFdx(-vViewPosition);
    vec3 dpdy = dFdy(-vViewPosition);
    vec3 r1 = cross(dpdy, normal);
    vec3 r2 = cross(normal, dpdx);
    float det = dot(dpdx, r1);
    vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    normal = normalize(abs(det) * normal - grad);
  }
}`,
      );
  };
  material.customProgramCacheKey = () => "skin-relief";
}
