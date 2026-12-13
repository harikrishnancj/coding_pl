"""Local, fixed-region MoViNet baseline; scores are not calibrated probabilities."""
import argparse
import csv
import json
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
import imageio_ffmpeg
from ai_edge_litert.interpreter import Interpreter

ROOT = Path(__file__).resolve().parent


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('video', type=Path)
    p.add_argument('--roi', type=int, nargs=4, metavar=('X', 'Y', 'W', 'H'))
    p.add_argument('--fps', type=float, default=5, help='Action sampling rate')
    p.add_argument('--window', type=float, default=5, help='Seconds before resetting history')
    p.add_argument('--threshold', type=float, default=0.5, help='Unvalidated alert threshold')
    p.add_argument('--threads', type=int, default=2)
    p.add_argument('--output', type=Path, default=ROOT / 'outputs' / 'run')
    a = p.parse_args()
    if a.fps <= 0 or a.window <= 0 or a.threads < 1 or not 0 <= a.threshold <= 1:
        p.error('FPS, window and threads must be positive; threshold must be 0..1')
    if not a.video.is_file():
        p.error('Video file does not exist')
    a.output.mkdir(parents=True, exist_ok=True)
    if any((a.output / n).exists() for n in ('scores.csv', 'annotated.mp4', 'summary.json')):
        p.error('Output already exists; choose a new --output directory')
    labels = (ROOT / 'models' / 'labels.txt').read_text().splitlines()
    target = labels.index('counting money')
    interpreter = Interpreter(model_path=str(ROOT / 'models' / 'movinet_a0_stream.tflite'), num_threads=a.threads)
    runner = interpreter.get_signature_runner()
    details = runner.get_input_details()
    def reset():
        return {k: np.zeros(v['shape'], v['dtype']) for k, v in details.items() if k != 'image'}
    states = reset()
    cap = cv2.VideoCapture(str(a.video))
    if not cap.isOpened():
        p.error('Cannot decode video')
    source_fps = cap.get(cv2.CAP_PROP_FPS)
    if not np.isfinite(source_fps) or source_fps <= 0:
        p.error('Video has invalid FPS metadata')
    width, height = int(cap.get(3)), int(cap.get(4))
    x, y, w, h = a.roi or (0, 0, width, height)
    if min(x, y) < 0 or min(w, h) <= 0 or x+w > width or y+h > height:
        p.error('ROI must fit inside video')
    writer = cv2.VideoWriter(str(a.output / 'annotated.mp4'), cv2.VideoWriter_fourcc(*'mp4v'), source_fps, (width//2*2, height//2*2))
    if not writer.isOpened():
        p.error('Cannot create MP4 output')
    inference_times, scores = [], []
    frame_no, next_sample, window_start = 0, 0., 0.
    score, top, sampled_at, status = 0., '', 0., 'WARMUP'
    started = time.perf_counter()
    previous_timestamp = -1.
    try:
        with (a.output / 'scores.csv').open('w', newline='') as f:
            csvout = csv.writer(f)
            csvout.writerow(['frame', 'seconds', 'fresh_inference', 'sample_seconds', 'window_seconds', 'money_score', 'top_action', 'status', 'inference_ms'])
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                timestamp = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
                if not np.isfinite(timestamp) or timestamp <= previous_timestamp:
                    timestamp = max(frame_no / source_fps, previous_timestamp + 1/source_fps)
                previous_timestamp = timestamp
                fresh, elapsed_ms = timestamp + 1e-6 >= next_sample, ''
                if fresh:
                    if timestamp - window_start >= a.window:
                        states, window_start = reset(), timestamp
                    crop = frame[y:y+h, x:x+w]
                    rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
                    rgb = cv2.resize(rgb, (172, 172), interpolation=cv2.INTER_AREA)
                    tensor = (rgb.astype(np.float32) / 255)[None, None]
                    tick = time.perf_counter()
                    result = runner(image=tensor, **states)
                    elapsed_ms = (time.perf_counter() - tick) * 1000
                    logits = result.pop('logits').reshape(-1)
                    if len(logits) != len(labels) or not np.isfinite(logits).all():
                        raise RuntimeError('Invalid model output or mismatched labels')
                    states = result
                    exp = np.exp(logits - logits.max())
                    probs = exp / exp.sum()
                    score, top = float(probs[target]), labels[int(probs.argmax())]
                    sampled_at = timestamp
                    status = 'WARMUP' if timestamp-window_start < min(1., a.window/2) else ('COUNTING CANDIDATE' if score >= a.threshold else 'NO ALERT')
                    scores.append(score)
                    inference_times.append(elapsed_ms)
                    next_sample = timestamp + 1 / min(a.fps, source_fps)
                csvout.writerow([frame_no, round(timestamp, 4), int(fresh), round(sampled_at, 4), round(window_start, 4), score, top, status, elapsed_ms])
                color = (0, 170, 255) if status == 'COUNTING CANDIDATE' else (0, 220, 120)
                cv2.rectangle(frame, (x, y), (x+w-1, y+h-1), color, 2)
                lines = [f'{status} | counting-money score {score:.4f}', f'Top action: {top} | {"NEW" if fresh else "HELD"} | t={timestamp:.1f}s', 'Fixed region / uncalibrated score / no person tracking']
                cv2.rectangle(frame, (0, 0), (width-1, 92), (20, 20, 20), -1)
                for j, line in enumerate(lines):
                    cv2.putText(frame, line, (12, 25+j*27), cv2.FONT_HERSHEY_SIMPLEX, .55, (255, 255, 255), 1, cv2.LINE_AA)
                writer.write(frame[:height//2*2, :width//2*2])
                if frame_no == 0:
                    cv2.imwrite(str(a.output / 'preview.jpg'), frame)
                frame_no += 1
    finally:
        cap.release()
        writer.release()
    if not scores:
        raise RuntimeError('No frames were processed')
    # OpenCV's mp4v encoder is not supported by many browser video players.
    # Keep that file until H.264 conversion succeeds, then replace atomically.
    playable = a.output / 'annotated-h264.mp4'
    subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-loglevel', 'error',
        '-n', '-i', str(a.output / 'annotated.mp4'), '-c:v', 'libx264',
        '-preset', 'fast', '-crf', '22', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', str(playable),
    ], check=True)
    playable.replace(a.output / 'annotated.mp4')
    summary = dict(video=str(a.video), roi=[x,y,w,h], frames=frame_no, inferences=len(scores), sample_fps=a.fps, window_seconds=a.window, threshold=a.threshold, max_money_score=max(scores), mean_money_score=float(np.mean(scores)), mean_inference_ms=float(np.mean(inference_times)), elapsed_seconds=time.perf_counter()-started, note='Not accuracy-tested. Fixed region; no person detection/tracking. Held labels are marked. Output video is silent and uses source nominal FPS; CSV preserves decoded timestamps.')
    (a.output / 'summary.json').write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
