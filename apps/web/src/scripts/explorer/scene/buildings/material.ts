// The one material every building body shares, per theme. It is a
// MeshStandardMaterial whose albedo, roughness, metalness and emission all
// come from vertex attributes, so walls, glass, lamps and status LEDs of a
// whole building merge into a single mesh and a single draw call:
//
//   color    vec3  albedo (three's vertexColors)
//   emission vec3  self-lit colour added to the outgoing light (lit windows, bulbs)
//   surface  vec4  x roughness, y metalness, z blink rate (Hz, 0 = steady), w blink phase
//   colorAlt, emissionAlt  vec3  the same in the other theme (added when the
//            site's theme changes; see BuiltBuilding.prepareTheme)
//
// `uAlt` blends from the built theme (0) to the other one (1), so a theme
// change crossfades every building in the shader without rebuilding it.
//
// Blinking runs in the vertex shader from the shared `uTime` uniform, which
// any building's tick(t) advances; there is no per-light object or per-frame
// allocation.

import {
  DoubleSide,
  FrontSide,
  MeshStandardMaterial,
  type WebGLProgramParametersWithUniforms,
} from 'three';

export interface BodyMaterial {
  material: MeshStandardMaterial;
  time: { value: number };
  /** 0 the theme the buildings were built in, 1 the other one. */
  alt: { value: number };
}

export function createBodyMaterial(dusk: boolean, doubleSided = false): BodyMaterial {
  const time = { value: 0 };
  const alt = { value: 0 };
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0,
    side: doubleSided ? DoubleSide : FrontSide,
  });
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uTime = time;
    shader.uniforms.uAlt = alt;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 emission;
        attribute vec4 surface;
        attribute vec3 colorAlt;
        attribute vec3 emissionAlt;
        uniform float uTime;
        uniform float uAlt;
        varying vec3 vEmission;
        varying vec2 vSurface;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        if (uAlt > 0.0) vColor.rgb = mix(color.rgb, colorAlt, uAlt);`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float blink = 1.0;
        if (surface.z > 0.0) {
          float phase = fract(uTime * surface.z + surface.w);
          blink = 0.12 + 0.88 * smoothstep(0.0, 0.08, phase) * (1.0 - smoothstep(0.5, 0.6, phase));
        }
        // A buffer not yet given its other theme reads as zero: never blended with uAlt at 0.
        vEmission = (uAlt > 0.0 ? mix(emission, emissionAlt, uAlt) : emission) * blink;
        vSurface = surface.xy;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEmission;
        varying vec2 vSurface;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vEmission;`,
      );
  };
  material.customProgramCacheKey = () => `town-body-${dusk ? 'dusk' : 'day'}-${doubleSided}`;
  return { material, time, alt };
}
