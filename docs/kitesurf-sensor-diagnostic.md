# Kitesurfing sensor diagnostic

Starting a **Kitesurfing** activity on Apple Watch automatically records a raw sensor diagnostic alongside the normal Letm3go workout in both Debug and Release. Letm3go owns the workout. Pause suspends sensor collection, Resume restarts it, and finishing a saved workout packages the diagnostic for the paired iPhone. The ZIP manifest carries the ride ID. A recovered workout starts a fresh capture segment with the same ride ID. The interrupted segment remains available with an incomplete summary.

## Export a ride

1. On the Watch, choose **Kitesurfing → Start** and finish the workout normally.
2. Open Letm3go on the paired iPhone with the same account that was active on the Watch when the ride began. When the diagnostic transfer arrives, the share sheet offers the ZIP for **Save to Files** or AirDrop.
3. On the Watch, **Settings → Kite Diagnostic** shows sample counts, capture events and the status of saved packages. Use **Send** to retry a transfer and **Delete** to reclaim Watch storage after saving a copy.

On the iPhone, **Recording diagnostics → Send diagnostic report** includes matching Watch readings automatically. The app checks the current account and the ride ID in each local ZIP. The text report includes relative altitude, pressure and gravity-projected vertical acceleration with elapsed timestamps. The full ZIP, GPS data and other raw motion channels stay on device. The general Feedback page does not select a ride.

If a package is missing, corrupt or too large for the 10 MiB report limit, the activity report can still be sent. The confirmation indicates whether any readings were included. For an older ride, use **Send** on the Watch if needed, wait for transfer and submit the activity report again. Existing tickets stay unchanged.

## Data and limits

- Accelerometer, gyroscope and fused device motion each request 100 Hz. Relative altitude and pressure come from the barometer. GPS is shared with the workout and includes the source timestamps and reported accuracy.
- The ZIP contains `manifest.json`, `summary.json`, `events.json`, `motion.csv`, `barometer.csv`, `gps.csv` and `README.txt`. Use `summary.json` to inspect actual rates and gaps. In the motion files, `t_mono` is the sensor timestamp and `t_recv` is timestamped delivery. Add `manifest.wallMinusMono` to convert monotonic sensor times to Unix time.
- The diagnostic has a 60-minute elapsed-time limit, per-file size caps and a 500 MiB Watch storage budget. If logging ends early, GPS route recording can continue. Existing packages stay on the Watch until deleted.

## Live jump estimates

During Kitesurfing, the Watch looks for upward acceleration followed by a sustained barometric rise of at least 2 metres and a return toward the starting altitude. Once it detects a landing, it plays a haptic and briefly shows the estimated height. Last and best estimates remain available during the ride. The iPhone recording notes include the jump count and best estimate when available.

The measurement tracks wrist elevation relative to a recent baseline. Arm movement, water pressure, missing samples and sensor timing can affect it. Short jumps may be missed. GPS route elevation alone cannot reliably reconstruct a jump. Compare the estimates against synchronized footage before relying on their accuracy.

Live detection can continue after raw logging reaches its storage or time limit. Pausing clears an unfinished jump so it cannot span a break.

## Physical Watch verification

1. Start a normal Kitesurfing workout on dry land. Run for several minutes, including wrist-down time. Pause, resume and finish. Export the ZIP and verify all available streams, the pause event, and a gap corresponding to the pause.
2. Record on water and check the sustained rates, GPS gaps, battery usage and transfer. For jump analysis, align a few independently timestamped jumps, for example from synchronized video, with the raw motion and pressure data.

Run `npm run test:native:kite` for the logging core and `npx vitest run scripts/kite-diagnostic.test.js` for the workout and build wiring checks. Simulator builds verify compilation. Sensor delivery and jump metrics require physical capture.
