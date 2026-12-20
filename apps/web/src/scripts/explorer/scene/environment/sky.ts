// A gradient sky dome with a soft sun glow and a few fair-weather clouds by
// day, and a star field by night. Fog matches the horizon so the ground fades
// into the sky. Everything is one shader on one dome, so clouds cost nothing
// per frame beyond the fragments they cover. A theme change blends the
// colours and fog, thins the clouds and fades the stars in (or out).

import {
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Fog,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import type { LayerFactory } from './index';
import { seededRandom } from '../../../../lib/explorer/math';
import { mixColor, mixNumber } from '../theme';

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 glow;
  uniform vec3 sunDir;
  uniform float clouds;
  varying vec3 vDir;
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }
  void main() {
    vec3 dir = normalize(vDir);
    float h = max(dir.y, 0.0);
    vec3 color = mix(horizon, zenith, pow(h, 0.6));
    if (clouds > 0.0 && dir.y > 0.0) {
      // Clouds on a flat layer overhead, thinning towards the horizon.
      vec2 uv = dir.xz / (dir.y + 0.25) * 2.2;
      uv += 0.6 * vec2(fbm(uv * 0.7 + 3.1), fbm(uv * 0.7 + 7.9));
      float n = fbm(uv + vec2(4.1, 1.7));
      float cover = smoothstep(0.48, 0.8, n) * smoothstep(0.03, 0.3, dir.y);
      vec3 cloud = mix(horizon, vec3(1.0), 0.75) * (0.88 + 0.12 * smoothstep(0.55, 0.85, n));
      color = mix(color, cloud, cover * clouds);
    }
    float sun = max(dot(dir, sunDir), 0.0);
    color += glow * (pow(sun, 48.0) * 0.55 + pow(sun, 6.0) * 0.12);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const CLOUDS = 0.85;
const STAR_OPACITY = 0.8;

export const skyLayer: LayerFactory = ({ scene, plan, palette, themes, disposer }) => {
  const { bounds } = plan;
  const centre = new Vector3((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
  const material = disposer.track(
    new ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zenith: { value: new Color(palette.sky.zenith) },
        horizon: { value: new Color(palette.sky.horizon) },
        glow: { value: new Color(palette.sky.glow) },
        sunDir: { value: new Vector3(...palette.sun.direction).normalize() },
        clouds: { value: palette.dusk ? 0 : CLOUDS },
      },
    }),
  );
  const dome = new Mesh(disposer.track(new SphereGeometry(1, 32, 16)), material);
  dome.scale.setScalar(2500);
  dome.position.copy(centre);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  scene.add(dome);

  const fog = new Fog(palette.fog.color, palette.fog.near, palette.fog.far);
  const background = new Color(palette.fog.color);
  scene.fog = fog;
  scene.background = background;

  // Stars, built either way so a switch to dusk can fade them in; hidden by day.
  let starMaterial: PointsMaterial | null = null;
  let stars: Points | null = null;
  {
    const random = seededRandom(7);
    const positions: number[] = [];
    for (let i = 0; i < 700; i++) {
      const theta = random() * Math.PI * 2;
      const y = 0.08 + random() * 0.92;
      const r = Math.sqrt(1 - y * y);
      positions.push(Math.cos(theta) * r * 2000, y * 2000, Math.sin(theta) * r * 2000);
    }
    const geometry = disposer.track(new BufferGeometry());
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    starMaterial = disposer.track(
      new PointsMaterial({
        color: '#dfe6ff',
        size: 1.6,
        sizeAttenuation: false,
        transparent: true,
        opacity: STAR_OPACITY,
        fog: false,
        depthWrite: false,
      }),
    );
    stars = new Points(geometry, starMaterial);
    stars.position.copy(centre);
    stars.frustumCulled = false;
    stars.visible = palette.dusk;
    scene.add(stars);
  }
  const { day, dusk } = themes;
  const u = material.uniforms;
  const dayDir = new Vector3(...day.sun.direction).normalize();
  const duskDir = new Vector3(...dusk.sun.direction).normalize();
  return {
    theme(t) {
      mixColor(u.zenith.value, day.sky.zenith, dusk.sky.zenith, t);
      mixColor(u.horizon.value, day.sky.horizon, dusk.sky.horizon, t);
      mixColor(u.glow.value, day.sky.glow, dusk.sky.glow, t);
      u.sunDir.value.copy(dayDir).lerp(duskDir, t).normalize();
      u.clouds.value = CLOUDS * (1 - t);
      mixColor(fog.color, day.fog.color, dusk.fog.color, t);
      fog.near = mixNumber(day.fog.near, dusk.fog.near, t);
      fog.far = mixNumber(day.fog.far, dusk.fog.far, t);
      background.copy(fog.color);
      if (stars && starMaterial) {
        stars.visible = t > 0.001;
        starMaterial.opacity = STAR_OPACITY * t;
      }
    },
  };
};
