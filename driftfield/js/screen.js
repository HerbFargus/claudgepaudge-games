'use strict';
// Draws the game into an off-screen 2D canvas, then runs it through a vector-monitor look in
// WebGL2. The live frame gets white-hot cores and bloom; a persistence buffer remembers recent
// frames and is drawn as a crisp, deeper-tinted afterglow (no bloom), like phosphor that keeps
// glowing after the beam has moved on. Glow off shows just the plain lines. Without WebGL2 the
// plain lines are copied straight to the screen.

const TRAIL_DECAY = 0.86; // brightness the persistence buffer keeps per 60 Hz frame
const TRAIL_FLOOR = 3 / 255; // subtracted every frame so faint ghosts fade fully to black
const BACKDROP = [0.01, 0.01, 0.03];

const VERT = `#version 300 es
out vec2 uv;
void main() {
	// One triangle covering the screen; uv runs 0..1 across the visible part.
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	uv = p;
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEADER = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
float peak(vec3 c) { return max(c.r, max(c.g, c.b)); }
`;

// Persistence: fade the old trail, then stamp this frame over it. Bright pixels replace what is
// under them while dark pixels let the old trail show through.
const TRAIL = HEADER + `
uniform sampler2D cur;
uniform sampler2D prev;
uniform float keep;
uniform float floorv;
void main() {
	vec3 c = texture(cur, uv).rgb;
	vec3 p = max(texture(prev, uv).rgb * keep - floorv, 0.0);
	o = vec4(c + p * (1.0 - peak(c)), 1.0);
}`;

// One direction of a 9-tap gaussian (5 fetches using linear filtering).
const BLUR = HEADER + `
uniform sampler2D src;
uniform vec2 dir;
void main() {
	vec3 c = texture(src, uv).rgb * 0.2270270270;
	c += (texture(src, uv + dir * 1.3846153846).rgb + texture(src, uv - dir * 1.3846153846).rgb) * 0.3162162162;
	c += (texture(src, uv + dir * 3.2307692308).rgb + texture(src, uv - dir * 3.2307692308).rgb) * 0.0702702703;
	o = vec4(c, 1.0);
}`;

const COMPOSITE = HEADER + `
uniform sampler2D cur;   // this frame's lines
uniform sampler2D trail; // persistence buffer
uniform sampler2D bloom; // blurred current frame
uniform bool enabled;
uniform float strength;
uniform float afterglow;
uniform float resScale; // buffer pixels per 1280x720 unit, so the halo keeps its size
uniform float time;
uniform vec3 backdrop;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
	vec3 b = texture(cur, uv).rgb;
	float l = peak(b);
	if (!enabled) {
		o = vec4(backdrop + b, 1.0);
		return;
	}
	// Tight halo hugging each line.
	vec2 px = resScale / vec2(textureSize(cur, 0));
	vec3 halo = vec3(0.0);
	for (int i = 0; i < 8; i++) {
		float a = float(i) * 0.785398;
		halo += texture(cur, uv + vec2(cos(a), sin(a)) * px * 2.0).rgb;
	}
	halo /= 8.0;
	vec3 wide = texture(bloom, uv).rgb;
	// The beam overdrives the phosphor, so the brightest line centres burn towards white.
	vec3 core = mix(b, vec3(l), smoothstep(0.5, 1.0, l) * 0.45);
	// Afterglow: the remembered frames, drawn sharp in a deeper, more saturated tint. The power
	// curve makes it drop quickly from the beam then linger as a long faint tail.
	vec3 t = texture(trail, uv).rgb;
	float tl = peak(t);
	vec3 tint = t / max(tl, 0.0001);
	tint = clamp(mix(vec3(dot(tint, vec3(0.3333))), tint, 1.7), 0.0, 1.0);
	vec3 after = tint * pow(tl, 1.8) * afterglow * (1.0 - l);
	// Faint frame-to-frame brightness flutter plus a slow wobble.
	float flicker = 1.0 + (hash(floor(time * 30.0)) - 0.5) * 0.06 + sin(time * 7.3) * 0.01;
	o = vec4(backdrop + (core + after + halo * 0.6 * strength + wide * 1.9 * strength) * flicker, 1.0);
}`;

class Screen {
	constructor(canvas, game) {
		this.canvas = canvas;
		this.game = game;
		this.lines = document.createElement('canvas'); // the game draws plain lines here
		this.ctx = this.lines.getContext('2d');
		this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
		this.flat = this.gl ? null : canvas.getContext('2d'); // fallback: no glow
		if (this.gl) this._initGl();
		this.scale = 0;
		this.clock = 0;
		window.addEventListener('resize', () => this._fit());
		this._fit();
	}

	/** Letterbox the 16:9 picture into the window and render at the display's real resolution. */
	_fit() {
		const fit = Math.min(window.innerWidth / SIZE.x, window.innerHeight / SIZE.y);
		const scale = clamp(fit * (window.devicePixelRatio || 1), 1, 2.5);
		this.canvas.style.width = `${Math.floor(SIZE.x * fit)}px`;
		this.canvas.style.height = `${Math.floor(SIZE.y * fit)}px`;
		if (scale === this.scale) return;
		this.scale = scale;
		const w = Math.round(SIZE.x * scale), h = Math.round(SIZE.y * scale);
		this.canvas.width = this.lines.width = w;
		this.canvas.height = this.lines.height = h;
		if (this.gl) this._makeTargets(w, h);
	}

	render(dt) {
		this.clock += dt;
		const { ctx, scale } = this;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.lines.width, this.lines.height);
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		this.game.draw(ctx);
		if (this.gl) this._glow(dt);
		else this._plain();
	}

	_plain() {
		const f = this.flat;
		f.fillStyle = css(rgb(...BACKDROP));
		f.fillRect(0, 0, this.canvas.width, this.canvas.height);
		f.drawImage(this.lines, 0, 0);
	}

	_glow(dt) {
		const gl = this.gl;
		const on = this.game.glowOn;
		gl.bindTexture(gl.TEXTURE_2D, this.cur);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.lines);

		// game -> trail (ping-pong), game -> blur_h -> blur_v, then composite to the screen.
		const [prev, next] = this.trails;
		this._pass(this.trailProg, next, { cur: this.cur, prev: prev.tex },
			{ keep: on ? Math.pow(TRAIL_DECAY, dt * 60) : 0, floorv: TRAIL_FLOOR });
		this.trails = [next, prev];
		const hw = this.blurH.w, hh = this.blurH.h;
		this._pass(this.blurProg, this.blurH, { src: this.cur }, { dir: [1.5 / hw, 0] });
		this._pass(this.blurProg, this.blurV, { src: this.blurH.tex }, { dir: [0, 1.5 / hh] });
		this._pass(this.compProg, null, { cur: this.cur, trail: next.tex, bloom: this.blurV.tex }, {
			enabled: on, strength: this.game.glowStrength, afterglow: 0.75, resScale: this.scale,
			time: this.clock, backdrop: BACKDROP,
		});
	}

	_initGl() {
		const gl = this.gl;
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); // uv (0,0) = bottom-left everywhere
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); // empty space stays pure black
		gl.bindVertexArray(gl.createVertexArray());
		this.trailProg = this._program(TRAIL);
		this.blurProg = this._program(BLUR);
		this.compProg = this._program(COMPOSITE);
		this.cur = this._texture(1, 1);
	}

	_makeTargets(w, h) {
		const fresh = (tw, th) => {
			const tex = this._texture(tw, th);
			const fb = this.gl.createFramebuffer();
			this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fb);
			this.gl.framebufferTexture2D(this.gl.FRAMEBUFFER, this.gl.COLOR_ATTACHMENT0, this.gl.TEXTURE_2D, tex, 0);
			return { tex, fb, w: tw, h: th };
		};
		this.trails = [fresh(w, h), fresh(w, h)];
		this.blurH = fresh(Math.round(w / 2), Math.round(h / 2));
		this.blurV = fresh(Math.round(w / 2), Math.round(h / 2));
	}

	_texture(w, h) {
		const gl = this.gl;
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return tex;
	}

	_program(fragSrc) {
		const gl = this.gl;
		const compile = (type, src) => {
			const s = gl.createShader(type);
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
			return s;
		};
		const prog = gl.createProgram();
		gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
		gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragSrc));
		gl.linkProgram(prog);
		if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
		return prog;
	}

	/** Draw one full-screen pass into target (null = the screen). */
	_pass(prog, target, textures, uniforms) {
		const gl = this.gl;
		gl.useProgram(prog);
		gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
		gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
		Object.entries(textures).forEach(([name, tex], unit) => {
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, tex);
			gl.uniform1i(gl.getUniformLocation(prog, name), unit);
		});
		for (const [name, val] of Object.entries(uniforms)) {
			const loc = gl.getUniformLocation(prog, name);
			if (typeof val === 'boolean') gl.uniform1i(loc, val ? 1 : 0);
			else if (typeof val === 'number') gl.uniform1f(loc, val);
			else if (val.length === 2) gl.uniform2fv(loc, val);
			else gl.uniform3fv(loc, val);
		}
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}
}
