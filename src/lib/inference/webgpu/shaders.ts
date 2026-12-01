/**
 * WGSL kernels for the local SmolLM2 inference engine.
 *
 * The MLP intervention happens in `silu_scale`: each of the 2,560 intermediate
 * activations is multiplied by the recipe value for that exact layer/neuron
 * before the down-projection. This is a real activation intervention, not a
 * prompt or output shim.
 */

export const MATVEC_WGSL = /* wgsl */ `
struct Params {
  rows: u32,
  cols: u32,
  blocksPerRow: u32,
  pad: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> W: array<u32>;
@group(0) @binding(2) var<storage, read> X: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;

var<workgroup> partials: array<f32, 128>;

fn unpack_q4_0(base: u32, k: u32, acc_in: f32) -> f32 {
  var acc = acc_in;
  let scale = bitcast<f32>(W[base]);
  for (var j = 0u; j < 16u; j = j + 1u) {
    let packed = W[base + 1u + (j >> 2u)];
    let byte = (packed >> ((j & 3u) * 8u)) & 0xffu;
    let lo = f32(byte & 0x0fu) - 8.0;
    let hi = f32((byte >> 4u) & 0x0fu) - 8.0;
    acc = acc + (lo * X[k + j] + hi * X[k + j + 16u]) * scale;
  }
  return acc;
}

fn unpack_q4_1(base: u32, k: u32, acc_in: f32) -> f32 {
  var acc = acc_in;
  let scale = bitcast<f32>(W[base]);
  let offset = bitcast<f32>(W[base + 1u]);
  for (var j = 0u; j < 16u; j = j + 1u) {
    let packed = W[base + 2u + (j >> 2u)];
    let byte = (packed >> ((j & 3u) * 8u)) & 0xffu;
    let lo = f32(byte & 0x0fu) * scale + offset;
    let hi = f32((byte >> 4u) & 0x0fu) * scale + offset;
    acc = acc + lo * X[k + j] + hi * X[k + j + 16u];
  }
  return acc;
}

fn unpack_q8_0(base: u32, k: u32, acc_in: f32) -> f32 {
  var acc = acc_in;
  let scale = bitcast<f32>(W[base]);
  for (var j = 0u; j < 32u; j = j + 1u) {
    let packed = W[base + 1u + (j >> 2u)];
    let byte = (packed >> ((j & 3u) * 8u)) & 0xffu;
    let q = f32(bitcast<i32>(byte << 24u) >> 24u);
    acc = acc + q * scale * X[k + j];
  }
  return acc;
}

fn finish_row(row: u32, acc: f32, lid: u32) {
  partials[lid] = acc;
  workgroupBarrier();
  if (lid < 4u) {
    let base = lid * 32u;
    var total = 0.0;
    for (var i = 0u; i < 32u; i = i + 1u) {
      total = total + partials[base + i];
    }
    let outRow = (row / 4u) * 4u + lid;
    if (outRow < P.rows) {
      Y[outRow] = total;
    }
  }
}

@compute @workgroup_size(128)
fn matvec_q4_0(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let sub = lid >> 5u;
  let lane = lid & 31u;
  let row = wid.x * 4u + sub;
  var acc = 0.0;
  if (row < P.rows) {
    let stride = 5u;
    var b = lane;
    loop {
      if (b >= P.blocksPerRow) { break; }
      let base = (row * P.blocksPerRow + b) * stride;
      acc = unpack_q4_0(base, b * 32u, acc);
      b = b + 32u;
    }
  }
  finish_row(row, acc, lid);
}

@compute @workgroup_size(128)
fn matvec_q4_1(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let sub = lid >> 5u;
  let lane = lid & 31u;
  let row = wid.x * 4u + sub;
  var acc = 0.0;
  if (row < P.rows) {
    let stride = 6u;
    var b = lane;
    loop {
      if (b >= P.blocksPerRow) { break; }
      let base = (row * P.blocksPerRow + b) * stride;
      acc = unpack_q4_1(base, b * 32u, acc);
      b = b + 32u;
    }
  }
  finish_row(row, acc, lid);
}

@compute @workgroup_size(128)
fn matvec_q8_0(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let sub = lid >> 5u;
  let lane = lid & 31u;
  let row = wid.x * 4u + sub;
  var acc = 0.0;
  if (row < P.rows) {
    let stride = 9u;
    var b = lane;
    loop {
      if (b >= P.blocksPerRow) { break; }
      let base = (row * P.blocksPerRow + b) * stride;
      acc = unpack_q8_0(base, b * 32u, acc);
      b = b + 32u;
    }
  }
  finish_row(row, acc, lid);
}
`;

export const RMSNORM_WGSL = /* wgsl */ `
struct Params {
  n: u32,
  eps: f32,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
var<workgroup> red: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) lid: u32) {
  var sum = 0.0;
  var i = lid;
  loop {
    if (i >= P.n) { break; }
    sum = sum + X[i] * X[i];
    i = i + 256u;
  }
  red[lid] = sum;
  workgroupBarrier();
  var stride = 128u;
  loop {
    if (stride == 0u) { break; }
    if (lid < stride) { red[lid] = red[lid] + red[lid + stride]; }
    workgroupBarrier();
    stride = stride >> 1u;
  }
  let scale = inverseSqrt(red[0] / f32(P.n) + P.eps);
  i = lid;
  loop {
    if (i >= P.n) { break; }
    Y[i] = X[i] * scale * W[i];
    i = i + 256u;
  }
}
`;

export const SILU_SCALE_WGSL = /* wgsl */ `
struct Params {
  n: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> GATE: array<f32>;
@group(0) @binding(2) var<storage, read> UP: array<f32>;
@group(0) @binding(3) var<storage, read> SCALE: array<f32>;
@group(0) @binding(4) var<storage, read_write> OUT: array<f32>;
@group(0) @binding(5) var<storage, read_write> CAPTURE: array<f32>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= P.n) { return; }
  let g = GATE[i];
  let silu = g / (1.0 + exp(-g));
  let activation = silu * UP[i] * SCALE[i];
  OUT[i] = activation;
  CAPTURE[i] = activation;
}
`;

export const ADD_WGSL = /* wgsl */ `
struct Params {
  n: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> A: array<f32>;
@group(0) @binding(2) var<storage, read> B: array<f32>;
@group(0) @binding(3) var<storage, read_write> OUT: array<f32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= P.n) { return; }
  OUT[i] = A[i] + B[i];
}
`;

export const EMBED_Q8_WGSL = /* wgsl */ `
struct Params {
  token: u32,
  cols: u32,
  blocksPerRow: u32,
  pad: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> W: array<u32>;
@group(0) @binding(2) var<storage, read_write> OUT: array<f32>;

@compute @workgroup_size(128)
fn main(@builtin(local_invocation_index) lid: u32) {
  var b = lid;
  loop {
    if (b >= P.blocksPerRow) { break; }
    let base = (P.token * P.blocksPerRow + b) * 9u;
    let scale = bitcast<f32>(W[base]);
    let k = b * 32u;
    for (var j = 0u; j < 32u; j = j + 1u) {
      let packed = W[base + 1u + (j >> 2u)];
      let byte = (packed >> ((j & 3u) * 8u)) & 0xffu;
      let q = f32(bitcast<i32>(byte << 24u) >> 24u);
      OUT[k + j] = q * scale;
    }
    b = b + 128u;
  }
}
`;

export const ROPE_KV_WGSL = /* wgsl */ `
struct Params {
  pos: u32,
  layer: u32,
  nHeads: u32,
  kvHeads: u32,
  headDim: u32,
  maxPos: u32,
  theta: f32,
  pad: f32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> Q: array<f32>;
@group(0) @binding(2) var<storage, read> K: array<f32>;
@group(0) @binding(3) var<storage, read> V: array<f32>;
@group(0) @binding(4) var<storage, read_write> QROT: array<u32>;
@group(0) @binding(5) var<storage, read_write> KV: array<u32>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let halfDim = P.headDim >> 1u;
  let totalQ = P.nHeads * halfDim;
  let totalK = P.kvHeads * halfDim;
  let totalV = P.kvHeads * halfDim;
  let idx = gid.x;
  if (idx < totalQ) {
    let head = idx / halfDim;
    let d = idx % halfDim;
    let base = head * P.headDim;
    // The GGUF converter stores Q/K head dimensions interleaved as
    // (0, 32), (1, 33), ... (31, 63) so that RoPE can rotate adjacent
    // values. This is the layout llama.cpp expects.
    let q0 = Q[base + d * 2u];
    let q1 = Q[base + d * 2u + 1u];
    let angle = f32(P.pos) * pow(P.theta, -2.0 * f32(d) / f32(P.headDim));
    let c = cos(angle);
    let s = sin(angle);
    QROT[head * halfDim + d] = pack2x16float(vec2<f32>(q0 * c - q1 * s, q1 * c + q0 * s));
    return;
  }
  if (idx < totalQ + totalK) {
    let local = idx - totalQ;
    let head = local / halfDim;
    let d = local % halfDim;
    let base = head * P.headDim;
    let k0 = K[base + d * 2u];
    let k1 = K[base + d * 2u + 1u];
    let angle = f32(P.pos) * pow(P.theta, -2.0 * f32(d) / f32(P.headDim));
    let c = cos(angle);
    let s = sin(angle);
    let dst = head * P.maxPos * halfDim + P.pos * halfDim + d;
    KV[dst] = pack2x16float(vec2<f32>(k0 * c - k1 * s, k1 * c + k0 * s));
    return;
  }
  if (idx < totalQ + totalK + totalV) {
    let local = idx - totalQ - totalK;
    let head = local / halfDim;
    let d = local % halfDim;
    let base = head * P.headDim;
    let v0 = V[base + d * 2u];
    let v1 = V[base + d * 2u + 1u];
    let vBase = P.kvHeads * P.maxPos * halfDim;
    let dst = vBase + head * P.maxPos * halfDim + P.pos * halfDim + d;
    KV[dst] = pack2x16float(vec2<f32>(v0, v1));
    return;
  }
}
`;

const MAX_ATTN_POS = 2048;

export const ATTENTION_WGSL = /* wgsl */ `
struct Params {
  seqLen: u32,
  maxPos: u32,
  nHeads: u32,
  kvHeads: u32,
  headDim: u32,
  kvGroup: u32,
  scale: f32,
  pad: u32,
};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> QROT: array<u32>;
@group(0) @binding(2) var<storage, read> KV: array<u32>;
@group(0) @binding(3) var<storage, read_write> OUT: array<f32>;

var<workgroup> probs: array<f32, ${MAX_ATTN_POS}>;
var<workgroup> qa: array<f32, 32>;
var<workgroup> qb: array<f32, 32>;
var<workgroup> red: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) tid: u32) {
  let head = wid.x;
  if (head >= P.nHeads) { return; }
  let halfDim = P.headDim >> 1u;
  let kvHead = head / P.kvGroup;
  if (tid < halfDim) {
    let pair = unpack2x16float(QROT[head * halfDim + tid]);
    qa[tid] = pair.x;
    qb[tid] = pair.y;
  }
  workgroupBarrier();

  var localMax = -1.0e30;
  var s = tid;
  loop {
    if (s >= P.seqLen) { break; }
    let base = kvHead * P.maxPos * halfDim + s * halfDim;
    var dot = 0.0;
    for (var d = 0u; d < 32u; d = d + 1u) {
      let pair = unpack2x16float(KV[base + d]);
      dot = dot + qa[d] * pair.x + qb[d] * pair.y;
    }
    let score = dot * P.scale;
    probs[s] = score;
    localMax = max(localMax, score);
    s = s + 64u;
  }
  red[tid] = localMax;
  workgroupBarrier();
  var stride = 32u;
  loop {
    if (stride == 0u) { break; }
    if (tid < stride) { red[tid] = max(red[tid], red[tid + stride]); }
    workgroupBarrier();
    stride = stride >> 1u;
  }
  let maxv = red[0];
  workgroupBarrier();

  var localSum = 0.0;
  s = tid;
  loop {
    if (s >= P.seqLen) { break; }
    let e = exp(probs[s] - maxv);
    probs[s] = e;
    localSum = localSum + e;
    s = s + 64u;
  }
  red[tid] = localSum;
  workgroupBarrier();
  stride = 32u;
  loop {
    if (stride == 0u) { break; }
    if (tid < stride) { red[tid] = red[tid] + red[tid + stride]; }
    workgroupBarrier();
    stride = stride >> 1u;
  }
  let sumv = red[0];
  workgroupBarrier();

  if (tid < halfDim) {
    var acc0 = 0.0;
    var acc1 = 0.0;
    let vBase = P.kvHeads * P.maxPos * halfDim;
    for (var j = 0u; j < P.seqLen; j = j + 1u) {
      let p = probs[j] / sumv;
      let pair = unpack2x16float(KV[vBase + kvHead * P.maxPos * halfDim + j * halfDim + tid]);
      acc0 = acc0 + p * pair.x;
      acc1 = acc1 + p * pair.y;
    }
    OUT[head * P.headDim + tid * 2u] = acc0;
    OUT[head * P.headDim + tid * 2u + 1u] = acc1;
  }
}
`;
