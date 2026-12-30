# snapshift

A private, mobile-first, preset-driven photo and video processor. Working title only.

## Philosophy

Make everyday mobile media look the way I like, with as little interaction as possible. This is not Lightroom, Snapseed, a gallery, or a timeline editor. The default state is ready to share, not ready to edit.

## Workflow

1. Capture a photo or short video with the native camera.
2. Share one file to the installed PWA (or pick a file manually).
3. Automatically apply the personal style and, for photos, confidently detected straightening with a safe crop.
4. Optionally adjust style strength, individual settings, rotation or crop.
5. Tap **Share** as soon as background preparation finishes. No edit, preset selection, or download is needed.

The active workspace keeps the media visible while **Crop**, **Tune**, or **More** is open. Crop and Tune preview edits without preparing a new file. **Apply** commits the edits; **Cancel**, Escape, Back, or switching tools discards them. Share is disabled while a draft is open. Cancelling a draft or applying unchanged settings reuses any prepared file.

Use **More** for photo destination export, preferences, replacement, or discard. **Save as default** saves only applied Tune settings. Cancelling or failing to share keeps the source and prepared file available for retry. If file sharing is unavailable, the app reports it and does not download a copy.

Video uses a single styled preview with audible Play/Pause, seek, and elapsed time. Entering Crop pauses playback; seek to frame the shot without changing the draft. The selected frame stays paused after Apply or Cancel until Play is pressed. One crop applies to the entire clip.

## Principles

- Android Chrome on Pixel 9 is the primary target; test on the actual device.
- Local processing only. No accounts, analytics, remote media storage or uploads.
- Offline after initial installation and asset caching.
- One active media item; no projects, layers, timelines or batch editing.
- Non-destructive edits: retain the source until the session is discarded.
- Fast preview at reduced resolution; export from the original at an appropriate resolution.
- Preserve aspect ratio unless explicitly cropped. Avoid surprising automatic changes.
- Photo imports use one documented default look. Neutral style settings preserve the source; strength blends the styled and original results.
- Prefer web standards, readable TypeScript, semantic HTML, CSS and small modules. No UI framework by default.
- Accessibility: labelled controls, visible focus, keyboard support, adequate touch targets and understandable progress/errors.
- Use dependencies only where they remove meaningful complexity. Do not introduce a large image/video framework by default.
- Share behavior depends on browser/device capabilities. The app can open the system share sheet when file sharing is supported, but it cannot guarantee a specific receiving app or posting screen.

## Technical direction

Vite + TypeScript; native DOM and Web Components where useful; Embla tokens/components for UI primitives; service worker; IndexedDB for presets and incoming files; WebGL 2 for shared rendering; WebCodecs and Mediabunny for video container handling. Use workers where profiling justifies them. Treat SDR sRGB photos and SDR H.264/AAC MP4 video as the initial export targets. HDR preservation is not a first-release requirement; detect unsupported inputs or warn about dynamic-range loss rather than silently mangling colors.

Photo geometry uses browser-oriented decoded source pixels as its coordinate system. Preview and export apply clockwise 90-degree turns, fine straightening around the source center, and the selected crop, in that order. Crop coordinates stay inside the valid, unblanked image content. Export uses the selected crop at its natural available resolution without intentional upscaling.

The crop model supports independent Free dimensions and locked preset ratios. Explicit rectangles are stored relative to the full transformed frame. A quarter turn rotates the rectangle with that frame before reapplying the ratio; fine rotation preserves the source center and size of an explicit photo crop where they still fit. Changing aspect from a resolved rectangle keeps its center and fits the new ratio inside it where possible. Crop shows the full transformed frame behind a dimmed rule-of-thirds frame. Drag inside to move, or drag an edge or corner to resize. With a keyboard, focus Move crop or a resize handle and use the arrow keys (Shift for larger steps). The committed crop remains the shared input to photo and video export.

Tune shows one adjustment at a time, starting with Strength. Reset returns the selected adjustment to its saved default; Reset all restores the full saved default. Hold the stage comparison button with a pointer, Space, or Enter to see the same framing without the style. Photo Tune offers interpretations inspired by Gold 200, Portra 400 and Superia 400, plus neutral rendering. Strength and film controls are adjustable and can be saved as the default. Grain is deterministic at the rendered resolution; preview and export may have different grain patterns because their resolutions differ. Preset development is deferred; the workspace uses the existing presets and saved defaults.

Under **More ? Destination**, select a photo profile to preview its centered crop inside the current photo crop. **Advanced settings** adjusts aspect, maximum dimensions, JPEG quality, and sharpening. **Use current crop** clears the profile and restores the original output settings. Small images are not upscaled. Share after preparation; the profile does not choose the receiving app.

Photo import analyzes a downscaled copy for strong, consistent near-horizontal or near-vertical edge directions. The automatic correction is applied only above a 68% confidence threshold and is limited to 5 degrees. Weak, diagonal, conflicting, low-detail, or out-of-range evidence is unchanged. Crop provides Auto align, Undo auto align, and Reset. Disable alignment on import under **More → Preferences**. This analysis is photo-only and never runs on video frames.

## First release

Photos first, then single short video clips. Photo styling, crop and native sharing are the first useful milestone. Auto alignment follows once manual geometry is reliable. Video shares the color/style pipeline and supports manual framing, but automatic video stabilization or per-frame alignment is not required. Initial video export target is at most 1080p (long edge up to 1920 px, preserving orientation/aspect), at source frame rate where supported. Do not upscale. Preserve audio when supported; never silently drop it.

## TODOs (not first release)

- [ ] Content-aware subject cropping and saliency detection.
- [ ] Adaptive scene presets, automatic exposure and white balance.
- [ ] More presets, LUT import/export and vignette.
- [ ] Ultra HDR gain-map preservation, wide gamut and HDR video export.
- [ ] HEIC/HEVC support beyond what the device/browser can decode.
- [ ] 4K video export and advanced bitrate/codec controls.
- [ ] Video trim, stabilization and automatic video horizon correction.
- [ ] OPFS for large temporary media if IndexedDB becomes a bottleneck.
- [ ] Worker/OffscreenCanvas optimization based on actual profiling.
- [ ] WebGPU renderer if WebGL 2 becomes limiting.
- [ ] Optional EXIF metadata preservation (strip location by default).
- [ ] iOS and broader browser support.

## Definition of done

Each increment builds, type-checks and passes relevant automated tests. Report manual checks still required on Pixel 9. Handle failures without losing the original or leaving stale busy states. Keep code scoped to the current prompt. Document browser limitations and actual behavior rather than promising universal support.

## Development

Use Node.js 18 or newer.

```text
npm install
npm run dev
npm run typecheck
npm run test
npm run build
npm run preview
```

Sample media fixtures for manual checks are in `tests/fixtures/media`.

### GitHub Pages deployment

This repository includes a GitHub Actions workflow at `.github/workflows/pages.yml`.
When you push to `main` (or run it manually), it builds the app and deploys `dist` to GitHub Pages.
The build uses the repository name as the Vite base path, so assets and the PWA manifest work at a project Pages URL such as `https://<user>.github.io/media-editor/`.

The PWA shell uses Vite at root scope. A secure context is required for service worker installation and PWA installation. Use `http://localhost` for local development. Use HTTPS for every network deployment; the preview server is for local build inspection, not a public Android install.

To test installation on Android:

1. Deploy the production `dist` directory to an HTTPS origin.
2. Open the origin in Android Chrome.
3. Visit once successfully, so Chrome can cache the app shell.
4. Use Chrome's install action or confirm the install prompt.
5. Open the installed app and confirm it starts in standalone mode.
6. Disable network access and open the installed app or an in-scope URL. Confirm the shell loads offline.

Manual checks require a real device for install prompts and Chrome behavior. HTTPS certificates and browser engagement rules can vary.

### Installed workspace checks on Pixel 9

- From the camera or gallery, share a portrait photo and a landscape photo into the installed app. Also try the in-app picker. Confirm the saved look and any confident alignment apply automatically, and **Share** enables without entering a tool.
- With each photo, rotate the phone between portrait and landscape. Open Crop, Tune, and More. Check that the preview fits each mode and long controls scroll inside their panel without scrolling the page. With a keyboard, check focus on open, Escape, and Apply/Cancel. In Tune, switch adjustments, move the slider with the arrow keys, and verify that Space and Enter show the unstyled framing only while held.
- Open the native share sheet, cancel, retry, and share to a receiving app. Check that the source remains available, the received file includes applied edits, and no copy appears in Downloads.
- Relaunch the session offline. Verify that the preview and background preparation still work. Try an invalid import and confirm an error, then replace or discard the current media and check that the import view returns after discard.
- Import a short video with audio. Play and seek in portrait and landscape. Confirm only one preview is visible and the document does not scroll. Open Tune and hold to compare on the same preview.
- Open Crop during playback. Check that it pauses, then change the frame and seek with the scrubber. Check that the draft stays in place. Cancel and confirm the previous crop returns without starting an export. Apply a different crop and confirm the shared MP4 matches the frame for the entire clip and preserves audio.
- Check video encoding progress, Cancel export and Retry export. Replace or discard a playing clip and confirm audio stops immediately. Destination export should be shown only for photos.

### Photo crop checks on Pixel 9

- Open Crop on both portrait and landscape photos. Check that the full transformed photo and the current frame are visible. Select Free, resize with each edge and corner, then move the frame from its interior. Repeat with 9:16. Check that the corners never include blank pixels and that rotation, Straighten, Cancel and Apply are reachable without scrolling the page.
- During a drag, add a second finger, drag out of the stage, and rotate the phone. The original finger should own the drag until release or cancellation. A resize should end the old drag, and the next drag should start from the visible frame without a jump. Use browser Back during a draft and verify it cancels instead of leaving the editor.
- In More ? Destination, switch profiles and confirm that the preview and shared JPEG have the same framing. Change the aspect in Advanced settings, then choose Use current crop and check that the previous framing returns.
- Straighten in both directions and rotate 90°. Apply and inspect all four edges in the fitted preview and the shared JPEG using the current crop (no destination crop). Reopen Crop and check that excluded context and the frame return. Try Auto align, Undo, and Reset, then Cancel; reopen and confirm that the committed frame and undo state were restored.
- With Android Chrome remote debugging, record a Performance trace while rapidly dragging a frame and scrubbing Straighten on a large photo. Check that frame dragging updates only the overlay, straightening redraws only the capped preview, and no full-resolution export starts until Apply. Note any visible dropped frames or delayed touch response on the phone.
