'use strict';
// Boot: wires input, sound, saving and the screen to the game and runs the frame loop.
// URL options: ?autopilot (the game plays itself), ?wave=N (start a game on wave N),
// ?selftest[&reckless] (fast autopilot run; the result goes to the page title and console).

(() => {
	const params = new URLSearchParams(location.search);
	const selftest = params.has('selftest');
	const SAVE_KEY = 'driftfield.save';
	const store = {
		load() {
			try {
				return JSON.parse(localStorage.getItem(SAVE_KEY));
			} catch {
				return null;
			}
		},
		save(data) {
			try {
				localStorage.setItem(SAVE_KEY, JSON.stringify(data));
			} catch {
				// private window or blocked storage: scores just won't persist
			}
		},
	};

	const sfx = new Sfx();
	let game = null;
	const input = new Input({ onPress: () => sfx.unlock(), onF1: () => { game.showKeys = !game.showKeys; } });
	game = new Game({ sfx, input, store, autopilot: params.has('autopilot'), selftest, reckless: params.has('reckless') });
	if (selftest || params.has('autopilot') || params.has('wave')) game.startGame(clamp(Number(params.get('wave')) || 1, 1, 99));
	const screen = new Screen(document.getElementById('screen'), game);
	window.driftfield = { game, screen, input }; // handy from the dev console

	let last = performance.now();
	let done = false;
	function frame(now) {
		const delta = Math.min((now - last) / 1000, 0.25);
		last = now;
		game.needsFocus = !document.hasFocus();
		input.update();
		if (selftest && !done) {
			for (let i = 0; i < 8; i++) game.step(1 / 60);
			if (game.state === State.GAME_OVER || game.time > 240) {
				done = true;
				const result = `SELFTEST done: time=${game.time.toFixed(1)}s score=${game.score} wave=${game.wave} ${JSON.stringify(game.stats)}`;
				document.title = result;
				console.log(result);
			}
		} else if (!selftest) {
			game.frame(delta);
		}
		screen.render(delta);
		input.endFrame();
		requestAnimationFrame(frame);
	}
	requestAnimationFrame(frame);
})();
