'use strict';
// Driftfield: game state, menus, collisions and all vector drawing. Lines are drawn plain into a
// 2D canvas at 1280x720 logical units; screen.js adds the glow, phosphor trails and flicker.
// No browser APIs are touched here directly (input, sound and saving come in through the
// constructor), so tools/selftest.js can run the game in Node.

const SIZE = v(1280, 720);
const ROCK_POINTS = { 3: 20, 2: 50, 1: 100 };
const SEEKER_POINTS = 250;
const BOSS_EVERY = 3; // every 3rd wave is a boss wave
const HIT_POINTS = 10; // per hit on a boss
const CHUNK_POINTS = 200; // per chunk broken off
const BOSS_BONUS = 2500; // times the boss level
const TENTACLE_POINTS = 100;
const EXTRA_LIFE_EVERY = 10000;
const START_LIVES = 3;
const MAX_BULLETS = 6;
const WAVE_DELAY = 2.0;
const SHIELD_RADIUS = 20;

// Phosphor colour presets; one past the end means the custom hue.
const PRESET_NAMES = ['WHITE', 'GREEN', 'AMBER', 'BLUE'];
const PRESET_COLORS = [rgb(0.85, 0.88, 1.0), rgb(0.35, 1.0, 0.45), rgb(1.0, 0.68, 0.18), rgb(0.4, 0.72, 1.0)];
const BOSS_SHOT = vs([5, 0], [0, 3], [-5, 0], [0, -3]);
const MINE = vs([6, 0], [4.2, 4.2], [0, 6], [-4.2, 4.2], [-6, 0], [-4.2, -4.2], [0, -6], [4.2, -4.2]);
const MINE_SPIKES = vs([6, 0], [10, 0], [6, 0], [0, 0], [0, 6], [0, 10], [0, 6], [0, 0], [-6, 0], [-10, 0], [-6, 0], [0, 0], [0, -6], [0, -10]);
const HUD_ALPHA = 0.72; // in-game HUD: just see-through enough to read as not part of play
const TITLE_ITEMS = ['START', 'WAVE', 'OPTIONS'];
const MAX_START_WAVE = 15; // covers one full round of the five bosses
const PAUSE_ITEMS = ['RESUME', 'OPTIONS', 'QUIT TO TITLE'];
const OPTION_ROWS = ['COLOUR', 'HUE', 'GLOW', 'STRENGTH', 'BACK'];
const FONT = "Consolas, 'DejaVu Sans Mono', 'Courier New', monospace";

const State = { TITLE: 'TITLE', OPTIONS: 'OPTIONS', PLAYING: 'PLAYING', GAME_OVER: 'GAME_OVER' };

class Game {
	/**
	 * sfx: {play(name), setThrust(on)}; input: {pressed(action), justPressed(action), heldNames()};
	 * store: {load() -> data|null, save(data)}. Autopilot and self-test runs never touch the save.
	 */
	constructor({ sfx, input, store, autopilot = false, selftest = false, reckless = false }) {
		this.sfx = sfx;
		this.input = input;
		this.store = store;
		this.autopilot = autopilot || selftest;
		this.selftest = selftest;
		this.reckless = reckless; // autopilot never shoots or shields, to exercise death + game over

		this.state = State.TITLE;
		this.ship = null;
		this.rocks = [];
		this.bullets = [];
		this.seeker = null;
		this.boss = null;
		this.bossShots = []; // {pos, vel, alive, mine?, r?, life?}
		this.bossShotCount = 0;
		this.bannerText = '';
		this.debris = []; // line segments from broken shapes
		this.chunks = []; // whole boss chunks tumbling away
		this.sparks = [];
		this.dust = []; // specks left behind by crumbling rocks
		this.stars = [];

		this.score = 0;
		this.lives = 0;
		this.wave = 0;
		this.nextLife = EXTRA_LIFE_EVERY;
		this.waveDelay = 0;
		this.waveBanner = 0;
		this.respawnTimer = 0;
		this.seekerTimer = 0;
		this.overTimer = 0;
		this.lastRank = -1;
		this.shake = 0;
		this.time = 0;
		this.highScores = [];

		this.paused = false;
		this.needsFocus = false; // set by the page while keys can't reach the game (embedded, not clicked yet)
		this.showKeys = false; // F1: list the keys the game actually receives, to spot keyboard ghosting
		this.titleSel = 0;
		this.startWave = 1; // chosen on the title screen
		this.pauseSel = 0;
		this.pauseOptions = false; // options opened from the pause menu, over the frozen game
		this.uiTime = 0; // keeps menu animations running while the game clock is paused
		this.optSel = 0;
		this.navDir = v(0, 0);
		this.navTimer = 0;

		// Options, saved alongside the high scores.
		this.colorPreset = 0;
		this.customHue = 0.5;
		this.glowOn = true;
		this.glowStrength = 0.6;
		this.col = PRESET_COLORS[0]; // the one theme colour everything is drawn in
		this.colHud = withAlpha(this.col, HUD_ALPHA);

		this.stats = { shots: 0, rocks: 0, seekers: 0, deaths: 0, waves: 0, livesWon: 0, hits: 0, chunks: 0, bosses: 0 };

		for (let i = 0; i < 140; i++) {
			this.stars.push({ p: v(randf() * SIZE.x, randf() * SIZE.y), r: randRange(0.5, 1.4),
				a: randRange(0.15, 0.6), ph: randf() * TAU, sp: randRange(0.5, 2.5) });
		}
		this._load();
		this.applyTheme();
		for (let i = 0; i < 6; i++) this._spawnRockAway(3, 1.0);
	}

	// --- game flow ---

	startGame(firstWave = 1) {
		this.score = 0;
		this.lives = START_LIVES;
		this.wave = firstWave - 1;
		this.nextLife = EXTRA_LIFE_EVERY;
		this.rocks = [];
		this.bullets = [];
		this.debris = [];
		this.chunks = [];
		this.sparks = [];
		this.dust = [];
		this.seeker = null;
		this.boss = null;
		this.bossShots = [];
		this.ship = new Ship(SIZE.div(2));
		this.ship.invuln = 2.0;
		this.seekerTimer = randRange(18, 26);
		this.paused = false;
		this.state = State.PLAYING;
		this._nextWave();
	}

	_nextWave() {
		this.wave += 1;
		this.stats.waves = this.wave;
		this.waveDelay = WAVE_DELAY;
		this.waveBanner = 2.0;
		this.bannerText = this.waveLabel(this.wave);
		if (this.wave % BOSS_EVERY === 0) {
			// Bosses come in a fixed order, then the cycle repeats one level tougher.
			const n = this.wave / BOSS_EVERY - 1;
			this.boss = new Boss(Math.floor(n / Boss.KINDS.length) + 1, Boss.KINDS[n % Boss.KINDS.length]);
			const b = this.boss;
			b.pos = v(randRange(10 - b.extMin.x, SIZE.x - 10 - b.extMax.x), -b.extMax.y - 10);
			this.sfx.play('warn');
			return;
		}
		const count = Math.min(3 + this.wave, 11);
		const speedMul = 1 + 0.07 * (this.wave - 1);
		for (let i = 0; i < count; i++) this._spawnRockAway(3, speedMul);
	}

	_gameOver() {
		this.state = State.GAME_OVER;
		this.overTimer = 1.5;
		this.seeker = null;
		this.sfx.setThrust(false);
		this.lastRank = this._recordScore(this.score);
	}

	_spawnRockAway(tier, speedMul) {
		let p = new V();
		for (let attempt = 0; attempt < 20; attempt++) {
			p = v(randf() * SIZE.x, randf() * SIZE.y);
			if (this.ship === null || this._wrapDelta(p, this.ship.pos).len() > 220) break;
		}
		const vel = V.fromAngle(randf() * TAU).mul(randRange(35, 80) * speedMul);
		this.rocks.push(new Rock(p, vel, tier));
	}

	_spawnSeeker() {
		const at = randf() < 0.5 ? v(0, randf() * SIZE.y) : v(randf() * SIZE.x, 0);
		this.seeker = new Seeker(at);
		this.sfx.play('seeker');
	}

	_addScore(points) {
		this.score += points;
		if (this.score >= this.nextLife) {
			this.lives += 1;
			this.nextLife += EXTRA_LIFE_EVERY;
			this.stats.livesWon += 1;
			this.sfx.play('life');
		}
	}

	// --- simulation ---

	/** One display frame: pause handling, then a simulation step (or a menu step while paused). */
	frame(delta) {
		this.uiTime += delta;
		const dt = Math.min(delta, 1 / 30);
		if (this.state === State.PLAYING && !this.pauseOptions && this.input.justPressed('pause')) {
			this.paused = !this.paused;
			this.pauseSel = 0;
			this.sfx.setThrust(false);
		}
		if (!this.paused) this.step(dt);
		else if (this.pauseOptions) this._optionsInput(dt);
		else this._pauseInput(dt);
	}

	step(dt) {
		this.time += dt;
		this.shake = Math.max(this.shake - dt * 20, 0);
		this.waveBanner = Math.max(this.waveBanner - dt, 0);
		for (const r of this.rocks) {
			r.update(dt);
			r.wrapTo(SIZE);
		}
		this._updateFx(dt);
		switch (this.state) {
			case State.TITLE: {
				const nav = this._menuNav(dt);
				if (nav.y !== 0) {
					this.titleSel = wrapi(this.titleSel + nav.y, 0, TITLE_ITEMS.length);
					this.sfx.play('tick');
				}
				if (nav.x !== 0 && TITLE_ITEMS[this.titleSel] === 'WAVE') {
					this.startWave = wrapi(this.startWave + nav.x, 1, MAX_START_WAVE + 1);
					this.sfx.play('tick');
				}
				if (this.input.justPressed('start')) {
					if (TITLE_ITEMS[this.titleSel] === 'OPTIONS') {
						this.state = State.OPTIONS;
						this.optSel = 0;
						this.sfx.play('tick');
					} else {
						this.startGame(this.startWave);
					}
				}
				break;
			}
			case State.OPTIONS:
				this._optionsInput(dt);
				break;
			case State.GAME_OVER:
				this.overTimer -= dt;
				if (this.overTimer <= 0 && this.input.justPressed('start')) this.startGame();
				else if (this.input.justPressed('back')) this.state = State.TITLE;
				break;
			case State.PLAYING:
				// Esc pauses like P; quitting a run is an item in the pause menu.
				if (this.input.justPressed('back') && !this.autopilot) {
					this.paused = true;
					this.pauseSel = 0;
					this.sfx.setThrust(false);
					return;
				}
				this._stepPlay(dt);
				break;
		}
	}

	/** One step per press on the menu axes, auto-repeating while held. */
	_menuNav(dt) {
		const p = (a) => (this.input.pressed(a) ? 1 : 0);
		const dir = v(p('menu_right') - p('menu_left'), p('menu_down') - p('menu_up'));
		if (dir.x !== this.navDir.x || dir.y !== this.navDir.y) {
			this.navDir = dir;
			this.navTimer = 0.35;
			return dir;
		}
		this.navTimer -= dt;
		if (!dir.isZero() && this.navTimer <= 0) {
			this.navTimer = 0.07;
			return dir;
		}
		return v(0, 0);
	}

	_changeOption(step) {
		switch (OPTION_ROWS[this.optSel]) {
			case 'COLOUR':
				this.colorPreset = wrapi(this.colorPreset + step, 0, PRESET_COLORS.length + 1);
				break;
			case 'HUE':
				this.customHue = fposmod(this.customHue + step / 36, 1);
				this.colorPreset = PRESET_COLORS.length;
				break;
			case 'GLOW':
				this.glowOn = !this.glowOn;
				break;
			case 'STRENGTH':
				this.glowStrength = clamp(snapped(this.glowStrength + step * 0.1, 0.1), 0.1, 1.0);
				break;
			default:
				return;
		}
		this.applyTheme();
		this.sfx.play('tick');
	}

	_optionsInput(dt) {
		const nav = this._menuNav(dt);
		if (nav.y !== 0) {
			this.optSel = wrapi(this.optSel + nav.y, 0, OPTION_ROWS.length);
			this.sfx.play('tick');
		}
		if (nav.x !== 0) this._changeOption(nav.x);
		if (this.input.justPressed('start')) {
			if (OPTION_ROWS[this.optSel] === 'BACK') this._leaveOptions();
			else this._changeOption(1);
		} else if (this.input.justPressed('back')) {
			this._leaveOptions();
		}
	}

	/** Back to wherever options were opened from: the pause menu or the title. */
	_leaveOptions() {
		this._save();
		if (this.pauseOptions) this.pauseOptions = false;
		else this.state = State.TITLE;
		this.sfx.play('tick');
	}

	_pauseInput(dt) {
		const nav = this._menuNav(dt);
		if (nav.y !== 0) {
			this.pauseSel = wrapi(this.pauseSel + nav.y, 0, PAUSE_ITEMS.length);
			this.sfx.play('tick');
		}
		if (this.input.justPressed('start')) {
			if (this.pauseSel === 0) {
				this.paused = false;
			} else if (this.pauseSel === 1) {
				this.pauseOptions = true;
				this.optSel = 0;
				this.sfx.play('tick');
			} else {
				this.paused = false;
				this._gameOver();
				this.state = State.TITLE;
			}
		} else if (this.input.justPressed('back')) {
			this.paused = false;
		}
	}

	applyTheme() {
		this.col = this.colorPreset < PRESET_COLORS.length ? PRESET_COLORS[this.colorPreset] : hsv(this.customHue, 0.75, 1.0);
		this.colHud = withAlpha(this.col, HUD_ALPHA);
	}

	_stepPlay(dt) {
		const input = this._readInput();
		const ship = this.ship;
		if (ship) {
			ship.update(dt, input);
			ship.wrapTo(SIZE);
			if (input.fire && ship.canFire() && this.bullets.length < MAX_BULLETS) this._fire();
			if (input.shield && ship.tryShield()) this.sfx.play('shield');
			this.sfx.setThrust(ship.thrusting);
		} else {
			this.sfx.setThrust(false);
			this.respawnTimer -= dt;
			if (this.respawnTimer <= 0) {
				if (this.lives > 0) {
					this.ship = new Ship(SIZE.div(2));
					this.ship.invuln = 2.5;
				} else {
					this._gameOver();
					return;
				}
			}
		}

		for (const b of this.bullets) {
			b.update(dt);
			b.wrapTo(SIZE);
		}
		if (this.seeker) {
			this.seeker.update(dt, this.ship ? this._wrapDelta(this.seeker.pos, this.ship.pos) : new V(), this.ship !== null);
			this.seeker.wrapTo(SIZE);
		} else if (this.wave >= 3 && this.boss === null) {
			this.seekerTimer -= dt;
			if (this.seekerTimer <= 0) this._spawnSeeker();
		}

		if (this.boss) {
			for (const shot of this.boss.update(dt, SIZE, this.ship ? this.ship.pos : new V(), this.ship !== null)) {
				shot.alive = true;
				this.bossShots.push(shot);
				this.bossShotCount += 1;
				if (this.bossShotCount % 4 === 0) this.sfx.play('bshot');
			}
		}
		for (const s of this.bossShots) {
			s.pos = s.pos.add(s.vel.mul(dt));
			if (s.life !== undefined) { // cow mines drift until they fizzle out
				s.life -= dt;
				if (s.life <= 0) s.alive = false;
			}
			if (s.pos.x < -20 || s.pos.y < -20 || s.pos.x > SIZE.x + 20 || s.pos.y > SIZE.y + 20) s.alive = false;
		}

		this._collide();
		if (this.boss) for (const pts of this.boss.takeSevered()) this._severTentacle(pts, true);
		this.bullets = this.bullets.filter((b) => b.alive);
		this.rocks = this.rocks.filter((r) => r.alive);
		this.bossShots = this.bossShots.filter((s) => s.alive);

		if (this.rocks.length === 0 && this.boss === null) {
			this.waveDelay -= dt;
			if (this.waveDelay <= 0) this._nextWave();
		}
	}

	_fire() {
		const ship = this.ship;
		this.bullets.push(new Bullet(ship.nose(), V.fromAngle(ship.rot).mul(Bullet.SPEED).add(ship.vel)));
		ship.fireCd = Ship.FIRE_DELAY;
		this.stats.shots += 1;
		this.sfx.play('shoot');
	}

	_collide() {
		const spawned = [];
		for (const b of this.bullets) {
			for (const r of this.rocks) {
				if (r.alive && this._wrapDelta(b.pos, r.pos).len() < r.radius * 0.92) {
					b.alive = false;
					this._breakRock(r, b.vel, spawned);
					break;
				}
			}
			if (b.alive && this.seeker && this._wrapDelta(b.pos, this.seeker.pos).len() < this.seeker.radius) {
				b.alive = false;
				this._killSeeker();
			}
			if (b.alive && this.boss) {
				const tentacle = this.boss.tentacleAt(b.pos, 8);
				if (tentacle >= 0) {
					b.alive = false;
					if (!this.boss.hurtTentacle(tentacle)) this.sfx.play('chip');
				} else if (this.boss.contains(b.pos)) {
					b.alive = false;
					this._hitBoss(b.pos);
				}
			}
		}

		const ship = this.ship;
		if (ship) {
			for (const r of this.rocks) {
				if (!r.alive) continue;
				const d = this._wrapDelta(ship.pos, r.pos);
				const reach = r.radius * 0.85 + (ship.shielded() ? SHIELD_RADIUS : ship.radius);
				if (d.len() >= reach) continue;
				if (ship.shielded()) {
					// Shove the rock out of the bubble and reflect it.
					const n = d.norm();
					r.pos = ship.pos.add(n.mul(reach + 2));
					const along = r.vel.dot(n);
					if (along < 0) r.vel = r.vel.sub(n.mul(2 * along));
					r.vel = r.vel.add(n.mul(40));
				} else if (ship.invuln <= 0) {
					this._breakRock(r, ship.vel, spawned);
					this._killShip();
					break;
				}
			}
		}
		if (this.ship && this.seeker && this.ship.invuln <= 0 && !this.ship.shielded()) {
			if (this._wrapDelta(this.ship.pos, this.seeker.pos).len() < this.ship.radius + this.seeker.radius) {
				this._killSeeker();
				this._killShip();
			}
		}
		this.rocks.push(...spawned);
		this._collideBoss();
	}

	_collideBoss() {
		const ship = this.ship;
		if (!ship) return;
		const boss = this.boss;
		if (boss) {
			const d = ship.pos.sub(boss.pos);
			const reach = boss.radiusAt(d.angle()) + (ship.shielded() ? SHIELD_RADIUS : ship.radius);
			if (d.len() < reach) {
				if (ship.shielded()) {
					// Bounce the ship off the boss's hide.
					const n = d.norm();
					ship.pos = boss.pos.add(n.mul(reach + 2));
					const along = ship.vel.dot(n);
					if (along < 0) ship.vel = ship.vel.sub(n.mul(2 * along));
					ship.vel = ship.vel.add(n.mul(120));
				} else if (ship.invuln <= 0) {
					this._killShip();
					return;
				}
			}
			if (!ship.shielded() && ship.invuln <= 0 && boss.tentacleAt(ship.pos, ship.radius + 4) >= 0) {
				this._killShip();
				return;
			}
		}
		for (const s of this.bossShots) {
			if (s.alive && ship.pos.dist(s.pos) < (ship.shielded() ? SHIELD_RADIUS : ship.radius + (s.r ?? 3))) {
				s.alive = false;
				if (!ship.shielded() && ship.invuln <= 0) {
					this._killShip();
					return;
				}
			}
		}
	}

	_hitBoss(at) {
		const boss = this.boss;
		const chunk = boss.hit(at);
		this.stats.hits += 1;
		this._addScore(HIT_POINTS);
		// A crumb flies off the hit point and crumbles away.
		const out = at.sub(boss.pos).norm();
		for (let i = 0; i < 2; i++) {
			const life = randRange(0.2, 0.35);
			const half = V.fromAngle(randf() * TAU).mul(randRange(2, 4));
			this.debris.push({ a: half.neg(), b: half, pos: at, rot: 0, spin: randRange(-6, 6),
				vel: boss.vel.add(out.rot(randRange(-0.8, 0.8)).mul(randRange(60, 140))),
				life, max: life, color: this.col, shrink: true });
		}
		for (let i = 0; i < 5; i++) {
			const dl = randRange(0.3, 0.7);
			this.dust.push({ pos: at, life: dl, max: dl, size: randRange(0.8, 1.4),
				vel: boss.vel.mul(0.5).add(out.rot(randRange(-1, 1)).mul(randRange(30, 120))) });
		}
		this.sfx.play('chip');
		this.shake = Math.max(this.shake, 1.5);
		if (chunk) this._breakChunk(chunk);
		if (boss.dead()) this._killBoss();
	}

	/** A broken-off chunk tumbles away, shrinking and fading, shedding dust along its edge. */
	_breakChunk({ pts, out }) {
		const boss = this.boss;
		let centre = new V();
		for (const p of pts) centre = centre.add(p);
		centre = centre.div(pts.length);
		const life = 1.4;
		this.chunks.push({ pts: pts.map((p) => p.sub(centre)), pos: centre, rot: 0, spin: randRange(-2.5, 2.5),
			vel: boss.vel.mul(0.5).add(out.rot(randRange(-0.3, 0.3)).mul(randRange(70, 110))), life, max: life });
		for (let i = 0; i < pts.length; i += 2) {
			const dl = randRange(0.4, 0.9);
			this.dust.push({ pos: pts[i], life: dl, max: dl, size: randRange(0.8, 1.6),
				vel: boss.vel.mul(0.5).add(out.rot(randRange(-0.9, 0.9)).mul(randRange(30, 140))) });
		}
		this.stats.chunks += 1;
		this._addScore(CHUNK_POINTS);
		this.sfx.play('boom3');
		this.shake = Math.max(this.shake, 6);
	}

	/** A severed tentacle falls apart into tumbling segments. */
	_severTentacle(pts, scored) {
		this._burst(pts.map((p) => p.sub(pts[0])), pts[0], 0, this.col, new V(), 0.8, false);
		if (scored) {
			this._addScore(TENTACLE_POINTS);
			this.sfx.play('boom1');
		}
	}

	_killBoss() {
		const boss = this.boss;
		for (const tn of boss.tentacles) if (tn.hp > 0) this._severTentacle(tn.pts, false);
		this._crumble(boss.outline(), boss.pos, boss.rot, boss.vel);
		this._spray(boss.pos, 60, this.col, 320);
		for (const s of this.bossShots) this.dust.push({ pos: s.pos, life: 0.5, max: 0.5, size: 1.2, vel: s.vel.mul(0.3) });
		this.bossShots = [];
		this._addScore(BOSS_BONUS * boss.level);
		this.stats.bosses += 1;
		this.sfx.play('bossdie');
		this.shake = 16;
		this.boss = null;
	}

	_breakRock(r, impact, out) {
		r.alive = false;
		this.stats.rocks += 1;
		this._addScore(ROCK_POINTS[r.tier]);
		this._crumble(r.shape, r.pos, r.rot, r.vel);
		this.sfx.play(`boom${r.tier}`);
		this.shake = Math.max(this.shake, r.tier * 2);
		if (r.tier > 1) {
			for (const side of [-1, 1]) {
				let vel = r.vel.rot(side * randRange(0.35, 0.9)).mul(randRange(1.15, 1.45));
				vel = vel.add(impact.norm().mul(25));
				if (vel.len() < 50) vel = vel.norm().mul(50);
				out.push(new Rock(r.pos, vel, r.tier - 1));
			}
		}
	}

	_killShip() {
		const ship = this.ship;
		this._burst(Ship.SHAPE, ship.pos, ship.rot, this.col, ship.vel, 1.6, false);
		this._burst(Ship.BASE, ship.pos, ship.rot, this.col, ship.vel, 1.6, false);
		this._spray(ship.pos, 30, this.col, 220);
		this.sfx.play('die');
		this.sfx.setThrust(false);
		this.shake = 12;
		this.stats.deaths += 1;
		this.lives -= 1;
		this.ship = null;
		this.respawnTimer = 2.2;
	}

	_killSeeker() {
		const s = this.seeker;
		this._addScore(SEEKER_POINTS);
		this.stats.seekers += 1;
		this._burst(Seeker.OUTER, s.pos, s.rot, this.col, s.vel, 1.3);
		this._spray(s.pos, 20, this.col, 200);
		this.sfx.play('kill');
		this.shake = Math.max(this.shake, 6);
		this.seeker = null;
		this.seekerTimer = randRange(14, 24);
	}

	_readInput() {
		if (this.autopilot) return this._autopilotInput();
		const p = (a) => this.input.pressed(a);
		return { left: p('turn_left'), right: p('turn_right'), thrust: p('thrust'), fire: p('fire'), shield: p('shield') };
	}

	/** Turn toward the nearest threat, shoot when lined up, shield when it gets close. */
	_autopilotInput() {
		const out = { left: false, right: false, thrust: false, fire: false, shield: false };
		const ship = this.ship;
		if (!ship) return out;
		const targets = [...this.rocks];
		if (this.seeker) targets.push(this.seeker);
		if (this.boss) targets.push(this.boss);
		let best = new V();
		let bestD = Infinity;
		for (const t of targets) {
			const d = this._wrapDelta(ship.pos, t.pos);
			if (d.len() < bestD) {
				bestD = d.len();
				best = d;
			}
		}
		if (bestD < Infinity) {
			const diff = wrapf(best.angle() - ship.rot, -Math.PI, Math.PI);
			out.left = diff < -0.05;
			out.right = diff > 0.05;
			out.fire = Math.abs(diff) < 0.25;
			out.shield = bestD < 90 || (this.boss !== null && bestD < this.boss.maxRadius() + 60);
			out.thrust = bestD > 350 && Math.abs(diff) < 0.5;
			for (const s of this.bossShots) if (ship.pos.dist(s.pos) < 70) out.shield = true;
			if (this.reckless) {
				out.fire = false;
				out.shield = false;
				out.thrust = true;
			}
		}
		return out;
	}

	/** Shortest vector from a to b on the wrapping playfield. */
	_wrapDelta(a, b) {
		const d = b.sub(a);
		return v(wrapf(d.x, -SIZE.x / 2, SIZE.x / 2), wrapf(d.y, -SIZE.y / 2, SIZE.y / 2));
	}

	// --- effects ---

	/** Break a shape into its edges and fling them outward. */
	_burst(points, at, angle, color, baseVel, power, isClosed = true) {
		const n = isClosed ? points.length : points.length - 1;
		for (let i = 0; i < n; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			const mid = a.add(b).div(2);
			const life = randRange(0.6, 1.1) * power;
			this.debris.push({
				a: a.sub(mid), b: b.sub(mid), pos: at.add(mid.rot(angle)), rot: angle,
				vel: baseVel.mul(0.5).add(mid.rot(angle).norm().mul(randRange(40, 120) * power)),
				spin: randRange(-4, 4), life, max: life, color,
			});
		}
	}

	/** Rock breakup: each edge shrinks away fast while dust drifts off along it. */
	_crumble(points, at, angle, baseVel) {
		for (let i = 0; i < points.length; i++) {
			const a = points[i].rot(angle);
			const b = points[(i + 1) % points.length].rot(angle);
			const mid = a.add(b).div(2);
			const out = mid.norm();
			const life = randRange(0.2, 0.35);
			this.debris.push({
				a: a.sub(mid).rot(-angle), b: b.sub(mid).rot(-angle), pos: at.add(mid), rot: angle,
				vel: baseVel.mul(0.5).add(out.mul(randRange(30, 80))), spin: randRange(-3, 3),
				life, max: life, color: this.col, shrink: true,
			});
			const specks = Math.floor(a.dist(b) / 6) + 1;
			for (let j = 0; j < specks; j++) {
				const dl = randRange(0.5, 1.1);
				this.dust.push({ pos: at.add(a.lerp(b, randf())), life: dl, max: dl, size: randRange(0.8, 1.6),
					vel: baseVel.mul(0.5).add(out.rot(randRange(-0.6, 0.6)).mul(randRange(25, 110))) });
			}
		}
	}

	_spray(at, count, color, speed) {
		for (let i = 0; i < count; i++) {
			const life = randRange(0.25, 0.7);
			this.sparks.push({ pos: at, vel: V.fromAngle(randf() * TAU).mul(randRange(0.2, 1.0) * speed), life, max: life, color });
		}
	}

	_updateFx(dt) {
		for (const d of this.debris) {
			d.pos = d.pos.add(d.vel.mul(dt));
			d.rot += d.spin * dt;
			d.vel = d.vel.mul(Math.pow(0.4, dt));
			d.life -= dt;
		}
		for (const p of this.dust) {
			p.pos = p.pos.add(p.vel.mul(dt));
			p.vel = p.vel.mul(Math.pow(0.3, dt));
			p.life -= dt;
		}
		for (const c of this.chunks) {
			c.pos = c.pos.add(c.vel.mul(dt));
			c.rot += c.spin * dt;
			c.life -= dt;
		}
		this.chunks = this.chunks.filter((c) => c.life > 0);
		for (const s of this.sparks) {
			s.pos = s.pos.add(s.vel.mul(dt));
			s.vel = s.vel.mul(Math.pow(0.2, dt));
			s.life -= dt;
		}
		this.debris = this.debris.filter((d) => d.life > 0);
		this.dust = this.dust.filter((p) => p.life > 0);
		this.sparks = this.sparks.filter((s) => s.life > 0);
	}

	// --- drawing: everything goes through ctx in 1280x720 logical units ---

	draw(ctx) {
		this.ctx = ctx;
		const col = this.col;
		ctx.lineWidth = 2;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.save();
		if (this.shake > 0) ctx.translate(randRange(-this.shake, this.shake), randRange(-this.shake, this.shake));
		for (const s of this.stars) this._circle(s.p, s.r, withAlpha(col, s.a * (0.6 + 0.4 * Math.sin(this.time * s.sp + s.ph))));
		const inMenu = this.state === State.TITLE || this.state === State.OPTIONS;
		const rockCol = inMenu ? withAlpha(col, 0.3) : col; // dim drifting rocks behind menu text
		for (const r of this.rocks) this._vec(r.shape, r.pos, r.rot, rockCol, r.radius + 4);
		for (const d of this.debris) {
			const k = d.life / d.max;
			const grow = d.shrink ? k * k : 1; // crumbling edges shrink to nothing
			this._line(xform([d.a.mul(grow), d.b.mul(grow)], d.rot, d.pos), withAlpha(d.color, k));
		}
		for (const c of this.chunks) {
			const k = c.life / c.max;
			this._vec(c.pts, c.pos, c.rot, withAlpha(col, k), 0, true, 0.4 + 0.6 * k);
		}
		for (const p of this.dust) this._circle(p.pos, p.size, withAlpha(col, 0.85 * p.life / p.max));
		for (const s of this.sparks) this._line([s.pos, s.pos.sub(s.vel.mul(0.025))], withAlpha(s.color, s.life / s.max));
		for (const b of this.bullets) this._line([b.pos.sub(b.vel.div(60)), b.pos], col); // one frame of travel, so phosphor trails join up
		if (this.seeker) {
			this._vec(Seeker.OUTER, this.seeker.pos, this.seeker.phase * 0.4, col, 20);
			this._vec(Seeker.INNER, this.seeker.pos, -this.seeker.phase, col, 20);
		}
		if (this.boss) {
			const look = this.ship ? this.ship.pos : this.boss.pos.add(v(0, 200)); // eyes follow the ship
			const art = this.boss.drawData(look);
			for (const pts of art.lines) this._line(pts, col);
			for (const [at, r] of art.dots) this._circle(at, r, col);
		}
		for (const s of this.bossShots) {
			if (s.mine) {
				const fade = clamp(s.life, 0, 1);
				this._vec(MINE, s.pos, this.time * 2, withAlpha(col, fade), 0);
				this._vec(MINE_SPIKES, s.pos, this.time * 2, withAlpha(col, fade), 0, false);
			} else {
				this._vec(BOSS_SHOT, s.pos, s.vel.angle(), col, 0);
			}
		}
		if (this.ship) this._drawShip();
		ctx.restore();
		this._drawHud();
		if (this.paused) {
			this._rect(0, 0, SIZE.x, SIZE.y, rgb(0, 0, 0, 0.7)); // dim the frozen game behind the menu
			if (this.pauseOptions) {
				this._drawOptions();
			} else {
				this._text('PAUSED', 0, 270, 56, col, true);
				PAUSE_ITEMS.forEach((item, i) => {
					const chosen = i === this.pauseSel;
					this._text(chosen ? `> ${item} <` : item, 0, 350 + i * 40, 28, withAlpha(col, chosen ? 1 : 0.5), true);
				});
				this._text('P / ESC  resume', 0, 500, 18, withAlpha(col, 0.6), true);
			}
		}
		if (this.showKeys) {
			const names = this.input.heldNames();
			this._text(`KEYS HELD (${names.length}): ${names.join('  ')}`, 24, SIZE.y - 24, 18, this.colHud);
		}
	}

	_drawShip() {
		const ship = this.ship;
		const col = this.col;
		if (ship.invuln > 0 && fposmod(this.time, 0.2) < 0.1) return;
		this._vec(Ship.SHAPE, ship.pos, ship.rot, col, 22, false);
		this._vec(Ship.BASE, ship.pos, ship.rot, col, 22, false);
		// Blinks faster the longer thrust is held (see Ship.FLAME_HZ_*).
		if (ship.flameLit()) this._vec(Ship.FLAME, ship.pos, ship.rot, col, 22);
		if (ship.shielded()) {
			const fade = clamp(ship.shieldTime / 0.3, 0, 1);
			const ctx = this.ctx;
			ctx.strokeStyle = css(withAlpha(col, fade));
			for (const o of this._wrapOffsets(ship.pos, 30)) {
				for (let i = 0; i < 6; i++) {
					const a0 = this.time * 3 + i * TAU / 6;
					ctx.beginPath();
					ctx.arc(ship.pos.x + o.x, ship.pos.y + o.y, SHIELD_RADIUS, a0, a0 + 0.7);
					ctx.stroke();
				}
			}
		}
	}

	_drawHud() {
		const col = this.col;
		const hud = this.colHud;
		switch (this.state) {
			case State.TITLE:
				this._text('DRIFTFIELD', 0, 170, 84, col, true);
				this._text('break the field before it breaks you', 0, 212, 20, col, true);
				TITLE_ITEMS.forEach((name, i) => {
					const chosen = i === this.titleSel;
					let item = name;
					if (name === 'WAVE') item = chosen ? `<  ${this.waveLabel(this.startWave)}  >` : this.waveLabel(this.startWave);
					else if (chosen) item = `> ${name} <`;
					this._text(item, 0, 290 + i * 40, 28, withAlpha(col, chosen ? 1 : 0.5), true);
				});
				this._text('ROTATE  A/D  or  LEFT/RIGHT      THRUST  W  or  UP      PAUSE  P', 0, 460, 18, col, true);
				this._text('FIRE  SPACE / CTRL / J / Z      SHIELD  SHIFT / E / K / X', 0, 486, 18, col, true);
				this._drawScores(530);
				this._text('ENTER  select      F1  show held keys', 0, 704, 14, withAlpha(col, 0.5), true);
				if (this.needsFocus && fposmod(this.uiTime, 1) < 0.65) this._text('CLICK TO PLAY', 0, 410, 24, col, true);
				return;
			case State.OPTIONS:
				this._drawOptions();
				return;
			case State.GAME_OVER:
				this._text('SIGNAL LOST', 0, 260, 64, col, true);
				this._text(pad6(this.score), 0, 310, 32, col, true);
				if (this.lastRank === 0) this._text('NEW BEST', 0, 350, 24, col, true);
				this._drawScores(400);
				if (this.overTimer <= 0 && fposmod(this.time, 1) < 0.65) this._text('PRESS ENTER', 0, 640, 28, col, true);
				break;
		}
		this._text(pad6(this.score), 24, 44, 30, hud);
		const best = this.highScores.length ? this.highScores[0] : 0;
		this._text(`BEST ${pad6(Math.max(best, this.score))}`, 0, 40, 18, hud, true);
		this._text(`WAVE ${this.wave}`, SIZE.x - 140, 40, 20, hud);
		for (let i = 0; i < Math.min(this.lives, 8); i++) {
			const icon = v(36 + i * 24, 72);
			this._vec(Ship.SHAPE, icon, -Math.PI / 2, hud, 0, false, 0.9);
			this._vec(Ship.BASE, icon, -Math.PI / 2, hud, 0, false, 0.9);
		}
		if (this.ship) {
			const ready = this.ship.shieldCd <= 0;
			const fill = 1 - this.ship.shieldCd / Ship.SHIELD_COOLDOWN;
			this._rect(24, 94, 90, 6, withAlpha(hud, 0.2), false);
			this._rect(24, 94, 90 * fill, 6, withAlpha(hud, ready ? hud.a : 0.35));
		}
		if (this.boss) {
			this._rect(SIZE.x / 2 - 150, 52, 300, 6, withAlpha(hud, 0.2), false);
			this._rect(SIZE.x / 2 - 150, 52, 300 * this.boss.health(), 6, hud);
		}
		if (this.waveBanner > 0 && this.state === State.PLAYING && !this.paused) {
			this._text(this.bannerText, 0, 340, 44, withAlpha(hud, hud.a * Math.min(this.waveBanner, 1)), true);
		}
	}

	/** "WAVE 6" or, for a boss wave, "WAVE 6  -  SPACE JELLY". */
	waveLabel(w) {
		if (w % BOSS_EVERY !== 0) return `WAVE ${w}`;
		const n = w / BOSS_EVERY - 1;
		return `WAVE ${w}  -  ${Boss.NAMES[Boss.KINDS[n % Boss.KINDS.length]]}`;
	}

	_drawOptions() {
		const col = this.col;
		const ctx = this.ctx;
		this._text('OPTIONS', 0, 170, 56, col, true);
		const custom = this.colorPreset >= PRESET_COLORS.length;
		OPTION_ROWS.forEach((row, i) => {
			const y = 270 + i * 50;
			const chosen = i === this.optSel;
			const c = withAlpha(col, chosen ? 1 : 0.55);
			this._text((chosen ? '> ' : '  ') + row, 420, y, 26, c);
			switch (row) {
				case 'COLOUR':
					this._text(`<  ${custom ? 'CUSTOM' : PRESET_NAMES[this.colorPreset]}  >`, 640, y, 26, c);
					break;
				case 'HUE': {
					// A strip of every hue, with a marker on the custom one.
					for (let h = 0; h < 36; h++) this._rect(640 + h * 6, y - 14, 6, 10, hsv(h / 36, 0.75, 1, custom ? 1 : 0.18));
					const mx = 640 + this.customHue * 216;
					this._line([v(mx, y - 20), v(mx, y + 2)], withAlpha(col, custom ? 1 : 0.4));
					break;
				}
				case 'GLOW':
					this._text(`<  ${this.glowOn ? 'ON' : 'OFF'}  >`, 640, y, 26, c);
					break;
				case 'STRENGTH':
					for (let t = 0; t < 10; t++) {
						const lit = t < Math.round(this.glowStrength * 10);
						const a = (lit ? 1 : 0.2) * (this.glowOn ? 1 : 0.4);
						this._rect(640 + t * 22, y - 18, 16, 16, withAlpha(col, a), lit);
					}
					break;
			}
		});
		this._text('UP/DOWN  select      LEFT/RIGHT  change      ESC  back', 0, 560, 18, withAlpha(col, 0.6), true);
		// Preview ship turning slowly with its flame blinking.
		const at = v(640, 630);
		const face = -Math.PI / 2 + Math.sin(this.uiTime * 0.8) * 0.6;
		this._vec(Ship.SHAPE, at, face, col, 0, false, 1.6);
		this._vec(Ship.BASE, at, face, col, 0, false, 1.6);
		if (fposmod(this.uiTime, 0.2) < 0.1) this._vec(Ship.FLAME, at, face, col, 0, true, 1.6);
		ctx.lineWidth = 2;
	}

	_drawScores(y) {
		const col = this.col;
		this._text('TOP SCORES', 0, y, 20, withAlpha(col, 0.8), true);
		if (this.highScores.length === 0) this._text('no scores yet', 0, y + 30, 18, withAlpha(col, 0.5), true);
		this.highScores.forEach((s, i) => this._text(`${i + 1}.  ${pad6(s)}`, 0, y + 30 + i * 26, 20, col, true));
	}

	/** Draw a vector shape, repeated across the wrap seam when near an edge. */
	_vec(points, at, angle, color, reach, isClosed = true, scale = 1) {
		const pts = xform(points, angle, at, scale);
		if (isClosed) pts.push(pts[0]);
		for (const o of this._wrapOffsets(at, reach)) this._line(o.isZero() ? pts : pts.map((p) => p.add(o)), color);
	}

	_line(pts, color) {
		const ctx = this.ctx;
		ctx.strokeStyle = css(color);
		ctx.beginPath();
		ctx.moveTo(pts[0].x, pts[0].y);
		for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
		ctx.stroke();
	}

	_circle(at, r, color) {
		const ctx = this.ctx;
		ctx.fillStyle = css(color);
		ctx.beginPath();
		ctx.arc(at.x, at.y, r, 0, TAU);
		ctx.fill();
	}

	_rect(x, y, w, h, color, filled = true) {
		const ctx = this.ctx;
		if (filled) {
			ctx.fillStyle = css(color);
			ctx.fillRect(x, y, w, h);
		} else {
			ctx.strokeStyle = css(color);
			ctx.lineWidth = 1;
			ctx.strokeRect(x, y, w, h);
			ctx.lineWidth = 2;
		}
	}

	_wrapOffsets(at, reach) {
		const xs = [0];
		const ys = [0];
		if (at.x < reach) xs.push(SIZE.x);
		else if (at.x > SIZE.x - reach) xs.push(-SIZE.x);
		if (at.y < reach) ys.push(SIZE.y);
		else if (at.y > SIZE.y - reach) ys.push(-SIZE.y);
		const out = [];
		for (const x of xs) for (const y of ys) out.push(v(x, y));
		return out;
	}

	/** Text at a baseline; centred text spans the full width. Sits just under full beam brightness. */
	_text(s, x, y, size, color, centered = false) {
		const ctx = this.ctx;
		ctx.font = `${size}px ${FONT}`;
		ctx.textAlign = centered ? 'center' : 'left';
		ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = css(withAlpha(color, color.a * 0.88));
		ctx.fillText(s, centered ? SIZE.x / 2 : x, y);
	}

	// --- scores and options ---

	_load() {
		const data = this.store.load();
		if (!data) return;
		this.highScores = Array.isArray(data.top) ? data.top.filter(Number.isFinite).slice(0, 5) : [];
		const o = data.options || {};
		if (Number.isInteger(o.colorPreset)) this.colorPreset = clamp(o.colorPreset, 0, PRESET_COLORS.length);
		if (Number.isFinite(o.customHue)) this.customHue = fposmod(o.customHue, 1);
		if (typeof o.glowOn === 'boolean') this.glowOn = o.glowOn;
		if (Number.isFinite(o.glowStrength)) this.glowStrength = clamp(o.glowStrength, 0.1, 1);
	}

	/** Test runs (self-test, autopilot) never touch the player's save. */
	_save() {
		if (this.autopilot) return;
		this.store.save({
			top: this.highScores,
			options: { colorPreset: this.colorPreset, customHue: this.customHue, glowOn: this.glowOn, glowStrength: this.glowStrength },
		});
	}

	/** Insert into the top five; returns the rank (0 = best) or -1. */
	_recordScore(value) {
		if (value <= 0 || this.autopilot) return -1;
		this.highScores.push(value);
		this.highScores.sort((a, b) => b - a);
		this.highScores = this.highScores.slice(0, 5);
		this._save();
		return this.highScores.indexOf(value);
	}
}

const pad6 = (n) => String(n).padStart(6, '0');
