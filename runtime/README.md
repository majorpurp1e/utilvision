# Reduced ONNX Runtime Web

The web build serves a matching JavaScript loader and WASM binary compiled from [ONNX Runtime 1.22.0](https://github.com/microsoft/onnxruntime/tree/v1.22.0). The public JavaScript API comes from the pinned `onnxruntime-web` package. The [operator list](operators.config) covers the display detector, Tiny and Full. Flash uses the same operators. The browser runs pre-optimized ORT graphs with SIMD and one, two or four CPU threads.

## Model conversion

For a normal website build the compiled files are already in this repository. To regenerate them, use Linux, Python 3.12, ONNX 1.17.0 and ONNX Runtime 1.22.0. From the repository root, use an empty working directory for conversion. Keep the three v2.1 ONNX sources pinned in [the model lock](../tools/models.mjs).

```sh
APP="$PWD"
WORK=$(mktemp -d)
mkdir "$WORK/models"
cp weights/*.onnx "$WORK/models/"
ORT_CONVERT_ONNX_MODELS_TO_ORT_OPTIMIZATION_LEVEL=all \
  python3 -m onnxruntime.tools.convert_onnx_models_to_ort "$WORK/models" \
  --output_dir "$WORK/networks" --optimization_style Fixed --enable_type_reduction
python3 runtime/pack.py "$WORK/networks" "$WORK/weights"
python3 runtime/pack_flash.py "$WORK/networks" "$WORK/weights"
```

Compare the generated operator and type list with `operators.config` after excluding comment lines. Rebuild with the new list whenever the graphs require different kernels. The packer records optimized graph checksums before packing. The [unpacker](../src/graphs.js) reconstructs each byte stream. [Release tests](../tests/release.test.mjs) compare these bytes to the recorded SHA-256 digests.

### Flash weight storage

The second packer uses the optimized display and Tiny graphs. For each eligible FP32 tensor, it groups 64 consecutive values under one FP32 scale, the largest absolute value divided by 127. It stores the rounded signed codes and those scales in UVQ1 files. Small, one-dimensional and unaligned tensors are copied unchanged. The browser expands the codes to FP32 before creating a session. Quantization changes the values, so Flash has separate tests for its expanded graphs and separate accuracy results.

## Runtime compilation

Follow the [WASM build setup](https://onnxruntime.ai/docs/build/web.html) for the pinned runtime. We used Emscripten 4.0.4, CMake 3.31.6, Ninja, Node.js and host protoc 3.21.12. Use the ONNX Runtime checkout with its submodules ready and the Emscripten environment active. Set `ORT_SRC` to that checkout and keep `APP` and `WORK` from above.

```sh
cd "$ORT_SRC"
python3 tools/ci_build/build.py --build_dir "$WORK/build" --config MinSizeRel \
  --cmake_generator Ninja --skip_submodule_sync --skip_tests --build_wasm \
  --enable_wasm_simd --enable_wasm_threads --disable_ml_ops --minimal_build \
  --include_ops_by_config "$APP/runtime/operators.config" --enable_reduced_operator_type_support \
  --disable_wasm_exception_catching --enable_wasm_api_exception_catching --disable_rtti \
  --path_to_protoc_exe "$(command -v protoc)" --parallel 5 \
  --cmake_extra_defines onnxruntime_BUILD_UNIT_TESTS=OFF --update --build
cd "$WORK/build/MinSizeRel"
python3 "$APP/runtime/fast-kernels.py" compile
python3 "$APP/runtime/fast-ops.py" compile link
```

The tuning scripts reuse Ninja’s compiler commands and enable `-O3` for the math library and selected CPU kernels. Use the loader and WASM pair from `tuned/`. The published binary uses a generic build root in diagnostic strings. Local build paths, compiler versions and graph conversion order can change checksums.

Review the generated files before replacing the pinned pair, optimized graphs and hashes together. Keep the source ONNX files and compatibility URLs available for older tabs. Run `npm run build -- --verify-hub`, `npm test` and the offline Chrome tests described in the [project guide](../README.md). Compare both readers on the same development inputs before publishing a new model build.
