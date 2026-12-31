# UtilVision

**Read a digital electricity meter in the browser, even offline.** [Open the reader](https://utilvision.vercel.app/) · [Explore the architecture](https://utilvision.vercel.app/about.html) · [Hugging Face model card](https://huggingface.co/majorpurple/utilvision-onnx)

UtilVision pairs a display detector with a digit reader. Choose [Flash](https://utilvision.vercel.app/?model=flash#models) for the smallest download, [Tiny](https://utilvision.vercel.app/?model=tiny#models) for everyday use or [Full](https://utilvision.vercel.app/?model=full#models) for the highest development accuracy. The entire pipeline runs in a Web Worker using ONNX Runtime Web. You can inspect the selected display, digit row, processed crop and timings next to the prediction.

## Try it offline

1. Open [the reader](https://utilvision.vercel.app/) in a browser with site storage enabled. Choose **Download Tiny**. Wait for **Ready offline**.
2. Close the tab, disconnect and reopen the same address in that browser profile. On a phone you can add the reader to the home screen. Open it and check the saved model there before disconnecting.
3. Take a photo, choose a local file or tap a built-in example. **Live camera** repeats the scan until you stop it or leave the tab. Allow camera access only when prompted.
4. Compare **Indoor LCD** across the three readers. Flash and Tiny can insert a decimal that Full omits. **Breaker box** illustrates a case where the reader should return no value.

Photos and predictions stay in memory on this device. The app has no upload endpoint or analytics. Clearing site data removes saved models. The browser can also evict them when storage is low. Use **Manage downloads** to check status, repair or remove a model.

If your phone shows **Download Lite** or **19.6 MiB** for Tiny, open [Update UtilVision](https://utilvision.vercel.app/update.html) online in the same browser. It checks the current production build and opens the updated reader. Refresh any older tabs when you are done with the photos in them. You can also use **Manage downloads → Check for updates**.

The update prepares replacements for verified, installed readers only. Lite becomes Tiny. A failed transfer leaves the previous release usable. Keep enough space for both versions during the upgrade, particularly if you use Full. The app checks the new reader on a local example before retiring its old files.

## Engines and model sizes

**Flash** stays on the custom WASM engine to minimize the download. It reuses Tiny’s 640 × 640 detector and PP-OCRv4 Mobile architecture. Both optimized graphs use [grouped 8-bit storage](runtime/pack_flash.py) for large weights. The browser expands them to FP32 before inference. Flash skips zoom when both boxes score at least 0.5 and the digit row fits fully inside the display at more than 40% of its width. It took this shortcut on 124 of 240 development images.

### Tiny and Full

**Hybrid · Auto** starts with the custom WebAssembly reader. As soon as this reader is verified, you can scan even while the optional GPU files are downloading. **Cancel GPU** keeps the CPU reader offline. In the background a separate worker checks WebGPU on the bundled round meter. It must read `00037` twice and beat the WASM reference time by more than 10% on the repeat pass. The next scan then uses WebGPU. Each result names the engine that actually read the frame. The timings under Engine describe only the example.

Hybrid is selected for new installs with an available hardware adapter unless the browser requests data saving or reports at most 2 GiB of device memory. A saved WASM reader stays usable without downloading anything. Choose **Hybrid** or **WebGPU** under **Engine** to add acceleration. WebGPU waits for verification and skips the speed comparison. Both options include WASM for offline recovery. Device loss retries the same frame once. **Manage downloads** lets you remove the GPU files separately.

### Phones

The reader checks for a hardware adapter in a dedicated worker over HTTPS or localhost. It tries core WebGPU first, then [compatibility mode](https://developer.chrome.com/blog/new-in-webgpu-146) if needed. Browser support alone does not establish whether these ONNX models run correctly. A failed GPU check or timeout leaves WASM active. The only saved calibration data is the WASM reference time for each release, model and thread setting.

On devices reporting at most 4 GiB, touch devices with unknown memory, and touch devices using Full, Hybrid keeps one inference worker at a time. A photo interrupts GPU preparation and the reader tries again when idle. Live camera uses the ready engine in this mode and defers any pending check until the stream ends. Other devices can prepare WebGPU while WASM finishes a scan. Leaving the page stops the camera and cancels pending background checks.

WebAssembly uses four threads on isolated devices reporting at least eight logical processors, two on devices with four to seven and one elsewhere. Devices with four or more can choose two or four threads. The thread setting does not change file sizes.

These are timings for the individual engines. Hybrid has the same saved files as WebGPU and can serve a first scan with WASM during GPU startup.

| Web app v2.3 | Saved files | Estimated transfer | First scan | Repeat scan |
| --- | ---: | ---: | ---: | ---: |
| Flash · WASM 4 threads | 6.68 MiB | 4.92 MiB | 0.80 s | 452 ms |
| Tiny · WASM 2 threads | 10.97 MiB | 9.03 MiB | 1.51 s | 1,084 ms |
| Tiny · WASM 4 threads | 10.97 MiB | 9.03 MiB | 1.13 s | 708 ms |
| Tiny · WebGPU | 33.16 MiB | 14.06 MiB | 6.04 s | 144 ms |
| Full · WASM 2 threads | 65.83 MiB | 57.24 MiB | 2.63 s | 2,159 ms |
| Full · WASM 4 threads | 65.83 MiB | 57.24 MiB | 1.88 s | 1,283 ms |
| Full · WebGPU | 88.50 MiB | 62.72 MiB | 6.88 s | 264 ms |

Transfer estimates use Brotli quality 3. The app and examples add about 4 MiB. These are medians on Windows, headless Chrome 159, a Ryzen 7 6800H and GeForce RTX 3060 Laptop GPU with a training job running. Each configuration had two fresh workers reading the round meter and 12 repeat scans across three meter examples. The first scan includes startup and shader compilation. The files were local and images decoded before timing. Hardware, device load and detector passes affect latency. We have not timed physical phones.

The [custom WASM build](runtime/) contains the 28 operators used by the optimized graphs. Its runtime shrank from 10.76 to 1.30 MiB. WebGPU uses the version-matched ONNX Runtime Web bundle and JSEP. [Build-time overlays](tools/overlay.mjs) reuse weights in the base files to reconstruct byte-identical source ONNX graphs for WebGPU. Build and release tests verify all three source hashes. For Tiny and Full, the engines returned identical readings and blanks across 240 development inputs.

[Tiny](https://utilvision.vercel.app/about.html#tiny) uses the same PP-OCRv4 Mobile checkpoint as [v2.0 Lite](https://huggingface.co/majorpurple/utilvision-onnx/tree/825c261d85de5992bb20927c10b1537a00d3ff52/v2.0). Its large weights are stored in FP16 and converted to FP32 for inference. The original ONNX reader export shrank from 7.61 MB to 3.86 MB.

The [Hugging Face v2.1 files](https://huggingface.co/majorpurple/utilvision-onnx/tree/b1fbcdd526adf2080005b8f1bbe522dc6f5fd7df/v2.1) are the ONNX sources in [weights](weights/). The WASM path uses optimized ORT graphs. The detector and Tiny use lossless tensor packing (`.uvp`) and Full uses `.ort` directly. The [release manifest](https://utilvision.vercel.app/release.json) lists source digests separately from installed assets. The [original three graphs](https://huggingface.co/majorpurple/utilvision-onnx/tree/71296678e4f3140fe103b5061ab8532a232596a1) remain available for older integrations.

## From pixels to digits

1. [Pixel transforms](src/pixels.js) orient, letterbox and scale a photo for a two-class 640 × 640 detector.
2. [Crop selection](src/pipeline.js) pairs the display and digit row. It checks other views when needed and masks a neighboring register code when the row boundary is clear. Unsupported pairs produce a blank result.
3. [The inference worker](src/inference.worker.js) runs one reader on the 96 × 320 crop. Full is a 50/50 weight average of two compatible PP-OCRv6 Medium readers, WS3 and FA, evaluated as one model. Greedy CTC decoding preserves leading zeros and decimal points. Empty strings, malformed values, fewer than three digits and low average scores are rejected.
4. [Offline setup](src/storage.js) checks the selected files and a reference inference. [The service worker](sw.js) saves the versioned app, runtime and examples locally. A new shell must pass its integrity checks before it can take over. All three profiles share the WASM runtime. Tiny and Full also share their detector.

## Development results

| Reader | Numeric match | Exact match | Wrong value | Unread | Background readings |
| --- | ---: | ---: | ---: | ---: | ---: |
| Flash | 146 / 168 | 142 / 168 | 19 | 3 | 0 / 72 |
| Tiny | 149 / 168 | 145 / 168 | 18 | 1 | 0 / 72 |
| Full | 157 / 168 | 155 / 168 | 10 | 1 | 0 / 72 |

We used these 168 meter photos and 72 backgrounds to refine the pipeline and compare models. Unread cases count in the denominator. Numeric matching allows equivalent formatting. Exact matching requires every character to match. Results describe this development set. [View the aggregate comparisons](src/benchmark.json).

Tiny reproduced Lite’s readings and blank results on all 240 inputs in a Chrome replay. In a separate close-up comparison, Lite read one more value correctly. We separately tested the four packaged examples against the reference pipeline. Always check the register, units, decimal point and display before using a value. This reader cannot validate a bill.

## Run locally

Use Node.js 22 or 24, npm and Chrome. The local server binds to the loopback interface and serves only the build output. Camera access and service workers require a secure context such as localhost or HTTPS.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm start
```

Open [localhost](http://127.0.0.1:4175/). From another terminal, run `npm run test:browser`. The browser tests use an isolated profile and a simulated camera. They restart Chrome offline, read the four examples, switch readers and exercise file input, camera denial, cancellation, limited storage, corruption, repair, removal and narrow layouts. Run `npm run test:webgpu` on a WebGPU host to test both models, offline use, device loss and retry, thread changes and removal of the GPU add-on. Set `BASE_URL` to test an existing deployment.

Run `npm run test:flash` for the Flash download, four offline examples, reader switching and removal of shared files. Run `npm run test:mobile` with a hardware WebGPU adapter to simulate touch input, memory hints, reduced core counts, data saving, a throttled foreground page, offline restart and camera capture. The test uses the host GPU and CPU. It checks routing and interaction, and cannot predict phone latency, memory limits or thermal behavior.

Run `npm run build -- --verify-hub` online to compare both digests and file lengths with the pinned Hugging Face revision. Vercel builds run this check automatically. Upload only the allowlisted files generated in `dist/`. Keep the model lock, browser code, app manifest and service worker in one release.

## Credits

The example photos were cropped and stripped of metadata. [Photo sources, authors and reuse terms](https://utilvision.vercel.app/about.html#credits) are included in the offline app. The model collection retains the [license shown on its model card](https://huggingface.co/majorpurple/utilvision-onnx). It uses Ultralytics YOLO and PaddleOCR. [Software and font notices](https://utilvision.vercel.app/notices.txt) cover ONNX Runtime Web, Lucide, DM Sans, Space Grotesk and IBM Plex Mono.
