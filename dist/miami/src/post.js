import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const clamp01 = ( x ) => ( x < 0 ? 0 : x > 1 ? 1 : x );

/*
 * Final composite: radial motion blur + chromatic aberration + Khronos PBR
 * Neutral tone mapping + cinematic grade + vignette + dither + hit flash + fade.
 *
 * Everything is done in ONE pass on the linear HDR buffer, and the linear ->
 * sRGB transfer is written by hand here. The material is a raw ShaderMaterial
 * without <colorspace_fragment>, so three never converts a second time.
 */
const FinalShader = {
	name: 'MiamiVelocityFinal',

	uniforms: {
		tDiffuse: { value: null },
		uResolution: { value: new THREE.Vector2( 1, 1 ) },
		uSpeed: { value: 0 },
		uBoost: { value: 0 },
		uHit: { value: 0 },
		uTime: { value: 0 },
		uFade: { value: 0 },
		uExposure: { value: 1.12 },
		uVignette: { value: 0.22 },
		uBlurScale: { value: 1.0 },
	},

	vertexShader: /* glsl */`
		varying vec2 vUv;

		void main() {
			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
		}
	`,

	fragmentShader: /* glsl */`
		uniform sampler2D tDiffuse;
		uniform vec2 uResolution;
		uniform float uSpeed;
		uniform float uBoost;
		uniform float uHit;
		uniform float uTime;
		uniform float uFade;
		uniform float uExposure;
		uniform float uVignette;
		uniform float uBlurScale;

		varying vec2 vUv;

		// ------------------------------------------------------------------ utils
		float hash12( vec2 p ) {
			vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
			p3 += dot( p3, p3.yzx + 33.33 );
			return fract( ( p3.x + p3.y ) * p3.z );
		}

		// Khronos PBR Neutral tone mapper (glTF sample renderer reference).
		// Hue preserving: only the peak channel is compressed and the colour is
		// desaturated towards that new peak, so the orange car and the pastel
		// facades keep their saturated colour instead of drifting to white.
		vec3 neutralToneMapping( vec3 color ) {
			const float startCompression = 0.8 - 0.04;
			const float desaturation = 0.15;
			float x = min( color.r, min( color.g, color.b ) );
			float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
			color -= offset;
			float peak = max( color.r, max( color.g, color.b ) );
			if ( peak < startCompression ) return color;
			float d = 1.0 - startCompression;
			float newPeak = 1.0 - d * d / ( peak + d - startCompression );
			color *= newPeak / peak;
			float g = 1.0 - 1.0 / ( desaturation * ( peak - newPeak ) + 1.0 );
			color = mix( color, vec3( newPeak ), g );
			return color;
		}

		// Very mild filmic toe: 1.06 contrast pivoted at middle grey 0.18 in
		// linear space, applied before the tone curve so the shadows keep a
		// little density without crushing the pastel midtones.
		vec3 filmicToe( vec3 color, float pivot, float contrast ) {
			color = ( color - pivot ) * contrast + pivot;
			return max( color, vec3( 0.0 ) );
		}

		vec3 toneMap( vec3 color, float exposure ) {
			color = max( color, vec3( 0.0 ) ) * exposure;
			color = filmicToe( color, 0.18, 1.06 );
			color = neutralToneMapping( color );
			return clamp( color, 0.0, 1.0 );
		}

		vec3 linearToSRGB( vec3 c ) {
			c = max( c, vec3( 0.0 ) );
			vec3 lo = c * 12.92;
			vec3 hi = 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055;
			return mix( lo, hi, step( vec3( 0.0031308 ), c ) );
		}

		// 8 tap radial (zoom) blur. toVP points from the pixel at the vanishing
		// point, so every tap is a previous position of the content: the correct
		// forward smear for a camera driving into the screen.
		vec3 radialBlur( sampler2D tex, vec2 uv, vec2 toVP, float amount, float ca ) {
			vec3 acc = vec3( 0.0 );
			float wsum = 0.0;
			for ( int i = 0; i < 8; i ++ ) {
				float t = float( i ) / 7.0;
				float w = 1.0 - 0.55 * t;
				vec2 g = uv + toVP * ( t * amount );
				if ( ca > 0.00001 ) {
					acc.r += texture2D( tex, g + toVP * ca ).r * w;
					acc.g += texture2D( tex, g ).g * w;
					acc.b += texture2D( tex, g - toVP * ca ).b * w;
				} else {
					acc += texture2D( tex, g ).rgb * w;
				}
				wsum += w;
			}
			return acc / wsum;
		}

		void main() {
			vec2 uv = vUv;
			vec2 res = max( uResolution, vec2( 1.0 ) );
			vec2 asp = vec2( res.x / res.y, 1.0 );

			// ---------------------------------------------------- blur masks
			vec2 vp = vec2( 0.5, 0.52 );
			vec2 toVP = vp - uv;
			float dist = length( toVP * asp );

			// the car (bottom centre ellipse) and the vanishing point stay sharp
			vec2 carP = ( uv - vec2( 0.5, 0.35 ) ) / vec2( 0.25, 0.33 );
			float carMask = smoothstep( 1.0, 1.4, length( carP ) );
			float centreMask = smoothstep( 0.04, 0.30, dist );
			float mask = carMask * centreMask;

			float speed = clamp( uSpeed, 0.0, 1.0 );
			float boost = clamp( uBoost, 0.0, 1.0 );
			float strength = clamp( speed * speed * 0.75 + boost * 0.30, 0.0, 1.0 );
			float amount = strength * mask * 0.030 * uBlurScale;

			// ---------------------------------------------------- chromatic aberration
			float edge = smoothstep( 0.20, 0.70, length( ( uv - 0.5 ) * asp ) );
			float ca = boost * edge * 0.0025 * uBlurScale;

			vec3 col;
			if ( amount < 0.00005 && ca < 0.00005 ) {
				col = texture2D( tDiffuse, uv ).rgb;
			} else {
				col = radialBlur( tDiffuse, uv, toVP, amount, ca );
			}

			// ---------------------------------------------------- PBR Neutral
			col = toneMap( col, uExposure );

			// ---------------------------------------------------- cinematic grade
			float luma = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
			float highW = smoothstep( 0.35, 1.0, luma );
			col *= mix( vec3( 1.0 ), vec3( 1.045, 1.008, 0.945 ), highW ); // warm highs
			col = ( col - 0.5 ) * 1.05 + 0.5;                              // contrast
			luma = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
			col = mix( vec3( luma ), col, 1.08 );                          // saturation
			float shadowW = 1.0 - smoothstep( 0.0, 0.45, luma );
			col += vec3( -0.004, 0.003, 0.010 ) * shadowW;                 // teal lift
			col = clamp( col, 0.0, 1.0 );

			// ---------------------------------------------------- vignette
			float vig = 1.0 - uVignette * smoothstep( 0.28, 0.78, length( ( uv - 0.5 ) * asp ) );
			col *= vig;

			// ---------------------------------------------------- linear -> sRGB
			col = linearToSRGB( col );

			// ---------------------------------------------------- film dither
			col += ( hash12( gl_FragCoord.xy + fract( uTime ) * 100.0 ) - 0.5 ) / 255.0;

			// ---------------------------------------------------- hit flash
			float hit = clamp( uHit, 0.0, 1.0 );
			if ( hit > 0.001 ) {
				float pulse = 0.78 + 0.22 * sin( uTime * 42.0 );
				col = mix( col, vec3( 1.0, 0.07, 0.05 ), hit * edge * 0.55 * pulse );
				col += vec3( 0.09, 0.0, 0.0 ) * hit * 0.25;
			}

			// ---------------------------------------------------- fade to black
			col = mix( col, vec3( 0.0 ), clamp( uFade, 0.0, 1.0 ) );

			gl_FragColor = vec4( col, 1.0 );
		}
	`,
};

export function createPost( renderer, scene, camera, quality ) {
	const level = quality && Number.isFinite( quality.level ) ? quality.level : 1;

	const dbSize = renderer.getDrawingBufferSize( new THREE.Vector2() );
	const w0 = Math.max( 2, Math.floor( dbSize.x ) );
	const h0 = Math.max( 2, Math.floor( dbSize.y ) );
	const samples = level <= 0 ? 2 : 4;

	// Linear HDR target. NoColorSpace is the default: nothing converts on the
	// way in, the final pass owns the transfer curve.
	const target = new THREE.WebGLRenderTarget( w0, h0, {
		type: THREE.HalfFloatType,
		format: THREE.RGBAFormat,
		minFilter: THREE.LinearFilter,
		magFilter: THREE.LinearFilter,
		depthBuffer: true,
		stencilBuffer: false,
		samples,
	} );
	target.texture.name = 'MiamiVelocity.HDR';

	const composer = new EffectComposer( renderer, target );
	// setSize() below receives the *internal* (device pixel) resolution, so the
	// composer must not scale it by the canvas pixel ratio a second time.
	composer.setPixelRatio( 1 );
	composer.renderTarget2.samples = samples;
	composer.setSize( w0, h0 );

	const renderPass = new RenderPass( scene, camera );
	renderPass.clear = true;

	const bloom = new UnrealBloomPass( new THREE.Vector2( w0, h0 ), 0.22, 0.45, 1.6 );
	bloom.strength = 0.22;
	bloom.radius = 0.45;
	bloom.threshold = 1.6;

	const finalPass = new ShaderPass( FinalShader );
	finalPass.material.depthTest = false;
	finalPass.material.depthWrite = false;
	finalPass.renderToScreen = true;

	composer.addPass( renderPass );
	composer.addPass( bloom );
	composer.addPass( finalPass );

	const state = {
		width: w0,
		height: h0,
		level,
		prevToneMapping: renderer.toneMapping,
	};

	// Tone mapping happens in the final pass, so the scene pass must stay raw.
	renderer.toneMapping = THREE.NoToneMapping;

	function layoutBloom() {
		// UnrealBloomPass halves whatever size it is handed, so giving it the
		// full internal size already runs its bright pass / mip chain at half
		// resolution. Low quality drops it to a quarter.
		const s = state.level <= 0 ? 0.5 : 1.0;
		bloom.setSize(
			Math.max( 2, Math.round( state.width * s ) ),
			Math.max( 2, Math.round( state.height * s ) )
		);
	}

	finalPass.uniforms.uResolution.value.set( w0, h0 );
	finalPass.uniforms.uBlurScale.value = level <= 0 ? 0.6 : 1.0;
	layoutBloom();

	return {
		composer,
		renderPass,
		bloom,
		finalPass,

		render( dt, params ) {
			const p = params || {};
			const u = finalPass.uniforms;
			u.uSpeed.value = clamp01( p.speed01 || 0 );
			u.uBoost.value = clamp01( p.boost01 || 0 );
			u.uHit.value = clamp01( p.hit01 || 0 );
			u.uTime.value = p.time || 0;
			u.uFade.value = clamp01( p.fade || 0 );
			composer.render( dt );
		},

		// w/h are the internal (already device-pixel) resolution; the canvas CSS
		// size is owned by main.js and never touched here.
		setSize( w, h /*, pixelRatio – unused, internal size is absolute */ ) {
			const nw = Math.max( 2, Math.floor( w ) );
			const nh = Math.max( 2, Math.floor( h ) );
			state.width = nw;
			state.height = nh;
			composer.setSize( nw, nh );
			finalPass.uniforms.uResolution.value.set( nw, nh );
			layoutBloom();
		},

		setQuality( newLevel ) {
			const lvl = Number.isFinite( newLevel ) ? newLevel : 1;
			state.level = lvl;
			const s = lvl <= 0 ? 2 : 4;
			if ( composer.renderTarget1.samples !== s ) {
				composer.renderTarget1.samples = s;
				composer.renderTarget2.samples = s;
				// force the GL framebuffers to be rebuilt with the new sample count
				composer.renderTarget1.dispose();
				composer.renderTarget2.dispose();
			}
			finalPass.uniforms.uBlurScale.value = lvl <= 0 ? 0.6 : 1.0;
			layoutBloom();
		},

		dispose() {
			if ( typeof composer.dispose === 'function' ) composer.dispose();
			bloom.dispose();
			finalPass.dispose();
			renderer.toneMapping = state.prevToneMapping;
		},
	};
}
