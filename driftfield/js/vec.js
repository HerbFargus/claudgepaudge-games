'use strict';
// Small 2D vector, colour and maths helpers mirroring the Godot ones the game was first written
// with, so the game logic reads the same as the original. Screen space: +x right, +y down,
// angles measured from +x toward +y.

const TAU = Math.PI * 2;

class V {
	constructor(x = 0, y = 0) {
		this.x = x;
		this.y = y;
	}

	static fromAngle(a) {
		return new V(Math.cos(a), Math.sin(a));
	}

	add(o) { return new V(this.x + o.x, this.y + o.y); }
	sub(o) { return new V(this.x - o.x, this.y - o.y); }
	mul(k) { return new V(this.x * k, this.y * k); }
	mulv(o) { return new V(this.x * o.x, this.y * o.y); }
	div(k) { return new V(this.x / k, this.y / k); }
	neg() { return new V(-this.x, -this.y); }
	len() { return Math.hypot(this.x, this.y); }
	angle() { return Math.atan2(this.y, this.x); }
	dot(o) { return this.x * o.x + this.y * o.y; }
	cross(o) { return this.x * o.y - this.y * o.x; }
	dist(o) { return Math.hypot(this.x - o.x, this.y - o.y); }
	lerp(o, t) { return new V(this.x + (o.x - this.x) * t, this.y + (o.y - this.y) * t); }
	min(o) { return new V(Math.min(this.x, o.x), Math.min(this.y, o.y)); }
	max(o) { return new V(Math.max(this.x, o.x), Math.max(this.y, o.y)); }
	isZero() { return this.x === 0 && this.y === 0; }

	norm() {
		const l = this.len();
		return l > 0 ? new V(this.x / l, this.y / l) : new V();
	}

	rot(a) {
		const c = Math.cos(a), s = Math.sin(a);
		return new V(this.x * c - this.y * s, this.x * s + this.y * c);
	}

	limit(m) {
		const l = this.len();
		return l > m ? this.mul(m / l) : this;
	}
}

const v = (x, y) => new V(x, y);
const vs = (...pairs) => pairs.map(([x, y]) => new V(x, y)); // vs([1, 2], [3, 4]) -> [V, V]

function fposmod(a, b) {
	const m = a % b;
	return m < 0 ? m + b : m;
}

const posmod = fposmod;
const wrapf = (val, lo, hi) => lo + fposmod(val - lo, hi - lo);
const wrapi = (val, lo, hi) => lo + posmod(val - lo, hi - lo);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (val, lo, hi) => Math.min(Math.max(val, lo), hi);
const snapped = (val, step) => Math.round(val / step) * step;
const randf = () => Math.random();
const randRange = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1)); // inclusive, like randi_range

function smoothstep(e0, e1, x) {
	const t = clamp((x - e0) / (e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Points scaled, rotated, then moved: Godot's Transform2D(angle, scale, 0, at) * points. */
function xform(points, angle, at, scale = 1) {
	const c = Math.cos(angle), s = Math.sin(angle);
	return points.map((p) => new V(at.x + (p.x * c - p.y * s) * scale, at.y + (p.x * s + p.y * c) * scale));
}

// --- colours: plain {r, g, b, a} in 0..1 ---

const rgb = (r, g, b, a = 1) => ({ r, g, b, a });
const withAlpha = (c, a) => ({ r: c.r, g: c.g, b: c.b, a });
const css = (c) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;

function hsv(h, s, val, a = 1) {
	const i = Math.floor(h * 6), f = h * 6 - i;
	const p = val * (1 - s), q = val * (1 - f * s), t = val * (1 - (1 - f) * s);
	const [r, g, b] = [[val, t, p], [q, val, p], [p, val, t], [p, q, val], [t, p, val], [val, p, q]][posmod(i, 6)];
	return rgb(r, g, b, a);
}
