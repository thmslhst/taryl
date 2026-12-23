struct Settings {
  photo: vec4f,       // where the photo is, in reel pixels: x, y, width, height
  shown: vec4f,       // where it stops and the background starts: left, top, right, bottom
  background: vec4f,
  time: f32,
  height: f32,
  length: f32,
  speed: f32,
  life: f32,
  velHeight: f32,
  shine: f32,
  firstWave: u32,
  endWave: u32,
}
struct Wave { origin: vec2f, start: f32, vel: f32 }

@group(0) @binding(0) var<uniform> s: Settings;
@group(0) @binding(1) var<storage, read> waves: array<Wave>;
@group(0) @binding(2) var photo: texture_2d<f32>;
@group(0) @binding(3) var smooth_mirrored: sampler;

const TAU = 6.2831853;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4 - 1, f32(i >> 1u) * 4 - 1, 0, 1); // one triangle that covers everything
}

/** Slope of the water surface at p: the sum of every wave alive, about -1 to 1 for each. */
fn slope(p: vec2f) -> vec2f {
  var sum = vec2f(0);
  for (var i = s.firstWave; i < s.endWave; i++) {
    let w = waves[i];
    let age = s.time - w.start;
    let away = p - w.origin;
    let d = length(away);
    let x = (d - s.speed * age) / s.length; // wavelengths ahead of the front; negative behind it
    let train = smoothstep(0.5, 0, x) * exp(min(x, 0) * 0.9);
    let fade = max(1 - age / s.life, 0);
    let strength = mix(1, w.vel, s.velHeight) * train * fade * fade * smoothstep(0, 0.5 * s.length, d);
    sum += away / max(d, 1) * sin(TAU * x) * strength;
  }
  return sum;
}

@fragment fn fragment(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let bend = slope(pos.xy);
  let p = pos.xy - bend * s.height; // the slope refracts the photo underneath
  var color = textureSample(photo, smooth_mirrored, (p - s.photo.xy) / s.photo.zw).rgb;

  let light = dot(bend, vec2f(-0.5, -0.85)) * s.shine; // from the top left
  color = color * (1 + 0.7 * light) + pow(max(light, 0), 3) * 0.6;

  let inside = clamp(min(p - s.shown.xy, s.shown.zw - p) + 0.5, vec2f(0), vec2f(1));
  return vec4f(mix(s.background.rgb, color, inside.x * inside.y), 1);
}
