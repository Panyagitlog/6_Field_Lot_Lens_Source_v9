"""Single-request, offline Vox Engine. PCM and embeddings never go on the command line."""
import base64
import io
import json
import re
import subprocess
import sys
import wave

import imageio_ffmpeg
import numpy as np
import onnxruntime as ort

RATE = 22050


def emit(**data):
    print(json.dumps(data, allow_nan=False), flush=True)


def spec(samples):
    padded = np.pad(samples, 384, mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(padded, 1024)[::256]
    fft = np.fft.rfft(frames * np.hanning(1025)[:-1], axis=1)
    return np.sqrt(np.abs(fft)**2 + 1e-6).astype("float32")[None]


def wav(x):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", ""))
        out.writeframes((np.clip(x, -1, 1)*32767).astype("<i2").tobytes())
    return base64.b64encode(stream.getvalue()).decode()


def decode(data, clean):
    args = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-nostats", "-v", "info", "-protocol_whitelist",
            "pipe", "-threads", "1", "-i", "pipe:0", "-vn", "-t", "301"]
    if clean:
        args += ["-af", "highpass=f=75,afftdn=nf=-25"]
    p = subprocess.run(args + ["-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"],
                       input=base64.b64decode(data, validate=True), capture_output=True, timeout=90)
    x = np.frombuffer(p.stdout, "<f4")
    if p.returncode or len(x) < RATE//4 or not np.isfinite(x).all():
        raise ValueError("Cannot decode this clip. Try a WAV file with audible speech.")
    if len(x) > RATE*300:
        raise ValueError("Select a clip of up to five minutes.")
    info = re.search(rb"Audio: [^\r\n]*?(\d+) Hz, ([^,\r\n]+)", p.stderr)
    return x, (dict(sourceRate=int(info[1]), channels=info[2].decode("ascii","replace")) if info else {})


def analyse(x):
    frames = x[:len(x)//441*441].reshape(-1, 441)
    db = 10*np.log10(np.mean(frames**2, axis=1)+1e-10)
    loud = float(np.percentile(db, 90))
    quiet = float(np.percentile(db, 10))
    active = db > max(-55, loud-30)
    warnings = []
    if loud < -30:
        warnings.append("Low level. Move closer to the microphone.")
    if np.mean(np.abs(x) >= .999) > .001:
        warnings.append("Clipping. Lower the input gain and record again.")
    if quiet > -38:
        warnings.append("High noise floor or continuous sound. Try a quieter room.")
    if active.mean() < .5:
        warnings.append("Long pauses. Trim silence around the speech.")
    if active.sum() < 150:
        warnings.append("Use at least three seconds of clear speech for a profile.")
    return dict(seconds=round(len(x)/RATE, 2), active=round(float(active.sum())*.02, 2),
                floor=round(quiet, 1), level=round(loud, 1), warnings=warnings)


def run(a):
    if a["action"] == "check":
        return dict(runtime=ort.__version__, rate=RATE)
    if a["action"] == "export":
        fmt = a["format"]
        codec, container = {"wav": ("pcm_s16le","wav"), "wav24": ("pcm_s24le","wav"),
            "mp3": ("libmp3lame","mp3"), "flac": ("flac","flac"),
            "m4a": ("aac","mp4"), "mp4": ("aac","mp4"), "ogg": ("libvorbis","ogg")}[fmt]
        args = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-protocol_whitelist", "pipe",
                "-f", "wav", "-i", "pipe:0", "-t", "300", "-vn", "-ar", str(a["rate"]),
                "-ac", str(a["channels"]), "-c:a", codec, "-metadata", "comment=Vox Studio / synthetic or edited audio"]
        if fmt == "mp4":
            idx = args.index("-vn")
            args[idx:idx+1] = ["-protocol_whitelist","file","-f","mov","-i",a["video"],
                               "-map","1:v:0","-map","0:a:0","-c:v","copy","-af","apad",
                               "-shortest","-t","300","-map_metadata","-1"]
        if fmt in ("mp3", "ogg", "m4a","mp4"):
            args += ["-b:a", str(a["kbps"])+"k"]
        if fmt in ("m4a","mp4"):
            args += ["-movflags", "frag_keyframe+empty_moov"]
        out = subprocess.run(args+["-f",container,"pipe:1"], input=base64.b64decode(a["audio"],validate=True),
                             capture_output=True, timeout=120, check=True)
        return dict(audio=base64.b64encode(out.stdout).decode())
    x, source = decode(a["audio"], a.get("clean"))
    stats = analyse(x)
    stats.update(source)
    extra = {}
    if a.get("checkSpeakers") and RATE <= len(x) <= RATE*60:
        pcm = np.interp(np.arange(0, len(x), RATE/16000), np.arange(len(x)), x)
        extra["speakerAudio"] = base64.b64encode(pcm.astype("<f4").tobytes()).decode()
    if a["action"] == "decode":
        return dict(stats=stats, audio=wav(x), **extra)
    if stats["active"] < (3 if a["action"] == "profile" else .3):
        raise ValueError("Not enough audible speech.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = {"Eco": 1, "Balanced": 2, "Studio": 4}[a["mode"]]
    def model(key):
        return ort.InferenceSession(a["paths"][key], options, providers=["CPUExecutionProvider"])
    encoder = model("encoder")
    def embed(s):
        return encoder.run(None, {"input": s})[0].reshape(1, 256, 1)
    x = x * (.92/max(.001, np.max(np.abs(x))))
    if a["action"] == "profile":
        if len(x) > RATE*60:
            raise ValueError("Trim the reference to one minute or less.")
        return dict(stats=stats, embedding=embed(spec(x)).flatten().tolist(), preview=wav(x[:RATE*6]), **extra)
    target = np.array(a["embedding"], dtype="float32").reshape(1, 256, 1)
    converter = model("converter")
    chunks = []
    step = 8*RATE
    for start in range(0, len(x), step):
        left = max(0, start-4096)
        end = min(len(x), start+step)
        clip = x[left:end+4096]
        s = spec(np.pad(clip, (0, 256-len(clip)%256), mode="reflect"))
        src = embed(s)
        y = converter.run(None, dict(audio=s.transpose(0, 2, 1).copy(),
            audio_length=np.array([s.shape[1]], dtype="int64"), src_tone=src,
            dest_tone=src+(target-src)*float(a["strength"]),
            tau=np.array([.3], dtype="float32")))[0].flatten()
        chunks.append(y[start-left:end-left])
        emit(done=end, total=len(x))
    result = np.concatenate(chunks)
    if len(result) != len(x) or not np.isfinite(result).all() or not np.any(result):
        raise ValueError("The model did not return a usable waveform.")
    return dict(stats=stats, audio=wav(result))


if __name__ == "__main__":
    try:
        emit(result=run(json.load(sys.stdin)))
    except ValueError as exc:
        emit(error=str(exc)[:180])
    except Exception:
        emit(error="Vox Engine failed. Check model integrity, memory and audio format.")
