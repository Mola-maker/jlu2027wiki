/**
 * GLSL for tangent-space normal maps on projected coordinates: three's derivative-based tangent
 * frame (perturbNormal2Arb), with the texture coordinate's screen derivatives given, so a caller
 * that hides a seam from the derivatives can pass the seamless ones.
 */
export const PERTURB_GLSL = /* glsl */ `
vec3 perturbProjected(vec3 surfaceNormal, vec3 mapN, vec2 st0, vec2 st1, float faceDirection) {
  vec3 q0 = dFdx(-vViewPosition);
  vec3 q1 = dFdy(-vViewPosition);
  vec3 q1perp = cross(q1, surfaceNormal);
  vec3 q0perp = cross(surfaceNormal, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float scale = det == 0.0 ? 0.0 : faceDirection * inversesqrt(det);
  return normalize(T * (mapN.x * scale) + B * (mapN.y * scale) + surfaceNormal * mapN.z);
}
`;
