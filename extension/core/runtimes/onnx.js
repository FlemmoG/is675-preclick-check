// ONNX runtime adapter. `ort` (onnxruntime-web) is injected so the same code runs in the
// extension's offscreen document and in Node for `npm run models:verify` and tests.

export async function createOnnxSession(ort, bytes) {
  return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
}

/**
 * Run one ONNX inference.
 * `feeds` is a list of { name, dtype, dims, data } built by the model package.
 * Returns the raw output array for runtime.output.name.
 */
export async function runOnnx(ort, session, feeds, outputName) {
  const inputs = {};
  for (const f of feeds) {
    let data = f.data;
    if (f.dtype === 'int64') data = BigInt64Array.from(f.data.map((x) => BigInt(x)));
    else if (f.dtype === 'int32') data = Int32Array.from(f.data);
    else if (f.dtype === 'float32') data = Float32Array.from(f.data);
    else if (f.dtype === 'string') data = f.data.map(String);
    else throw new Error(`Unsupported ONNX input dtype ${f.dtype}`);
    inputs[f.name] = new ort.Tensor(f.dtype, data, f.dims);
  }
  const out = await session.run(inputs, [outputName]);
  const t = out[outputName];
  if (!t) throw new Error(`ONNX output "${outputName}" not found`);
  return Array.from(t.data, Number);
}
