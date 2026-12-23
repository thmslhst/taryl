struct Settings {
  photo: vec4f,       // where the photo is, in reel pixels: x, y, width, height
  background: vec4f,
  lines: vec4f,       // color of everything that is drawn as a line
  time: f32,
  start: f32,         // first moment of the clip
  warp: f32,
  warpSpeed: f32,
  travel: f32,        // seconds from the photo to the copy's place
  pulse: f32,         // how loud the last notes were, fading
  shadow: f32,
  dim: f32,
  outline: f32,
  rings: f32,
  wire: f32,
  life: f32,
  warpKind: u32,
  firstRing: u32,     // copies young enough to send a ring around their shape
  endCopy: u32,
  shapeCount: u32,
}
struct Copy {
  origin: vec4f,      // x, y, scale, angle
  goal: vec4f,
  start: f32,
  end: f32,
  vel: f32,
  phase: f32,
  shape: u32,
}
struct Shape {
  center: vec2f,      // in reel pixels
  extent: vec2f,      // half its width and height
  radius: f32,        // the larger of the two
}
struct Mark { a: vec2f, b: vec2f, width: f32, alpha: f32, glyph: f32 } // a line from a to b, or a letter

@group(0) @binding(0) var<uniform> s: Settings;
@group(0) @binding(1) var<storage, read> copies: array<Copy>;
@group(0) @binding(2) var<storage, read> shapes: array<Shape>;
@group(0) @binding(3) var<storage, read> marks: array<Mark>;
@group(0) @binding(4) var photo: texture_2d<f32>;
@group(0) @binding(5) var distances: texture_2d_array<f32>; // to each shape's edge, negative inside, 1 = the photo's width
@group(0) @binding(6) var letters: texture_2d<f32>;
@group(0) @binding(7) var smooth_sampler: sampler;

const TAU = 6.2831853;
const PAD = 0.24;       // room around a copy for its shadow, in shape radiuses
const CELLS = 32u;      // a copy is a sheet of 32 × 32 cells that can be bent
const RING_LIFE = 1.8;  // seconds; also in webgpu.ts

fn photoAt(p: vec2f) -> vec2f { return (p - s.photo.xy) / s.photo.zw; }

/** Distance from p to the edge of the photo, in reel pixels: negative inside. */
fn photoEdge(p: vec2f) -> f32 {
  let past = max(s.photo.xy - p, p - s.photo.xy - s.photo.zw);
  return length(max(past, vec2f(0))) + min(max(past.x, past.y), 0);
}

/** Lays a color over another; both have their alpha multiplied in. */
fn over(top: vec4f, below: vec4f) -> vec4f { return top + below * (1 - top.a); }

// ---------- the photo, with the rings around the shape ----------
@vertex fn backVertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4 - 1, f32(i >> 1u) * 4 - 1, 0, 1); // one triangle that covers everything
}

/** Distance from p to the edge of a shape in the photo, in reel pixels; also works beyond the photo. */
fn distanceTo(p: vec2f, shape: u32) -> f32 {
  let d = textureSampleLevel(distances, smooth_sampler, photoAt(p), shape, 0).r * s.photo.z; // beyond the photo: as at its edge
  let beyond = max(photoEdge(p), 0);
  return select(d, max(d, 0) + beyond, beyond > 0);
}

@fragment fn backFragment(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = pos.xy;
  var color = textureSample(photo, smooth_sampler, photoAt(p)).rgb;

  var d = 1e6;
  for (var i = 0u; i < s.shapeCount; i++) { d = min(d, distanceTo(p, i)); }
  let begun = smoothstep(0.2, 1.6, s.time - s.start) * f32(s.shapeCount > 0);
  let gray = vec3f(dot(color, vec3f(0.3, 0.59, 0.11)));
  let dimmed = mix(color, gray, 0.55) * 0.5 * (1 - 0.35 * exp(-max(d, 0) / 36));
  color = mix(color, dimmed, s.dim * begun * smoothstep(-1.0, 3.0, d));

  color = mix(s.background.rgb, color, clamp(0.5 - photoEdge(p), 0, 1));

  // every note sends three thin lines outward that keep the shape of the outline
  for (var i = s.firstRing; i < s.endCopy; i++) {
    let c = copies[i];
    let age = s.time - c.start;
    let front = 150 * age * (1.3 - 0.35 * age / RING_LIFE) - distanceTo(p, c.shape);
    let nearest = clamp(round(front / 15), 0, 2);
    let line = 1 - smoothstep(0.5, 1.6, abs(front - 15 * nearest));
    let fade = 1 - age / RING_LIFE;
    color = mix(color, s.lines.rgb, line * s.rings * fade * fade * (0.3 + 0.7 * c.vel) * (1 - 0.3 * nearest));
  }
  return vec4f(color, 1);
}

// ---------- the copies ----------
struct CopyVertex {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,       // place in the shape: 0 at its center, 1 at its radius
  @location(1) arrived: f32,   // 0 when leaving, 1 in place
  @location(2) @interpolate(flat) id: u32,
}

fn turned(q: vec2f, angle: f32) -> vec2f {
  let c = cos(angle); let n = sin(angle);
  return vec2f(c * q.x - n * q.y, n * q.x + c * q.y);
}

/** Bends the sheet a copy is printed on. `amount` is about 0 to 1.5. */
fn bend(at: vec2f, amount: f32, age: f32, phase: f32) -> vec2f {
  let t = s.time * s.warpSpeed;
  var q = at;
  switch s.warpKind {
    case 0u: { // flow: carried by slow eddies, large ones first
      q += amount * 0.26 * vec2f(sin(q.y * 2.1 + phase + t * 0.9), cos(q.x * 2.3 + phase * 1.7 - t * 0.8));
      q += amount * 0.13 * vec2f(sin(q.y * 4.7 - t * 1.3 + phase * 2.3), cos(q.x * 4.1 + t * 1.1 + phase));
      q += amount * 0.05 * vec2f(sin(q.y * 9.7 + t * 1.9), cos(q.x * 10.3 - t * 1.7 + phase));
    }
    case 1u: { // twist: wound up around the center
      let wound = 1 - smoothstep(0, 1.35, length(q));
      q = turned(q, amount * 3.2 * wound * (0.75 + 0.45 * sin(t * 0.9 + phase)));
    }
    case 2u: { // melt: runs down in drips
      let drip = pow(0.5 + 0.5 * sin(q.x * 5.3 + phase + 0.7 * sin(q.x * 11.0 + phase * 2)), 2.5);
      let run = 1 - exp(-0.45 * age * s.warpSpeed);
      q.y += amount * run * (0.25 + 1.7 * drip) * smoothstep(-1.1, 1.1, q.y);
      q.x += amount * 0.06 * sin(q.y * 6 + phase + t);
    }
    default: { // bloom: pushed out into petals
      let r = length(q); let angle = atan2(q.y, q.x);
      let petals = sin(angle * 5 + phase + 0.5 * sin(t * 0.7)) + 0.5 * sin(angle * 3 - t * 0.6 + phase * 2);
      q *= 1 + amount * smoothstep(0, 0.8, r) * (0.3 * petals + 0.12 * sin(t * 1.4 + phase));
    }
  }
  return q;
}

@vertex fn copyVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> CopyVertex {
  const CORNERS = array(vec2u(0, 0), vec2u(1, 0), vec2u(0, 1), vec2u(0, 1), vec2u(1, 0), vec2u(1, 1));
  let c = copies[id]; let shape = shapes[c.shape];
  let cell = i / 6u;
  let grid = vec2f(vec2u(cell % CELLS, cell / CELLS) + CORNERS[i % 6u]) / f32(CELLS);
  let q = (grid * 2 - 1) * (shape.extent / shape.radius + PAD);

  // the side facing the goal leaves first, so the copy stretches on its way
  let age = s.time - c.start;
  let way = c.goal.xy - c.origin.xy;
  let ahead = 0.5 + 0.5 * clamp(dot(q, way / max(length(way), 1)), -1, 1);
  let late = (0.1 + 0.6 * s.warp) * (1 - ahead);           // also in webgpu.ts, for the center
  let x = clamp((age / s.travel - late) / (1 - 0.5 * late), 0, 1);
  let arrived = 1 - pow(1 - x, 3);

  let pose = mix(c.origin, c.goal, arrived);
  let struck = c.vel * exp(-1.3 * max(age - 0.4 * s.travel, 0));
  let amount = s.warp * smoothstep(0, 0.8, arrived) * (0.45 + 0.9 * struck + 0.5 * s.pulse);
  let p = pose.xy + bend(turned(q, pose.w), amount, age, c.phase) * pose.z * shape.radius;

  var out: CopyVertex;
  out.pos = vec4f(p.x / 540 - 1, 1 - p.y / 960, 0, 1);
  out.q = q; out.arrived = arrived; out.id = id;
  return out;
}

fn noise(p: vec2f) -> f32 { // smooth, 0 to 1
  return 0.5 + 0.25 * (sin(p.x * 1.7 + 1.3 * sin(p.y * 1.1)) + sin(p.y * 2.3 + 1.7 * sin(p.x * 0.9 + 2)));
}

@fragment fn copyFragment(v: CopyVertex) -> @location(0) vec4f {
  let c = copies[v.id]; let shape = shapes[c.shape];
  let source = shape.center + v.q * shape.radius; let uv = photoAt(source);
  let photoColor = textureSample(photo, smooth_sampler, uv).rgb;
  var d = textureSampleLevel(distances, smooth_sampler, uv, c.shape, 0).r * s.photo.z;
  d = max(d, photoEdge(source)) / shape.radius; // a shape cut off by the photo ends there

  // at the end the edge eats its way in, unevenly
  let gone = 1 - clamp((c.end - s.time) / min(1.4, 0.4 * s.life), 0, 1);
  d += gone * (1.05 + 0.7 * (noise(v.q * 7 + c.phase) - 0.5));

  let pixel = max(fwidth(d), 1e-5);
  let grid = v.q / 0.2; let gridPixel = max(fwidth(grid), vec2f(1e-5));
  let age = s.time - c.start;
  let left = 1 - gone;
  let border = shape.extent / shape.radius + PAD - abs(v.q); // to the end of the sheet

  let shade = s.shadow * 0.65 * exp(-max(d, 0) / 0.085) * smoothstep(0, 0.12, min(border.x, border.y)) * v.arrived * pow(left, 4); // gone before the copy is
  var color = vec4f(0, 0, 0, shade);
  let lit = photoColor * (1 + 0.5 * c.vel * exp(-5 * age));
  color = over(vec4f(lit, 1) * clamp(0.5 - d / pixel, 0, 1), color);

  let square = abs(fract(grid - 0.5) - 0.5) / gridPixel;
  let wires = (1 - smoothstep(0.2, 1.2, min(square.x, square.y))) * s.wire * exp(-0.9 * age) * left * select(0.4, 0.75, d < 0);
  color = over(vec4f(s.lines.rgb, 1) * wires * smoothstep(0, 0.15, v.arrived), color);

  let stroke = (1 - smoothstep(0.6, 1.6, abs(d) / pixel)) * s.outline * (0.4 + 0.6 * exp(-0.5 * age)) * smoothstep(1, 0.7, gone);
  return over(vec4f(s.lines.rgb, 1) * stroke, color);
}

// ---------- lines and letters ----------
struct MarkVertex {
  @builtin(position) pos: vec4f,
  @location(0) across: f32,    // pixels from the middle of the line
  @location(1) letter: vec2f,  // pixel of the letters texture
  @location(2) @interpolate(flat) id: u32,
}

@vertex fn markVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> MarkVertex {
  const CORNERS = array(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  let m = marks[id]; let corner = CORNERS[i];
  var out: MarkVertex;
  var p: vec2f;
  if (m.glyph >= 0) { // a is its top left, b its size
    p = m.a + corner * m.b;
    out.letter = vec2f(m.glyph * m.b.x, 0) + corner * m.b;
  } else {
    let along = normalize(m.b - m.a + vec2f(1e-4, 0));
    out.across = (corner.y * 2 - 1) * (m.width / 2 + 2);
    p = mix(m.a, m.b, corner.x) + vec2f(-along.y, along.x) * out.across;
  }
  out.pos = vec4f(p.x / 540 - 1, 1 - p.y / 960, 0, 1);
  out.id = id;
  return out;
}

@fragment fn markFragment(v: MarkVertex) -> @location(0) vec4f {
  let m = marks[v.id];
  let letter = textureLoad(letters, vec2u(v.letter), 0).rg; // the letter, and the shade around it
  let away = abs(v.across) - m.width / 2;
  var ink = clamp(0.5 - away, 0, 1);
  var shade = 0.3 * clamp(1 - away / 2, 0, 1); // keeps white lines visible on snow
  if (m.glyph >= 0) { ink = letter.r; shade = 0.5 * letter.g; }
  return over(vec4f(s.lines.rgb, 1) * ink, vec4f(0, 0, 0, shade)) * m.alpha;
}
