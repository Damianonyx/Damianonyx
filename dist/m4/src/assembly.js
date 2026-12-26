// assembly.js — owns every component part: registration, per-part material
// instances, exploded/fitted poses, visual effects and picking.
import * as THREE from 'three';
import { cloneMaterial, setFx } from './materials.js';
import { clamp, lerp } from './geo.js';
import { CATALOG, CATALOG_BY_ID } from './catalog.js';

// Smootherstep: zero velocity at both ends, no overshoot.
export const EASE = ( t ) => {
	t = clamp( t, 0, 1 );
	return t * t * t * ( t * ( t * 6 - 15 ) + 10 );
};

// Parts outside the engine section that still carry heat.
const HEAT_IDS = new Set( [ 'half-shafts', 'differential', 'gearbox-casing', 'torque-converter' ] );

function toVec3( v ) {
	if ( Array.isArray( v ) ) return v;
	if ( v && v.isVector3 ) return [ v.x, v.y, v.z ];
	return [ 0, 0, 0 ];
}

export function createAssembly( { root, sprungRoot, parts, heatAt } ) {
	/* ------------------------------------------------------------------ */
	/* registration                                                        */
	/* ------------------------------------------------------------------ */

	const partById = new Map();
	for ( const p of parts ) {
		if ( ! p || typeof p.id !== 'string' ) throw new Error( 'assembly: part without id' );
		if ( ! CATALOG_BY_ID.has( p.id ) ) throw new Error( 'assembly: unknown part id ' + p.id );
		if ( partById.has( p.id ) ) throw new Error( 'assembly: duplicate part id ' + p.id );
		partById.set( p.id, p );
	}

	const partList = [];          // catalogue order
	const byId = new Map();
	const missing = [];
	const pickMeshes = [];
	const justFitted = [];
	const justFreed = [];
	let movingValue = 0;
	let shadowMode = 0;

	const fxOpts = {};
	const fxOptsOwn = {};
	const _heatV = new THREE.Vector3();
	const _mInv = new THREE.Matrix4();
	const _mRel = new THREE.Matrix4();
	const _mInst = new THREE.Matrix4();
	const _bx = new THREE.Box3();

	function isHeatEligible( entry ) {
		if ( entry.section === 'engine' ) return true;
		if ( entry.also && entry.also.includes( 'engine' ) ) return true;
		return HEAT_IDS.has( entry.id );
	}

	/* ------------------------------------------------------------------ */
	/* part construction                                                   */
	/* ------------------------------------------------------------------ */

	function createPart( entry, src ) {
		const part = {
			id: entry.id,
			cat: entry,
			pieces: [],
			anchor: src.anchor,
			updateFn: src.update,
			sprung: !! entry.sprung,
			open: 0,
			offset: new THREE.Vector3(),
			state: {
				fade: 0, xray: 0, heat: 0, power: 0,
				powerColor: new THREE.Color( '#ff7a1a' ), hi: 0,
				heatLevel: 0, glow: 0, shade: 0,
			},
			target: {
				fade: 0, xray: 0, heat: 0, power: 0,
				powerColor: new THREE.Color( '#ff7a1a' ), hi: 0,
				heatLevel: 0, glow: 0, shade: 0,
			},
			applied: {
				fade: - 1, xray: - 1, heat: - 1, power: - 1, hi: - 1,
				heatLevel: - 1, glow: - 1, shade: - 1, powerColor: new THREE.Color( 0, 0, 0 ),
			},
			materials: [],   // cloned fx materials, one per source material
			plain: [],       // { material, baseOpacity } for unpatched materials
			meshes: [],
			moves: [],
			moveE: [],
			homeBox: new THREE.Box3(),
			homeCenter: new THREE.Vector3(),
			shadowOn: true,
			visible: true,
			culled: false,
		};

		// Normalise moves.  'G' (or an already-expanded stage-4 move) is the
		// powertrain group move; any move whose stage differs from the part's
		// own stage is treated as a group move for section isolation.
		const moves = [];
		if ( entry.moves ) {
			for ( const m of entry.moves ) {
				let mv = null;
				if ( m === 'G' || ( m && m.group ) ) {
					mv = { v: [ 0, - 1.25, 0 ], w: [ 0, 1 ], stage: 4 };
				} else if ( m && m.v ) {
					mv = {
						v: toVec3( m.v ),
						w: ( Array.isArray( m.w ) && m.w.length >= 2 ) ? [ m.w[ 0 ], m.w[ 1 ] ] : [ 0, 1 ],
						stage: m.stage,
					};
					if ( m.vRear !== undefined ) mv.vRear = toVec3( m.vRear );
				}
				if ( ! mv ) continue;
				mv.group = ( mv.stage !== undefined && mv.stage !== entry.stage );
				moves.push( mv );
			}
		}
		part.moves = moves;
		part.moveE = new Array( moves.length ).fill( 0 );

		const cloneMap = new Map();
		const plainMap = new Map();

		function resolveMaterial( m ) {
			if ( ! m ) return m;
			if ( m.userData && m.userData.fx ) {
				if ( m.userData.own ) {
					if ( ! part.materials.includes( m ) ) part.materials.push( m );
					return m;
				}
				let c = cloneMap.get( m.uuid );
				if ( ! c ) {
					c = cloneMaterial( m );
					cloneMap.set( m.uuid, c );
					part.materials.push( c );
				}
				return c;
			}
			if ( ! plainMap.has( m.uuid ) ) {
				const rec = { material: m, baseOpacity: m.opacity, baseTransparent: m.transparent };
				plainMap.set( m.uuid, rec );
				part.plain.push( rec );
			}
			return m;
		}

		const parent = part.sprung ? sprungRoot : root;
		for ( let i = 0; i < src.pieces.length; i ++ ) {
			const sp = src.pieces[ i ];
			const piece = {
				group: sp.group,
				side: ( sp.side === undefined ) ? 0 : sp.side,
				index: i,
				offset: new THREE.Vector3(),
				homeBox: new THREE.Box3(),
			};
			piece.home = piece.homeBox;
			part.pieces.push( piece );
			parent.add( piece.group );

			piece.group.traverse( ( obj ) => {
				if ( ! obj.isMesh ) return;
				const mat = obj.material;
				if ( Array.isArray( mat ) ) {
					const arr = [];
					for ( let k = 0; k < mat.length; k ++ ) arr.push( resolveMaterial( mat[ k ] ) );
					obj.material = arr;
				} else {
					obj.material = resolveMaterial( mat );
				}
				obj.userData.partId = entry.id;
				obj.userData._castShadow = obj.castShadow;
				part.meshes.push( obj );
				pickMeshes.push( obj );
				const geo = obj.geometry;
				if ( geo && ! geo.boundingSphere && geo.attributes && geo.attributes.position ) {
					geo.computeBoundingSphere();
				}
			} );
		}

		return part;
	}

	for ( const entry of CATALOG ) {
		const src = partById.get( entry.id );
		if ( ! src ) { missing.push( entry.id ); continue; }
		const part = createPart( entry, src );
		partList.push( part );
		byId.set( entry.id, part );
	}

	// One matrix update for the whole fitted car, then static measurements.
	root.updateMatrixWorld( true );
	sprungRoot.updateMatrixWorld( true );

	function computeHome( part ) {
		part.homeBox.makeEmpty();
		for ( const piece of part.pieces ) {
			measurePiece( part, piece );
			part.homeBox.union( piece.homeBox );
		}
		part.homeBox.getCenter( part.homeCenter );
	}

	function rehome() {
		root.updateMatrixWorld( true );
		sprungRoot.updateMatrixWorld( true );
		for ( let pi = 0; pi < partList.length; pi ++ ) computeHome( partList[ pi ] );
	}

	// Fitted-extent box of one piece from its visible meshes (InstancedMesh
	// included).  piece.homeBox is always kept in car coordinates: the
	// temporary pose used by measure() is compensated for here, so the
	// result does not depend on where the piece group currently sits.
	function measurePiece( part, piece ) {
		const box = piece.homeBox;
		box.makeEmpty();
		piece.group.updateWorldMatrix( true, true );
		const parent = piece.group.parent;
		if ( parent ) _mInv.copy( parent.matrixWorld ).invert();
		else _mInv.identity();
		piece.group.traverse( ( obj ) => {
			const geo = obj.geometry;
			if ( ! obj.isMesh || ! obj.visible || ! geo || ! geo.attributes.position ) return;
			if ( ! geo.boundingBox ) geo.computeBoundingBox();
			_mRel.multiplyMatrices( _mInv, obj.matrixWorld );
			const n = obj.isInstancedMesh ? obj.count : 1;
			for ( let i = 0; i < n; i ++ ) {
				_bx.copy( geo.boundingBox );
				if ( obj.isInstancedMesh ) {
					obj.getMatrixAt( i, _mInst );
					_bx.applyMatrix4( _mInst );
				}
				box.union( _bx.applyMatrix4( _mRel ) );
			}
		} );
		// the piece may be displaced while measuring: store the fitted extent
		box.translate( _heatV.copy( piece.group.position ).negate() );
	}

	function bakeHeat( geo, matrixWorld, id ) {
		const pos = geo.attributes.position;
		const count = pos.count;
		const arr = new Float32Array( count );
		for ( let i = 0; i < count; i ++ ) {
			_heatV.fromBufferAttribute( pos, i ).applyMatrix4( matrixWorld );
			arr[ i ] = heatAt( id, _heatV.x, _heatV.y, _heatV.z );
		}
		geo.setAttribute( 'aHeat', new THREE.BufferAttribute( arr, 1 ) );
	}

	function bakePartHeat( part ) {
		for ( const mesh of part.meshes ) {
			const geo = mesh.geometry;
			if ( ! geo || ! geo.attributes || ! geo.attributes.position ) continue;
			if ( geo.attributes.aHeat ) continue;
			if ( geo.userData && geo.userData.heatBaked ) continue;
			bakeHeat( geo, mesh.matrixWorld, part.id );
			if ( ! geo.userData ) geo.userData = {};
			geo.userData.heatBaked = true;
		}
	}

	for ( const part of partList ) {
		computeHome( part );
		if ( typeof heatAt === 'function' && isHeatEligible( part.cat ) ) bakePartHeat( part );
	}

	/* ------------------------------------------------------------------ */
	/* pose                                                                */
	/* ------------------------------------------------------------------ */

	function setPose( p, d, iso ) {
		p = clamp( p, 0, 1 );
		d = clamp( d, 0, 1.2 );
		iso = clamp( iso, 0, 1 );
		// Dismantling order: outer parts (late stages) leave first, inner
		// parts follow, and everything is fully open at d = 1.
		const lag = 0.74 * ( 1 - iso );
		const boost = ( d > 1 ) ? d : 1;
		justFitted.length = 0;
		justFreed.length = 0;
		let moveSum = 0;
		const isoScale = 1 - iso;

		for ( let pi = 0; pi < partList.length; pi ++ ) {
			const part = partList[ pi ];
			const entry = part.cat;
			const moves = part.moves;
			const n = moves.length;
			let maxE = 0;

			for ( let i = 0; i < n; i ++ ) {
				const mv = moves[ i ];
				const k = ( mv.stage !== undefined ) ? mv.stage : entry.stage;
				const stageStart = ( k - 1 ) / 12;
				let s = ( p - stageStart ) * 12;
				s = clamp( s, 0, 1 );
				const w0 = mv.w[ 0 ], w1 = mv.w[ 1 ];
				const dw = w1 - w0;
				let t = ( dw < 1e-6 ) ? ( ( s < w0 ) ? 0 : 1 ) : ( s - w0 ) / dw;
				t = clamp( t, 0, 1 );
				let e = 1 - EASE( t );
				// Staggered uniform opening: t0 delays the start, ed shapes
				// the progress of the "explosion distance" for this move.
				const order = ( 12 - k ) / 11;
				const inner = 1 - w1;
				const t0 = lag * clamp( order + 0.16 * ( inner - 0.5 ), 0, 1 );
				let ed = clamp( ( d - t0 ) / ( 1 - lag ), 0, 1 );
				ed = 0.5 * ed + 0.5 * ( ed * ed * ( 3 - 2 * ed ) );
				if ( boost > 1 ) ed *= boost;
				if ( e < ed ) e = ed;
				if ( mv.group ) e *= isoScale;
				part.moveE[ i ] = e;
				if ( e > maxE ) maxE = e;
			}

			const pieces = part.pieces;
			for ( let j = 0; j < pieces.length; j ++ ) {
				const piece = pieces[ j ];
				const side = piece.side;
				const zf = ( side === 0 ) ? 1 : side;
				let ox = 0, oy = 0, oz = 0;
				for ( let i = 0; i < n; i ++ ) {
					const mv = moves[ i ];
					const v = ( mv.vRear && ( j === 2 || j === 3 ) ) ? mv.vRear : mv.v;
					const e = part.moveE[ i ];
					ox += v[ 0 ] * e;
					oy += v[ 1 ] * e;
					oz += v[ 2 ] * e * zf;
				}
				const dx = ox - piece.offset.x;
				const dy = oy - piece.offset.y;
				const dz = oz - piece.offset.z;
				piece.offset.set( ox, oy, oz );
				moveSum += Math.hypot( dx, dy, dz );
				piece.group.position.set( ox, oy, oz );
			}

			if ( pieces.length > 0 ) part.offset.copy( pieces[ 0 ].offset );
			const oldOpen = part.open;
			part.open = maxE;
			if ( oldOpen > 0.002 && maxE <= 0.002 ) justFitted.push( part.id );
			else if ( oldOpen <= 0.002 && maxE > 0.002 ) justFreed.push( part.id );
		}

		movingValue = moveSum;
	}

	/* ------------------------------------------------------------------ */
	/* visual state                                                        */
	/* ------------------------------------------------------------------ */

	function setView( id, opts ) {
		const part = byId.get( id );
		if ( ! part ) return;
		const tg = part.target;
		if ( opts.fade !== undefined ) tg.fade = opts.fade;
		if ( opts.xray !== undefined ) tg.xray = opts.xray;
		if ( opts.heat !== undefined ) tg.heat = opts.heat;
		if ( opts.power !== undefined ) tg.power = opts.power;
		if ( opts.hi !== undefined ) tg.hi = opts.hi;
		if ( opts.shade !== undefined ) tg.shade = opts.shade;
		if ( opts.powerColor !== undefined ) {
			if ( opts.powerColor && opts.powerColor.isColor ) tg.powerColor.copy( opts.powerColor );
			else tg.powerColor.set( opts.powerColor );
		}
	}

	function setHeat( id, level, glow ) {
		const part = byId.get( id );
		if ( ! part ) return;
		if ( level !== undefined ) part.target.heatLevel = level;
		if ( glow !== undefined ) part.target.glow = glow;
	}

	function update( dt, S ) {
		if ( dt < 0 ) dt = 0;
		const snapAll = ( dt === 0 );
		const f = snapAll ? 1 : ( 1 - Math.exp( - dt / 0.18 ) );

		for ( let pi = 0; pi < partList.length; pi ++ ) {
			const part = partList[ pi ];
			const st = part.state, tg = part.target, ap = part.applied;

			if ( snapAll ) {
				st.fade = tg.fade; st.xray = tg.xray; st.heat = tg.heat;
				st.power = tg.power; st.hi = tg.hi;
				st.heatLevel = tg.heatLevel; st.glow = tg.glow;
				st.shade = tg.shade;
				st.powerColor.copy( tg.powerColor );
			} else {
				st.fade = lerp( st.fade, tg.fade, f );
				st.xray = lerp( st.xray, tg.xray, f );
				st.heat = lerp( st.heat, tg.heat, f );
				st.power = lerp( st.power, tg.power, f );
				st.hi = lerp( st.hi, tg.hi, f );
				st.heatLevel = lerp( st.heatLevel, tg.heatLevel, f );
				st.glow = lerp( st.glow, tg.glow, f );
				st.shade = lerp( st.shade, tg.shade, f );
				st.powerColor.lerp( tg.powerColor, f );
			}

			let dirty = false;
			if ( Math.abs( st.fade - ap.fade ) > 1e-4 ) dirty = true;
			if ( Math.abs( st.xray - ap.xray ) > 1e-4 ) dirty = true;
			if ( Math.abs( st.heat - ap.heat ) > 1e-4 ) dirty = true;
			if ( Math.abs( st.power - ap.power ) > 1e-4 ) dirty = true;
			if ( Math.abs( st.hi - ap.hi ) > 1e-4 ) dirty = true;
			if ( Math.abs( st.heatLevel - ap.heatLevel ) > 0.004 ) dirty = true;
			if ( Math.abs( st.glow - ap.glow ) > 0.004 ) dirty = true;
			if ( Math.abs( st.shade - ap.shade ) > 0.004 ) dirty = true;
			if ( Math.abs( st.powerColor.r - ap.powerColor.r ) > 1e-4 ||
				Math.abs( st.powerColor.g - ap.powerColor.g ) > 1e-4 ||
				Math.abs( st.powerColor.b - ap.powerColor.b ) > 1e-4 ) dirty = true;

			if ( dirty ) {
				fxOpts.fade = st.fade;
				fxOpts.xray = st.xray;
				fxOpts.heat = st.heat;
				fxOpts.power = st.power;
				fxOpts.powerColor = st.powerColor;
				fxOpts.hi = st.hi;
				fxOpts.heatLevel = st.heatLevel;
				fxOpts.glow = st.glow;
				fxOpts.shade = st.shade;
				fxOptsOwn.fade = st.fade;
				fxOptsOwn.xray = st.xray;
				fxOptsOwn.heat = st.heat;
				fxOptsOwn.power = st.power;
				fxOptsOwn.powerColor = st.powerColor;
				fxOptsOwn.hi = st.hi;
				fxOptsOwn.heatLevel = st.heatLevel;
				fxOptsOwn.shade = st.shade;
				for ( let mi = 0; mi < part.materials.length; mi ++ ) {
					const mat = part.materials[ mi ];
					setFx( mat, ( mat.userData && mat.userData.own ) ? fxOptsOwn : fxOpts );
				}

				const op = 1 - st.fade;
				for ( let mi = 0; mi < part.plain.length; mi ++ ) {
					const rec = part.plain[ mi ];
					if ( rec.material.userData && rec.material.userData.ownOpacity ) continue;
					rec.material.transparent = rec.baseTransparent || st.fade > 0.001;
					rec.material.opacity = rec.baseOpacity * op;
				}

				ap.fade = st.fade; ap.xray = st.xray; ap.heat = st.heat;
				ap.power = st.power; ap.hi = st.hi;
				ap.heatLevel = st.heatLevel; ap.glow = st.glow;
				ap.shade = st.shade;
				ap.powerColor.copy( st.powerColor );
			}

			const vis = st.fade < 0.995 && ! part.culled;
			if ( vis !== part.visible ) {
				part.visible = vis;
				for ( let j = 0; j < part.pieces.length; j ++ ) part.pieces[ j ].group.visible = vis;
			}

			const wantShadow = st.fade < 0.3 && st.xray < 0.3 && ( shadowMode === 0 || part.cat.inner === false );
			if ( wantShadow !== part.shadowOn ) {
				part.shadowOn = wantShadow;
				for ( let mi = 0; mi < part.meshes.length; mi ++ ) {
					const mesh = part.meshes[ mi ];
					mesh.castShadow = wantShadow ? mesh.userData._castShadow : false;
				}
			}

			if ( vis && part.updateFn && S != null ) part.updateFn( S, dt );
		}
	}

	function snap() { update( 0, undefined ); }

	function setCulled( id, on ) {
		const part = byId.get( id );
		if ( ! part ) return;
		part.culled = !! on;
	}

	function setShadowMode( mode ) { shadowMode = ( mode === 1 ) ? 1 : 0; }

	/* ------------------------------------------------------------------ */
	/* measurement                                                         */
	/* ------------------------------------------------------------------ */

	// Moving pieces sit at the origin until their first update, so the home
	// boxes measured at registration can be wrong for them.  Pose every part
	// once at the given simulation state, then re-measure the fitted extents.
	function measure( S ) {
		for ( let pi = 0; pi < partList.length; pi ++ ) {
			const part = partList[ pi ];
			if ( part.updateFn ) part.updateFn( S, 0 );
		}
		rehome();
	}

	/* ------------------------------------------------------------------ */
	/* queries                                                             */
	/* ------------------------------------------------------------------ */

	function bounds( ids, target ) {
		target.makeEmpty();
		for ( let i = 0; i < ids.length; i ++ ) {
			const part = byId.get( ids[ i ] );
			if ( ! part ) continue;
			for ( let j = 0; j < part.pieces.length; j ++ ) {
				const piece = part.pieces[ j ];
				_bx.copy( piece.homeBox ).translate( piece.offset );
				target.union( _bx );
			}
		}
		return target;
	}

	function anchorWorld( id, target ) {
		const part = byId.get( id );
		if ( ! part || part.pieces.length === 0 ) return target;
		target.copy( part.anchor ).add( part.pieces[ 0 ].offset );
		if ( part.sprung ) target.applyMatrix4( sprungRoot.matrix );
		return target;
	}

	function pick( raycaster ) {
		const hits = raycaster.intersectObjects( pickMeshes, false );
		let xrayId = null;
		for ( let i = 0; i < hits.length; i ++ ) {
			const obj = hits[ i ].object;
			const id = obj.userData.partId;
			const part = byId.get( id );
			if ( ! part || ! part.visible ) continue;
			const st = part.state;
			if ( st.fade >= 0.5 ) continue;
			if ( st.xray <= 0.5 ) return id;
			if ( xrayId === null ) xrayId = id;
		}
		return xrayId;
	}

	function homeCenter( id ) {
		const part = byId.get( id );
		return part ? part.homeCenter : null;
	}

	return {
		setPose,
		setView,
		setHeat,
		setCulled,
		setShadowMode,
		update,
		snap,
		measure,
		bounds,
		anchorWorld,
		pick,
		homeCenter,
		get: ( id ) => byId.get( id ),
		list: partList,
		missing,
		justFitted,
		justFreed,
		get moving () { return movingValue; },
	};
}
