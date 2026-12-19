// A gradient sky dome with a soft sun glow by day, and a star field by night.
// Fog matches the horizon so the ground fades into the sky.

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
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    float h = max(dir.y, 0.0);
    vec3 color = mix(horizon, zenith, pow(h, 0.6));
    float sun = max(dot(dir, sunDir), 0.0);
    color += glow * (pow(sun, 48.0) * 0.55 + pow(sun, 6.0) * 0.12);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

export const skyLayer: LayerFactory = ({ scene, plan, palette, disposer }) => {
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
      },
    }),
  );
  const dome = new Mesh(disposer.track(new SphereGeometry(1, 32, 16)), material);
  dome.scale.setScalar(2500);
  dome.position.copy(centre);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  scene.add(dome);

  scene.fog = new Fog(palette.fog.color, palette.fog.near, palette.fog.far);
  scene.background = new Color(palette.fog.color);

  if (palette.night) {
    const random = (() => {
      let s = 7;
      return () => (s = (s * 16807) % 2147483647) / 2147483647;
    })();
    const positions: number[] = [];
    for (let i = 0; i < 700; i++) {
      const theta = random() * Math.PI * 2;
      const y = 0.08 + random() * 0.92;
      const r = Math.sqrt(1 - y * y);
      positions.push(Math.cos(theta) * r * 2000, y * 2000, Math.sin(theta) * r * 2000);
    }
    const geometry = disposer.track(new BufferGeometry());
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const stars = new Points(
      geometry,
      disposer.track(
        new PointsMaterial({
          color: '#dfe6ff',
          size: 1.6,
          sizeAttenuation: false,
          transparent: true,
          opacity: 0.8,
          fog: false,
          depthWrite: false,
        }),
      ),
    );
    stars.position.copy(centre);
    stars.frustumCulled = false;
    scene.add(stars);
  }
  return {};
};
