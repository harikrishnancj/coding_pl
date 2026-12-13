# CCTV money-counting baseline

Local MoViNet-A0-Stream inference using Google's Kinetics-600 weights. No API or
video upload. Runs on CPU using LiteRT. This prototype classifies a fixed region;
it does not yet detect or track individual people. Scores are uncalibrated.

## Run the installed prototype

From this directory:

```bash
.venv/bin/python detect.py '/home/harikrishnan/Videos/Screencasts/Screencast from 2026-11-13 14-18-00.webm' --roi 80 130 360 330 --output outputs/another-run
```

`--roi X Y WIDTH HEIGHT` selects the area in original video pixels. Omit for the
whole frame. Output directories cannot contain a previous run. Use `--help` for
sampling FPS, CPU threads, history window and alert threshold options.

The default samples approximately 5 FPS, resets state every 5 seconds and marks
the first second of each window WARMUP. Other frames carry the last result and
are marked HELD. The 0.5 threshold is an arbitrary demonstration setting, not a
validated detector. NO ALERT does not establish that no money is being counted.
Reset boundaries can miss events and must be evaluated before deployment.

Outputs: `annotated.mp4` (silent H.264/yuv420p MP4 with faststart for browser playback), `scores.csv` (each decoded frame,
timestamps, fresh/held flag, score, top label), and `summary.json` (timing/config).
The bundled FFmpeg converts OpenCV's intermediate video automatically. The
overlay video uses nominal source FPS; CSV timestamps come from the decoder,
with a nominal-FPS fallback. Variable-frame-rate input may not preserve exact
playback timing. Odd image dimensions are trimmed by one pixel for the codec.

## Recreate installation

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
mkdir -p models
curl -fL https://storage.googleapis.com/tf_model_garden/vision/movinet/movinet_a0_stream.tflite -o models/movinet_a0_stream.tflite
curl -fL https://raw.githubusercontent.com/tensorflow/models/master/official/projects/movinet/files/kinetics_600_labels.txt -o models/labels.txt
```

The installed artifact is about 26 MiB, larger than the historical size listed
in Google's README. Actual runtime RAM also includes states, interpreter,
decoding and video buffers. CPU inference timing excludes most of that pipeline;
elapsed_seconds includes the processing/output loop but not model loading.

## Initial recording result

894 decoded frames, 149 inferences; 10.89 seconds loop elapsed; average inference
35.36 ms on this machine with two CPU threads. Maximum money score 0.16674;
no alerts at 0.5. This is an execution benchmark, not a labeled accuracy test.
ROI covers the person initially seated at the left laptop; they later leave
the region. Do not interpret region output as persistent person identity.

## Next validation

Mark actual counting start/stop times. Test confusing negatives such as phones,
receipts and passing cash, plus ordinary footage. Select thresholds on validation
recordings; evaluate missed events, false alerts/hour and onset/offset delays on
separate recordings. For multi-person inference add tracking and independent
states per track, resetting on identity changes. Fine-tune only after this test.

## Sources and license

- https://github.com/tensorflow/models/blob/master/official/projects/movinet/README.md
- https://www.tensorflow.org/hub/tutorials/movinet
- https://raw.githubusercontent.com/tensorflow/models/master/official/projects/movinet/files/kinetics_600_labels.txt

The official project declares Apache-2.0. The chosen hosted binary's separate
license metadata has not been independently verified. Retain upstream notices
and verify the exact artifact terms before redistribution/commercial release.
Library dependencies have their own licenses. No model accuracy claim is made.
