'use strict';
// Wave bosses: a grump rock, a space jellyfish, a space cat, an alien mothership and a space
// cow, in that order. Each body is stored as a radius per angle and split into 8 chunks around
// it: hits crack a chunk until it snaps off, taking a big bite out of the outline, and the boss
// dies once 6 chunks are gone. Faces and details are drawn on top and go with their chunk. Bosses stay
// upright so their angry faces read, bounce around inside the screen, and attack more fiercely
// the more they have been whittled down.

class Boss extends Entity {
	static KINDS = ['rock', 'jelly', 'cat', 'saucer', 'cow'];
	static NAMES = { rock: 'GRUMP ROCK', jelly: 'SPACE JELLY', cat: 'SPACE CAT', saucer: 'MOTHERSHIP', cow: 'SPACE COW' };
	static RES = 120; // radius samples around the outline
	static CHUNKS = 8; // sections around the outline
	static CHUNK_HP = 6; // hits to break one off
	static CHUNK_DEPTH = 0.55; // share of the radius a broken chunk takes with it
	static CHUNKS_TO_KILL = 6;
	static SPEED = { rock: [70, 110], jelly: [45, 50], cat: [60, 60], saucer: [80, 70], cow: [55, 50] }; // base, extra at full rage
	static SAUCER_SCALE = 1.15;
	static TENTACLE_HP = 3;
	static TENTACLE_SEGMENTS = 9;
	static TENTACLE_STEP = 14;
	static COW_SCALE = 1.35;
	static COW_ORIGIN = v(25, 0); // body centre for the radius table, inside both head and body

	constructor(level, kind) {
		super();
		this.kind = kind;
		this.level = level; // 1 for the first round of bosses, 2 for the next round, ...
		this.radii = new Float32Array(Boss.RES);
		this.entering = true; // drifting in from above; no bouncing or attacking until fully on screen
		this.extMin = new V(); // outline extents, for bouncing off the screen edges
		this.extMax = new V();
		this.eyes = []; // {at: local V, size, slit}
		this.tentacles = []; // jelly: {root: local V, hp, pts: world [V]}
		this.severed = []; // tentacles lost since the game last asked, as world polylines
		this.flip = false; // mirrored left-right (the cow turns to face where it is heading)
		this.art = null; // cow details in local space: clip, inner, legs, tailRoot
		this.chunkHp = new Array(Boss.CHUNKS).fill(Boss.CHUNK_HP);
		this.broken = new Array(Boss.CHUNKS).fill(false);
		this.cracks = []; // {chunk, pts: local [V]} spreading in from each hit

		this.clock = 0;
		this.blinkTimer = randRange(2, 4);
		this.blink = 0;
		this.squint = 0; // 0 wide open .. 1 narrowed

		this.attackTimer = 2;
		this.spiral = 0;
		this.burstTime = 3;
		this.restTime = 0;
		this.fireTimer = 0;
		this.crouchTime = 0;
		this.lungeTime = 0;
		this.volleyLeft = 0;
		this.volleySide = 1;
		this.pulse = 0; // jelly bell swell after firing a ring

		const parts = this._build();
		for (let i = 0; i < Boss.RES; i++) {
			let r = 0;
			for (const poly of parts) r = Math.max(r, rayFar(poly, TAU * i / Boss.RES));
			this.radii[i] = r;
		}
		this.radius = this.meanRadius();
		this._updateExtents();
		this.vel = v(randRange(-0.6, 0.6), 1).norm().mul(Boss.SPEED[kind][0]);
		this._placeTentacles();
	}

	/** Outline polygons for this kind (unioned into the radius table) plus its eyes and details. */
	_build() {
		const eye = (at, size, slit = false) => ({ at, size, slit });
		switch (this.kind) {
			case 'rock': {
				const n = randInt(10, 13);
				const keys = [];
				for (let i = 0; i < n; i++) {
					const a = TAU * i / n + randRange(-0.12, 0.12);
					keys.push(V.fromAngle(a).mul(110 * randRange(0.8, 1.1)));
				}
				this.eyes = [eye(v(-36, -8), 19), eye(v(36, -8), 19)];
				return [keys];
			}
			case 'jelly': {
				// Bulbous bell over most of a circle, closed by a scalloped skirt.
				const bell = [];
				for (let i = 0; i < 29; i++) {
					const a = Math.PI * 0.78 + i / 28 * Math.PI * 1.44;
					bell.push(v(Math.cos(a) * 104, Math.sin(a) * 100));
				}
				const edge = bell[bell.length - 1];
				for (let i = 1; i < 8; i++) bell.push(v(edge.x - i * edge.x * 2 / 8, edge.y + (i % 2 === 1 ? 12 : 0)));
				this.eyes = [eye(v(-34, -10), 17), eye(v(34, -10), 17)];
				for (let k = 0; k < 5; k++) {
					this.tentacles.push({ root: v(-56 + k * 28, edge.y + 6), hp: Boss.TENTACLE_HP, pts: [] });
				}
				return [bell];
			}
			case 'cat': {
				const head = [];
				for (let i = 0; i < 32; i++) {
					const a = TAU * i / 32;
					head.push(v(Math.cos(a) * 106, Math.sin(a) * 92));
				}
				const ears = [-1, 1].map((s) => vs([81 * s, -56], [67 * s, -134], [25 * s, -87]));
				this.eyes = [eye(v(-39, -11), 21, true), eye(v(39, -11), 21, true)];
				return [head, ...ears];
			}
			case 'saucer': {
				// Narrow top, tall middle band with half-hexagon ends, wider shallow bottom.
				const hull = vs([-40, -72], [40, -72], [78, -24], [117.6, -24], [132, -10.8], [132, 10.8], [117.6, 24],
					[104, 24], [72, 58], [-72, 58], [-104, 24], [-117.6, 24], [-132, 10.8], [-132, -10.8], [-117.6, -24], [-78, -24]);
				this.eyes = [eye(v(-24, -53), 14), eye(v(24, -53), 14)];
				return [hull.map((p) => p.mul(Boss.SAUCER_SCALE))];
			}
			case 'cow': {
				// Big head facing left, little spotted body behind it; drawn from the user's sketch.
				const body = cowEllipse(v(62, 12), v(58, 38), false);
				const earL = cowPoly(vs([-52, -58], [-78, -92], [-60, -96], [-40, -70]), true);
				const earR = cowPoly(vs([18, -70], [40, -98], [68, -92], [72, -70], [40, -52]), true);
				const head = cowPoly(vs([-62, 30], [-64, -30], [-56, -66], [-36, -80], [0, -82], [26, -70], [36, -36], [38, 30]), true);
				const muzzle = cowEllipse(v(-12, 50), v(74, 34), true);
				const eyeSize = 15 * 0.82 * Boss.COW_SCALE;
				this.eyes = [eye(cowHead(v(-43, -6)), eyeSize), eye(cowHead(v(17, -6)), eyeSize)];
				this.art = {
					// Lines drawn wherever the hide still stands.
					clip: [
						cowPoly(vs([-26, -80], [-32, -60], [-22, -44], [-20, -20], [-19, 0], [-18, 18]), true),
						cowPoly(vs([-2, -80], [2, -60], [-6, -44], [-8, -20], [-9, 0], [-10, 18]), true),
						closed(cowPoly(vs([30, -8], [42, -18], [54, -12], [52, 2], [38, 4]), false)),
						closed(cowPoly(vs([70, -20], [86, -24], [96, -12], [88, -2], [74, -6]), false)),
						closed(cowPoly(vs([70, 22], [84, 16], [94, 26], [86, 38], [72, 34]), false)),
						closed(cowEllipse(v(-40, 52), v(9, 9), true, 12)),
						closed(cowEllipse(v(16, 52), v(9, 9), true, 12)),
					],
					// Edges of overlapping parts: shown only well inside the silhouette.
					inner: [closed(head), closed(muzzle)],
					legs: [[30, 46, 28, 60], [46, 49, 46, 62], [82, 48, 84, 61], [98, 42, 102, 56]]
						.map(([ax, ay, bx, by]) => [cowBody(v(ax, ay)), cowBody(v(bx, by))]),
					tailRoot: cowBody(v(100, 6)),
				};
				return [body, earL, earR, head, muzzle];
			}
		}
		throw new Error(`unknown boss ${this.kind}`);
	}

	/** Moves, bounces and attacks; returns shots fired this step as {pos, vel} in world space. */
	update(dt, size, target, hasTarget) {
		this.clock += dt;
		const rage = 1 - this.health();
		this._animateFace(dt, rage);
		const [base, extra] = Boss.SPEED[this.kind];
		const pouncing = (this.kind === 'cat' || this.kind === 'cow') && (this.crouchTime > 0 || this.lungeTime > 0);
		if (!pouncing) this.vel = this.vel.norm().mul(base + extra * rage);
		this.pos = this.pos.add(this.vel.mul(dt));
		if (this.kind === 'cow' && Math.abs(this.vel.x) > 5 && (this.vel.x > 0) !== this.flip) {
			this.flip = this.vel.x > 0; // turn to face the way it is heading
			this._updateExtents();
		}
		this.pulse = Math.max(this.pulse - dt * 3, 0);
		this._placeTentacles();
		if (this.entering) {
			this.entering = this.pos.y + this.extMin.y < 4;
			return [];
		}
		if ((this.pos.x + this.extMin.x < 0 && this.vel.x < 0) || (this.pos.x + this.extMax.x > size.x && this.vel.x > 0)) {
			this.vel = v(-this.vel.x, this.vel.y);
		}
		if ((this.pos.y + this.extMin.y < 0 && this.vel.y < 0) || (this.pos.y + this.extMax.y > size.y && this.vel.y > 0)) {
			this.vel = v(this.vel.x, -this.vel.y);
		}
		switch (this.kind) {
			case 'rock': return this._spiral(dt, rage);
			case 'jelly': return this._rings(dt, rage);
			case 'cat': return this._pounce(dt, rage, target, hasTarget);
			case 'cow': return this._stampede(dt, rage, target, hasTarget);
			default: return this._volleys(dt, rage, target, hasTarget);
		}
	}

	/** Rock: sweeps a spiral of shots in bursts, with rests to close in during. */
	_spiral(dt, rage) {
		const shots = [];
		if (this.burstTime > 0) {
			this.burstTime -= dt;
			this.fireTimer -= dt;
			this.spiral += dt * (1.2 + rage);
			const arms = Math.min(1 + this.level + (rage > 0.5 ? 1 : 0), 5);
			while (this.fireTimer <= 0) {
				this.fireTimer += lerp(0.28, 0.15, rage); // ~40 px between shots on an arm: room to slip through
				for (let k = 0; k < arms; k++) shots.push(this._shot(this.spiral + TAU * k / arms, 150 * (1 + 0.15 * (this.level - 1))));
			}
			if (this.burstTime <= 0) this.restTime = lerp(2.2, 1.0, rage);
		} else {
			this.restTime -= dt;
			if (this.restTime <= 0) {
				this.burstTime = lerp(3.0, 4.5, rage);
				this.fireTimer = 0;
			}
		}
		return shots;
	}

	/** Jelly: swells and pulses out a slow ring of shots. */
	_rings(dt, rage) {
		this.attackTimer -= dt;
		if (this.attackTimer > 0) return [];
		this.attackTimer = lerp(2.4, 1.3, rage);
		this.pulse = 1;
		const n = 14 + 4 * this.level + Math.floor(rage * 6);
		const offset = randf() * TAU;
		const shots = [];
		for (let k = 0; k < n; k++) shots.push(this._shot(offset + TAU * k / n, 105 + 15 * this.level));
		return shots;
	}

	/** Cat: crouches with narrowed eyes, lunges at the ship, then hisses a fan of shots at it. */
	_pounce(dt, rage, target, hasTarget) {
		const shots = [];
		if (this.crouchTime > 0) {
			this.crouchTime -= dt;
			this.vel = this.vel.norm().mul(12);
			this.squint = 1;
			if (this.crouchTime <= 0) {
				const aim = hasTarget ? target.sub(this.pos).norm() : this.vel.norm();
				this.vel = aim.mul(380 + rage * 140);
				this.lungeTime = 0.8;
			}
		} else if (this.lungeTime > 0) {
			this.lungeTime -= dt;
			if (this.lungeTime <= 0) {
				this.squint = 0;
				if (hasTarget) {
					const n = 5 + (rage > 0.5 ? 2 : 0) + (this.level - 1);
					const base = target.sub(this.pos).angle();
					for (let k = 0; k < n; k++) shots.push(this._shot(base + (k - (n - 1) / 2) * 0.16, 170 + 20 * this.level));
				}
				this.attackTimer = lerp(3.4, 1.8, rage);
			}
		} else {
			this.attackTimer -= dt;
			if (this.attackTimer <= 0 && hasTarget) this.crouchTime = 0.7;
		}
		return shots;
	}

	/** Mothership: aimed volleys from the band ends, alternating sides. */
	_volleys(dt, rage, target, hasTarget) {
		const shots = [];
		if (this.volleyLeft > 0) {
			this.fireTimer -= dt;
			if (this.fireTimer <= 0) {
				this.fireTimer = 0.12;
				this.volleyLeft -= 1;
				const side = this.volleySide > 0 ? 0 : Math.PI;
				const gun = this.pos.add(V.fromAngle(side).mul(this.radiusAt(side)));
				const aim = target.sub(gun).angle() + randRange(-0.06, 0.06);
				shots.push({ pos: gun, vel: V.fromAngle(aim).mul(220 + 20 * this.level) });
				if (this.volleyLeft === 0) {
					this.volleySide = -this.volleySide;
					this.attackTimer = lerp(1.7, 0.8, rage);
				}
			}
		} else {
			this.attackTimer -= dt;
			if (this.attackTimer <= 0 && hasTarget) {
				this.volleyLeft = 3 + (this.level - 1) + (rage > 0.5 ? 2 : 0);
				this.fireTimer = 0;
			}
		}
		return shots;
	}

	/** Cow: paws the ground, then stampedes across the screen leaving drifting mines behind it. */
	_stampede(dt, rage, target, hasTarget) {
		const shots = [];
		if (this.crouchTime > 0) {
			this.crouchTime -= dt;
			this.vel = this.vel.norm().mul(10);
			this.squint = 1;
			if (this.crouchTime <= 0) {
				let dir = this.vel.norm();
				if (hasTarget) dir = v(target.x > this.pos.x ? 1 : -1, clamp((target.y - this.pos.y) / 300, -0.35, 0.35));
				this.vel = dir.norm().mul(400 + rage * 140);
				this.lungeTime = lerp(1.4, 2.0, rage);
				this.fireTimer = 0;
			}
		} else if (this.lungeTime > 0) {
			this.lungeTime -= dt;
			this.fireTimer -= dt;
			if (this.fireTimer <= 0) {
				this.fireTimer = lerp(0.2, 0.12, rage);
				const back = this.vel.norm().neg();
				shots.push({
					pos: this.pos.add(back.mul(this.radiusAt(back.angle()) * 0.8)), mine: true, r: 7,
					vel: back.rot(randRange(-0.6, 0.6)).mul(randRange(15, 40)), life: 6 + 2 * this.level,
				});
			}
			if (this.lungeTime <= 0) {
				this.squint = 0;
				this.attackTimer = lerp(3.2, 1.8, rage);
			}
		} else {
			this.attackTimer -= dt;
			if (this.attackTimer <= 0 && hasTarget) this.crouchTime = 0.8;
		}
		return shots;
	}

	_shot(angle, speed) {
		const dir = V.fromAngle(angle);
		return { pos: this.pos.add(dir.mul(this.radiusAt(angle))), vel: dir.mul(speed) };
	}

	_animateFace(dt, rage) {
		if (this.blink > 0) {
			this.blink -= dt;
		} else {
			this.blinkTimer -= dt;
			if (this.blinkTimer <= 0) {
				this.blink = 0.14;
				this.blinkTimer = randRange(2.0, 4.5);
			}
		}
		if (this.kind !== 'cat') this.squint = clamp(rage - 0.4, 0, 0.6);
	}

	// --- tentacles (jelly) ---

	_placeTentacles() {
		this.tentacles.forEach((tn, k) => {
			if (tn.hp <= 0) return;
			if (this.radiusAt(tn.root.angle()) < tn.root.len() * 0.92) {
				this._sever(tn); // the skirt it hung from has been carved away
				return;
			}
			const base = this.pos.add(tn.root.mul(1 + 0.06 * this.pulse));
			const pts = [];
			for (let j = 0; j <= Boss.TENTACLE_SEGMENTS; j++) {
				const f = j / Boss.TENTACLE_SEGMENTS;
				pts.push(base.add(v(Math.sin(this.clock * 2.5 + j * 0.7 + k) * 9 * f, j * Boss.TENTACLE_STEP)));
			}
			tn.pts = pts;
		});
	}

	/** Index of a live tentacle within r of p, or -1. */
	tentacleAt(p, r) {
		return this.tentacles.findIndex((tn) => tn.hp > 0 && tn.pts.some((pt) => pt.dist(p) < r));
	}

	/** Returns true when this hit severs the tentacle. */
	hurtTentacle(i) {
		const tn = this.tentacles[i];
		tn.hp -= 1;
		if (tn.hp > 0) return false;
		this._sever(tn);
		return true;
	}

	_sever(tn) {
		tn.hp = 0;
		if (tn.pts.length > 1) this.severed.push(tn.pts);
	}

	takeSevered() {
		const out = this.severed;
		this.severed = [];
		return out;
	}

	// --- hide ---

	/** Outline radius toward a world-space angle, interpolated between samples. */
	radiusAt(worldAngle) {
		const f = fposmod(this._localAngle(worldAngle) / TAU * Boss.RES, Boss.RES);
		const i = Math.floor(f);
		return lerp(this.radii[i], this.radii[(i + 1) % Boss.RES], f - i);
	}

	contains(p, inset = 0) {
		const d = p.sub(this.pos);
		return d.len() < this.radiusAt(d.angle()) - inset;
	}

	/** World angle to an index angle in the radius table, undoing the mirror when flipped. */
	_localAngle(worldAngle) {
		const a = worldAngle - this.rot;
		return this.flip ? Math.PI - a : a;
	}

	_m(p) {
		return this.flip ? v(-p.x, p.y) : p;
	}

	_chunkOf(localAngle) {
		return Math.floor(fposmod(localAngle / TAU, 1) * Boss.CHUNKS) % Boss.CHUNKS;
	}

	/**
	 * A shot landed at world point p. Cracks its chunk; returns null, or the chunk that just broke
	 * off as {pts: world outline, out: unit vector pointing away from the boss}.
	 */
	hit(p) {
		const local = this._m(p.sub(this.pos)); // _m is its own inverse
		const la = local.angle();
		const k = this._nearestWhole(la);
		if (k < 0) return null;
		this.chunkHp[k] -= 1;
		// The crack runs in from the hit, reaching further as the chunk weakens.
		const reach = this.radii[Math.floor(fposmod(la / TAU, 1) * Boss.RES)] * Boss.CHUNK_DEPTH;
		const len = reach * (0.45 + 0.55 * (1 - this.chunkHp[k] / Boss.CHUNK_HP));
		const pts = [local];
		for (let i = 0; i < 4; i++) pts.push(pts[i].add(V.fromAngle(la + Math.PI + randRange(-0.45, 0.45)).mul(len / 4)));
		this.cracks.push({ chunk: k, pts });
		return this.chunkHp[k] <= 0 ? this._breakChunk(k) : null;
	}

	/** The chunk under this angle, or if that one has broken off, the nearest still attached (-1 if none),
	 * so a shot into a gap still counts. */
	_nearestWhole(localAngle) {
		const f = fposmod(localAngle / TAU, 1) * Boss.CHUNKS;
		const k = Math.floor(f) % Boss.CHUNKS;
		const toward = f - Math.floor(f) < 0.5 ? -1 : 1; // check the closer neighbour first
		for (let step = 0; step <= Boss.CHUNKS / 2; step++) {
			for (const dir of step === 0 ? [0] : [toward, -toward]) {
				const j = posmod(k + dir * step, Boss.CHUNKS);
				if (!this.broken[j]) return j;
			}
		}
		return -1;
	}

	_breakChunk(k) {
		this.broken[k] = true;
		this.cracks = this.cracks.filter((c) => c.chunk !== k);
		const i0 = Math.round(k / Boss.CHUNKS * Boss.RES);
		const i1 = Math.round((k + 1) / Boss.CHUNKS * Boss.RES);
		const outer = [];
		const inner = [];
		for (let i = i0; i <= i1; i++) {
			const j = i % Boss.RES;
			const dir = V.fromAngle(TAU * i / Boss.RES);
			const kept = this.radii[j] * (1 - Boss.CHUNK_DEPTH);
			outer.push(this.pos.add(this._m(dir.mul(this.radii[j]))));
			inner.push(this.pos.add(this._m(dir.mul(kept))));
			if (i < i1 || i1 - i0 === Boss.RES) this.radii[j] = kept; // leave the next chunk's first sample alone
		}
		this._updateExtents();
		return { pts: [...outer, ...inner.reverse()], out: this._m(V.fromAngle((k + 0.5) / Boss.CHUNKS * TAU)) };
	}

	brokenCount() { return this.broken.filter(Boolean).length; }

	/** 1 untouched .. 0 dead: chunks gone plus progress on the most-cracked one still on. */
	health() {
		const live = this.chunkHp.filter((hp, k) => !this.broken[k]);
		const worst = live.length ? Boss.CHUNK_HP - Math.min(...live) : 0;
		return clamp(1 - (this.brokenCount() * Boss.CHUNK_HP + worst) / (Boss.CHUNKS_TO_KILL * Boss.CHUNK_HP), 0, 1);
	}

	dead() { return this.brokenCount() >= Boss.CHUNKS_TO_KILL; }

	meanRadius() {
		let total = 0;
		for (const r of this.radii) total += r;
		return total / Boss.RES;
	}

	maxRadius() { return Math.max(...this.radii); }

	/** Outline in local space, for the death crumble. */
	outline() {
		return Array.from(this.radii, (r, i) => this._m(V.fromAngle(TAU * i / Boss.RES).mul(r)));
	}

	_updateExtents() {
		this.extMin = new V();
		this.extMax = new V();
		for (const p of this.outline()) {
			this.extMin = this.extMin.min(p);
			this.extMax = this.extMax.max(p);
		}
	}

	// --- drawing ---

	/** Everything to draw this frame, in world space: {lines: [[V]], dots: [[V, r]]}. */
	drawData(target) {
		const lines = [];
		const dots = [];
		const home = this.pos;
		if (this.kind === 'cow' && this.crouchTime > 0) this.pos = this.pos.add(v(randRange(-2.5, 2.5), 0)); // pawing the ground
		const swell = 1 + 0.07 * this.pulse;
		const body = this.outline().map((p) => this.pos.add(p.mul(swell)));
		body.push(body[0]);
		lines.push(body);
		for (const c of this.cracks) lines.push(c.pts.map((p) => this.pos.add(this._m(p))));
		for (const e of this.eyes) this._drawEye(e, target, lines, dots);
		switch (this.kind) {
			case 'jelly':
				for (const tn of this.tentacles) if (tn.hp > 0) lines.push(tn.pts);
				break;
			case 'cat':
				this._clipped(vs([-8, 22], [8, 22], [0, 31], [-8, 22]), lines);
				for (const s of [-1, 1]) {
					for (const k of [-1, 0, 1]) this._clipped(vs([25 * s, 31 + k * 8], [98 * s, 22 + k * 17]), lines);
				}
				break;
			case 'saucer': {
				const sc = Boss.SAUCER_SCALE;
				this._clipped([v(-78, -24).mul(sc), v(78, -24).mul(sc)], lines);
				this._clipped([v(-104, 24).mul(sc), v(104, 24).mul(sc)], lines);
				for (let i = 0; i < 9; i++) {
					const at = this.pos.add(v((-116 + i * 29) * sc, 0));
					if (this.contains(at)) ring(at, Math.floor(this.clock * 8) % 9 === i ? 8.4 : 4.2, lines); // chasing running lights
				}
				break;
			}
			case 'cow': {
				for (const poly of this.art.clip) this._clipped(poly, lines);
				for (const poly of this.art.inner) this._clipped(poly, lines, 3);
				for (const [top, foot] of this.art.legs) {
					// Legs hang just below the belly, so check a point a little up inside the body.
					if (this.contains(this.pos.add(this._m(top.add(v(0, -10)))), 2)) {
						lines.push([this.pos.add(this._m(top)), this.pos.add(this._m(foot))]);
					}
				}
				if (this.contains(this.pos.add(this._m(this.art.tailRoot)), 2)) {
					const sw = Math.sin(this.clock * 3) * 8;
					const at = (x, y) => this.pos.add(this._m(cowBody(v(x, y))));
					lines.push([at(119, 6), at(128, 4 + sw * 0.3), at(146, 2 + sw)]);
					lines.push([at(146, 2 + sw), at(150, -6 + sw), at(154, 4 + sw), at(150, 12 + sw), at(146, 2 + sw)]);
				}
				break;
			}
		}
		this.pos = home;
		return { lines, dots };
	}

	_drawEye(e, target, lines, dots) {
		const at = this._m(e.at);
		const s = e.size;
		const c = this.pos.add(at);
		const side = Math.sign(at.x);
		if (this.broken[this._chunkOf(e.at.angle())] || this.radiusAt(at.angle()) < at.len() + s * 0.5) {
			// Its chunk is gone (or carved right up to it): the eye screws shut.
			lines.push([c.add(v(-s, -s).mul(0.6)), c.add(v(s, s).mul(0.6))]);
			lines.push([c.add(v(-s, s).mul(0.6)), c.add(v(s, -s).mul(0.6))]);
			return;
		}
		// Angry brow: outer end high, inner end dipping toward the middle, lower still when furious.
		lines.push([c.add(v(side * s * 1.2, -s * 1.45)), c.add(v(-side * s * 1.0, -s * (0.75 - 0.25 * this.squint)))]);
		if (this.blink > 0) {
			lines.push([c.add(v(-s, 0)), c.add(v(s, 0))]);
			return;
		}
		const h = s * 0.7 * (1 - 0.55 * this.squint);
		const lid = [];
		for (let i = 0; i <= 16; i++) {
			const a = TAU * i / 16;
			lid.push(c.add(v(Math.cos(a) * s, Math.sin(a) * h)));
		}
		lines.push(lid);
		const look = target.sub(c).norm().mulv(v(s * 0.4, h * 0.4));
		if (e.slit) lines.push([c.add(look).add(v(0, -h * 0.75)), c.add(look).add(v(0, h * 0.75))]);
		else dots.push([c.add(look), s * 0.26]);
	}

	/** A local-space polyline cut down to the parts still inside the (carved) hide, at least
	 * `inset` in from its edge. */
	_clipped(local, lines, inset = 0) {
		let run = [];
		for (let i = 0; i < local.length - 1; i++) {
			const a = this.pos.add(this._m(local[i]));
			const b = this.pos.add(this._m(local[i + 1]));
			const steps = Math.max(Math.floor(a.dist(b) / 6), 1);
			for (let j = 0; j < steps; j++) {
				const p = a.lerp(b, j / steps);
				const q = a.lerp(b, (j + 1) / steps);
				if (this.contains(p.add(q).div(2), inset)) {
					if (run.length === 0) run.push(p);
					run.push(q);
				} else {
					if (run.length > 1) lines.push(run);
					run = [];
				}
			}
		}
		if (run.length > 1) lines.push(run);
	}
}

function ring(at, r, lines) {
	const pts = [];
	for (let i = 0; i <= 8; i++) pts.push(at.add(V.fromAngle(TAU * i / 8).mul(r)));
	lines.push(pts);
}

function closed(pts) {
	return [...pts, pts[0]];
}

// Cow sketch coordinates: the head was drawn at 0.82 scale and raised 18 units on the body.
const cowHead = (p) => v(p.x * 0.82, (p.y - 18) * 0.82).sub(Boss.COW_ORIGIN).mul(Boss.COW_SCALE);
const cowBody = (p) => p.sub(Boss.COW_ORIGIN).mul(Boss.COW_SCALE);
const cowPoly = (pts, onHead) => pts.map((p) => (onHead ? cowHead(p) : cowBody(p)));

function cowEllipse(centre, r, onHead, n = 32) {
	const pts = [];
	for (let i = 0; i < n; i++) {
		const a = TAU * i / n;
		pts.push(centre.add(v(Math.cos(a) * r.x, Math.sin(a) * r.y)));
	}
	return cowPoly(pts, onHead);
}

/** Farthest crossing of a ray from the centre with a polygon's edges (0 if it misses). */
function rayFar(poly, angle) {
	const d = V.fromAngle(angle);
	let best = 0;
	for (let i = 0; i < poly.length; i++) {
		const p = poly[i];
		const e = poly[(i + 1) % poly.length].sub(p);
		const den = d.cross(e);
		if (Math.abs(den) < 0.0001) continue;
		const t = p.cross(e) / den;
		const u = p.cross(d) / den;
		if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
	}
	return best;
}
