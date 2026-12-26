import * as THREE from 'three';
import { toon, ink, INK, RED, LIFT, DRAG, THRUST, WEIGHT } from './materials.js';
import { cyl, tube, merge } from './geom.js';
import { surf, surfNormal, station } from './plan.js';

const DEG = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FADE_TIME = 0.28;
const UP = new THREE.Vector3(0, 1, 0);
const RIBBON_SIDES = [-1, 1, 1, -1, 1, -1];

const ANGLE_VERT = `
uniform vec2 uResolution;
uniform float uOpacity;
uniform float uWidth;
attribute vec3 aOther;
attribute float aSide;
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec4 mvOther = modelViewMatrix * vec4(aOther, 1.0);
  vec4 clip = projectionMatrix * mv;
  vec4 clipOther = projectionMatrix * mvOther;
  float w = max(clip.w, 0.0001);
  float wo = max(clipOther.w, 0.0001);
  vec2 sp = clip.xy / w * uResolution;
  vec2 so = clipOther.xy / wo * uResolution;
  vec2 delta = so - sp;
  float dl = length(delta);
  vec2 dir = dl > 0.00001 ? delta / dl : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  clip.xy += perp * aSide * uWidth * 0.5 * 2.0 / uResolution * clip.w;
  gl_Position = clip;
  vColor = aColor;
  vAlpha = aAlpha;
}
`;

const ANGLE_FRAG = `
uniform float uOpacity;
varying vec3 vColor;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(vColor, vAlpha * uOpacity);
}
`;

function bodyToWorld(S, x, y, z, out) {
  const ct = Math.cos(S.theta);
  const st = Math.sin(S.theta);
  const cp = Math.cos(S.phi);
  const sp = Math.sin(S.phi);
  const yb = y * cp - z * sp;
  const zb = y * sp + z * cp;
  out.set(x * ct - yb * st, x * st + yb * ct, zb);
}

function forceMaterial(color) {
  const material = toon({ color });
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.uniforms.uFade = { value: 0 };
  material.fragmentShader = 'uniform float uFade;\n' + material.fragmentShader.replace(
    'gl_FragColor = vec4(col, 1.0);',
    'gl_FragColor = vec4(col, uFade);'
  );
  material.needsUpdate = true;
  return material;
}

export function buildForces() {
  const group = new THREE.Group();
  group.visible = false;
  let fade = 0;

  const resolution = new THREE.Vector2(1, 1);
  const shaftGeometry = new THREE.CylinderGeometry(0.34, 0.34, 1, 16, 1, false);
  shaftGeometry.translate(0, 0.5, 0);
  const headGeometry = new THREE.ConeGeometry(0.95, 2.2, 20, 1, false);
  headGeometry.translate(0, 1.1, 0);

  const arrows = [];
  const forceMaterials = [];

  function addArrow(color, scale) {
    const root = new THREE.Group();
    const shaft = ink(new THREE.Mesh(shaftGeometry, forceMaterial(color)));
    const head = ink(new THREE.Mesh(headGeometry, forceMaterial(color)));
    shaft.renderOrder = 7;
    head.renderOrder = 7;
    root.add(shaft, head);
    root.visible = false;
    group.add(root);
    forceMaterials.push(shaft.material, head.material);
    const arrow = {
      root,
      shaft,
      head,
      start: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      scale,
      force: 0,
      length: 0,
      small: 0,
      drawLength: 0
    };
    arrows.push(arrow);
  }

  addArrow(LIFT, 11.5 / 628000);
  addArrow(WEIGHT, 11.5 / 628000);
  addArrow(THRUST, 23.0 / 628000);
  addArrow(DRAG, 23.0 / 628000);

  const angleDefs = [];
  function addDef(kind, a, b) {
    angleDefs.push({ kind, a, b });
  }
  for (let d = 0; d < 27; d += 1.8) {
    addDef(0, d, Math.min(27, d + 1.05));
  }
  let d = 0;
  let long = true;
  while (d < 27 - 1e-6) {
    const len = long ? 2.0 : 0.65;
    const e = Math.min(27, d + len);
    addDef(1, d, e);
    d = e + 0.55;
    long = !long;
  }
  addDef(2, 0, 24);
  for (let i = 0; i < 32; i++) addDef(3, i / 32, (i + 1) / 32);
  for (let i = 0; i < 24; i++) addDef(4, i / 24, (i + 1) / 24);
  addDef(5, 0, 1);
  addDef(6, 0, 1);

  const grey = new THREE.Color('#8b8f94');
  const inkColor = new THREE.Color(INK);
  const kindColors = [grey, inkColor, inkColor, inkColor, inkColor, inkColor, inkColor];
  const kindAlpha = [0.45, 0.70, 0.85, 0.80, 0.75, 0.85, 0.85];
  const angleVertices = angleDefs.length * 6;
  const anglePos = new Float32Array(angleVertices * 3);
  const angleOther = new Float32Array(angleVertices * 3);
  const angleColor = new Float32Array(angleVertices * 3);
  const angleAlpha = new Float32Array(angleVertices);
  const angleSide = new Float32Array(angleVertices);

  let av = 0;
  for (let di = 0; di < angleDefs.length; di++) {
    const def = angleDefs[di];
    const col = kindColors[def.kind];
    for (let j = 0; j < 6; j++) {
      const k = av * 3;
      angleColor[k] = col.r;
      angleColor[k + 1] = col.g;
      angleColor[k + 2] = col.b;
      angleAlpha[av] = kindAlpha[def.kind];
      angleSide[av] = RIBBON_SIDES[j];
      av++;
    }
  }

  const anglePosAttr = new THREE.BufferAttribute(anglePos, 3);
  const angleOtherAttr = new THREE.BufferAttribute(angleOther, 3);
  anglePosAttr.setUsage(THREE.DynamicDrawUsage);
  angleOtherAttr.setUsage(THREE.DynamicDrawUsage);
  const angleGeometry = new THREE.BufferGeometry();
  angleGeometry.setAttribute('position', anglePosAttr);
  angleGeometry.setAttribute('aOther', angleOtherAttr);
  angleGeometry.setAttribute('aColor', new THREE.BufferAttribute(angleColor, 3));
  angleGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(angleAlpha, 1));
  angleGeometry.setAttribute('aSide', new THREE.BufferAttribute(angleSide, 1));

  const angleMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uResolution: { value: resolution },
      uOpacity: { value: 0 },
      uWidth: { value: 1.4 }
    },
    vertexShader: ANGLE_VERT,
    fragmentShader: ANGLE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide
  });

  const angleFillPos = new Float32Array(32 * 3 * 3);
  const angleFillPosAttr = new THREE.BufferAttribute(angleFillPos, 3);
  angleFillPosAttr.setUsage(THREE.DynamicDrawUsage);
  const angleFillGeometry = new THREE.BufferGeometry();
  angleFillGeometry.setAttribute('position', angleFillPosAttr);
  const angleFillMaterial = new THREE.MeshBasicMaterial({
    color: RED,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false
  });

  const angleMesh = new THREE.Mesh(angleGeometry, angleMaterial);
  angleMesh.frustumCulled = false;
  angleMesh.renderOrder = 6;
  angleMesh.visible = false;
  const angleFillMesh = new THREE.Mesh(angleFillGeometry, angleFillMaterial);
  angleFillMesh.frustumCulled = false;
  angleFillMesh.renderOrder = 5;
  angleFillMesh.visible = false;
  group.add(angleFillMesh, angleMesh);

  const angleO = new THREE.Vector3();

  function putAngle(i, px, py, pz, ox, oy, oz) {
    const k = i * 3;
    anglePos[k] = px;
    anglePos[k + 1] = py;
    anglePos[k + 2] = pz;
    angleOther[k] = ox;
    angleOther[k + 1] = oy;
    angleOther[k + 2] = oz;
  }

  function writeAngleRibbon(av0, ax, ay, az, bx, by, bz) {
    let i = av0;
    putAngle(i++, ax, ay, az, bx, by, bz);
    putAngle(i++, ax, ay, az, bx, by, bz);
    putAngle(i++, bx, by, bz, ax, ay, az);
    putAngle(i++, ax, ay, az, bx, by, bz);
    putAngle(i++, bx, by, bz, ax, ay, az);
    putAngle(i++, bx, by, bz, ax, ay, az);
    return i;
  }

  function putAngleFill(i, x, y, z) {
    const k = i * 3;
    angleFillPos[k] = x;
    angleFillPos[k + 1] = y;
    angleFillPos[k + 2] = z;
  }

  function writeAngles(S) {
    bodyToWorld(S, 6, 0, -2.6, angleO);
    const ox = angleO.x;
    const oy = angleO.y;
    const oz = angleO.z;
    const theta = S.theta;
    const gamma = S.gamma;
    const alpha = S.alpha;
    const bdx = Math.cos(theta);
    const bdy = Math.sin(theta);
    const fdx = Math.cos(gamma);
    const fdy = Math.sin(gamma);

    const tipX = ox + fdx * 24;
    const tipY = oy + fdy * 24;
    const baseX = ox + fdx * 23.1;
    const baseY = oy + fdy * 23.1;
    const px = -fdy;
    const py = fdx;
    const leftX = baseX + px * 0.42;
    const leftY = baseY + py * 0.42;
    const rightX = baseX - px * 0.42;
    const rightY = baseY - py * 0.42;

    let av0 = 0;
    for (let di = 0; di < angleDefs.length; di++) {
      const def = angleDefs[di];
      if (def.kind === 0) {
        av0 = writeAngleRibbon(
          av0,
          ox + def.a, oy, oz,
          ox + def.b, oy, oz
        );
      } else if (def.kind === 1) {
        av0 = writeAngleRibbon(
          av0,
          ox + bdx * def.a, oy + bdy * def.a, oz,
          ox + bdx * def.b, oy + bdy * def.b, oz
        );
      } else if (def.kind === 2) {
        av0 = writeAngleRibbon(
          av0,
          ox + fdx * def.a, oy + fdy * def.a, oz,
          ox + fdx * def.b, oy + fdy * def.b, oz
        );
      } else if (def.kind === 3 || def.kind === 4) {
        const radius = def.kind === 3 ? 22 : 17;
        const start = def.kind === 3 ? gamma : 0;
        const span = def.kind === 3 ? alpha : theta;
        const a0 = start + span * def.a;
        const a1 = start + span * def.b;
        av0 = writeAngleRibbon(
          av0,
          ox + Math.cos(a0) * radius, oy + Math.sin(a0) * radius, oz,
          ox + Math.cos(a1) * radius, oy + Math.sin(a1) * radius, oz
        );
      } else if (def.kind === 5) {
        av0 = writeAngleRibbon(av0, tipX, tipY, oz, leftX, leftY, oz);
      } else {
        av0 = writeAngleRibbon(av0, tipX, tipY, oz, rightX, rightY, oz);
      }
    }
    anglePosAttr.needsUpdate = true;
    angleOtherAttr.needsUpdate = true;

    let fv = 0;
    for (let i = 0; i < 32; i++) {
      const a0 = gamma + alpha * (i / 32);
      const a1 = gamma + alpha * ((i + 1) / 32);
      putAngleFill(fv++, ox, oy, oz);
      putAngleFill(fv++, ox + Math.cos(a0) * 22, oy + Math.sin(a0) * 22, oz);
      putAngleFill(fv++, ox + Math.cos(a1) * 22, oy + Math.sin(a1) * 22, oz);
    }
    angleFillPosAttr.needsUpdate = true;
  }

  function anglesAllowed(S) {
    return fade > 0.02 && S.V >= 40 && !(S.onGround && S.theta < DEG);
  }

  function arrowTag(id, cls, label, arrow) {
    return {
      id,
      frame: 'world',
      cls,
      text(S) {
        const value = id === 'lift' ? S.L : id === 'weight' ? S.W : id === 'thrust' ? S.T : S.D;
        return label + ' ' + Math.round(Math.max(0, value) / 1000) + ' kN';
      },
      pos(S, out) {
        const d = arrow.drawLength + 1.15;
        out.set(
          arrow.start.x + arrow.dir.x * d,
          arrow.start.y + arrow.dir.y * d,
          arrow.start.z + arrow.dir.z * d
        );
      },
      visible(S) {
        return fade > 0.02 && arrow.force > 0.5 && arrow.small > 0.02;
      }
    };
  }

  const alphaTag = {
    id: 'alpha',
    frame: 'world',
    cls: '',
    text(S) {
      return 'Angle of attack ' + (S.alpha * RAD2DEG).toFixed(1) + '°';
    },
    pos(S, out) {
      bodyToWorld(S, 6, 0, -2.6, out);
      const ox = out.x;
      const oy = out.y;
      const oz = out.z;
      const a = S.gamma + S.alpha * 0.5;
      out.set(ox + Math.cos(a) * 25, oy + Math.sin(a) * 25, oz);
    },
    visible(S) {
      return anglesAllowed(S);
    }
  };

  const pitchTag = {
    id: 'pitch',
    frame: 'world',
    cls: '',
    text(S) {
      return 'Pitch ' + (S.theta * RAD2DEG).toFixed(1) + '°';
    },
    pos(S, out) {
      bodyToWorld(S, 6, 0, -2.6, out);
      const ox = out.x;
      const oy = out.y;
      const oz = out.z;
      const a = S.theta * 0.5;
      out.set(ox + Math.cos(a) * 18.5, oy + Math.sin(a) * 18.5, oz);
    },
    visible(S) {
      return anglesAllowed(S) && Math.abs(S.theta - S.alpha) > 1.5 * DEG;
    }
  };

  const tags = [
    arrowTag('lift', 'lift', 'Lift', arrows[0]),
    arrowTag('weight', 'weight', 'Weight', arrows[1]),
    arrowTag('thrust', 'thrust', 'Thrust', arrows[2]),
    arrowTag('drag', 'drag', 'Drag', arrows[3]),
    alphaTag,
    pitchTag
  ];

  function setView(w, h, ratio) {
    resolution.set(w * ratio, h * ratio);
  }

  function update(S) {
    const rdt = Math.max(0, S.rdt);
    const target = S.show.forces ? 1 : 0;
    const step = rdt / FADE_TIME;
    if (fade < target) fade = Math.min(target, fade + step);
    else if (fade > target) fade = Math.max(target, fade - step);
    group.visible = fade > 0;

    const uFade = fade > 0 ? 1 : 0;
    for (let i = 0; i < forceMaterials.length; i++) {
      forceMaterials[i].uniforms.uFade.value = uFade;
    }

    const ct = Math.cos(S.theta);
    const st = Math.sin(S.theta);
    const cp = Math.cos(S.phi);
    const sp = Math.sin(S.phi);
    const cg = Math.cos(S.gamma);
    const sg = Math.sin(S.gamma);

    arrows[0].dir.set(-sg * cp, cg * cp, sp);
    arrows[1].dir.set(0, -1, 0);
    arrows[2].dir.set(ct, st, 0);
    arrows[3].dir.set(-cg, -sg, 0);
    arrows[0].start.copy(arrows[0].dir).multiplyScalar(2.3);
    arrows[1].start.set(0, -2.7, 0);
    bodyToWorld(S, 17.9, -0.4, 0, arrows[2].start);
    bodyToWorld(S, -21.3, 1.2, 0, arrows[3].start);

    const kt = 1 - Math.exp(-rdt / 0.12);
    for (let i = 0; i < arrows.length; i++) {
      const arrow = arrows[i];
      const value = i === 0 ? S.L : i === 1 ? S.W : i === 2 ? S.T : S.D;
      arrow.force = Math.max(0, value);
      const mapped = arrow.force * arrow.scale;
      const targetLength = arrow.force < 3000 ? 2.2 : Math.min(19, Math.max(2.2, mapped));
      const targetSmall = arrow.force < 3000 ? arrow.force / 3000 : 1;
      arrow.length += (targetLength - arrow.length) * kt;
      arrow.small += (targetSmall - arrow.small) * kt;
      if (Math.abs(targetLength - arrow.length) < 0.0001) arrow.length = targetLength;
      if (Math.abs(targetSmall - arrow.small) < 0.0001) arrow.small = targetSmall;

      const shaftLength = Math.max(0, arrow.length - 2.2);
      arrow.shaft.scale.y = Math.max(0.00001, shaftLength);
      arrow.head.position.y = shaftLength;
      arrow.root.position.copy(arrow.start);
      arrow.root.quaternion.setFromUnitVectors(UP, arrow.dir);
      const grow = fade * fade * (3 - 2 * fade);
      arrow.root.scale.setScalar(Math.max(0.00001, arrow.small * grow));
      arrow.root.visible = fade > 0 && arrow.force > 0.5 && arrow.small > 0.00001;
      arrow.drawLength = (shaftLength + 2.2) * arrow.small * grow;
    }

    const allowed = fade > 0.001 && S.V >= 40 && !(S.onGround && S.theta < DEG);
    angleMesh.visible = allowed;
    angleFillMesh.visible = allowed && Math.abs(S.alpha) > 0.000001;
    angleMaterial.uniforms.uOpacity.value = fade;
    angleFillMaterial.opacity = fade * (S.stalled ? 0.35 : 0.14);
    if (allowed) writeAngles(S);

    alphaTag.cls = S.stalled ? 'red' : '';
  }

  function extent() {
    return null;
  }

  return { group, update, setView, tags, extent };
}

export function buildCutLine() {
  const group = new THREE.Group();
  group.visible = false;
  const z = -9.5;
  const st = {};
  station(z, st);
  const y = st.y;
  const p = [0, 0, 0];
  const n = [0, 0, 0];
  const outline = [];

  for (let i = 0; i <= 32; i++) {
    const c = i / 32;
    surf(z, c, 1, p);
    surfNormal(z, c, 1, n);
    outline.push(new THREE.Vector3(p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01));
  }
  for (let i = 32; i >= 0; i--) {
    const c = i / 32;
    surf(z, c, -1, p);
    surfNormal(z, c, -1, n);
    outline.push(new THREE.Vector3(p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01));
  }
  outline.push(outline[0].clone());

  const parts = [tube(outline, 0.03, 6)];

  function chain(x0, x1) {
    let x = x0;
    let long = true;
    while (x < x1 - 1e-6) {
      const len = long ? 0.45 : 0.25;
      const e = Math.min(x1, x + len);
      parts.push(cyl(
        new THREE.Vector3(x, y, z),
        new THREE.Vector3(e, y, z),
        0.025, 0.025, 6
      ));
      x = e + 0.22;
      long = !long;
    }
  }

  chain(st.le, st.le + 1.6);
  chain(st.le - st.chord - 1.6, st.le - st.chord);

  const ends = [st.le + 1.6, st.le - st.chord - 1.6];
  for (let i = 0; i < ends.length; i++) {
    const x = ends[i];
    parts.push(cyl(
      new THREE.Vector3(x, y, z),
      new THREE.Vector3(x, y, z + 0.55),
      0.035, 0.035, 8
    ));
    parts.push(cyl(
      new THREE.Vector3(x, y, z + 0.55),
      new THREE.Vector3(x, y, z + 1.0),
      0.16, 0, 10
    ));
  }

  const material = new THREE.MeshBasicMaterial({
    color: RED,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false
  });
  const mesh = new THREE.Mesh(merge(parts), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  group.add(mesh);

  let fade = 0;
  function update(S) {
    const target = S.show.section ? 1 : 0;
    const step = Math.max(0, S.rdt) / FADE_TIME;
    if (fade < target) fade = Math.min(target, fade + step);
    else if (fade > target) fade = Math.max(target, fade - step);
    material.opacity = fade;
    group.visible = fade > 0;
  }

  const tags = [
    {
      id: 'cutA1',
      frame: 'body',
      cls: 'cut',
      text() {
        return 'A';
      },
      pos(S, out) {
        out.set(st.le + 1.6, y + 0.35, z + 0.1);
      },
      visible(S) {
        return S.show.section && fade > 0.02;
      }
    },
    {
      id: 'cutA2',
      frame: 'body',
      cls: 'cut',
      text() {
        return 'A';
      },
      pos(S, out) {
        out.set(st.le - st.chord - 1.6, y + 0.35, z + 0.1);
      },
      visible(S) {
        return S.show.section && fade > 0.02;
      }
    }
  ];

  return { group, update, tags };
}
