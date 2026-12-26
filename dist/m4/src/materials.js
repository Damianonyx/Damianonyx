// materials.js — every material and the procedural photo studio for
// "The engineering behind a BMW M4".
//
// Conventions
//   * All colours are sRGB hex; three converts them to linear working space.
//   * Canvas textures are <= 512 px, mipmapped, anisotropy 8, RepeatWrapping.
//     Colour maps are SRGBColorSpace, data maps NoColorSpace.
//   * Body-panel UVs are in metres, other UVs are normalised.  Texture.repeat
//     is chosen per map and documented where it matters.

import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* deterministic helpers — Math.random is never used                   */
/* ------------------------------------------------------------------ */

function mulberry32( seed ) {
	let a = seed >>> 0;
	return function () {
		a = ( a + 0x6D2B79F5 ) | 0;
		let t = Math.imul( a ^ ( a >>> 15 ), 1 | a );
		t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;
	};
}

function hash2( x, y ) {
	let h = Math.imul( x, 374761393 ) + Math.imul( y, 668265263 );
	h = Math.imul( h ^ ( h >>> 13 ), 1274126177 );
	return ( ( h ^ ( h >>> 16 ) ) >>> 0 ) / 4294967296;
}

const lerp = ( a, b, t ) => a + ( b - a ) * t;
const clamp01 = ( v ) => ( v < 0 ? 0 : v > 1 ? 1 : v );

/* ------------------------------------------------------------------ */
/* canvas texture helpers                                              */
/* ------------------------------------------------------------------ */

function makeTexture( canvas, opts = {} ) {
	const { srgb = false, repeat = 1 } = opts;
	const t = new THREE.CanvasTexture( canvas );
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	t.repeat.set( repeat, repeat );
	t.needsUpdate = true;
	return t;
}

function drawTexture( size, draw, opts ) {
	const c = document.createElement( 'canvas' );
	c.width = c.height = size;
	const ctx = c.getContext( '2d' );
	draw( ctx, size );
	return makeTexture( c, opts );
}

function dataTexture( size, fill, opts = {} ) {
	const c = document.createElement( 'canvas' );
	c.width = c.height = size;
	const ctx = c.getContext( '2d' );
	const img = ctx.createImageData( size, size );
	fill( img.data, size );
	ctx.putImageData( img, 0, 0 );
	return makeTexture( c, opts );
}

// Tangent-space normal map from a wrapped height field.
function normalMap( size, height, strength, opts ) {
	return dataTexture( size, ( data ) => {
		const at = ( x, y ) => height[ ( ( y + size ) % size ) * size + ( ( x + size ) % size ) ];
		for ( let y = 0; y < size; y ++ ) {
			for ( let x = 0; x < size; x ++ ) {
				const dx = ( at( x + 1, y ) - at( x - 1, y ) ) * strength;
				const dy = ( at( x, y + 1 ) - at( x, y - 1 ) ) * strength;
				const nx = - dx, ny = - dy, nz = 1;
				const inv = 1 / Math.hypot( nx, ny, nz );
				const i = ( y * size + x ) * 4;
				data[ i ] = ( nx * inv * 0.5 + 0.5 ) * 255;
				data[ i + 1 ] = ( ny * inv * 0.5 + 0.5 ) * 255;
				data[ i + 2 ] = ( nz * inv * 0.5 + 0.5 ) * 255;
				data[ i + 3 ] = 255;
			}
		}
	}, opts );
}

// Wrapped, box-blurred white noise, normalised to 0..1.
function smoothNoise( size, rnd, passes ) {
	let a = new Float32Array( size * size );
	for ( let i = 0; i < a.length; i ++ ) a[ i ] = rnd();
	for ( let p = 0; p < passes; p ++ ) {
		const b = new Float32Array( size * size );
		for ( let y = 0; y < size; y ++ ) {
			for ( let x = 0; x < size; x ++ ) {
				let s = 0;
				for ( let dy = - 1; dy <= 1; dy ++ ) {
					for ( let dx = - 1; dx <= 1; dx ++ ) {
						s += a[ ( ( y + dy + size ) % size ) * size + ( ( x + dx + size ) % size ) ];
					}
				}
				b[ y * size + x ] = s / 9;
			}
		}
		a = b;
	}
	let mn = Infinity, mx = - Infinity;
	for ( let i = 0; i < a.length; i ++ ) {
		const v = a[ i ];
		if ( v < mn ) mn = v;
		if ( v > mx ) mx = v;
	}
	const inv = 1 / Math.max( 1e-6, mx - mn );
	for ( let i = 0; i < a.length; i ++ ) a[ i ] = ( a[ i ] - mn ) * inv;
	return a;
}

/* ------------------------------------------------------------------ */
/* canvas maps                                                         */
/* ------------------------------------------------------------------ */

const TEX = {};

// --- paint flake ------------------------------------------------------
// Body-panel UVs are metres.  repeat 40 -> one 25 mm tile; the 1-2 px
// flakes inside it are ~0.1 mm across, the real scale of metallic basecoat.
TEX.flake = normalMap( 256, ( () => {
	const S = 256, rnd = mulberry32( 0x51A7E );
	const h = new Float32Array( S * S );
	for ( let i = 0; i < 2400; i ++ ) {
		const cx = Math.floor( rnd() * S ), cy = Math.floor( rnd() * S );
		const r = rnd() < 0.82 ? 1 : 2;
		const amp = 0.35 + 0.65 * rnd();
		for ( let dy = - r; dy <= r; dy ++ ) {
			for ( let dx = - r; dx <= r; dx ++ ) {
				const d = Math.hypot( dx, dy );
				if ( d > r + 0.25 ) continue;
				const x = ( cx + dx + S ) % S, y = ( cy + dy + S ) % S;
				const k = amp * ( 1 - d / ( r + 0.25 ) );
				const j = y * S + x;
				if ( k > h[ j ] ) h[ j ] = k;
			}
		}
	}
	return h;
} )(), 1.6, { repeat: 40 } );

// --- carbon 2x2 twill -------------------------------------------------
// One canvas tile is one 36 mm twill repeat.  Body-panel UVs are metres, so
// repeat = 1 / 0.036 lays a 36 mm weave on the panel (16 threads per tile,
// thread width 2.25 mm).
const CARBON_REPEAT = 1 / 0.036;
const carbonMaps = ( () => {
	const S = 256;
	const height = new Float32Array( S * S );
	const col = new Uint8ClampedArray( S * S * 4 );
	const rgh = new Uint8ClampedArray( S * S * 4 );
	for ( let y = 0; y < S; y ++ ) {
		for ( let x = 0; x < S; x ++ ) {
			const cx = x >> 4, cy = y >> 4;
			const lx = ( x & 15 ) / 16, ly = ( y & 15 ) / 16;
			const warp = ( ( cx + cy ) & 3 ) < 2;      // 2 over / 2 under
			const across = warp ? lx : ly;             // across the tow width
			const along = warp ? ly : lx;              // along the tow
			let h = Math.pow( Math.sin( Math.PI * across ), 0.6 );
			const fil = 0.5 + 0.5 * Math.sin( along * Math.PI * 18 + ( warp ? cy : cx ) * 2.1 );
			h *= 0.86 + 0.14 * fil;
			h *= 0.94 + 0.06 * hash2( cx, cy );
			height[ y * S + x ] = h;
			const base = 6 + 26 * h;
			const i = ( y * S + x ) * 4;
			col[ i ] = base * ( warp ? 1.02 : 0.93 );
			col[ i + 1 ] = base * ( warp ? 1.0 : 0.97 );
			col[ i + 2 ] = base * ( warp ? 0.98 : 1.06 );
			col[ i + 3 ] = 255;
			const r = ( warp ? 0.36 : 0.5 ) + 0.18 * ( 1 - h ) + 0.05 * fil;
			const rv = r * 255;
			rgh[ i ] = rv; rgh[ i + 1 ] = rv; rgh[ i + 2 ] = rv; rgh[ i + 3 ] = 255;
		}
	}
	const opts = { repeat: CARBON_REPEAT };
	return {
		map: dataTexture( S, ( d ) => d.set( col ), { ...opts, srgb: true } ),
		roughnessMap: dataTexture( S, ( d ) => d.set( rgh ), opts ),
		normalMap: normalMap( S, height, 2.4, opts ),
	};
} )();

// --- sand-cast aluminium grain ---------------------------------------
// repeat 26: a 3.8 cm tile on metre UVs, fine grain on normalised UVs.
TEX.castGrain = normalMap( 256, smoothNoise( 256, mulberry32( 0xCA57 ), 2 ), 1.7, { repeat: 26 } );

// --- leather grain ----------------------------------------------------
// repeat 6: 16 cm tile on metre UVs; on normalised seat UVs it reads as a
// fine 1-2 mm pebble.
TEX.leather = normalMap( 256, smoothNoise( 256, mulberry32( 0x1EAF ), 1 ), 2.2, { repeat: 6 } );

// --- soft-touch plastic grain ----------------------------------------
TEX.soft = normalMap( 256, smoothNoise( 256, mulberry32( 0x50F7 ), 3 ), 1.2, { repeat: 8 } );

// --- brushed aluminium ------------------------------------------------
// Horizontal streaks: roughness varies along V only.  Base roughness 0.34
// times a 0.55..1.0 map gives an effective 0.19..0.34.
TEX.brushed = dataTexture( 256, ( data, S ) => {
	const rnd = mulberry32( 0xB205E );
	const row = new Float32Array( S );
	for ( let y = 0; y < S; y ++ ) row[ y ] = rnd();
	for ( let y = 0; y < S; y ++ ) {
		for ( let x = 0; x < S; x ++ ) {
			const v = 0.55 + 0.45 * ( 0.45 * row[ y ] + 0.55 * ( 0.5 + 0.5 * Math.sin( y * 1.9 + row[ ( y + 1 ) % S ] * 6.283 ) ) );
			const i = ( y * S + x ) * 4;
			const b = v * 255;
			data[ i ] = b; data[ i + 1 ] = b; data[ i + 2 ] = b; data[ i + 3 ] = 255;
		}
	}
}, { repeat: 1 } );

// --- dimpled heat-shield foil ----------------------------------------
// repeat 5: 20 cm tile on metre UVs, ~2.5 cm dimples.
TEX.dimple = normalMap( 256, ( () => {
	const S = 256, gap = 32;
	const h = new Float32Array( S * S );
	for ( let y = 0; y < S; y ++ ) {
		const row = Math.floor( y / gap );
		const ox = ( row & 1 ) ? gap / 2 : 0;
		for ( let x = 0; x < S; x ++ ) {
			const fx = ( ( ( x - ox ) % gap ) + gap ) % gap;
			const dx = Math.min( fx, gap - fx );
			const fy = ( ( ( y - gap / 2 ) % gap ) + gap ) % gap;
			const dy = Math.min( fy, gap - fy );
			const d = Math.hypot( dx, dy ) / ( gap * 0.44 );
			h[ y * S + x ] = Math.max( 0, 1 - d * d );
		}
	}
	return h;
} )(), 1.5, { repeat: 5 } );

// --- disc iron: circular brush ---------------------------------------
// repeat 1: the disc UV is centred, so the rings stay concentric.  Base
// roughness 0.36 times a 0.62..0.96 map gives 0.22..0.35.
TEX.disc = dataTexture( 256, ( data, S ) => {
	const rnd = mulberry32( 0xD15C );
	const c = S / 2;
	for ( let y = 0; y < S; y ++ ) {
		for ( let x = 0; x < S; x ++ ) {
			const dx = x - c, dy = y - c;
			const r = Math.hypot( dx, dy ) / c;
			const a = Math.atan2( dy, dx );
			const streak = 0.5 + 0.5 * Math.sin( a * 220 + Math.sin( r * 40 ) * 2.0 );
			const ring = 0.5 + 0.5 * Math.sin( r * 90 );
			const v = 0.62 + 0.3 * ( 0.6 * streak + 0.4 * ring ) + 0.04 * rnd();
			const i = ( y * S + x ) * 4;
			const b = v * 255;
			data[ i ] = b; data[ i + 1 ] = b; data[ i + 2 ] = b; data[ i + 3 ] = 255;
		}
	}
}, { repeat: 1 } );

// --- radiator fins ----------------------------------------------------
// repeat 6: 64 fins per tile -> ~2.6 mm fins across a 1 m core.
TEX.radiator = drawTexture( 256, ( ctx, S ) => {
	ctx.fillStyle = '#141517';
	ctx.fillRect( 0, 0, S, S );
	const n = 64, w = S / n;
	for ( let i = 0; i < n; i ++ ) {
		const x = i * w;
		const g = ctx.createLinearGradient( x, 0, x + w, 0 );
		g.addColorStop( 0.0, '#0d0e0f' );
		g.addColorStop( 0.3, '#4c5054' );
		g.addColorStop( 0.5, '#7d8286' );
		g.addColorStop( 0.7, '#464a4e' );
		g.addColorStop( 1.0, '#0d0e0f' );
		ctx.fillStyle = g;
		ctx.fillRect( x, 0, w + 1, S );
	}
	ctx.globalAlpha = 0.18;
	ctx.fillStyle = '#000000';
	for ( let y = 0; y < S; y += 8 ) ctx.fillRect( 0, y, S, 2 );
	ctx.globalAlpha = 1;
}, { srgb: true, repeat: 6 } );

// --- honeycomb grille -------------------------------------------------
// repeat 6 on normalised UVs; alphaTest cuts the hex holes.  The hexagons
// are stretched a hair so 7 columns x 8 rows tile a square exactly.
TEX.mesh = drawTexture( 256, ( ctx, S ) => {
	ctx.clearRect( 0, 0, S, S );
	const cols = 7, rows = 8;
	const w = S / cols, h = S / rows;
	const a = w / 2, b = 2 * h / 3;
	const pts = [ [ 0, - b ], [ a, - b / 2 ], [ a, b / 2 ], [ 0, b ], [ - a, b / 2 ], [ - a, - b / 2 ] ];
	ctx.strokeStyle = '#0a0b0c';
	ctx.lineWidth = 3.4;
	ctx.lineJoin = 'round';
	for ( let row = - 1; row <= rows; row ++ ) {
		for ( let col = - 1; col <= cols; col ++ ) {
			const cx = col * w + ( row & 1 ? w / 2 : 0 );
			const cy = row * h;
			ctx.beginPath();
			for ( let k = 0; k < 6; k ++ ) {
				const px = cx + pts[ k ][ 0 ], py = cy + pts[ k ][ 1 ];
				if ( k === 0 ) ctx.moveTo( px, py ); else ctx.lineTo( px, py );
			}
			ctx.closePath();
			ctx.stroke();
		}
	}
}, { srgb: true, repeat: 6 } );

/* ------------------------------------------------------------------ */
/* thermal ramp — one source of truth for GLSL and JS                   */
/* ------------------------------------------------------------------ */

const THERMAL_STOPS = [
	[ 0.00, 0.02, 0.05, 0.35 ],   // deep blue
	[ 0.20, 0.25, 0.05, 0.65 ],   // violet
	[ 0.40, 0.75, 0.05, 0.65 ],   // magenta
	[ 0.60, 1.00, 0.30, 0.05 ],   // orange
	[ 0.80, 1.00, 0.85, 0.10 ],   // yellow
	[ 1.00, 1.00, 1.00, 0.95 ],   // near white
];

function sampleStops( stops, t, out ) {
	let i = 1;
	while ( i < stops.length - 1 && t > stops[ i ][ 0 ] ) i ++;
	const a = stops[ i - 1 ], b = stops[ i ];
	const f = clamp01( ( t - a[ 0 ] ) / Math.max( 1e-6, b[ 0 ] - a[ 0 ] ) );
	out.setRGB(
		lerp( a[ 1 ], b[ 1 ], f ),
		lerp( a[ 2 ], b[ 2 ], f ),
		lerp( a[ 3 ], b[ 3 ], f ),
		THREE.LinearSRGBColorSpace
	);
	return out;
}

// Legend colour for a normalised heat value.  The ramp is linear radiance,
// matching the shader, so getStyle() renders the same hue the GPU shows.
export function heatPalette( t ) {
	return sampleStops( THERMAL_STOPS, clamp01( t ), new THREE.Color() );
}

const THERMAL_GLSL = ( () => {
	const f = ( n ) => n.toFixed( 4 );
	let s = 'vec3 heatRamp( float t ) {\n';
	s += '\tt = clamp( t, 0.0, 1.0 );\n';
	s += '\tvec3 c = vec3( ' + THERMAL_STOPS[ 0 ].slice( 1 ).map( f ).join( ', ' ) + ' );\n';
	for ( let i = 1; i < THERMAL_STOPS.length; i ++ ) {
		const a = THERMAL_STOPS[ i - 1 ], b = THERMAL_STOPS[ i ];
		s += '\tif ( t > ' + f( a[ 0 ] ) + ' ) c = mix( vec3( ' + a.slice( 1 ).map( f ).join( ', ' ) +
			' ), vec3( ' + b.slice( 1 ).map( f ).join( ', ' ) + ' ), ( t - ' + f( a[ 0 ] ) +
			' ) / ' + f( b[ 0 ] - a[ 0 ] ) + ' );\n';
	}
	s += '\treturn c;\n}\n';
	return s;
} )();

/* ------------------------------------------------------------------ */
/* effect shader patch                                                   */
/* ------------------------------------------------------------------ */

const FX_VERSION = 'm4-fx-v1';

const FX_VERT = `
attribute float aHeat;
varying float vHeatFx;
`;

const FX_FRAG_DECL = `
uniform float uFade;
uniform float uXray;
uniform vec3 uXrayColor;
uniform float uHeat;
uniform float uHeatLevel;
uniform float uGlow;
uniform float uPower;
uniform vec3 uPowerColor;
uniform float uHi;
uniform float uShade;
varying float vHeatFx;

${THERMAL_GLSL}

vec3 fxBlackbody( float t ) {
	t = clamp( t, 0.0, 1.0 );
	if ( t < 0.35 ) return vec3( 0.0 );
	if ( t < 0.50 ) return mix( vec3( 0.0 ), vec3( 0.55, 0.02, 0.0 ), ( t - 0.35 ) / 0.15 );
	if ( t < 0.75 ) return mix( vec3( 0.55, 0.02, 0.0 ), vec3( 1.0, 0.35, 0.02 ), ( t - 0.50 ) / 0.25 );
	return mix( vec3( 1.0, 0.35, 0.02 ), vec3( 1.0, 0.95, 0.85 ), ( t - 0.75 ) / 0.25 );
}
`;

// Runs in linear space, after opaque_fragment (so alpha is still writable)
// and before tone mapping.
const FX_FRAG = `
{
	gl_FragColor.rgb *= 1.0 - 0.80 * uShade;

	float fxLum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );

	gl_FragColor.rgb += fxBlackbody( vHeatFx * uGlow );

	vec3 fxThermal = heatRamp( clamp( vHeatFx * uHeatLevel, 0.0, 1.0 ) );
	fxThermal *= 0.55 + 0.6 * fxLum;
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fxThermal, uHeat );

	gl_FragColor.rgb = mix( gl_FragColor.rgb, uPowerColor * ( 0.45 + 0.9 * fxLum ), 0.72 * uPower );

	gl_FragColor.rgb = mix( gl_FragColor.rgb, gl_FragColor.rgb * 1.15 + vec3( 0.10, 0.03, 0.01 ), uHi );

	float fxFres = 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) );
	gl_FragColor.rgb = mix( gl_FragColor.rgb, uXrayColor, uXray );
	gl_FragColor.a = mix( gl_FragColor.a, 0.045 + 0.8 * pow( fxFres, 2.4 ), uXray );

	gl_FragColor.a *= 1.0 - uFade;
}
`;

function makeFxUniforms() {
	return {
		uFade: { value: 0 },
		uXray: { value: 0 },
		uXrayColor: { value: new THREE.Color( '#1d4f8f' ) },
		uHeat: { value: 0 },
		uHeatLevel: { value: 0 },
		uGlow: { value: 0 },
		uPower: { value: 0 },
		uPowerColor: { value: new THREE.Color( '#ff7a1a' ) },
		uHi: { value: 0 },
		uShade: { value: 0 },
	};
}

// One patch for every material and every clone; the constant cache key lets
// three share one program across all of them.
export function patch( mat ) {
	if ( ! mat.userData.base ) {
		mat.userData.base = { transparent: mat.transparent, depthWrite: mat.depthWrite };
	}
	mat.userData.fx = makeFxUniforms();

	mat.onBeforeCompile = ( shader ) => {
		const fx = mat.userData.fx;
		shader.uniforms.uFade = fx.uFade;
		shader.uniforms.uXray = fx.uXray;
		shader.uniforms.uXrayColor = fx.uXrayColor;
		shader.uniforms.uHeat = fx.uHeat;
		shader.uniforms.uHeatLevel = fx.uHeatLevel;
		shader.uniforms.uGlow = fx.uGlow;
		shader.uniforms.uPower = fx.uPower;
		shader.uniforms.uPowerColor = fx.uPowerColor;
		shader.uniforms.uHi = fx.uHi;
		shader.uniforms.uShade = fx.uShade;

		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\n' + FX_VERT )
			.replace( '#include <begin_vertex>', '#include <begin_vertex>\nvHeatFx = aHeat;' );

		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', '#include <common>\n' + FX_FRAG_DECL )
			.replace( '#include <opaque_fragment>', '#include <opaque_fragment>\n' + FX_FRAG );
	};

	mat.customProgramCacheKey = () => FX_VERSION;
	return mat;
}

// mat.clone() JSON-copies userData, which would turn the uniform objects into
// dead plain objects.  Rebuild them fresh; textures stay shared.
export function cloneMaterial( mat ) {
	const c = mat.clone();
	const base = mat.userData && mat.userData.base;
	c.userData = {
		base: base
			? { transparent: base.transparent, depthWrite: base.depthWrite }
			: { transparent: c.transparent, depthWrite: c.depthWrite },
	};
	return patch( c );
}

// Sets only the keys given and keeps the render state honest.  No needsUpdate:
// blending and the render list are picked from material.transparent at draw
// time, and the alpha override happens after opaque_fragment, so a material
// compiled as opaque still fades correctly.
export function setFx( mat, o ) {
	const fx = mat.userData && mat.userData.fx;
	if ( ! fx ) return;

	if ( o.fade !== undefined ) fx.uFade.value = o.fade;
	if ( o.xray !== undefined ) fx.uXray.value = o.xray;
	if ( o.heat !== undefined ) fx.uHeat.value = o.heat;
	if ( o.heatLevel !== undefined ) fx.uHeatLevel.value = o.heatLevel;
	if ( o.glow !== undefined ) fx.uGlow.value = o.glow;
	if ( o.power !== undefined ) fx.uPower.value = o.power;
	if ( o.hi !== undefined ) fx.uHi.value = o.hi;
	if ( o.powerColor !== undefined ) {
		const c = fx.uPowerColor.value;
		if ( o.powerColor && o.powerColor.isColor ) c.copy( o.powerColor );
		else c.set( o.powerColor );
	}
	// Emissive lamps and glass must not be darkened.
	if ( ! mat.userData.noShade && o.shade !== undefined ) fx.uShade.value = o.shade;

	const base = mat.userData.base;
	const fade = fx.uFade.value, xray = fx.uXray.value;
	const wantTransparent = base.transparent || fade > 0.001 || xray > 0.001;
	const wantDepthWrite = base.depthWrite && ! ( fade > 0.5 || xray > 0.5 );
	if ( mat.transparent !== wantTransparent ) mat.transparent = wantTransparent;
	if ( mat.depthWrite !== wantDepthWrite ) mat.depthWrite = wantDepthWrite;
}

/* ------------------------------------------------------------------ */
/* materials                                                            */
/* ------------------------------------------------------------------ */

export const M = {
	// paint
	paint: new THREE.MeshPhysicalMaterial( {
		color: 0x0c4a9e, metalness: 0.72, roughness: 0.36,
		clearcoat: 1, clearcoatRoughness: 0.04,
		normalMap: TEX.flake, normalScale: new THREE.Vector2( 0.35, 0.35 ),
	} ),
	paintInner: new THREE.MeshStandardMaterial( {
		color: 0x082f66, metalness: 0.45, roughness: 0.72,
	} ),
	carbon: new THREE.MeshPhysicalMaterial( {
		color: 0xffffff,
		map: carbonMaps.map,
		roughnessMap: carbonMaps.roughnessMap,   // carries the actual 0.36..0.68
		normalMap: carbonMaps.normalMap,
		normalScale: new THREE.Vector2( 0.8, 0.8 ),
		metalness: 0.35, roughness: 1.0,
		clearcoat: 1, clearcoatRoughness: 0.06,
	} ),

	// blacks and rubbers
	glossBlack: new THREE.MeshStandardMaterial( { color: 0x0a0b0d, metalness: 0.2, roughness: 0.12 } ),
	satinBlack: new THREE.MeshStandardMaterial( { color: 0x17181b, metalness: 0.1, roughness: 0.55 } ),
	softBlack: new THREE.MeshStandardMaterial( {
		color: 0x1a1b1e, metalness: 0.0, roughness: 0.8,
		normalMap: TEX.soft, normalScale: new THREE.Vector2( 0.5, 0.5 ),
	} ),
	tyre: new THREE.MeshStandardMaterial( { color: 0x1b1c1e, metalness: 0.0, roughness: 0.86 } ),
	rubber: new THREE.MeshStandardMaterial( { color: 0x202124, metalness: 0.0, roughness: 0.9 } ),

	// body-in-white
	ecoat: new THREE.MeshStandardMaterial( { color: 0xb9bdc0, metalness: 0.25, roughness: 0.5 } ),
	ecoatDark: new THREE.MeshStandardMaterial( { color: 0x8d9398, metalness: 0.25, roughness: 0.55 } ),

	// metals
	castAlu: new THREE.MeshStandardMaterial( {
		color: 0xaeb3b8, metalness: 0.85, roughness: 0.52,
		normalMap: TEX.castGrain, normalScale: new THREE.Vector2( 0.22, 0.22 ),
	} ),
	machinedAlu: new THREE.MeshStandardMaterial( { color: 0xd6dade, metalness: 1.0, roughness: 0.24 } ),
	brushedAlu: new THREE.MeshPhysicalMaterial( {
		color: 0xc9cdd1, metalness: 1.0, roughness: 0.34,
		roughnessMap: TEX.brushed,
		anisotropy: 0.85, anisotropyRotation: 0.0,
	} ),
	steel: new THREE.MeshStandardMaterial( { color: 0xa9adb2, metalness: 1.0, roughness: 0.3 } ),
	darkSteel: new THREE.MeshStandardMaterial( { color: 0x5a5e63, metalness: 1.0, roughness: 0.42 } ),
	polishedSteel: new THREE.MeshStandardMaterial( { color: 0xcdd1d5, metalness: 1.0, roughness: 0.12 } ),
	castIron: new THREE.MeshStandardMaterial( { color: 0x5b5c5e, metalness: 0.6, roughness: 0.72 } ),
	discIron: new THREE.MeshStandardMaterial( {
		color: 0x8f9194, metalness: 0.8, roughness: 0.36,
		roughnessMap: TEX.disc,
	} ),
	blackSteel: new THREE.MeshStandardMaterial( { color: 0x1b1d20, metalness: 0.6, roughness: 0.45 } ),
	forgedRim: new THREE.MeshStandardMaterial( { color: 0x26282b, metalness: 0.7, roughness: 0.33 } ),
	rimCut: new THREE.MeshStandardMaterial( { color: 0xd8dce0, metalness: 1.0, roughness: 0.2 } ),
	caliperBlue: new THREE.MeshPhysicalMaterial( {
		color: 0x1257b8, metalness: 0.15, roughness: 0.3,
		clearcoat: 1, clearcoatRoughness: 0.06,
	} ),
	gold: new THREE.MeshStandardMaterial( { color: 0xc9a24a, metalness: 1.0, roughness: 0.3 } ),
	copper: new THREE.MeshStandardMaterial( { color: 0xb8693d, metalness: 1.0, roughness: 0.32 } ),
	bronze: new THREE.MeshStandardMaterial( { color: 0x9c7a45, metalness: 1.0, roughness: 0.38 } ),
	titanium: new THREE.MeshStandardMaterial( { color: 0x8f8a84, metalness: 1.0, roughness: 0.4 } ),
	zinc: new THREE.MeshStandardMaterial( { color: 0xb9ae86, metalness: 0.8, roughness: 0.45 } ),
	heatShield: new THREE.MeshStandardMaterial( {
		color: 0xd5d8da, metalness: 1.0, roughness: 0.24,
		normalMap: TEX.dimple, normalScale: new THREE.Vector2( 0.9, 0.9 ),
	} ),
	exhaustSteel: new THREE.MeshStandardMaterial( { color: 0x9a938b, metalness: 0.95, roughness: 0.34 } ),
	ceramic: new THREE.MeshStandardMaterial( { color: 0xc9c6bd, metalness: 0.0, roughness: 0.9 } ),

	// accent paints
	springBlue: new THREE.MeshStandardMaterial( { color: 0x1c4f9c, metalness: 0.35, roughness: 0.42 } ),
	springRed: new THREE.MeshStandardMaterial( { color: 0xb3261e, metalness: 0.35, roughness: 0.42 } ),
	red: new THREE.MeshStandardMaterial( { color: 0xc3261c, metalness: 0.05, roughness: 0.45 } ),
	yellow: new THREE.MeshStandardMaterial( { color: 0xe0b400, metalness: 0.05, roughness: 0.5 } ),
	orange: new THREE.MeshStandardMaterial( { color: 0xe2711d, metalness: 0.05, roughness: 0.5 } ),
	friction: new THREE.MeshStandardMaterial( { color: 0x6d4b32, metalness: 0.0, roughness: 0.95 } ),
	padMetal: new THREE.MeshStandardMaterial( { color: 0x7a6a5a, metalness: 0.3, roughness: 0.7 } ),

	// glass and lamps
	glass: new THREE.MeshStandardMaterial( {
		color: 0x0f1a20, transparent: true, opacity: 0.34,
		roughness: 0.03, metalness: 0.0, envMapIntensity: 2.4,
		side: THREE.FrontSide, depthWrite: false,
	} ),
	glassClear: new THREE.MeshStandardMaterial( {
		color: 0xdfeaf0, transparent: true, opacity: 0.16,
		roughness: 0.05, metalness: 0.0, envMapIntensity: 2.0,
		side: THREE.FrontSide, depthWrite: false,
	} ),
	lens: new THREE.MeshStandardMaterial( {
		color: 0xeef4f8, transparent: true, opacity: 0.2,
		roughness: 0.05, metalness: 0.0, envMapIntensity: 2.0, depthWrite: false,
	} ),
	lensRed: new THREE.MeshPhysicalMaterial( {
		color: 0xb0101a, transparent: true, opacity: 0.82,
		roughness: 0.08, metalness: 0.0,
		clearcoat: 1, clearcoatRoughness: 0.05,
		emissive: 0xff2015, emissiveIntensity: 0.35,
		depthWrite: false,
	} ),
	ledWhite: new THREE.MeshStandardMaterial( {
		color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.4,
	} ),
	ledRed: new THREE.MeshStandardMaterial( {
		color: 0xffffff, emissive: 0xff1a1a, emissiveIntensity: 1.6, roughness: 0.4,
	} ),
	// uShade is a lighting effect: these materials keep their own brightness.
	// The flags are set below, once every material has been patched.

	// cabin
	leather: new THREE.MeshStandardMaterial( {
		color: 0x17181a, metalness: 0.0, roughness: 0.6,
		normalMap: TEX.leather, normalScale: new THREE.Vector2( 0.55, 0.55 ),
	} ),
	leatherBlue: new THREE.MeshStandardMaterial( {
		color: 0x1d3c70, metalness: 0.0, roughness: 0.6,
		normalMap: TEX.leather, normalScale: new THREE.Vector2( 0.55, 0.55 ),
	} ),
	alcantara: new THREE.MeshPhysicalMaterial( {
		color: 0x1f2023, metalness: 0.0, roughness: 0.92,
		sheen: 0.7, sheenRoughness: 0.85, sheenColor: new THREE.Color( 0x8a9099 ),
	} ),
	stitch: new THREE.MeshStandardMaterial( { color: 0x7fa8d8, metalness: 0.0, roughness: 0.8 } ),
	carpet: new THREE.MeshStandardMaterial( { color: 0x1c1d20, metalness: 0.0, roughness: 1.0 } ),
	// emissiveMap (and emissive) are assigned by the cockpit module once the
	// screen texture exists; until then the panel stays dark.
	screen: new THREE.MeshStandardMaterial( {
		color: 0x050607, metalness: 0.1, roughness: 0.08,
		emissive: 0x000000, emissiveIntensity: 1.0,
	} ),
	plasticGrey: new THREE.MeshStandardMaterial( { color: 0x4a4d52, metalness: 0.05, roughness: 0.6 } ),
	wire: new THREE.MeshStandardMaterial( { color: 0x23262b, metalness: 0.1, roughness: 0.7 } ),
	radiator: new THREE.MeshStandardMaterial( {
		color: 0xffffff, map: TEX.radiator, metalness: 0.8, roughness: 0.5,
	} ),
	mesh: new THREE.MeshStandardMaterial( {
		color: 0xffffff, map: TEX.mesh, alphaTest: 0.5,
		metalness: 0.4, roughness: 0.6, side: THREE.DoubleSide,
	} ),
};

for ( const key of Object.keys( M ) ) patch( M[ key ] );

// Materials that must ignore the interior shade channel (see setFx).
for ( const key of [ 'glass', 'glassClear', 'lens', 'lensRed', 'ledWhite', 'ledRed' ] ) {
	M[ key ].userData.noShade = true;
}

/* ------------------------------------------------------------------ */
/* procedural photo studio                                              */
/* ------------------------------------------------------------------ */

// Vertical gradient of the room, linear radiance: floor warm grey 0.55,
// a dark horizon band 0.16, walls 0.32, ceiling 0.5.
const ROOM_STOPS = [
	[ 0.00, 0.55, 0.52, 0.47 ],
	[ 0.30, 0.55, 0.52, 0.47 ],
	[ 0.44, 0.16, 0.16, 0.17 ],
	[ 0.50, 0.16, 0.16, 0.17 ],
	[ 0.60, 0.32, 0.32, 0.33 ],
	[ 0.80, 0.32, 0.32, 0.33 ],
	[ 1.00, 0.50, 0.50, 0.50 ],
];

export function createEnvironment( renderer ) {
	const scene = new THREE.Scene();
	const kill = [];

	// --- gradient room --------------------------------------------------
	const roomGeo = new THREE.SphereGeometry( 24, 64, 40 );
	const pos = roomGeo.attributes.position;
	const col = new Float32Array( pos.count * 3 );
	const c = new THREE.Color();
	for ( let i = 0; i < pos.count; i ++ ) {
		const t = ( pos.getY( i ) / 24 + 1 ) * 0.5;   // 0 floor, 0.5 horizon, 1 ceiling
		sampleStops( ROOM_STOPS, t, c );
		col[ i * 3 ] = c.r; col[ i * 3 + 1 ] = c.g; col[ i * 3 + 2 ] = c.b;
	}
	roomGeo.setAttribute( 'color', new THREE.BufferAttribute( col, 3 ) );
	const roomMat = new THREE.MeshBasicMaterial( {
		vertexColors: true, side: THREE.BackSide, toneMapped: false, depthWrite: false,
	} );
	const room = new THREE.Mesh( roomGeo, roomMat );
	room.name = 'studio-room';
	scene.add( room );
	kill.push( roomGeo, roomMat );

	// --- softboxes (colours above 1, tone mapping off) -------------------
	function softbox( w, h, r, g, b, name ) {
		const geo = new THREE.PlaneGeometry( w, h );
		const mat = new THREE.MeshBasicMaterial( {
			color: new THREE.Color( r, g, b ), side: THREE.DoubleSide, toneMapped: false,
		} );
		const mesh = new THREE.Mesh( geo, mat );
		mesh.name = name;
		scene.add( mesh );
		kill.push( geo, mat );
		return mesh;
	}

	// key: 4 m x 1.4 m overhead, running along the car's length, intensity 9
	const key = softbox( 4.0, 1.4, 9.0, 8.9, 8.6, 'softbox-key' );
	key.position.set( 0, 4.2, 0 );
	key.rotation.x = - Math.PI / 2;

	// two long narrow side strips at 35 degrees height, intensity 6
	const elev = THREE.MathUtils.degToRad( 35 );
	const dist = 7.0;
	for ( const s of [ - 1, 1 ] ) {
		const strip = softbox( 6.0, 0.55, 6.0, 6.0, 6.0, 'softbox-side' );
		strip.position.set( 0, dist * Math.sin( elev ), s * dist * Math.cos( elev ) );
		strip.lookAt( 0, 0.8, 0 );
	}

	// one large soft front-left panel, intensity 3
	const fill = softbox( 3.6, 3.6, 3.0, 3.0, 3.0, 'softbox-front-left' );
	fill.position.set( 5.4, 2.4, - 5.2 );
	fill.lookAt( 0, 0.7, 0 );

	// --- thin dark separators: crisp edges in the reflections ------------
	function bar( w, h, d, x, y, z, name ) {
		const geo = new THREE.BoxGeometry( w, h, d );
		const mat = new THREE.MeshBasicMaterial( { color: 0x050505, toneMapped: false } );
		const mesh = new THREE.Mesh( geo, mat );
		mesh.position.set( x, y, z );
		mesh.name = name;
		scene.add( mesh );
		kill.push( geo, mat );
		return mesh;
	}
	bar( 0.07, 0.06, 3.0, - 2.12, 4.14, 0, 'seam-key-l' );
	bar( 0.07, 0.06, 3.0, 2.12, 4.14, 0, 'seam-key-r' );
	bar( 4.4, 0.06, 0.07, 0, 4.14, - 0.82, 'seam-key-b' );
	bar( 4.4, 0.06, 0.07, 0, 4.14, 0.82, 'seam-key-f' );
	for ( const s of [ - 1, 1 ] ) {
		for ( const x of [ - 4.5, 0, 4.5 ] ) {
			bar( 0.09, 7.0, 0.09, x, 3.0, s * 8.0, 'seam-wall' );
		}
	}

	// --- PMREM -----------------------------------------------------------
	const pmrem = new THREE.PMREMGenerator( renderer );
	const rt = pmrem.fromScene( scene, 0.02 );   // small blur sigma
	pmrem.dispose();

	// dispose helpers: the temporary studio is only needed for the capture
	for ( const d of kill ) d.dispose();

	const tex = rt.texture;
	tex.userData.pmremTarget = rt;   // let the owner release the GPU target
	return tex;
}
