'use strict';
// Keyboard and gamepad actions. A key tapped between two frames still counts for the next frame,
// so quick presses are never lost.

const KEYS = {
	turn_left: ['ArrowLeft', 'KeyA'], turn_right: ['ArrowRight', 'KeyD'], thrust: ['ArrowUp', 'KeyW'],
	fire: ['Space', 'ControlLeft', 'ControlRight', 'KeyJ', 'KeyZ'],
	shield: ['ShiftLeft', 'ShiftRight', 'KeyE', 'KeyK', 'KeyX'],
	start: ['Enter', 'NumpadEnter'], back: ['Escape'], pause: ['KeyP'],
	menu_up: ['ArrowUp', 'KeyW'], menu_down: ['ArrowDown', 'KeyS'],
	menu_left: ['ArrowLeft', 'KeyA'], menu_right: ['ArrowRight', 'KeyD'],
};

// Standard gamepad layout: 0 A, 1 B, 5 right shoulder, 8 back, 9 start, 12-15 d-pad up/down/left/right.
const PADS = {
	turn_left: [14], turn_right: [15], thrust: [12, 5], fire: [0], shield: [1],
	start: [9], back: [8], pause: [9], menu_up: [12], menu_down: [13], menu_left: [14], menu_right: [15],
};

const GAME_KEYS = new Set([...Object.values(KEYS).flat(), 'F1']);

class Input {
	/** onPress: called on every press (used to unlock audio); onF1: toggle the held-keys overlay. */
	constructor({ onPress, onF1 }) {
		this.held = new Set();
		this.tapped = new Set(); // went down since the last frame ended
		this.pad = new Set();
		this.padPrev = new Set();
		window.addEventListener('keydown', (e) => {
			if (GAME_KEYS.has(e.code)) e.preventDefault(); // no page scrolling or browser help
			onPress();
			if (e.repeat) return;
			if (e.code === 'F1') {
				onF1();
				return;
			}
			this.held.add(e.code);
			this.tapped.add(e.code);
		});
		window.addEventListener('keyup', (e) => this.held.delete(e.code));
		window.addEventListener('blur', () => this.held.clear()); // no stuck keys after Alt-Tab
		window.addEventListener('pointerdown', onPress);
	}

	/** Call once per frame before the game reads input. */
	update() {
		this.pad = new Set();
		const pads = navigator.getGamepads ? navigator.getGamepads() : [];
		for (const gp of pads) {
			if (!gp) continue;
			for (const [action, buttons] of Object.entries(PADS)) {
				if (buttons.some((b) => gp.buttons[b] && gp.buttons[b].pressed)) this.pad.add(action);
			}
		}
	}

	/** Call once per frame after the game has read input. */
	endFrame() {
		this.tapped.clear();
		this.padPrev = this.pad;
	}

	pressed(action) {
		return KEYS[action].some((k) => this.held.has(k) || this.tapped.has(k)) || this.pad.has(action);
	}

	justPressed(action) {
		return KEYS[action].some((k) => this.tapped.has(k)) || (this.pad.has(action) && !this.padPrev.has(action));
	}

	heldNames() {
		return [...this.held].map((k) => k.replace(/^(Key|Digit|Arrow)/, ''));
	}
}
