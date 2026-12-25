'use strict';
// Runs the game logic headless in Node with the autopilot flying, like the Godot --selftest.
//   node tools/selftest.js [--reckless] [--wave=N] [--seconds=240]
// Prints one SELFTEST line with the run's stats; exits non-zero if the game throws.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const args = process.argv.slice(2);
const flag = (name, dflt) => {
	const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
	if (!hit) return dflt;
	return hit.includes('=') ? Number(hit.split('=')[1]) : true;
};

const context = vm.createContext({ console, Math, Number, String, Array, Float32Array, Object, JSON, Infinity, Error });
for (const file of ['vec.js', 'entities.js', 'boss.js', 'game.js']) {
	const src = path.join(__dirname, '..', 'js', file);
	vm.runInContext(fs.readFileSync(src, 'utf8'), context, { filename: src });
}

context.opts = { reckless: flag('reckless', false), wave: flag('wave', 1), seconds: flag('seconds', 240) };
vm.runInContext(`
	const quiet = { play() {}, setThrust() {} };
	const noInput = { pressed: () => false, justPressed: () => false, heldNames: () => [] };
	const noStore = { load: () => null, save() { throw new Error('self-test must not save'); } };
	const game = new Game({ sfx: quiet, input: noInput, store: noStore, selftest: true, reckless: opts.reckless });
	game.startGame(opts.wave);
	while (game.state !== State.GAME_OVER && game.time < opts.seconds) game.step(1 / 60);
	console.log('SELFTEST done: time=' + game.time.toFixed(1) + 's score=' + game.score + ' wave=' + game.wave +
		' lives=' + game.lives + ' state=' + game.state + ' ' + JSON.stringify(game.stats));
`, context, { filename: 'selftest-run' });
