struct Settings {
  photo: vec4f,       // where the photo would be, in reel pixels: x, y, width, height
  time: f32,
  travel: f32,        // seconds from the shape's place in the photo to the copy's own
  life: f32,
}
struct Copy {
  origin: vec3f,      // x, y, scale
  start: f32,
  goal: vec3f,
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

@group(0) @binding(0) var<uniform> s: Settings;
@group(0) @binding(1) var<storage, read> copies: array<Copy>;
@group(0) @binding(2) var<storage, read> shapes: array<Shape>;
@group(0) @binding(3) var photo: texture_2d<f32>;
@group(0) @binding(4) var distances: texture_2d_array<f32>; // to each shape's edge, negative inside, 1 = the photo's width
@group(0) @binding(5) var smooth_sampler: sampler;

const PAD = 0.04;       // room around a copy for its soft edge, in shape radiuses

fn photoAt(p: vec2f) -> vec2f { return (p - s.photo.xy) / s.photo.zw; }

/** Distance from p to the edge of the photo, in reel pixels: negative inside. */
fn photoEdge(p: vec2f) -> f32 {
  let past = max(s.photo.xy - p, p - s.photo.xy - s.photo.zw);
  return length(max(past, vec2f(0))) + min(max(past.x, past.y), 0);
}

struct CopyVertex {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,       // place in the shape: 0 at its center, 1 at its radius
  @location(1) @interpolate(flat) id: u32,
}

@vertex fn copyVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> CopyVertex {
  const CORNERS = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let c = copies[id]; let shape = shapes[c.shape];
  let q = CORNERS[i] * (shape.extent / shape.radius + PAD);
  let arrived = 1 - pow(1 - clamp((s.time - c.start) / s.travel, 0, 1), 3); // fast at first, then slower
  let pose = mix(c.origin, c.goal, arrived);
  let p = pose.xy + q * pose.z * shape.radius;

  var out: CopyVertex;
  out.pos = vec4f(p.x / 540 - 1, 1 - p.y / 960, 0, 1);
  out.q = q; out.id = id;
  return out;
}

fn noise(p: vec2f) -> f32 { // smooth, 0 to 1
  return 0.5 + 0.25 * (sin(p.x * 1.7 + 1.3 * sin(p.y * 1.1)) + sin(p.y * 2.3 + 1.7 * sin(p.x * 0.9 + 2)));
}

/** The color has its alpha multiplied in. */
@fragment fn copyFragment(v: CopyVertex) -> @location(0) vec4f {
  let c = copies[v.id]; let shape = shapes[c.shape];
  let source = shape.center + v.q * shape.radius; let uv = photoAt(source);
  let color = textureSample(photo, smooth_sampler, uv).rgb;
  var d = textureSampleLevel(distances, smooth_sampler, uv, c.shape, 0).r * s.photo.z;
  d = max(d, photoEdge(source)) / shape.radius; // a shape cut off by the photo ends there

  // at the end the edge eats its way in, unevenly
  let gone = 1 - clamp((c.end - s.time) / min(1.4, 0.4 * s.life), 0, 1);
  d += gone * (1.05 + 0.7 * (noise(v.q * 7 + c.phase) - 0.5));

  let lit = color * (1 + 0.5 * c.vel * exp(-5 * (s.time - c.start)));
  return vec4f(lit, 1) * clamp(0.5 - d / max(fwidth(d), 1e-5), 0, 1);
}
