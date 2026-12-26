import * as THREE from 'three';
import { smoothstep } from './util.js';

const MAX_CARS = 12;
const SMOKE_MAX = 900;
const SPARK_MAX = 160;
const CONFETTI_MAX = 200;
const SPEEDLINE_MAX = 40;
const SKID_QUADS = 8192;
const SKID_VERTS = SKID_QUADS * 4;
const FLAME_TIPS = 4;
const FLAME_MAX = MAX_CARS * FLAME_TIPS;

const TIP_LX = [0.13, -0.13, 0.29, -0.29];
const TIP_LY = 0.62;
const TIP_LZ = -2.36;

const CONFETTI_PALETTE = [
	[1.0, 0.15, 0.15],
	[0.15, 0.5, 1.0],
	[1.0, 0.8, 0.1],
	[0.2, 1.0, 0.3],
	[1.0, 0.3, 0.9],
	[0.9, 0.9, 0.9],
];

const SMOKE_VERT = /* glsl */`
uniform float uTime;
attribute vec3 aOffset;
attribute vec2 aScale;
attribute float aAlpha;
attribute float aRot;
attribute float aSeed;
attribute vec3 aTint;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vWorldY;
varying vec3 vTint;
#include <fog_pars_vertex>
void main() {
	vUv = uv;
	vAlpha = aAlpha;
	vSeed = aSeed;
	vTint = aTint;
	vec4 mvCenter = modelViewMatrix * vec4(aOffset, 1.0);
	float c = cos(aRot);
	float s = sin(aRot);
	vec2 p = position.xy;
	p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
	p *= aScale;
	mvCenter.xy += p;
	vec4 mvPosition = mvCenter;
	gl_Position = projectionMatrix * mvPosition;
	vWorldY = (inverse(viewMatrix) * mvPosition).y;
	#include <fog_vertex>
}
`;

const SMOKE_FRAG = /* glsl */`
uniform sampler2D uMap;
uniform vec3 uSunColor;
uniform vec3 uShadeColor;
uniform vec2 uSunScreen;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vWorldY;
varying vec3 vTint;
#include <fog_pars_fragment>
void main() {
	vec4 tex = texture2D(uMap, vUv);
	float a = tex.a * vAlpha;
	if (a < 0.004) discard;
	vec2 dir = vUv - 0.5;
	float sunSide = dot(normalize(dir + vec2(1e-4)), uSunScreen);
	float lit = 0.5 + 0.5 * sunSide;
	vec3 col = mix(uShadeColor, uSunColor, lit);
	float under = 1.0 - smoothstep(0.0, 0.5, vUv.y);
	col = mix(col, uShadeColor * vec3(0.75, 0.85, 1.1), under * 0.5);
	a *= 1.15;
	a *= smoothstep(0.02, 0.55, vWorldY);
	a *= 0.85 + 0.15 * sin(vSeed * 13.0 + vUv.x * 9.0 + uTime * 0.7);
	col *= vTint;
	gl_FragColor = vec4(col, a);
	#include <fog_fragment>
}
`;

const SKID_VERT = /* glsl */`
attribute vec2 aData;
varying vec2 vUv;
varying vec2 vData;
#include <fog_pars_vertex>
void main() {
	vUv = uv;
	vData = aData;
	vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`;

const SKID_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec2 vData;
#include <fog_pars_fragment>
void main() {
	float age = uTime - vData.y;
	if (vData.y < 0.0 || age < 0.0 || age > 40.0) discard;
	float fade = 1.0 - smoothstep(20.0, 40.0, age);
	float edge = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
	float a = min(vData.x, 1.0) * fade * edge * 0.6;
	if (a < 0.003) discard;
	vec3 col = vec3(0.02);
	gl_FragColor = vec4(col, a);
	#include <fog_fragment>
}
`;

const STREAK_VERT = /* glsl */`
uniform float uRound;
uniform float uDiscR;
uniform float uHaloR;
attribute vec3 aTip;
attribute vec3 aDir;
attribute float aLen;
attribute float aWidth;
attribute float aIntensity;
attribute float aSeed;
varying vec2 vUv;
varying float vIntensity;
varying float vSeed;
varying float vScreenX;
varying float vRound;
void main() {
	vUv = vec2(position.x + 0.5, position.y + 0.5);
	vIntensity = aIntensity;
	vSeed = aSeed;
	vec3 dir = aDir;
	float dl = length(dir);
	if (dl < 1e-5) { dir = vec3(0.0, 0.0, 1.0); } else { dir /= dl; }
	vec3 toCam = cameraPosition - aTip;
	float tl = length(toCam);
	if (tl < 1e-5) { toCam = vec3(0.0, 0.0, 1.0); } else { toCam /= tl; }
	vec3 side = cross(dir, toCam);
	float sl = length(side);
	if (sl < 1e-4) { side = vec3(1.0, 0.0, 0.0); } else { side /= sl; }
	vec3 world = aTip + side * (position.x * aWidth) + dir * ((position.y + 0.5) * aLen);
	// Camera-facing round component: when the streak points along the view
	// direction it collapses to a line, so blend in a screen-aligned quad.
	float align = abs(dot(dir, toCam));
	float roundMix = uRound * smoothstep(0.72, 0.97, align);
	vRound = roundMix;
	if (roundMix > 0.001) {
		vec3 fwd = -toCam;
		vec3 upW = vec3(0.0, 1.0, 0.0);
		vec3 rightW = cross(upW, fwd);
		float rl = length(rightW);
		if (rl < 1e-4) { rightW = vec3(1.0, 0.0, 0.0); } else { rightW /= rl; }
		vec3 upW2 = cross(fwd, rightW);
		vec3 roundOffset = (rightW * position.x + upW2 * position.y) * (2.0 * uHaloR);
		world = mix(world, aTip + roundOffset, roundMix);
	}
	vec4 clip = projectionMatrix * viewMatrix * vec4(world, 1.0);
	gl_Position = clip;
	vScreenX = clip.x / max(clip.w, 0.0001);
}
`;

const FLAME_FRAG = /* glsl */`
uniform float uTime;
uniform float uDiscR;
uniform float uHaloR;
varying vec2 vUv;
varying float vIntensity;
varying float vSeed;
varying float vRound;
void main() {
	float y = vUv.y;
	float x = vUv.x - 0.5;
	float outerW = 0.5 * (1.0 - y * 0.85);
	float outer = (1.0 - smoothstep(outerW * 0.3, outerW, abs(x))) * (1.0 - y);
	float flick = 0.85 + 0.15 * sin(uTime * 40.0 + vSeed * 20.0 + y * 10.0);
	// saturated blue body fading into a violet tail
	vec3 outerCol = mix(vec3(0.15, 0.45, 1.0), vec3(0.5, 0.1, 0.9), smoothstep(0.2, 1.0, y));
	// white-blue core confined to the first 20 % of the flame
	float coreMask = 1.0 - smoothstep(0.12, 0.2, y);
	float coreW = 0.18 * (1.0 - y * 0.7);
	float core = (1.0 - smoothstep(coreW * 0.2, coreW, abs(x))) * (1.0 - y * 0.9) * coreMask;
	float diamond = 0.5 + 0.5 * sin(y * 40.0 - uTime * 30.0);
	diamond = pow(diamond, 3.0);
	vec3 coreCol = mix(vec3(0.6, 0.8, 1.0), vec3(1.0), diamond);
	vec3 col = outerCol * outer * 1.5 + coreCol * core * (2.0 + diamond * 3.0);
	float a = (outer * 0.8 + core) * vIntensity * flick;
	if (vRound > 0.001) {
		// End-on view: a bright blue-white disc with a violet-blue halo.
		vec2 c = vUv - 0.5;
		float rr = length(c) * 2.0;
		float discR = uDiscR / max(uHaloR, 0.0001);
		float flick2 = 0.85 + 0.15 * sin(uTime * 35.0 + vSeed * 17.0);
		float disc = 1.0 - smoothstep(discR * 0.82, discR * 1.05, rr);
		float halo = 1.0 - smoothstep(discR * 0.9, 1.0, rr);
		vec3 discCol = mix(vec3(0.75, 0.9, 1.0), vec3(1.0), 1.0 - smoothstep(0.0, discR, rr));
		vec3 haloCol = mix(vec3(0.2, 0.45, 1.0), vec3(0.5, 0.1, 0.9), smoothstep(discR, 1.0, rr));
		vec3 rcol = discCol * disc * 3.0 + haloCol * halo * 1.2;
		float ra = (disc * 0.95 + halo * 0.5) * vIntensity * flick2;
		col = mix(col, rcol, vRound);
		a = mix(a, ra, vRound);
	}
	// ~35 % of the previous HDR output so the four flames stay slender
	gl_FragColor = vec4(col * 2.1, a);
}
`;

const SPARK_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying float vIntensity;
varying float vSeed;
void main() {
	float y = vUv.y;
	float x = vUv.x - 0.5;
	float core = (1.0 - smoothstep(0.0, 0.5, abs(x))) * (1.0 - y);
	vec3 col = mix(vec3(1.0, 0.9, 0.4), vec3(1.0, 0.3, 0.05), y);
	float a = core * vIntensity;
	gl_FragColor = vec4(col * 4.0, a);
}
`;

const SPEED_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying float vIntensity;
varying float vSeed;
varying float vScreenX;
void main() {
	float y = vUv.y;
	float x = vUv.x - 0.5;
	float core = (1.0 - smoothstep(0.0, 0.5, abs(x))) * (1.0 - y);
	float edge = smoothstep(0.55, 0.95, abs(vScreenX));
	float a = core * vIntensity * edge * 0.35;
	gl_FragColor = vec4(vec3(1.0), a);
}
`;

const CONFETTI_VERT = /* glsl */`
attribute vec3 aOffset;
attribute vec3 aColor;
attribute vec3 aData;
varying vec3 vColor;
varying float vAlpha;
void main() {
	vColor = aColor;
	vAlpha = aData.z;
	float c = cos(aData.x);
	float s = sin(aData.x);
	vec2 p = position.xy * aData.y;
	p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
	vec4 mv = modelViewMatrix * vec4(aOffset, 1.0);
	mv.xy += p;
	gl_Position = projectionMatrix * mv;
}
`;

const CONFETTI_FRAG = /* glsl */`
varying vec3 vColor;
varying float vAlpha;
void main() {
	if (vAlpha < 0.01) discard;
	gl_FragColor = vec4(vColor, vAlpha);
}
`;

export function createFx(ctx) {
	const { scene, track, tex, rng } = ctx;
	const sun = ctx.sun;

	const _sunView = new THREE.Vector3();
	const _m = new THREE.Matrix4();
	const _q = new THREE.Quaternion();
	const _e = new THREE.Euler();
	const _p = new THREE.Vector3();
	const _s = new THREE.Vector3(1, 1, 1);
	const _proj = { s: 0, d: 0, i: 0 };

	let time = 0;
	let smokeCursor = 0;
	let sparkCursor = 0;
	let confettiCursor = 0;
	let skidCursor = 0;
	let skidDirty = false;

	// ---- per-car state ----
	const carHint = new Int32Array(MAX_CARS);
	const carSparkCd = new Float32Array(MAX_CARS);
	const prevGear = new Int32Array(MAX_CARS);
	const prevThrottle = new Float32Array(MAX_CARS);
	const backfireTimer = new Float32Array(MAX_CARS);
	const wheelActive = new Uint8Array(MAX_CARS * 2);
	const wheelPrevX = new Float32Array(MAX_CARS * 2);
	const wheelPrevZ = new Float32Array(MAX_CARS * 2);
	const wheelEmitAcc = new Float32Array(MAX_CARS * 2);

	// ---- smoke simulation ----
	const smActive = new Uint8Array(SMOKE_MAX);
	const smPx = new Float32Array(SMOKE_MAX);
	const smPy = new Float32Array(SMOKE_MAX);
	const smPz = new Float32Array(SMOKE_MAX);
	const smVx = new Float32Array(SMOKE_MAX);
	const smVy = new Float32Array(SMOKE_MAX);
	const smVz = new Float32Array(SMOKE_MAX);
	const smLife = new Float32Array(SMOKE_MAX);
	const smMaxLife = new Float32Array(SMOKE_MAX);
	const smSize0 = new Float32Array(SMOKE_MAX);
	const smSize1 = new Float32Array(SMOKE_MAX);
	const smAlpha0 = new Float32Array(SMOKE_MAX);
	const smRotVel = new Float32Array(SMOKE_MAX);
	const smDrag = new Float32Array(SMOKE_MAX);
	const smAttack = new Float32Array(SMOKE_MAX);
	const smSqrt = new Uint8Array(SMOKE_MAX);

	// ---- sparks simulation ----
	const spActive = new Uint8Array(SPARK_MAX);
	const spPx = new Float32Array(SPARK_MAX);
	const spPy = new Float32Array(SPARK_MAX);
	const spPz = new Float32Array(SPARK_MAX);
	const spVx = new Float32Array(SPARK_MAX);
	const spVy = new Float32Array(SPARK_MAX);
	const spVz = new Float32Array(SPARK_MAX);
	const spLife = new Float32Array(SPARK_MAX);
	const spMaxLife = new Float32Array(SPARK_MAX);
	const spSeed = new Float32Array(SPARK_MAX);

	// ---- confetti simulation ----
	const cfActive = new Uint8Array(CONFETTI_MAX);
	const cfPx = new Float32Array(CONFETTI_MAX);
	const cfPy = new Float32Array(CONFETTI_MAX);
	const cfPz = new Float32Array(CONFETTI_MAX);
	const cfVx = new Float32Array(CONFETTI_MAX);
	const cfVy = new Float32Array(CONFETTI_MAX);
	const cfVz = new Float32Array(CONFETTI_MAX);
	const cfLife = new Float32Array(CONFETTI_MAX);
	const cfMaxLife = new Float32Array(CONFETTI_MAX);
	const cfRot = new Float32Array(CONFETTI_MAX);
	const cfRotVel = new Float32Array(CONFETTI_MAX);

	// ---- speed lines simulation ----
	const slPos = new Float32Array(SPEEDLINE_MAX * 3);
	const slAlpha = new Float32Array(SPEEDLINE_MAX);
	const slSeed = new Float32Array(SPEEDLINE_MAX);

	// ---- shared base quad ----
	const streakBase = new THREE.PlaneGeometry(1, 1);

	// ---- smoke system ----
	const smokeGeo = new THREE.InstancedBufferGeometry();
	smokeGeo.index = streakBase.index;
	smokeGeo.setAttribute('position', streakBase.attributes.position);
	smokeGeo.setAttribute('uv', streakBase.attributes.uv);
	smokeGeo.instanceCount = SMOKE_MAX;

	const smokeOffsetAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX * 3), 3);
	const smokeScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX * 2), 2);
	const smokeAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX), 1);
	const smokeRotAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX), 1);
	const smokeSeedAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX), 1);
	const smokeTintAttr = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_MAX * 3), 3);
	smokeOffsetAttr.setUsage(THREE.DynamicDrawUsage);
	smokeScaleAttr.setUsage(THREE.DynamicDrawUsage);
	smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
	smokeRotAttr.setUsage(THREE.DynamicDrawUsage);
	smokeSeedAttr.setUsage(THREE.DynamicDrawUsage);
	smokeTintAttr.setUsage(THREE.DynamicDrawUsage);
	smokeGeo.setAttribute('aOffset', smokeOffsetAttr);
	smokeGeo.setAttribute('aScale', smokeScaleAttr);
	smokeGeo.setAttribute('aAlpha', smokeAlphaAttr);
	smokeGeo.setAttribute('aRot', smokeRotAttr);
	smokeGeo.setAttribute('aSeed', smokeSeedAttr);
	smokeGeo.setAttribute('aTint', smokeTintAttr);

	const smokeUniforms = {
		fogColor: { value: new THREE.Color(0x000000) },
		fogNear: { value: 1 },
		fogFar: { value: 2000 },
		fogDensity: { value: 0.00025 },
		uMap: { value: tex.smoke },
		uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
		uShadeColor: { value: new THREE.Color(0.35, 0.4, 0.55) },
		uSunScreen: { value: new THREE.Vector2(0, 1) },
		uTime: { value: 0 },
	};
	const smokeMat = new THREE.ShaderMaterial({
		uniforms: smokeUniforms,
		vertexShader: SMOKE_VERT,
		fragmentShader: SMOKE_FRAG,
		transparent: true,
		depthWrite: false,
		blending: THREE.NormalBlending,
		side: THREE.DoubleSide,
		fog: true,
	});
	const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
	smokeMesh.frustumCulled = false;
	smokeMesh.renderOrder = 10;
	scene.add(smokeMesh);

	// ---- skid marks ----
	const skidPosArr = new Float32Array(SKID_VERTS * 3);
	const skidUvArr = new Float32Array(SKID_VERTS * 2);
	const skidDataArr = new Float32Array(SKID_VERTS * 2);
	const skidIndex = new Uint16Array(SKID_QUADS * 6);
	for (let q = 0; q < SKID_QUADS; q++) {
		const v = q * 4;
		const i = q * 6;
		skidIndex[i] = v; skidIndex[i + 1] = v + 1; skidIndex[i + 2] = v + 2;
		skidIndex[i + 3] = v; skidIndex[i + 4] = v + 2; skidIndex[i + 5] = v + 3;
		const u = q * 8;
		skidUvArr[u] = 0; skidUvArr[u + 1] = 0;
		skidUvArr[u + 2] = 1; skidUvArr[u + 3] = 0;
		skidUvArr[u + 4] = 1; skidUvArr[u + 5] = 1;
		skidUvArr[u + 6] = 0; skidUvArr[u + 7] = 1;
		for (let k = 0; k < 4; k++) {
			skidDataArr[(v + k) * 2] = 0;
			skidDataArr[(v + k) * 2 + 1] = -1;
		}
	}
	const skidGeo = new THREE.BufferGeometry();
	const skidPosAttr = new THREE.BufferAttribute(skidPosArr, 3).setUsage(THREE.DynamicDrawUsage);
	const skidDataAttr = new THREE.BufferAttribute(skidDataArr, 2).setUsage(THREE.DynamicDrawUsage);
	skidGeo.setAttribute('position', skidPosAttr);
	skidGeo.setAttribute('uv', new THREE.BufferAttribute(skidUvArr, 2));
	skidGeo.setAttribute('aData', skidDataAttr);
	skidGeo.setIndex(new THREE.BufferAttribute(skidIndex, 1));

	const skidUniforms = {
		fogColor: { value: new THREE.Color(0x000000) },
		fogNear: { value: 1 },
		fogFar: { value: 2000 },
		fogDensity: { value: 0.00025 },
		uTime: { value: 0 },
	};
	const skidMat = new THREE.ShaderMaterial({
		uniforms: skidUniforms,
		vertexShader: SKID_VERT,
		fragmentShader: SKID_FRAG,
		transparent: true,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -4,
		polygonOffsetUnits: -4,
		side: THREE.DoubleSide,
		fog: true,
	});
	const skidMesh = new THREE.Mesh(skidGeo, skidMat);
	skidMesh.frustumCulled = false;
	skidMesh.renderOrder = 1;
	scene.add(skidMesh);

	// ---- streak systems (flames, sparks, speed lines) ----
	function makeStreakSystem(count, material, renderOrder) {
		const geo = new THREE.InstancedBufferGeometry();
		geo.index = streakBase.index;
		geo.setAttribute('position', streakBase.attributes.position);
		geo.setAttribute('uv', streakBase.attributes.uv);
		geo.instanceCount = count;
		const tip = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
		const dir = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
		const len = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
		const width = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
		const intensity = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
		const seed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
		tip.setUsage(THREE.DynamicDrawUsage);
		dir.setUsage(THREE.DynamicDrawUsage);
		len.setUsage(THREE.DynamicDrawUsage);
		width.setUsage(THREE.DynamicDrawUsage);
		intensity.setUsage(THREE.DynamicDrawUsage);
		seed.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute('aTip', tip);
		geo.setAttribute('aDir', dir);
		geo.setAttribute('aLen', len);
		geo.setAttribute('aWidth', width);
		geo.setAttribute('aIntensity', intensity);
		geo.setAttribute('aSeed', seed);
		const mesh = new THREE.Mesh(geo, material);
		mesh.frustumCulled = false;
		mesh.renderOrder = renderOrder;
		scene.add(mesh);
		return { geo, mesh, tip, dir, len, width, intensity, seed };
	}

	const flameMat = new THREE.ShaderMaterial({
		uniforms: { uTime: { value: 0 }, uRound: { value: 1 }, uDiscR: { value: 0.08 }, uHaloR: { value: 0.15 } },
		vertexShader: STREAK_VERT,
		fragmentShader: FLAME_FRAG,
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		side: THREE.DoubleSide,
	});
	const flames = makeStreakSystem(FLAME_MAX, flameMat, 12);

	const sparkMat = new THREE.ShaderMaterial({
		uniforms: { uTime: { value: 0 }, uRound: { value: 0 }, uDiscR: { value: 0.08 }, uHaloR: { value: 0.15 } },
		vertexShader: STREAK_VERT,
		fragmentShader: SPARK_FRAG,
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		side: THREE.DoubleSide,
	});
	const sparks = makeStreakSystem(SPARK_MAX, sparkMat, 13);

	const speedMat = new THREE.ShaderMaterial({
		uniforms: { uTime: { value: 0 }, uRound: { value: 0 }, uDiscR: { value: 0.08 }, uHaloR: { value: 0.15 } },
		vertexShader: STREAK_VERT,
		fragmentShader: SPEED_FRAG,
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		side: THREE.DoubleSide,
	});
	const speedLines = makeStreakSystem(SPEEDLINE_MAX, speedMat, 14);

	const flameSeeds = new Float32Array(FLAME_MAX);
	for (let i = 0; i < FLAME_MAX; i++) flameSeeds[i] = rng();

	// ---- confetti ----
	const cfGeo = new THREE.InstancedBufferGeometry();
	cfGeo.index = streakBase.index;
	cfGeo.setAttribute('position', streakBase.attributes.position);
	cfGeo.setAttribute('uv', streakBase.attributes.uv);
	cfGeo.instanceCount = CONFETTI_MAX;
	const cfOffset = new THREE.InstancedBufferAttribute(new Float32Array(CONFETTI_MAX * 3), 3);
	const cfColor = new THREE.InstancedBufferAttribute(new Float32Array(CONFETTI_MAX * 3), 3);
	const cfData = new THREE.InstancedBufferAttribute(new Float32Array(CONFETTI_MAX * 3), 3);
	cfOffset.setUsage(THREE.DynamicDrawUsage);
	cfColor.setUsage(THREE.DynamicDrawUsage);
	cfData.setUsage(THREE.DynamicDrawUsage);
	cfGeo.setAttribute('aOffset', cfOffset);
	cfGeo.setAttribute('aColor', cfColor);
	cfGeo.setAttribute('aData', cfData);
	const cfMat = new THREE.ShaderMaterial({
		uniforms: {},
		vertexShader: CONFETTI_VERT,
		fragmentShader: CONFETTI_FRAG,
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
	});
	const cfMesh = new THREE.Mesh(cfGeo, cfMat);
	cfMesh.frustumCulled = false;
	cfMesh.renderOrder = 11;
	scene.add(cfMesh);

	// ---- contact shadows ----
	function makeShadowTexture() {
		const c = document.createElement('canvas');
		c.width = 128; c.height = 256;
		const g = c.getContext('2d');
		g.fillStyle = '#000';
		g.fillRect(0, 0, 128, 256);
		const r = 40;
		const x = 10, y = 10, w = 108, h = 236;
		g.beginPath();
		g.moveTo(x + r, y);
		g.arcTo(x + w, y, x + w, y + h, r);
		g.arcTo(x + w, y + h, x, y + h, r);
		g.arcTo(x, y + h, x, y, r);
		g.arcTo(x, y, x + w, y, r);
		g.closePath();
		g.clip();
		const grad = g.createRadialGradient(64, 128, 10, 64, 128, 130);
		grad.addColorStop(0, '#fff');
		grad.addColorStop(0.6, '#bbb');
		grad.addColorStop(1, '#000');
		g.fillStyle = grad;
		g.fillRect(0, 0, 128, 256);
		const t = new THREE.CanvasTexture(c);
		t.colorSpace = THREE.NoColorSpace;
		return t;
	}
	const shadowTex = makeShadowTexture();
	const shadowGeo = new THREE.PlaneGeometry(2.3, 5);
	shadowGeo.rotateX(-Math.PI / 2);
	const shadowMat = new THREE.MeshBasicMaterial({
		color: 0x000000,
		transparent: true,
		opacity: 0.6,
		alphaMap: shadowTex,
		depthWrite: false,
		side: THREE.DoubleSide,
	});
	const shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, MAX_CARS);
	shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
	shadowMesh.frustumCulled = false;
	shadowMesh.renderOrder = 0;
	scene.add(shadowMesh);

	// ---- heat glow light (player only) ----
	const heatLight = new THREE.PointLight(0x88bbff, 0, 5, 2);
	heatLight.position.set(0, 0.35, 0);
	scene.add(heatLight);

	// ---- helpers ----
	function projectLocal(x, z, hint) {
		const n = track.n;
		const px = track.px, pz = track.pz, tx = track.tx, tz = track.tz;
		let best = hint < 0 ? 0 : hint;
		let bestD2 = Infinity;
		if (hint < 0) {
			for (let i = 0; i < n; i++) {
				const dx = x - px[i], dz = z - pz[i];
				const d2 = dx * dx + dz * dz;
				if (d2 < bestD2) { bestD2 = d2; best = i; }
			}
		} else {
			for (let k = -20; k <= 20; k++) {
				let i = best + k;
				if (i < 0) i += n; else if (i >= n) i -= n;
				const dx = x - px[i], dz = z - pz[i];
				const d2 = dx * dx + dz * dz;
				if (d2 < bestD2) { bestD2 = d2; best = i; }
			}
		}
		let bestSeg = best, bestT = 0;
		bestD2 = Infinity;
		for (let k = -1; k <= 1; k++) {
			let i0 = best + k;
			if (i0 < 0) i0 += n; else if (i0 >= n) i0 -= n;
			let i1 = i0 + 1; if (i1 >= n) i1 -= n;
			const ax = px[i0], az = pz[i0];
			const bx = px[i1], bz = pz[i1];
			const ex = bx - ax, ez = bz - az;
			const len2 = ex * ex + ez * ez;
			let t = len2 > 1e-6 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0;
			if (t < 0) t = 0; else if (t > 1) t = 1;
			const cx = ax + ex * t, cz = az + ez * t;
			const dx = x - cx, dz = z - cz;
			const d2 = dx * dx + dz * dz;
			if (d2 < bestD2) { bestD2 = d2; bestSeg = i0; bestT = t; }
		}
		const i = bestSeg;
		const rx = -tz[i], rz = tx[i];
		const dx = x - px[i], dz = z - pz[i];
		_proj.d = dx * rx + dz * rz;
		_proj.i = i;
		_proj.s = (i + bestT) * track.step;
		return _proj;
	}

	function spawnSmoke(x, y, z, vx, vy, vz, tr, tg, tb, size0, size1, life0, life1, alphaPeak, dragH = 1.2, attack = 0, sqrtGrowth = 0) {
		const i = smokeCursor;
		smokeCursor = (smokeCursor + 1) % SMOKE_MAX;
		smActive[i] = 1;
		smPx[i] = x; smPy[i] = y; smPz[i] = z;
		smVx[i] = vx; smVy[i] = vy; smVz[i] = vz;
		smLife[i] = 0;
		smMaxLife[i] = life0 + rng() * (life1 - life0);
		smSize0[i] = size0; smSize1[i] = size1;
		smAlpha0[i] = alphaPeak;
		smDrag[i] = dragH;
		smAttack[i] = attack;
		smSqrt[i] = sqrtGrowth;
		smRotVel[i] = (rng() - 0.5) * 1.5;
		smokeSeedAttr.array[i] = rng();
		smokeTintAttr.array[i * 3] = tr;
		smokeTintAttr.array[i * 3 + 1] = tg;
		smokeTintAttr.array[i * 3 + 2] = tb;
		smokeRotAttr.array[i] = rng() * Math.PI * 2;
	}

	function emitSkidQuad(wi, cx, cz, sinH, cosH, intensity) {
		const px = wheelPrevX[wi], pz = wheelPrevZ[wi];
		const rx = -cosH, rz = sinH;
		const hw = 0.12;
		const q = skidCursor;
		skidCursor = (q + 1) % SKID_QUADS;
		const o = q * 12;
		const pos = skidPosArr;
		pos[o] = px + rx * hw; pos[o + 1] = 0.058; pos[o + 2] = pz + rz * hw;
		pos[o + 3] = px - rx * hw; pos[o + 4] = 0.058; pos[o + 5] = pz - rz * hw;
		pos[o + 6] = cx - rx * hw; pos[o + 7] = 0.058; pos[o + 8] = cz - rz * hw;
		pos[o + 9] = cx + rx * hw; pos[o + 10] = 0.058; pos[o + 11] = cz + rz * hw;
		const ao = q * 8;
		const birth = time;
		for (let k = 0; k < 4; k++) {
			skidDataArr[ao + k * 2] = intensity;
			skidDataArr[ao + k * 2 + 1] = birth;
		}
		skidDirty = true;
	}

	function emitSparks(x, y, z, strength) {
		const count = Math.floor(6 + strength * 10);
		for (let k = 0; k < count; k++) {
			const i = sparkCursor;
			sparkCursor = (sparkCursor + 1) % SPARK_MAX;
			spActive[i] = 1;
			spPx[i] = x; spPy[i] = y; spPz[i] = z;
			const ang = rng() * Math.PI * 2;
			const up = 0.2 + rng() * 0.8;
			const spd = 3 + rng() * 6 * strength;
			spVx[i] = Math.cos(ang) * spd * (1 - up * 0.5);
			spVz[i] = Math.sin(ang) * spd * (1 - up * 0.5);
			spVy[i] = up * spd;
			spLife[i] = 0;
			spMaxLife[i] = 0.3 + rng() * 0.5;
			spSeed[i] = rng();
		}
	}

	function updateSmoke(dt, camera) {
		const camX = camera.matrixWorld.elements[12];
		const camY = camera.matrixWorld.elements[13];
		const camZ = camera.matrixWorld.elements[14];
		for (let i = 0; i < SMOKE_MAX; i++) {
			if (!smActive[i]) { smokeAlphaAttr.array[i] = 0; continue; }
			smLife[i] += dt;
			const t = smLife[i] / smMaxLife[i];
			if (t >= 1) { smActive[i] = 0; smokeAlphaAttr.array[i] = 0; continue; }
			const s = smokeSeedAttr.array[i];
			smVx[i] += Math.sin(time * 2.3 + s * 17.0) * 0.8 * dt;
			smVz[i] += Math.cos(time * 1.9 + s * 23.0) * 0.8 * dt;
			smVy[i] += 0.6 * dt;
			const dragH = Math.max(0, 1 - smDrag[i] * dt);
			const dragV = Math.max(0, 1 - 1.2 * dt);
			smVx[i] *= dragH; smVz[i] *= dragH; smVy[i] *= dragV;
			smPx[i] += smVx[i] * dt; smPy[i] += smVy[i] * dt; smPz[i] += smVz[i] * dt;
			const g = smSqrt[i] ? Math.sqrt(t) : t;
			const size = smSize0[i] + (smSize1[i] - smSize0[i]) * g;
			smokeScaleAttr.array[i * 2] = size;
			smokeScaleAttr.array[i * 2 + 1] = size;
			const attack = smAttack[i];
			const ramp = attack > 0 ? Math.min(1, smLife[i] / attack) : Math.min(1, t * 8);
			const env = (1 - t) * ramp;
			const dx = smPx[i] - camX, dy = smPy[i] - camY, dz = smPz[i] - camZ;
			const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
			const camFade = smoothstep(0.8, 2.2, dist);
			smokeAlphaAttr.array[i] = smAlpha0[i] * env * camFade;
			smokeRotAttr.array[i] += smRotVel[i] * dt;
			smokeOffsetAttr.array[i * 3] = smPx[i];
			smokeOffsetAttr.array[i * 3 + 1] = smPy[i];
			smokeOffsetAttr.array[i * 3 + 2] = smPz[i];
		}
		smokeOffsetAttr.needsUpdate = true;
		smokeScaleAttr.needsUpdate = true;
		smokeAlphaAttr.needsUpdate = true;
		smokeRotAttr.needsUpdate = true;
		smokeSeedAttr.needsUpdate = true;
		smokeTintAttr.needsUpdate = true;
	}

	function updateSparks(dt) {
		for (let i = 0; i < SPARK_MAX; i++) {
			if (!spActive[i]) { sparks.intensity.array[i] = 0; continue; }
			spLife[i] += dt;
			if (spLife[i] >= spMaxLife[i]) { spActive[i] = 0; sparks.intensity.array[i] = 0; continue; }
			spVy[i] -= 9.8 * dt;
			spPx[i] += spVx[i] * dt; spPy[i] += spVy[i] * dt; spPz[i] += spVz[i] * dt;
			if (spPy[i] < 0.05) { spPy[i] = 0.05; spVy[i] = -spVy[i] * 0.4; spVx[i] *= 0.7; spVz[i] *= 0.7; }
			const vx = spVx[i], vy = spVy[i], vz = spVz[i];
			const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
			const inv = speed > 1e-4 ? 1 / speed : 0;
			sparks.tip.array[i * 3] = spPx[i];
			sparks.tip.array[i * 3 + 1] = spPy[i];
			sparks.tip.array[i * 3 + 2] = spPz[i];
			sparks.dir.array[i * 3] = vx * inv;
			sparks.dir.array[i * 3 + 1] = vy * inv;
			sparks.dir.array[i * 3 + 2] = vz * inv;
			sparks.len.array[i] = 0.1 + speed * 0.02;
			sparks.width.array[i] = 0.03;
			sparks.intensity.array[i] = 1 - spLife[i] / spMaxLife[i];
			sparks.seed.array[i] = spSeed[i];
		}
		sparks.tip.needsUpdate = true;
		sparks.dir.needsUpdate = true;
		sparks.len.needsUpdate = true;
		sparks.width.needsUpdate = true;
		sparks.intensity.needsUpdate = true;
		sparks.seed.needsUpdate = true;
	}

	function updateConfetti(dt) {
		for (let i = 0; i < CONFETTI_MAX; i++) {
			if (!cfActive[i]) { cfData.array[i * 3 + 2] = 0; continue; }
			cfLife[i] += dt;
			if (cfLife[i] >= cfMaxLife[i]) { cfActive[i] = 0; cfData.array[i * 3 + 2] = 0; continue; }
			cfVy[i] -= 3.0 * dt;
			cfVx[i] *= 0.98; cfVz[i] *= 0.98; cfVy[i] *= 0.98;
			cfVx[i] += Math.sin(time * 4 + i) * 0.5 * dt;
			cfVz[i] += Math.cos(time * 3 + i) * 0.5 * dt;
			cfPx[i] += cfVx[i] * dt; cfPy[i] += cfVy[i] * dt; cfPz[i] += cfVz[i] * dt;
			cfRot[i] += cfRotVel[i] * dt;
			const t = cfLife[i] / cfMaxLife[i];
			cfData.array[i * 3] = cfRot[i];
			cfData.array[i * 3 + 1] = 0.12;
			cfData.array[i * 3 + 2] = 1 - t;
			cfOffset.array[i * 3] = cfPx[i];
			cfOffset.array[i * 3 + 1] = cfPy[i];
			cfOffset.array[i * 3 + 2] = cfPz[i];
		}
		cfOffset.needsUpdate = true;
		cfColor.needsUpdate = true;
		cfData.needsUpdate = true;
	}

	function updateSpeedLines(dt, race) {
		const cars = race.cars;
		if (!cars || cars.length === 0) {
			for (let i = 0; i < SPEEDLINE_MAX; i++) speedLines.intensity.array[i] = 0;
			speedLines.intensity.needsUpdate = true;
			return;
		}
		const player = cars[0];
		const boost = player.boosting ? 1 : 0;
		const sinH = Math.sin(player.h), cosH = Math.cos(player.h);
		const fwdX = sinH, fwdZ = cosH;
		const rightX = -cosH, rightZ = sinH;
		const speed = player.speed;
		for (let i = 0; i < SPEEDLINE_MAX; i++) {
			if (boost > 0.5) {
				slPos[i * 3] -= fwdX * speed * dt * 1.5;
				slPos[i * 3 + 2] -= fwdZ * speed * dt * 1.5;
				const dx = slPos[i * 3] - player.x, dz = slPos[i * 3 + 2] - player.z;
				const along = dx * fwdX + dz * fwdZ;
				if (along < -5 || slAlpha[i] <= 0.01) {
					const dist = 25 + rng() * 40;
					const side = (rng() - 0.5) * 18;
					const up = 0.5 + rng() * 3;
					slPos[i * 3] = player.x + fwdX * dist + rightX * side;
					slPos[i * 3 + 1] = up;
					slPos[i * 3 + 2] = player.z + fwdZ * dist + rightZ * side;
					slAlpha[i] = 0.3 + rng() * 0.7;
					slSeed[i] = rng();
				}
				speedLines.tip.array[i * 3] = slPos[i * 3];
				speedLines.tip.array[i * 3 + 1] = slPos[i * 3 + 1];
				speedLines.tip.array[i * 3 + 2] = slPos[i * 3 + 2];
				speedLines.dir.array[i * 3] = fwdX;
				speedLines.dir.array[i * 3 + 1] = 0;
				speedLines.dir.array[i * 3 + 2] = fwdZ;
				speedLines.len.array[i] = 2.0 + speed * 0.05;
				speedLines.width.array[i] = 0.03;
				speedLines.intensity.array[i] = slAlpha[i] * boost;
				speedLines.seed.array[i] = slSeed[i];
			} else {
				slAlpha[i] *= 0.9;
				speedLines.intensity.array[i] = slAlpha[i];
			}
		}
		speedLines.tip.needsUpdate = true;
		speedLines.dir.needsUpdate = true;
		speedLines.len.needsUpdate = true;
		speedLines.width.needsUpdate = true;
		speedLines.intensity.needsUpdate = true;
		speedLines.seed.needsUpdate = true;
	}

	function burst(type, x, y, z, strength) {
		if (type === 'confetti') {
			for (let k = 0; k < CONFETTI_MAX; k++) {
				const i = confettiCursor;
				confettiCursor = (confettiCursor + 1) % CONFETTI_MAX;
				cfActive[i] = 1;
				cfPx[i] = x + (rng() - 0.5) * 2;
				cfPy[i] = y + rng() * 2;
				cfPz[i] = z + (rng() - 0.5) * 2;
				const ang = rng() * Math.PI * 2;
				const spd = 2 + rng() * 6;
				cfVx[i] = Math.cos(ang) * spd;
				cfVz[i] = Math.sin(ang) * spd;
				cfVy[i] = 4 + rng() * 6;
				cfLife[i] = 0;
				cfMaxLife[i] = 3 + rng() * 2;
				cfRot[i] = rng() * Math.PI * 2;
				cfRotVel[i] = (rng() - 0.5) * 10;
				const c = CONFETTI_PALETTE[Math.floor(rng() * CONFETTI_PALETTE.length)];
				cfColor.array[i * 3] = c[0];
				cfColor.array[i * 3 + 1] = c[1];
				cfColor.array[i * 3 + 2] = c[2];
			}
		} else if (type === 'sparks') {
			emitSparks(x, y, z, strength || 1);
		} else if (type === 'smoke') {
			spawnSmoke(x, y, z, (rng() - 0.5) * 2, 1 + rng() * 2, (rng() - 0.5) * 2,
				0.85, 0.85, 0.9, 0.5, 4.0, 0.9, 1.8, 0.42);
		} else if (type === 'dust') {
			spawnSmoke(x, y, z, (rng() - 0.5) * 2, 1 + rng() * 2, (rng() - 0.5) * 2,
				0.75, 0.62, 0.42, 0.8, 3.0, 0.6, 1.2, 0.3);
		}
	}

	function reset() {
		time = 0;
		smokeCursor = 0; sparkCursor = 0; confettiCursor = 0; skidCursor = 0;
		skidDirty = false;
		for (let i = 0; i < SMOKE_MAX; i++) {
			smActive[i] = 0; smokeAlphaAttr.array[i] = 0;
			smDrag[i] = 1.2; smAttack[i] = 0; smSqrt[i] = 0;
		}
		for (let i = 0; i < SPARK_MAX; i++) { spActive[i] = 0; sparks.intensity.array[i] = 0; }
		for (let i = 0; i < CONFETTI_MAX; i++) { cfActive[i] = 0; cfData.array[i * 3 + 2] = 0; }
		for (let i = 0; i < SKID_QUADS; i++) {
			for (let k = 0; k < 4; k++) {
				skidDataArr[(i * 4 + k) * 2] = 0;
				skidDataArr[(i * 4 + k) * 2 + 1] = -1;
			}
		}
		skidPosAttr.needsUpdate = true;
		skidDataAttr.needsUpdate = true;
		for (let i = 0; i < MAX_CARS; i++) {
			carHint[i] = -1;
			carSparkCd[i] = 0;
			prevGear[i] = -1;
			prevThrottle[i] = 0;
			backfireTimer[i] = 0;
			for (let w = 0; w < 2; w++) {
				wheelActive[i * 2 + w] = 0;
				wheelEmitAcc[i * 2 + w] = 0;
			}
		}
		for (let i = 0; i < SPEEDLINE_MAX; i++) { slAlpha[i] = 0; speedLines.intensity.array[i] = 0; }
		heatLight.intensity = 0;
		shadowMesh.count = 0;
		smokeOffsetAttr.needsUpdate = true;
		smokeScaleAttr.needsUpdate = true;
		smokeAlphaAttr.needsUpdate = true;
		smokeRotAttr.needsUpdate = true;
		smokeSeedAttr.needsUpdate = true;
		smokeTintAttr.needsUpdate = true;
	}

	function update(dt, race, camera) {
		time += dt;
		camera.updateMatrixWorld();
		camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
		_sunView.copy(sun).transformDirection(camera.matrixWorldInverse);
		smokeUniforms.uSunScreen.value.set(_sunView.x, _sunView.y).normalize();
		smokeUniforms.uTime.value = time;
		skidUniforms.uTime.value = time;
		flameMat.uniforms.uTime.value = time;
		sparkMat.uniforms.uTime.value = time;
		speedMat.uniforms.uTime.value = time;

		updateSmoke(dt, camera);
		updateSparks(dt);
		updateConfetti(dt);

		const cars = race.cars || [];
		const n = Math.min(cars.length, MAX_CARS);

		for (let ci = 0; ci < n; ci++) {
			const car = cars[ci];
			const h = car.h;
			const sinH = Math.sin(h), cosH = Math.cos(h);
			const proj = projectLocal(car.x, car.z, carHint[ci]);
			carHint[ci] = proj.i;
			const d = proj.d;
			const ad = d < 0 ? -d : d;

			if (car.gear !== prevGear[ci]) { backfireTimer[ci] = 0.18; prevGear[ci] = car.gear; }
			if (prevThrottle[ci] > 0.5 && car.throttle < 0.1) { backfireTimer[ci] = 0.18; }
			prevThrottle[ci] = car.throttle;
			if (backfireTimer[ci] > 0) backfireTimer[ci] -= dt;

			for (let w = 0; w < 2; w++) {
				const lx = w === 0 ? 0.86 : -0.86;
				const lz = -1.32;
				const wx = car.x + lz * sinH + lx * cosH;
				const wz = car.z + lz * cosH - lx * sinH;
				const wy = 0.25;
				const wi = ci * 2 + w;
				const skid = car.skid;
				const slip = car.slip || 0;
				const absSlip = slip < 0 ? -slip : slip;
				// A drift is a high slip angle or a hard skid at speed: both the
				// smoke plume and the skid marks key off this.
				const drifting = (absSlip > 0.10 || skid > 0.3) && car.speed > 8;
				if ((skid > 0.25 || drifting) && car.speed > 2) {
					if (wheelActive[wi]) {
						emitSkidQuad(wi, wx, wz, sinH, cosH, drifting ? 1 : Math.min(1, skid));
					} else {
						wheelActive[wi] = 1;
					}
					wheelPrevX[wi] = wx; wheelPrevZ[wi] = wz;
				} else {
					wheelActive[wi] = 0;
				}
				let rate = 0;
				let driftPlume = false;
				if (drifting) {
					// Thick white-grey plume: 55 particles/s per rear wheel, scaled
					// by slip angle so gentle slides still leave a trail.
					driftPlume = true;
					rate += 55 * Math.min(1, Math.max(0.4, absSlip / 0.35));
				} else {
					// launch wheelspin (low speed, full throttle) spawns 40 % less skid smoke
					const launchSpin = car.speed < 8 && car.throttle > 0.6;
					if (skid > 0.25) rate += (skid - 0.25) * 40 * (launchSpin ? 0.6 : 1.0);
					if (car.throttle > 0.6 && car.speed < 8 && car.gear <= 2) rate += 20;
				}
				if (ad > 8.9 && car.speed > 3) rate += (ad - 8.9) * 8;
				if (rate > 0) {
					wheelEmitAcc[wi] += rate * dt;
					while (wheelEmitAcc[wi] >= 1) {
						wheelEmitAcc[wi] -= 1;
						const dust = ad > 8.9 && rng() < 0.6;
						if (dust) {
							spawnSmoke(wx, wy + 0.1, wz,
								car.vx * 0.2 - sinH * 2.0 + (rng() - 0.5) * 2, 0.4 + (rng() - 0.5) * 0.2, car.vz * 0.2 - cosH * 2.0 + (rng() - 0.5) * 2,
								0.75, 0.62, 0.42, 0.8, 2.25, 0.6, 1.2, 0.15, 1.2, 0, 0);
						} else if (driftPlume) {
							// Drift smoke: inherits 88 % of the car velocity so the
							// plume stays between the car and the chase camera, with
							// a sideways outward kick and a fast attack/growth curve.
							const side = rng() < 0.5 ? -1 : 1;
							const out = 1.5 + rng() * 1.5;
							const rx = -cosH, rz = sinH;
							spawnSmoke(wx, wy + 0.1, wz,
								car.vx * 0.88 + rx * side * out + (rng() - 0.5) * 0.6,
								0.8 + (rng() - 0.5) * 0.2,
								car.vz * 0.88 + rz * side * out + (rng() - 0.5) * 0.6,
								0.95, 0.95, 0.97, 0.55, 3.4, 0.7, 1.2, 0.38, 1.6, 0.04, 1);
						} else {
							spawnSmoke(wx, wy + 0.1, wz,
								car.vx * 0.2 - sinH * 2.0 + (rng() - 0.5) * 2, 0.4 + (rng() - 0.5) * 0.2, car.vz * 0.2 - cosH * 2.0 + (rng() - 0.5) * 2,
								0.85, 0.85, 0.9, 0.5, 3.0, 0.9, 1.8, 0.21, 1.2, 0, 0);
						}
					}
				} else {
					wheelEmitAcc[wi] = 0;
				}
			}

			let flameI = 0;
			if (car.boosting) flameI = 1.0;
			else if (backfireTimer[ci] > 0) flameI = (backfireTimer[ci] / 0.18) * 0.8;
			for (let ti = 0; ti < FLAME_TIPS; ti++) {
				const idx = ci * FLAME_TIPS + ti;
				const lx = TIP_LX[ti];
				const wx = car.x + TIP_LZ * sinH + lx * cosH;
				const wy = 0.05 + TIP_LY;
				const wz = car.z + TIP_LZ * cosH - lx * sinH;
				flames.tip.array[idx * 3] = wx;
				flames.tip.array[idx * 3 + 1] = wy;
				flames.tip.array[idx * 3 + 2] = wz;
				flames.dir.array[idx * 3] = -sinH;
				flames.dir.array[idx * 3 + 1] = 0;
				flames.dir.array[idx * 3 + 2] = -cosH;
				const seed = flameSeeds[idx];
				const flick = 0.8 + 0.2 * Math.sin(time * 30 + seed * 10);
				flames.len.array[idx] = (0.35 + 0.45 * flameI) * flick;
				flames.width.array[idx] = 0.085 + 0.035 * flameI;
				flames.intensity.array[idx] = flameI;
				flames.seed.array[idx] = seed;
			}

			_e.set(0, h, 0);
			_q.setFromEuler(_e);
			_p.set(car.x, 0.056, car.z);
			_m.compose(_p, _q, _s);
			shadowMesh.setMatrixAt(ci, _m);

			if (ad > track.wall - 0.3 && car.speed > 3 && carSparkCd[ci] <= 0) {
				const side = d > 0 ? 1 : -1;
				const sx = car.x + (-cosH) * side * 1.0;
				const sz = car.z + (sinH) * side * 1.0;
				emitSparks(sx, 0.4, sz, Math.min(1, car.speed / 20));
				carSparkCd[ci] = 0.2;
			}
			if (carSparkCd[ci] > 0) carSparkCd[ci] -= dt;
		}

		for (let i = 0; i < n; i++) {
			for (let j = i + 1; j < n; j++) {
				const a = cars[i], b = cars[j];
				const dx = a.x - b.x, dz = a.z - b.z;
				const d2 = dx * dx + dz * dz;
				if (d2 < 4.0 && d2 > 1e-4) {
					const dist = Math.sqrt(d2);
					const rvx = a.vx - b.vx, rvz = a.vz - b.vz;
					const rs = Math.abs(rvx * dx + rvz * dz) / dist;
					if (rs > 4 && carSparkCd[i] <= 0 && carSparkCd[j] <= 0) {
						emitSparks((a.x + b.x) * 0.5, 0.5, (a.z + b.z) * 0.5, Math.min(1, rs / 15));
						carSparkCd[i] = 0.2; carSparkCd[j] = 0.2;
					}
				}
			}
		}

		if (n > 0) {
			const car = cars[0];
			const sinH = Math.sin(car.h), cosH = Math.cos(car.h);
			// 1.6 m behind the bumper, close to the road: only the tarmac catches the blue
			const back = TIP_LZ - 1.6;
			heatLight.position.set(car.x + back * sinH, 0.35, car.z + back * cosH);
			let li = 0;
			if (car.boosting) li = 2.0;
			else if (backfireTimer[0] > 0) li = 4.8 * (backfireTimer[0] / 0.18);
			heatLight.intensity = li;
		}

		shadowMesh.count = n;
		shadowMesh.instanceMatrix.needsUpdate = true;

		if (skidDirty) {
			skidPosAttr.needsUpdate = true;
			skidDataAttr.needsUpdate = true;
			skidDirty = false;
		}

		flames.tip.needsUpdate = true;
		flames.dir.needsUpdate = true;
		flames.len.needsUpdate = true;
		flames.width.needsUpdate = true;
		flames.intensity.needsUpdate = true;
		flames.seed.needsUpdate = true;

		updateSpeedLines(dt, race);
	}

	reset();

	return { update, reset, burst };
}
