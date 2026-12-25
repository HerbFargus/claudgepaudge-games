'use strict';
// Every sound is synthesized at startup into PCM buffers, so the game ships no audio files.
// Browsers only allow audio after the player presses something, so nothing plays until unlock().

const RATE = 22050;

class Sfx {
	constructor() {
		this.ctx = null;
		this.buffers = {};
		this.thrust = null; // looping source while thrusting
	}

	unlock() {
		if (this.ctx) {
			if (this.ctx.state === 'suspended') this.ctx.resume();
			return;
		}
		const Ctx = window.AudioContext || window.webkitAudioContext;
		if (!Ctx) return;
		this.ctx = new Ctx();
		const make = {
			shoot: () => sweep(1500, 260, 0.13, 0.30, true),
			boom3: () => noise(0.75, 0.10, 0.9),
			boom2: () => noise(0.45, 0.20, 0.8),
			boom1: () => noise(0.25, 0.35, 0.7),
			die: () => noise(1.4, 0.05, 1.0),
			shield: () => sweep(300, 1200, 0.30, 0.30, false),
			seeker: () => warble(),
			kill: () => sweep(900, 80, 0.40, 0.35, true),
			life: () => arp([660, 880, 1320], 0.09),
			tick: () => sweep(1100, 1100, 0.03, 0.15, true),
			chip: () => noise(0.06, 0.6, 0.45),
			bshot: () => sweep(700, 450, 0.06, 0.12, false),
			warn: () => arp([440, 330, 440, 330], 0.13),
			bossdie: () => noise(2.2, 0.04, 1.0),
			thrust: () => noise(0.5, 0.03, 0.5, false),
		};
		for (const [name, fn] of Object.entries(make)) {
			const samples = fn();
			const buf = this.ctx.createBuffer(1, samples.length, RATE);
			buf.copyToChannel(samples, 0);
			this.buffers[name] = buf;
		}
	}

	play(name) {
		if (!this.ctx || !this.buffers[name]) return;
		const src = this.ctx.createBufferSource();
		src.buffer = this.buffers[name];
		src.connect(this.ctx.destination);
		src.start();
	}

	setThrust(on) {
		if (!this.ctx) return;
		if (on && !this.thrust) {
			const src = this.ctx.createBufferSource();
			src.buffer = this.buffers.thrust;
			src.loop = true;
			const gain = this.ctx.createGain();
			gain.gain.value = 0.25; // -12 dB
			src.connect(gain).connect(this.ctx.destination);
			src.start();
			this.thrust = src;
		} else if (!on && this.thrust) {
			this.thrust.stop();
			this.thrust = null;
		}
	}
}

/** Low-passed white noise; a lower cutoff gives a deeper rumble. */
function noise(dur, cutoff, vol, decay = true) {
	const n = Math.floor(dur * RATE);
	const out = new Float32Array(n);
	let y = 0;
	for (let i = 0; i < n; i++) {
		y += cutoff * (randRange(-1, 1) - y);
		const env = decay ? Math.pow(1 - i / n, 2) : 1;
		out[i] = clamp(y * vol * env * 3, -1, 1);
	}
	return out;
}

/** Exponential pitch sweep from f0 to f1, square or sine. */
function sweep(f0, f1, dur, vol, square) {
	const n = Math.floor(dur * RATE);
	const out = new Float32Array(n);
	let phase = 0;
	for (let i = 0; i < n; i++) {
		const t = i / n;
		phase += f0 * Math.pow(f1 / f0, t) / RATE;
		let w = Math.sin(phase * TAU);
		if (square) w = Math.sign(w) * 0.6;
		out[i] = w * vol * (1 - t);
	}
	return out;
}

function warble() {
	const n = Math.floor(0.6 * RATE);
	const out = new Float32Array(n);
	let phase = 0;
	for (let i = 0; i < n; i++) {
		phase += (500 + 200 * Math.sin(i / RATE * 40)) / RATE;
		out[i] = Math.sin(phase * TAU) * 0.3 * (1 - i / n);
	}
	return out;
}

function arp(notes, each) {
	const parts = notes.map((f) => sweep(f, f, each, 0.3, true));
	const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}
