// Real Chromium APIs with synthetic camera/microphone devices, never user hardware.
// Requires a running phone_lab server and Playwright in NODE_PATH.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");

(async () => {
  const browser = await chromium.launch({headless: true, args: [
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",
  ]});
  const report = {synthetic_devices_only: true, real_camera_verified: false, real_microphone_verified: false};
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(process.env.MALBOM_LAB_URL || "http://127.0.0.1:8765/#upload");
    await page.waitForFunction(() => state.status?.ready);
    assert.equal(await page.locator("#camera-preview").isVisible(), false);
    await page.click("#camera-open");
    await page.waitForFunction(() => camera.phase === "preview");
    await page.evaluate(() => { window.testTracks = camera.stream.getTracks(); });
    assert.equal(await page.locator("#run-button").isDisabled(), true);
    await page.click("#record-start");
    await page.waitForFunction(() => camera.phase === "recording");
    await page.waitForTimeout(1400);
    await page.click("#record-stop");
    await page.waitForFunction(() => state.recordedAudio && state.duration > 0);
    const recorded = await page.evaluate(async () => ({
      duration: state.duration, videoType: state.videoFile.type, videoBytes: state.videoFile.size,
      audioBytes: state.recordedAudio.size, tracksStopped: window.testTracks.every(track => track.readyState === "ended"),
      wavHeader: String.fromCharCode(...new Uint8Array(await state.recordedAudio.slice(0, 4).arrayBuffer())),
      width: document.getElementById("upload-video").videoWidth,
      height: document.getElementById("upload-video").videoHeight,
    }));
    assert.ok(recorded.duration >= 0.3 && recorded.duration <= 20);
    assert.ok(recorded.videoBytes > 100 && recorded.audioBytes > 44);
    assert.equal(recorded.tracksStopped, true);
    assert.equal(recorded.wavHeader, "RIFF");
    assert.equal(await page.locator("#audio-file").isDisabled(), true);
    report.capture = recorded;

    // These synthetic images/tones verify real decoding and inference plumbing,
    // not pronunciation quality or recording on the user's physical devices.
    for (const [key, value] of Object.entries({x: 0, y: 0, width: recorded.width, height: recorded.height})) {
      await page.locator(`#roi-${key}`).fill(String(value));
    }
    assert.equal(await page.locator("#run-button").isEnabled(), true);
    const responsePromise = page.waitForResponse(r => r.url().endsWith("/api/predict-upload"), {timeout: 120000});
    await page.click("#run-button");
    const response = await responsePromise;
    const payload = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(payload));
    assert.equal(payload.sample.id, "upload");
    assert.ok(payload.prediction.frame_count > 0);
    await page.waitForFunction(() => !state.busy);
    report.real_upload_inference = {device: payload.model.device, frames: payload.prediction.frame_count,
      duration: payload.sample.duration_sec};

    // Re-record cancellation must preserve the earlier usable clip.
    await page.click("#camera-open");
    await page.waitForFunction(() => camera.phase === "preview");
    await page.click("#record-start");
    await page.waitForFunction(() => camera.phase === "recording");
    await page.click("#camera-close");
    await page.waitForFunction(() => camera.phase === "idle");
    assert.equal(await page.evaluate(() => state.videoFile.size), recorded.videoBytes);

    // Check automatic stop using the same path with a shorter limit in this test.
    await page.evaluate(() => { camera.maximum = 0.7; });
    await page.click("#camera-open");
    await page.waitForFunction(() => camera.phase === "preview");
    await page.click("#record-start");
    await page.waitForFunction(() => camera.phase === "recording");
    await page.waitForFunction(() => camera.phase === "idle" && state.recordedDuration < 1.5);
    report.automatic_stop_passed = true;

    // Permission failure should be actionable and leave previous input intact.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("denied", "NotAllowedError"); };
    });
    await page.click("#camera-open");
    await page.waitForFunction(() => !document.getElementById("camera-error").hidden);
    assert.match(await page.locator("#camera-error").textContent(), /권한/);
    assert.equal(await page.evaluate(() => camera.phase), "idle");
    assert.deepEqual(errors, []);
    report.permission_failure_passed = report.cancel_passed = report.page_errors_absent = true;
    const output = path.resolve(__dirname, "../reports/local/camera_recording_browser.json");
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
