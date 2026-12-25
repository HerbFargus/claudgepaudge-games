'use strict';
// Everything that drifts across the wrapping playfield: the player ship, rocks, bullets and the
// homing seeker drone.

class Entity {
	constructor() {
		this.pos = new V();
		this.vel = new V();
		this.rot = 0;
		this.radius = 10;
		this.alive = true;
	}

	wrapTo(size) {
		this.pos = new V(fposmod(this.pos.x, size.x), fposmod(this.pos.y, size.y));
	}
}

/** Player ship: a triangle whose sides run past the base into two swept tail tips. Angle 0
 * points along +x. SHAPE is an open path; BASE is the separate rear edge. */
class Ship extends Entity {
	static SHAPE = vs([-12.75, -8.4], [16.5, 0], [-12.75, 8.4]);
	static BASE = vs([-9.75, -7.5], [-9.75, 7.5]);
	static FLAME = vs([-9.75, -3.75], [-18.75, 0], [-9.75, 3.75]);

	static TURN_RATE = 4.4;
	static THRUST = 430;
	static MAX_SPEED = 540;
	static DRAG = 0.6; // fraction of speed kept per second
	static FIRE_DELAY = 0.15;
	static SHIELD_TIME = 1.2;
	static SHIELD_COOLDOWN = 6.0;
	static FLAME_HZ_START = 6; // flame blink rate when thrust starts...
	static FLAME_HZ_MAX = 11; // ...climbing to this...
	static FLAME_RAMP = 1.5; // ...over this many seconds of holding thrust

	constructor(at) {
		super();
		this.pos = at;
		this.rot = -Math.PI / 2;
		this.radius = 9;
		this.thrusting = false;
		this.thrustTime = 0;
		this.flamePhase = 0;
		this.fireCd = 0;
		this.shieldTime = 0;
		this.shieldCd = 0;
		this.invuln = 0;
	}

	update(dt, input) {
		const turn = Number(input.right) - Number(input.left);
		this.rot = wrapf(this.rot + turn * Ship.TURN_RATE * dt, -Math.PI, Math.PI);
		this.thrusting = input.thrust;
		if (this.thrusting) {
			this.vel = this.vel.add(V.fromAngle(this.rot).mul(Ship.THRUST * dt));
			this.thrustTime += dt;
			this.flamePhase += lerp(Ship.FLAME_HZ_START, Ship.FLAME_HZ_MAX, Math.min(this.thrustTime / Ship.FLAME_RAMP, 1)) * dt;
		} else {
			this.thrustTime = 0;
			this.flamePhase = 0;
		}
		this.vel = this.vel.mul(Math.pow(Ship.DRAG, dt)).limit(Ship.MAX_SPEED);
		this.pos = this.pos.add(this.vel.mul(dt));
		this.fireCd = Math.max(this.fireCd - dt, 0);
		this.shieldTime = Math.max(this.shieldTime - dt, 0);
		this.shieldCd = Math.max(this.shieldCd - dt, 0);
		this.invuln = Math.max(this.invuln - dt, 0);
	}

	/** Lit for the first half of each blink cycle, so the flame shows the moment thrust starts. */
	flameLit() {
		return this.thrusting && fposmod(this.flamePhase, 1) < 0.5;
	}

	nose() { return this.pos.add(V.fromAngle(this.rot).mul(16.5)); }
	canFire() { return this.fireCd <= 0; }
	shielded() { return this.shieldTime > 0; }

	tryShield() {
		if (this.shieldCd > 0) return false;
		this.shieldTime = Ship.SHIELD_TIME;
		this.shieldCd = Ship.SHIELD_COOLDOWN;
		return true;
	}
}

/** Lumpy low-poly rock. Tier 3 splits into two tier 2s, which split into tier 1s. */
class Rock extends Entity {
	static RADII = { 3: 46, 2: 25, 1: 13 };

	constructor(at, vel, tier) {
		super();
		this.pos = at;
		this.vel = vel;
		this.tier = tier;
		this.radius = Rock.RADII[tier];
		this.rot = randf() * TAU;
		this.spin = randRange(-1.2, 1.2);
		// Flat facets, an uneven radius and one or two shallow dents.
		const n = randInt(8, 10);
		const dents = [randInt(0, n - 1)];
		if (randf() < 0.5) dents.push((dents[0] + Math.floor(n / 2)) % n);
		this.shape = [];
		for (let i = 0; i < n; i++) {
			const a = TAU * i / n + randRange(-0.18, 0.18);
			const r = dents.includes(i) ? randRange(0.62, 0.72) : randRange(0.78, 1.08);
			this.shape.push(V.fromAngle(a).mul(this.radius * r));
		}
	}

	update(dt) {
		this.pos = this.pos.add(this.vel.mul(dt));
		this.rot += this.spin * dt;
	}
}

class Bullet extends Entity {
	static SPEED = 760;
	static LIFE = 0.85;

	constructor(at, vel) {
		super();
		this.pos = at;
		this.vel = vel;
		this.radius = 2;
		this.life = Bullet.LIFE;
	}

	update(dt) {
		this.pos = this.pos.add(this.vel.mul(dt));
		this.life -= dt;
		if (this.life <= 0) this.alive = false;
	}
}

/** Homing drone from wave 4 on: turns slowly toward the ship, ignores rocks. */
class Seeker extends Entity {
	static SPEED = 120;
	static TURN = 1.6;
	static OUTER = vs([16, 0], [0, -10], [-16, 0], [0, 10]);
	static INNER = vs([5, 5], [5, -5], [-5, -5], [-5, 5]);

	constructor(at) {
		super();
		this.pos = at;
		this.radius = 14;
		this.vel = V.fromAngle(randf() * TAU).mul(Seeker.SPEED);
		this.phase = 0;
	}

	update(dt, target, hasTarget) {
		this.phase += dt * 3;
		if (hasTarget) {
			let cur = this.vel.angle();
			const diff = wrapf(target.angle() - cur, -Math.PI, Math.PI);
			cur += clamp(diff, -Seeker.TURN * dt, Seeker.TURN * dt);
			this.vel = V.fromAngle(cur).mul(Seeker.SPEED);
		}
		this.pos = this.pos.add(this.vel.mul(dt));
		this.rot = this.vel.angle();
	}
}
