# UtilVision

**Read a digital electricity meter in the browser, even offline.** [Open the reader](https://utilvision.vercel.app/) · [Explore the architecture](https://utilvision.vercel.app/about.html) · [Hugging Face model card](https://huggingface.co/majorpurple/utilvision-onnx)

UtilVision pairs a display detector with one of two digit readers. The entire pipeline runs in a Web Worker using ONNX Runtime Web. You can inspect the selected display, digit row, processed crop and timings next to the prediction.

## Try it offline

1. Open [the reader](https://utilvision.vercel.app/) in a browser with site storage enabled. Choose **Download Tiny**. Wait for **Ready offline**.
2. Close the tab, disconnect and reopen the same address in that browser profile. On a phone you can add the reader to the home screen. Open it and check the saved model there before disconnecting.
3. Take a photo, choose a local file or tap a built-in example. **Live camera** repeats the scan until you stop it or leave the tab. Allow camera access only when prompted.
4. Compare **Indoor LCD** with both readers. Tiny can insert a decimal that Full omits. **Breaker box** illustrates a case where the reader should return no value.

Photos and predictions stay in memory on this device. The app has no upload endpoint or analytics. Clearing site data removes saved models. The browser can also evict them when storage is low. Use **Manage downloads** to check status, repair or remove a model.

If your phone shows **Download Lite** or **19.6 MiB** for Tiny, open [Update UtilVision](https://utilvision.vercel.app/update.html) online in the same browser. It checks the current production build and opens the updated reader. Refresh any older tabs when you are done with the photos in them. You can also use **Manage downloads → Check for updates**.

The update prepares replacements for verified, installed readers only. Lite becomes Tiny. A failed transfer leaves the previous release usable. Keep enough space for both versions during the upgrade, particularly if you use Full. The app checks the new reader on a local example before retiring its old files.

## Models

| Web app v2.2 | Runtime and weights | First scan | Repeat scan |
| --- | ---: | ---: | ---: |
| **Tiny** · recommended | 10.97 MiB | 1.40 s | 1.07 s |
| **Full** · model soup | 65.83 MiB | 2.63 s | 2.14 s |

Sizes are uncompressed file sizes. Network compression can reduce bytes transferred. The app and four examples add about 4 MiB. After Tiny, Full adds only its reader weights (59.30 MiB). Timings are medians on an AMD Ryzen 7 6800H, Windows, headless Chrome 159 and two WebAssembly threads. We measured four fresh worker starts on the round meter, then 16 repeat scans across all four images per reader. Inputs were already decoded and files served locally. Device and image complexity affect latency. Physical phone timings have yet to be measured.

The [custom ONNX Runtime Web build](runtime/) includes the 28 operators used by the three optimized graphs. The runtime shrank from 10.76 to 1.30 MiB. Tiny’s complete installation after app setup fell from 19.62 to 10.97 MiB, a 44% reduction. Both readers matched the earlier release on 240 development inputs and the four examples in Chrome. [See the comparison](https://utilvision.vercel.app/about.html#runtime).

[Tiny](https://utilvision.vercel.app/about.html#tiny) uses the same PP-OCRv4 Mobile checkpoint as [v2.0 Lite](https://huggingface.co/majorpurple/utilvision-onnx/tree/825c261d85de5992bb20927c10b1537a00d3ff52/v2.0). Its large weights are stored in FP16 and converted to FP32 for inference. The original ONNX reader export shrank from 7.61 MB to 3.86 MB.

The [Hugging Face v2.1 files](https://huggingface.co/majorpurple/utilvision-onnx/tree/b1fbcdd526adf2080005b8f1bbe522dc6f5fd7df/v2.1) are the ONNX sources in [weights](weights/). The browser uses optimized ORT graphs. The detector and Tiny use lossless tensor packing (`.uvp`) and Full uses `.ort` directly. The [release manifest](https://utilvision.vercel.app/release.json) lists source digests separately from installed assets. The [original three graphs](https://huggingface.co/majorpurple/utilvision-onnx/tree/71296678e4f3140fe103b5061ab8532a232596a1) remain available for older integrations.

## From pixels to digits

1. [Pixel transforms](src/pixels.js) orient, letterbox and scale a photo for a two-class 640 × 640 detector.
2. [Crop selection](src/pipeline.js) pairs the display and digit row. It checks other views when needed and masks a neighboring register code when the row boundary is clear. Unsupported pairs produce a blank result.
3. [The inference worker](src/inference.worker.js) runs one reader on the 96 × 320 crop. Full is a 50/50 weight average of two compatible PP-OCRv6 Medium readers, WS3 and FA, evaluated as one model. Greedy CTC decoding preserves leading zeros and decimal points. Empty strings, malformed values, fewer than three digits and low average scores are rejected.
4. [Offline setup](src/storage.js) checks the selected files and a reference inference. [The service worker](sw.js) saves the versioned app, runtime and examples locally. A new shell must pass its integrity checks before it can take over. Switching profiles shares the detector and runtime.

## Development results

| Reader | Numeric match | Exact match | Wrong value | Unread | Background readings |
| --- | ---: | ---: | ---: | ---: | ---: |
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

Open [localhost](http://127.0.0.1:4175/). From another terminal, run `npm run test:browser`. The browser tests use an isolated profile and a simulated camera. They restart Chrome offline, read the four examples, switch readers and exercise file input, camera denial, cancellation, limited storage, corruption, repair, removal and narrow layouts. Set `BASE_URL` to test an existing deployment.

Run `npm run build -- --verify-hub` online to compare both digests and file lengths with the pinned Hugging Face revision. Vercel builds run this check automatically. Upload only the allowlisted files generated in `dist/`. Keep the model lock, browser code, app manifest and service worker in one release.

## Credits

The example photos were cropped and stripped of metadata. [Photo sources, authors and reuse terms](https://utilvision.vercel.app/about.html#credits) are included in the offline app. The model collection retains the [license shown on its model card](https://huggingface.co/majorpurple/utilvision-onnx). It uses Ultralytics YOLO and PaddleOCR. [Software and font notices](https://utilvision.vercel.app/notices.txt) cover ONNX Runtime Web, Lucide, DM Sans, Space Grotesk and IBM Plex Mono.
