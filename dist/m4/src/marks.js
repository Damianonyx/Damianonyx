import * as THREE from 'three';
import { clamp, lerp } from './geo.js';

const INK = 0x16181c;
const RED = 0xc8321f;
const BLUE = 0x1f5fbf;

const INK_COLOR = new THREE.Color(INK);
const RED_COLOR = new THREE.Color(RED);
const BLUE_COLOR = new THREE.Color(BLUE);

const AXIS_MAX_PIECES = 90;
const AXIS_VERTS_PER_PIECE = 6; // centre line plus two cross segments
const AXIS_MAX_VERTS = AXIS_MAX_PIECES * AXIS_VERTS_PER_PIECE;

const REAR_X = -1.4285;
const FRONT_X = 1.4285;
const FRONT_TRACK_HALF = 0.8085;
const STEER_Y = 0.003;
const STEER_ARC_SEGMENTS = 32;
const STEER_MAX_VERTS = 2 * (1 + 2 + 2 * STEER_ARC_SEGMENTS + 2);
const STEER_LINE_LIMIT = 7;

const LOAD_TIP_Y = -0.02;
const LOAD_Z = 1.10;
const CG_X = 0.06;
const CG_Y = 0.53;
const CG_Z = 1.12;
const GRAVITY = 9.81;

const WHEEL_X = [FRONT_X, FRONT_X, REAR_X, REAR_X];
const WHEEL_Z = [-LOAD_Z, LOAD_Z, -LOAD_Z, LOAD_Z];
const WHEEL_NAMES = ['front-left', 'front-right', 'rear-left', 'rear-right'];
const EMPTY_LOADS = [0, 0, 0, 0];
const EMPTY_VIS = { axes: 0, loads: 0, steering: 0 };

function writeSegment(positions, distances, vertex, x0, y0, z0, x1, y1, z1, d0, d1) {
  const o = vertex * 3;
  positions[o] = x0;
  positions[o + 1] = y0;
  positions[o + 2] = z0;
  positions[o + 3] = x1;
  positions[o + 4] = y1;
  positions[o + 5] = z1;
  distances[vertex] = d0;
  distances[vertex + 1] = d1;
  return vertex + 2;
}

function makeLineGeometry(maxVertices) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(maxVertices * 3), 3)
    .setUsage(THREE.DynamicDrawUsage);
  const distance = new THREE.BufferAttribute(new Float32Array(maxVertices), 1)
    .setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', position);
  geometry.setAttribute('aDistance', distance);
  // Unused by the line shader, but keep every preallocated geometry fully attributed.
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(maxVertices * 3), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(maxVertices * 2), 2));
  geometry.setDrawRange(0, 0);

  return { geometry, position, distance };
}

function makeDashMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uAlpha: { value: 0 }
    },
    vertexShader: /* glsl */`
      attribute float aDistance;
      varying float vDistance;

      void main() {
        vDistance = aDistance;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uAlpha;
      varying float vDistance;

      void main() {
        // 90 mm dash, 30 mm gap, 12 mm dot, 30 mm gap.
        float p = mod(vDistance, 0.162);
        if (p >= 0.09 && p < 0.12) discard;
        if (p >= 0.132) discard;
        gl_FragColor = vec4(uColor, uAlpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthTest: true,
    depthWrite: false
  });
}

function makeBasicMaterial(color) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false
  });
}

function makeArrowGeometry() {
  // Unit length points along +Y, with its tip at the origin and tail at y = -1.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(-0.035, -0.22);
  shape.lineTo(-0.012, -0.22);
  shape.lineTo(-0.012, -1);
  shape.lineTo(0.012, -1);
  shape.lineTo(0.012, -0.22);
  shape.lineTo(0.035, -0.22);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.004,
    steps: 1,
    bevelEnabled: false,
    curveSegments: 1
  });
  geometry.translate(0, 0, -0.002);
  return geometry;
}

export function createMarks({ scene, assembly }) {
  const root = new THREE.Group();
  root.name = 'drafting-marks';
  scene.add(root);

  // Assembly centre lines: one segment per axis, dash-dot cut in the fragment shader.
  const axisData = makeLineGeometry(AXIS_MAX_VERTS);
  const axisLines = new THREE.LineSegments(axisData.geometry, makeDashMaterial(INK));
  axisLines.name = 'assembly-centre-lines';
  axisLines.renderOrder = 6;
  axisLines.visible = false;
  root.add(axisLines);

  const records = [];
  const parts = assembly.list || [];
  for (let i = 0; i < parts.length && records.length < AXIS_MAX_PIECES; ++i) {
    const part = parts[i];
    const pieces = part.pieces;
    if (!pieces) continue;

    for (let j = 0; j < pieces.length && records.length < AXIS_MAX_PIECES; ++j) {
      const piece = pieces[j];
      const home = piece && piece.home;
      if (!piece || !piece.group || !home) continue;

      records.push({
        part,
        piece,
        hx: (home.min.x + home.max.x) * 0.5,
        hy: (home.min.y + home.max.y) * 0.5,
        hz: (home.min.z + home.max.z) * 0.5,
        lx: NaN,
        ly: NaN,
        lz: NaN,
        open: NaN,
        fade: NaN,
        shown: undefined
      });
    }
  }

  function rebuildAxes() {
    let vertex = 0;

    for (let i = 0; i < records.length; ++i) {
      const rec = records[i];
      const part = rec.part;
      const piece = rec.piece;
      const state = part.state;
      const fade = state && state.fade !== undefined ? state.fade : 1;

      if (!(part.open > 0.02) || !(fade > 0.001) || piece.group.visible === false) continue;

      const offset = piece.group.position;
      const sx = rec.hx;
      const sy = rec.hy;
      const sz = rec.hz;
      const ex = sx + offset.x;
      const ey = sy + offset.y;
      const ez = sz + offset.z;
      const dx = ex - sx;
      const dy = ey - sy;
      const dz = ez - sz;
      const length = Math.hypot(dx, dy, dz);

      if (length > 1e-6) {
        vertex = writeSegment(
          axisData.position.array, axisData.distance.array, vertex,
          sx, sy, sz, ex, ey, ez, 0, length
        );
      }

      // A small cross in the plane normal to the centre line, at the fitted end.
      let ux = 1, uy = 0, uz = 0;
      if (length > 1e-6) {
        ux = dx / length;
        uy = dy / length;
        uz = dz / length;
      }

      let rx, ry, rz;
      if (Math.abs(ux) < 0.9) {
        rx = 1; ry = 0; rz = 0;
      } else {
        rx = 0; ry = 1; rz = 0;
      }

      let ax = uy * rz - uz * ry;
      let ay = uz * rx - ux * rz;
      let az = ux * ry - uy * rx;
      const al = Math.hypot(ax, ay, az);
      if (al > 1e-8) {
        ax /= al; ay /= al; az /= al;
      } else {
        ax = 0; ay = 1; az = 0;
      }

      const bx = uy * az - uz * ay;
      const by = uz * ax - ux * az;
      const bz = ux * ay - uy * ax;
      const c = 0.025;

      vertex = writeSegment(
        axisData.position.array, axisData.distance.array, vertex,
        sx - ax * c, sy - ay * c, sz - az * c,
        sx + ax * c, sy + ay * c, sz + az * c, 0, 0
      );
      vertex = writeSegment(
        axisData.position.array, axisData.distance.array, vertex,
        sx - bx * c, sy - by * c, sz - bz * c,
        sx + bx * c, sy + by * c, sz + bz * c, 0, 0
      );
    }

    axisData.geometry.setDrawRange(0, vertex);
    axisData.position.needsUpdate = true;
    axisData.distance.needsUpdate = true;
  }

  function syncAxes() {
    let changed = false;

    for (let i = 0; i < records.length; ++i) {
      const rec = records[i];
      const part = rec.part;
      const piece = rec.piece;
      const p = piece.group.position;
      const state = part.state;
      const fade = state && state.fade !== undefined ? state.fade : 1;
      const shown = piece.group.visible !== false;

      if (
        p.x !== rec.lx || p.y !== rec.ly || p.z !== rec.lz ||
        part.open !== rec.open || fade !== rec.fade || shown !== rec.shown
      ) {
        changed = true;
        break;
      }
    }

    if (!changed) return;

    rebuildAxes();
    for (let i = 0; i < records.length; ++i) {
      const rec = records[i];
      const part = rec.part;
      const p = rec.piece.group.position;
      const state = part.state;
      rec.lx = p.x;
      rec.ly = p.y;
      rec.lz = p.z;
      rec.open = part.open;
      rec.fade = state && state.fade !== undefined ? state.fade : 1;
      rec.shown = rec.piece.group.visible !== false;
    }
  }

  // Steering construction, drawn in the ground plane.
  const steerData = makeLineGeometry(STEER_MAX_VERTS);
  const steerLines = new THREE.LineSegments(steerData.geometry, makeDashMaterial(BLUE));
  steerLines.name = 'steering-geometry';
  steerLines.renderOrder = 6;
  steerLines.visible = false;
  root.add(steerLines);

  function buildSteering(radius, leftAngle, rightAngle) {
    const turnX = REAR_X;
    const turnZ = radius;
    let vertex = 0;

    // Start on the opposite side of the rear axle so the line includes the axle itself.
    const startZ = radius >= 0 ? -FRONT_TRACK_HALF : FRONT_TRACK_HALF;
    const rearLength = Math.abs(turnZ - startZ);
    const rearScale = rearLength > STEER_LINE_LIMIT ? STEER_LINE_LIMIT / rearLength : 1;
    const rearEndZ = startZ + (turnZ - startZ) * rearScale;
    vertex = writeSegment(
      steerData.position.array, steerData.distance.array, vertex,
      REAR_X, STEER_Y, startZ,
      REAR_X, STEER_Y, rearEndZ,
      0, Math.min(rearLength, STEER_LINE_LIMIT)
    );

    for (let i = 0; i < 2; ++i) {
      const fz = i === 0 ? -FRONT_TRACK_HALF : FRONT_TRACK_HALF;
      const dx = turnX - FRONT_X;
      const dz = turnZ - fz;
      const distance = Math.hypot(dx, dz);

      // Consistent steer/turnRadius inputs make F -> T the wheel-normal line.
      if (distance > 1e-6) {
        const scale = distance > STEER_LINE_LIMIT ? STEER_LINE_LIMIT / distance : 1;
        vertex = writeSegment(
          steerData.position.array, steerData.distance.array, vertex,
          FRONT_X, STEER_Y, fz,
          FRONT_X + dx * scale, STEER_Y, fz + dz * scale,
          0, Math.min(distance, STEER_LINE_LIMIT)
        );
      }

      const rx = FRONT_X - turnX;
      const rz = fz - turnZ;
      const pathRadius = Math.hypot(rx, rz);
      if (pathRadius > 1e-6) {
        const delta = i === 0 ? leftAngle : rightAngle;
        const theta = Math.atan2(rz, rx);
        const sinTheta = Math.sin(theta);
        const cosTheta = Math.cos(theta);

        // Choose the tangent that agrees with this wheel's steered forward direction.
        const tangentDot = -sinTheta * Math.cos(delta) + cosTheta * Math.sin(delta);
        const travel = tangentDot < 0 ? -1 : 1;
        const sweep = travel * Math.PI / 3;

        let previousX = FRONT_X;
        let previousZ = fz;
        let pathDistance = 0;

        for (let j = 1; j <= STEER_ARC_SEGMENTS; ++j) {
          const angle = theta + sweep * (j / STEER_ARC_SEGMENTS);
          const x = turnX + pathRadius * Math.cos(angle);
          const z = turnZ + pathRadius * Math.sin(angle);
          const segmentLength = Math.hypot(x - previousX, z - previousZ);

          vertex = writeSegment(
            steerData.position.array, steerData.distance.array, vertex,
            previousX, STEER_Y, previousZ,
            x, STEER_Y, z,
            pathDistance, pathDistance + segmentLength
          );

          pathDistance += segmentLength;
          previousX = x;
          previousZ = z;
        }
      }
    }

    const c = 0.09;
    vertex = writeSegment(
      steerData.position.array, steerData.distance.array, vertex,
      turnX - c, STEER_Y, turnZ, turnX + c, STEER_Y, turnZ, 0, 0
    );
    vertex = writeSegment(
      steerData.position.array, steerData.distance.array, vertex,
      turnX, STEER_Y, turnZ - c, turnX, STEER_Y, turnZ + c, 0, 0
    );

    steerData.geometry.setDrawRange(0, vertex);
    steerData.position.needsUpdate = true;
    steerData.distance.needsUpdate = true;
  }

  // Flat load arrows and the centre-of-gravity marker.
  const loadsGroup = new THREE.Group();
  loadsGroup.name = 'wheel-loads';
  loadsGroup.visible = false;
  root.add(loadsGroup);

  const arrowGeometry = makeArrowGeometry();
  const loadArrows = [];
  const loadMaterials = [];

  for (let i = 0; i < 4; ++i) {
    const material = makeBasicMaterial(BLUE_COLOR);
    const arrow = new THREE.Mesh(arrowGeometry, material);
    arrow.name = `wheel-load-${WHEEL_NAMES[i]}`;
    arrow.position.set(WHEEL_X[i], LOAD_TIP_Y, WHEEL_Z[i]);
    loadsGroup.add(arrow);
    loadArrows.push(arrow);
    loadMaterials.push(material);
  }

  const inertiaMaterial = makeBasicMaterial(RED_COLOR);
  const inertiaMesh = new THREE.Mesh(arrowGeometry, inertiaMaterial);
  inertiaMesh.name = 'inertia-force-arrow';
  loadsGroup.add(inertiaMesh);

  const cgGroup = new THREE.Group();
  cgGroup.name = 'centre-of-gravity-symbol';
  cgGroup.position.set(CG_X, CG_Y, CG_Z);
  loadsGroup.add(cgGroup);

  const cgMaterial = makeBasicMaterial(INK_COLOR);
  const cgRing = new THREE.Mesh(new THREE.RingGeometry(0.044, 0.05, 32), cgMaterial);
  cgRing.name = 'cg-quartered-circle';
  cgGroup.add(cgRing);

  const cgCrossX = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.006), cgMaterial);
  cgCrossX.name = 'cg-cross-horizontal';
  cgCrossX.position.z = 0.0006;
  cgGroup.add(cgCrossX);

  const cgCrossY = new THREE.Mesh(new THREE.PlaneGeometry(0.006, 0.1), cgMaterial);
  cgCrossY.name = 'cg-cross-vertical';
  cgCrossY.position.z = 0.0006;
  cgGroup.add(cgCrossY);

  loadsGroup.traverse((object) => {
    if (object.isMesh) object.renderOrder = 8;
  });

  const loadPoints = [
    new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(),
    new THREE.Vector3(), new THREE.Vector3()
  ];
  const turnPoint = new THREE.Vector3();

  let axesFade = 0;
  let loadsFade = 0;
  let steeringFade = 0;

  function update(dt, S, vis) {
    const view = vis || EMPTY_VIS;
    const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const blend = 1 - Math.exp(-safeDt / 0.2);

    let target = clamp(view.axes || 0, 0, 1);
    axesFade = lerp(axesFade, target, blend);
    target = clamp(view.loads || 0, 0, 1);
    loadsFade = lerp(loadsFade, target, blend);

    const radius = S.turnRadius === undefined ? 0 : S.turnRadius;
    const validSteering = Number.isFinite(radius) && Math.abs(radius) <= 60 && Math.abs(radius) > 0.05;
    target = validSteering ? clamp(view.steering || 0, 0, 1) : 0;
    steeringFade = lerp(steeringFade, target, blend);

    syncAxes();
    axisLines.visible = axesFade > 0.001;
    axisLines.material.uniforms.uAlpha.value = 0.5 * axesFade;

    steerLines.visible = steeringFade > 0.001;
    steerLines.material.uniforms.uAlpha.value = steeringFade;

    const accel = Number.isFinite(S.accel) ? S.accel : 0;
    const accelerationG = Math.abs(accel) / GRAVITY;
    const inertiaDirection = accel >= 0 ? -1 : 1;
    const inertiaLength = accelerationG * 0.55;

    let steerLeft = 0;
    let steerRight = 0;
    const steer = S.steer;
    if (typeof steer === 'number') {
      steerLeft = steer;
      steerRight = steer;
    } else if (steer) {
      if (Array.isArray(steer)) {
        steerLeft = steer[0] || 0;
        steerRight = steer[1] || 0;
      } else if (steer.left !== undefined || steer.right !== undefined) {
        steerLeft = steer.left || 0;
        steerRight = steer.right || 0;
      } else {
        steerLeft = steer[0] || 0;
        steerRight = steer[1] || 0;
      }
    }
    if (!Number.isFinite(steerLeft)) steerLeft = 0;
    if (!Number.isFinite(steerRight)) steerRight = 0;

    if (steeringFade > 0.001 && validSteering) {
      buildSteering(radius, steerLeft, steerRight);
    }
    turnPoint.set(REAR_X, STEER_Y, Number.isFinite(radius) ? radius : 0);

    const loads = S.loads || EMPTY_LOADS;
    loadsGroup.visible = loadsFade > 0.001;
    cgGroup.visible = loadsFade > 0.001;
    cgMaterial.opacity = loadsFade;
    inertiaMaterial.opacity = loadsFade;

    for (let i = 0; i < 4; ++i) {
      const rawLoad = loads[i];
      const load = Number.isFinite(rawLoad) ? Math.max(0, rawLoad) : 0;
      const length = load / 4400 * 0.45;
      const staticLoad = i < 2 ? 4590 : 4240;
      const overload = clamp((load - staticLoad) / staticLoad, 0, 1);

      const arrow = loadArrows[i];
      arrow.visible = loadsFade > 0.001 && length > 1e-6;
      arrow.scale.set(1, Math.max(length, 1e-5), 1);
      loadMaterials[i].color.copy(BLUE_COLOR).lerp(RED_COLOR, overload);
      loadMaterials[i].opacity = loadsFade;

      loadPoints[i].set(
        WHEEL_X[i],
        LOAD_TIP_Y - length - 0.055,
        WHEEL_Z[i]
      );
    }

    inertiaMesh.visible = loadsFade > 0.001 && accelerationG >= 0.05;
    inertiaMesh.scale.set(1, Math.max(inertiaLength, 1e-5), 1);
    inertiaMesh.rotation.z = inertiaDirection > 0 ? -Math.PI / 2 : Math.PI / 2;
    inertiaMesh.position.set(
      CG_X + inertiaDirection * inertiaLength,
      CG_Y,
      CG_Z
    );
    loadPoints[4].set(
      CG_X + inertiaDirection * inertiaLength,
      CG_Y,
      CG_Z
    );
  }

  syncAxes();

  root.traverse((object) => {
    object.userData.noPick = true;
    if (object.isMesh || object.isLine || object.isLineSegments) {
      object.frustumCulled = false;
    }
  });

  return { update, loadPoints, turnPoint };
}
