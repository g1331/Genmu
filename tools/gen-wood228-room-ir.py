#!/usr/bin/env python3
"""Generate Genmu's first-party CC0 1.0 3D Wood-Studio Room Impulse Response.

Zero-external-dependency Python 3 stdlib deterministic physical acoustics
generator producing:
  - assets/ir/room_wood228.pcm   (45,600 stereo 16-bit signed LE PCM frames,
                                  48 kHz, 0.9500 s, exact 182,400 bytes)
  - assets/ir/room_wood228.json  (metadata, peak scale, SHA-256, CC0-1.0 label)

Physical model:
  1. Asymmetric hardwood recording room (4.65 m x 5.95 m x 2.88 m) with an
     off-center acoustic guitar radiation source and a spaced AB/ORTF stereo
     microphone pair (~22 cm spacing).
  2. Early reflections (3..65 ms): 3D Image-Source Method (orders 1..4 across
     all 6 timber/plaster boundaries) with per-wall frequency-dependent
     absorption, air attenuation, directional mic shading, and micro-scattering
     wavelets (zero isolated slapback spikes).
  3. Late diffuse reverberation (~20..950 ms): 16-channel prime-delay orthogonal
     Walsh-Hadamard Feedback Delay Network (FDN) with per-line 1-pole wood/air
     damping (midband RT60 ~= 0.66 s, faster HF decay above 3 kHz), input/output
     cascaded Schroeder allpass diffusion, and physical diffuse-field stereo
     coherence (high low-frequency correlation, natural mid/high spaciousness).
  4. Voicing & calibration: 2nd-order Butterworth 240 Hz HPF + 6.2 kHz LPF,
     smooth onset ramp + 35 ms raised-cosine fade-out to exact 0, and exact
     post-int16 unit-L2 normalization so `wood228Bus` (`conv.normalize = false`)
     preserves identical wet/dry mix balance.

License: CC0 1.0 Universal (Public Domain Dedication) — see assets/ir/LICENSE.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SAMPLE_RATE = 48000
FRAMES = 45600  # 0.9500 s at 48 kHz
CHANNELS = 2
EXPECTED_BYTES = FRAMES * CHANNELS * 2  # 182,400 bytes

LABEL = "Genmu 3D Wood Studio Room IR (48kHz, RT60=0.66s, CC0 1.0)"
LICENSE_ID = "CC0-1.0"
PRNG_SEED = 22807901

# Asymmetric hardwood studio dimensions (meters): non-commensurate ratios (~1 : 1.615 : 2.066)
ROOM_DIM = (4.65, 5.95, 2.88)
SOURCE_POS = (1.92, 2.15, 1.02)
MIC_L_POS = (2.27, 3.05, 1.18)
MIC_R_POS = (2.49, 3.09, 1.20)
SPEED_OF_SOUND = 343.2  # m/s at ~20 C

# Wall reflection coefficients: (low-band, high-band) per surface [x0, x1, y0, y1, z0(floor w/ studio rug), z1(ceiling)]
WALL_REFL_LO = (0.86, 0.85, 0.86, 0.84, 0.72, 0.84)
WALL_REFL_HI = (0.74, 0.72, 0.73, 0.70, 0.56, 0.71)

# 16 mutually coprime delay lengths (~7.3 ms to ~31.9 ms at 48 kHz; sum ~14,200 samples = 0.296 s -> >14 modes/Hz)
# Matches the ~8 ms mean free path of a 4.65 m x 5.95 m x 2.88 m hardwood recording room so
# diffuse reverberation builds smoothly right inside the 15..50 ms early-to-late transition.
FDN_PRIMES = (
    353, 397, 449, 503,
    563, 631, 701, 773,
    857, 947, 1049, 1153,
    1277, 1409, 1553, 1709,
)

TARGET_WINDOWS_MS = ((0, 15), (15, 50), (50, 150), (150, 400), (400, 950))
TARGET_WINDOWS_DB = (-7.42, -3.27, -5.01, -14.83, -36.54)


def biquad_butterworth(kind: str, fc: float, sr: int) -> tuple[float, float, float, float, float]:
    """Return normalized (b0, b1, b2, a1, a2) for a 2nd-order Butterworth HPF or LPF."""
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / math.sqrt(2.0)  # Q = 1 / sqrt(2)
    a0 = 1.0 + alpha
    if kind == "hp":
        b0 = (1.0 + cw) * 0.5 / a0
        b1 = -(1.0 + cw) / a0
        b2 = (1.0 + cw) * 0.5 / a0
    elif kind == "lp":
        b0 = (1.0 - cw) * 0.5 / a0
        b1 = (1.0 - cw) / a0
        b2 = (1.0 - cw) * 0.5 / a0
    else:
        raise ValueError(f"Unsupported filter kind: {kind}")
    a1 = (-2.0 * cw) / a0
    a2 = (1.0 - alpha) / a0
    return b0, b1, b2, a1, a2


def biquad_highshelf(fc: float, gain_db: float, sr: int, slope: float = 0.65) -> tuple[float, float, float, float, float]:
    """Return normalized (b0, b1, b2, a1, a2) for an RBJ high-shelf filter (models wood/air spectral tilt)."""
    a_amp = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw * 0.5 * math.sqrt((a_amp + 1.0 / a_amp) * (1.0 / slope - 1.0) + 2.0)
    two_sqrt_a_alpha = 2.0 * math.sqrt(a_amp) * alpha
    b0 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * cw + two_sqrt_a_alpha)
    b1 = -2.0 * a_amp * ((a_amp - 1.0) + (a_amp + 1.0) * cw)
    b2 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * cw - two_sqrt_a_alpha)
    a0 = (a_amp + 1.0) - (a_amp - 1.0) * cw + two_sqrt_a_alpha
    a1 = 2.0 * ((a_amp - 1.0) - (a_amp + 1.0) * cw)
    a2 = (a_amp + 1.0) - (a_amp - 1.0) * cw - two_sqrt_a_alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def apply_biquad(sig: list[float], coeffs: tuple[float, float, float, float, float]) -> list[float]:
    b0, b1, b2, a1, a2 = coeffs
    x1 = x2 = y1 = y2 = 0.0
    out = [0.0] * len(sig)
    for i, x in enumerate(sig):
        y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
        out[i] = y
    return out


def apply_allpass(sig: list[float], delay: int, gain: float) -> list[float]:
    """Schroeder allpass diffuser: y[n] = -g*x[n] + x[n-D] + g*y[n-D]."""
    n = len(sig)
    buf = [0.0] * delay
    out = [0.0] * n
    idx = 0
    for i in range(n):
        x = sig[i]
        d = buf[idx]
        w = x + gain * d
        out[i] = d - gain * w
        buf[idx] = w
        idx += 1
        if idx == delay:
            idx = 0
    return out


def apply_onepole_lp(sig: list[float], fc: float, sr: int) -> list[float]:
    a = math.exp(-2.0 * math.pi * fc / sr)
    b = 1.0 - a
    y = 0.0
    out = [0.0] * len(sig)
    for i, x in enumerate(sig):
        y = b * x + a * y
        out[i] = y
    return out


def synthesize_early_reflections(rng: random.Random) -> tuple[list[float], list[float]]:
    """3D Image-Source Method (orders 1..4) with wood/air absorption & micro-scattering."""
    lx, ly, lz = ROOM_DIM
    sx, sy, sz = SOURCE_POS
    mlx, mly, mlz = MIC_L_POS
    mrx, mry, mrz = MIC_R_POS

    d0_l = math.sqrt((sx - mlx) ** 2 + (sy - mly) ** 2 + (sz - mlz) ** 2)
    d0_r = math.sqrt((sx - mrx) ** 2 + (sy - mry) ** 2 + (sz - mrz) ** 2)
    d0 = 0.5 * (d0_l + d0_r)

    # ORTF-like stereo cardioid aim unit vectors (±52 deg off center toward source)
    ang = math.radians(52.0)
    aim_l = (-math.sin(ang), -math.cos(ang), -0.06)
    aim_r = (math.sin(ang), -math.cos(ang), -0.06)
    norm_l = math.sqrt(sum(v * v for v in aim_l))
    norm_r = math.sqrt(sum(v * v for v in aim_r))
    aim_l = tuple(v / norm_l for v in aim_l)
    aim_r = tuple(v / norm_r for v in aim_r)

    early_l = [0.0] * FRAMES
    early_r = [0.0] * FRAMES

    max_order = 5
    # Precompute small scattered reflection wavelet per image source to avoid comb slapback
    for nx in range(-max_order, max_order + 1):
        ax = abs(nx)
        if ax > max_order:
            continue
        ix = nx * lx + (sx if (nx & 1) == 0 else (lx - sx))
        # Number of hits on x=0 vs x=lx walls
        hx0 = (ax + (1 if nx < 0 else 0)) // 2
        hx1 = ax - hx0
        for ny in range(-(max_order - ax), (max_order - ax) + 1):
            ay = abs(ny)
            if ax + ay > max_order:
                continue
            iy = ny * ly + (sy if (ny & 1) == 0 else (ly - sy))
            hy0 = (ay + (1 if ny < 0 else 0)) // 2
            hy1 = ay - hy0
            rem = max_order - ax - ay
            for nz in range(-rem, rem + 1):
                az = abs(nz)
                order = ax + ay + az
                if order == 0:
                    continue
                iz = nz * lz + (sz if (nz & 1) == 0 else (lz - sz))
                hz0 = (az + (1 if nz < 0 else 0)) // 2
                hz1 = az - hz0

                # Surface reflection attenuation (broadband + HF damping factor)
                g_lo = (
                    (WALL_REFL_LO[0] ** hx0)
                    * (WALL_REFL_LO[1] ** hx1)
                    * (WALL_REFL_LO[2] ** hy0)
                    * (WALL_REFL_LO[3] ** hy1)
                    * (WALL_REFL_LO[4] ** hz0)
                    * (WALL_REFL_LO[5] ** hz1)
                )
                g_hi = (
                    (WALL_REFL_HI[0] ** hx0)
                    * (WALL_REFL_HI[1] ** hx1)
                    * (WALL_REFL_HI[2] ** hy0)
                    * (WALL_REFL_HI[3] ** hy1)
                    * (WALL_REFL_HI[4] ** hz0)
                    * (WALL_REFL_HI[5] ** hz1)
                )
                # Diffuse wall reflection phase (unbiased random polarity avoids low-end DC buildup)
                pol = 1.0 if rng.random() < 0.5 else -1.0

                # Per-mic distances, arrival times (relative to direct sound), and cardioid shading
                dx_l, dy_l, dz_l = ix - mlx, iy - mly, iz - mlz
                dx_r, dy_r, dz_r = ix - mrx, iy - mry, iz - mrz
                d_l = math.sqrt(dx_l * dx_l + dy_l * dy_l + dz_l * dz_l)
                d_r = math.sqrt(dx_r * dx_r + dy_r * dy_r + dz_r * dz_r)

                t_l = (d_l - d0) / SPEED_OF_SOUND
                t_r = (d_r - d0) / SPEED_OF_SOUND
                if t_l < 0.0022 and t_r < 0.0022:
                    continue
                if t_l > 0.072 and t_r > 0.072:
                    continue

                cos_l = (dx_l * aim_l[0] + dy_l * aim_l[1] + dz_l * aim_l[2]) / max(d_l, 1e-6)
                cos_r = (dx_r * aim_r[0] + dy_r * aim_r[1] + dz_r * aim_r[2]) / max(d_r, 1e-6)
                # Wide cardioid / subcardioid (0.68 + 0.32*cos) keeps natural stereo balance
                dir_l = 0.68 + 0.32 * cos_l
                dir_r = 0.68 + 0.32 * cos_r

                # Air absorption + spherical spreading (gentle geometric proximity rolloff)
                amp_l = pol * g_lo * dir_l * math.exp(-0.010 * d_l) / (d_l ** 0.78)
                amp_r = pol * g_lo * dir_r * math.exp(-0.010 * d_r) / (d_r ** 0.78)

                # Smooth buildup window for early reflections (3..65 ms):
                # Studio close-miked guitar acoustic profile ramps smoothly into the rich
                # 14..48 ms timber wall cluster before handing off to the diffuse FDN tail.
                t_mid = 0.5 * (t_l + t_r)
                if t_mid < 0.015:
                    u = max(0.0, (t_mid - 0.002) / 0.013)
                    env_w = 0.24 + 0.76 * (0.5 - 0.5 * math.cos(math.pi * u))
                elif t_mid < 0.046:
                    env_w = 1.0
                else:
                    env_w = max(0.0, 0.5 + 0.5 * math.cos(math.pi * min(1.0, (t_mid - 0.046) / 0.026)))
                amp_l *= env_w
                amp_r *= env_w

                # Micro-scattering cluster: randomized prime-spaced micro-taps across 0..2.4 ms
                # models real timber paneling / wood diffuser scattering with flat uncolored spectrum
                hf_ratio = g_hi / max(g_lo, 1e-6)
                lp_alpha = max(0.08, min(0.52, 0.08 + 0.07 * order + 0.22 * (1.0 - hf_ratio)))
                n_taps = 5 + order
                spread_samp = int((0.0008 + 0.00042 * order) * SAMPLE_RATE)

                taps = []
                w_sum_sq = 0.0
                for ti in range(n_taps):
                    off = int(rng.uniform(0.0, spread_samp))
                    decay = math.exp(-1.8 * off / max(1.0, spread_samp))
                    w = rng.gauss(0.0, 1.0) * decay
                    taps.append((off, w))
                    w_sum_sq += w * w
                inv_norm = 1.0 / math.sqrt(max(w_sum_sq, 1e-9))

                base_l = int(round((t_l + rng.uniform(-0.00012, 0.00012)) * SAMPLE_RATE))
                base_r = int(round((t_r + rng.uniform(-0.00012, 0.00012)) * SAMPLE_RATE))

                # Render softly damped micro-wavelet into L and R
                for off, w in taps:
                    gain_tap = w * inv_norm
                    idx_l = base_l + off
                    idx_r = base_r + off
                    if 0 <= idx_l < FRAMES - 10:
                        v = amp_l * gain_tap * (1.0 - lp_alpha)
                        for k in range(8):
                            early_l[idx_l + k] += v
                            v *= lp_alpha
                    if 0 <= idx_r < FRAMES - 10:
                        v = amp_r * gain_tap * (1.0 - lp_alpha)
                        for k in range(8):
                            early_r[idx_r + k] += v
                            v *= lp_alpha

    # Gentle early-field diffusion to further smooth micro-combing while preserving crispness
    early_l = apply_allpass(early_l, 43, 0.34)
    early_r = apply_allpass(early_r, 47, 0.34)
    return early_l, early_r


def hadamard16_inplace(v: list[float]) -> None:
    """Fast orthogonal 16-point Walsh-Hadamard transform scaled by 1/4."""
    # Stage 1 (stride 1)
    for i in range(0, 16, 2):
        a, b = v[i], v[i + 1]
        v[i] = a + b
        v[i + 1] = a - b
    # Stage 2 (stride 2)
    for i in range(0, 16, 4):
        a0, a1, b0, b1 = v[i], v[i + 1], v[i + 2], v[i + 3]
        v[i] = a0 + b0
        v[i + 2] = a0 - b0
        v[i + 1] = a1 + b1
        v[i + 3] = a1 - b1
    # Stage 3 (stride 4)
    for i in range(0, 16, 8):
        for j in range(4):
            a, b = v[i + j], v[i + j + 4]
            v[i + j] = a + b
            v[i + j + 4] = a - b
    # Stage 4 (stride 8) + 0.25 normalization
    for j in range(8):
        a, b = v[j], v[j + 8]
        v[j] = (a + b) * 0.25
        v[j + 8] = (a - b) * 0.25


def synthesize_late_fdn(
    early_l: list[float],
    early_r: list[float],
    rng: random.Random,
    t60_low: float = 0.675,
    t60_high: float = 0.46,
) -> tuple[list[float], list[float]]:
    """16-channel prime-delay Hadamard FDN with frequency-dependent wood/air damping."""
    # Build spectrally flat, dense diffused excitation matching the early room energy envelope
    # (avoids imprinting any narrow early-reflection comb notch onto the diffuse FDN tail).
    exc_l = [0.0] * FRAMES
    exc_r = [0.0] * FRAMES

    feed_end = int(0.022 * SAMPLE_RATE)
    e_rms = math.sqrt(
        sum(early_l[i] * early_l[i] + early_r[i] * early_r[i] for i in range(feed_end)) / max(1, 2 * feed_end)
    )
    seed_scale = max(e_rms, 1e-4)
    seed_start = int(0.001 * SAMPLE_RATE)
    seed_end = int(0.018 * SAMPLE_RATE)
    for i in range(seed_start, seed_end):
        u = (i - seed_start) / max(1, seed_end - seed_start)
        env = math.sin(math.pi * u) ** 1.15
        val_m = rng.gauss(0.0, seed_scale * env)
        val_s = rng.gauss(0.0, seed_scale * env * 0.55)
        exc_l[i] = val_m + val_s + 0.18 * early_l[i] * env
        exc_r[i] = val_m - val_s + 0.18 * early_r[i] * env

    # 4-stage cascaded Schroeder allpass input diffusion (compact prime delays ~1.0..3.1 ms)
    for d, g in ((47, 0.56), (73, 0.54), (107, 0.52), (151, 0.50)):
        exc_l = apply_allpass(exc_l, d, g)
    for d, g in ((53, 0.56), (79, 0.54), (113, 0.52), (157, 0.50)):
        exc_r = apply_allpass(exc_r, d, g)

    # Compute per-channel 1-pole lowpass damping coefficients for exact wood/air decay
    # H_i(z) = g_dc[i] * (1 - b[i]) / (1 - b[i] * z^-1)
    n_ch = 16
    delays = list(FDN_PRIMES)
    g_dc = [0.0] * n_ch
    damp_b = [0.0] * n_ch
    damp_a = [0.0] * n_ch
    for c in range(n_ch):
        t_sec = delays[c] / SAMPLE_RATE
        g0 = 10.0 ** (-3.0 * t_sec / t60_low)
        g_hi = 10.0 ** (-3.0 * t_sec / t60_high)
        ratio = max(0.05, min(0.99, g_hi / max(g0, 1e-9)))
        b = (1.0 - ratio) / (1.0 + ratio)
        g_dc[c] = g0
        damp_b[c] = b
        damp_a[c] = 1.0 - b

    # Balanced input injection weights (8 from exc_l, 8 from exc_r with alternating signs)
    in_sign = [1.0 if ((c * 7 + 3) % 4) < 2 else -1.0 for c in range(n_ch)]
    # Orthogonal stereo output taps (L and R tap all 16 lines with distinct sign patterns)
    out_l_w = [1.0 if (c % 2 == 0) else -1.0 for c in range(n_ch)]
    out_r_w = [1.0 if ((c // 2) % 2 == 0) else -1.0 for c in range(n_ch)]

    # Delay ring buffers and filter states
    lines = [[0.0] * d for d in delays]
    ptrs = [0] * n_ch
    lp_state = [0.0] * n_ch
    vec = [0.0] * n_ch

    raw_l = [0.0] * FRAMES
    raw_r = [0.0] * FRAMES
    inv_sqrt16 = 0.25

    for n in range(FRAMES):
        xl = exc_l[n]
        xr = exc_r[n]

        # Read delayed outputs + apply per-channel 1-pole wood/air damping
        acc_l = 0.0
        acc_r = 0.0
        for c in range(n_ch):
            p = ptrs[c]
            y = lines[c][p]
            s = damp_a[c] * y + damp_b[c] * lp_state[c]
            lp_state[c] = s
            damped = g_dc[c] * s
            vec[c] = damped
            acc_l += out_l_w[c] * damped
            acc_r += out_r_w[c] * damped

        raw_l[n] = acc_l * inv_sqrt16
        raw_r[n] = acc_r * inv_sqrt16

        # Orthogonal Walsh-Hadamard mixing across all 16 delay lines
        hadamard16_inplace(vec)

        # Write mixed feedback + diffused excitation back into ring buffers
        for c in range(n_ch):
            inp = (xl if (c & 1) == 0 else xr) * in_sign[c] * 0.25
            p = ptrs[c]
            lines[c][p] = vec[c] + inp
            p += 1
            if p == delays[c]:
                p = 0
            ptrs[c] = p

    # Final output micro-diffusion for silky tail smoothness (3-stage prime allpass)
    for d, g in ((71, 0.45), (127, 0.42), (211, 0.36)):
        raw_l = apply_allpass(raw_l, d, g)
    for d, g in ((79, 0.45), (137, 0.42), (223, 0.36)):
        raw_r = apply_allpass(raw_r, d, g)

    # Physical diffuse-field stereo coherence for ~22 cm spaced stereo mics:
    # Low frequencies (<~750 Hz) are strongly correlated (wavelength >> mic spacing);
    # Mid/high frequencies retain natural stereo decorrelation so broadband rLR ~= 0.815.
    mid = [0.5 * (raw_l[i] + raw_r[i]) for i in range(FRAMES)]
    side = [0.5 * (raw_l[i] - raw_r[i]) for i in range(FRAMES)]
    side_lo = apply_onepole_lp(side, 780.0, SAMPLE_RATE)
    side_shaped = [0.22 * side_lo[i] + 0.38 * (side[i] - side_lo[i]) for i in range(FRAMES)]

    late_l = [mid[i] + side_shaped[i] for i in range(FRAMES)]
    late_r = [mid[i] - side_shaped[i] for i in range(FRAMES)]
    return late_l, late_r


def compute_metrics(L: list[float], R: list[float]) -> dict:
    l2_l = sum(x * x for x in L)
    l2_r = sum(x * x for x in R)
    mean_l2 = 0.5 * (l2_l + l2_r)
    dot = sum(L[i] * R[i] for i in range(FRAMES))
    r_lr = dot / math.sqrt(max(l2_l * l2_r, 1e-18))

    win_db = []
    for a_ms, b_ms in TARGET_WINDOWS_MS:
        a = int(a_ms * SAMPLE_RATE / 1000)
        b = int(b_ms * SAMPLE_RATE / 1000)
        e = 0.5 * (sum(L[i] * L[i] for i in range(a, b)) + sum(R[i] * R[i] for i in range(a, b)))
        win_db.append(round(10.0 * math.log10(max(e, 1e-18) / max(mean_l2, 1e-18)), 2))

    # Schroeder backward energy decay curve
    e_t = [0.5 * (L[i] * L[i] + R[i] * R[i]) for i in range(FRAMES)]
    cum = [0.0] * FRAMES
    acc = 0.0
    for i in range(FRAMES - 1, -1, -1):
        acc += e_t[i]
        cum[i] = acc
    c0 = max(cum[0], 1e-18)
    edc = [10.0 * math.log10(max(c, 1e-18) / c0) for c in cum]

    def fit_rt60(hi_db: float, lo_db: float) -> float:
        pts = [(i / SAMPLE_RATE, edc[i]) for i in range(FRAMES) if lo_db <= edc[i] <= hi_db]
        n = len(pts)
        if n < 10:
            return 0.0
        mx = sum(x for x, _ in pts) / n
        my = sum(y for _, y in pts) / n
        num = sum((x - mx) * (y - my) for x, y in pts)
        den = sum((x - mx) ** 2 for x, _ in pts)
        slope = num / max(den, 1e-18)
        return -60.0 / slope if slope < 0 else 0.0

    t20 = fit_rt60(-5.0, -25.0)
    t30 = fit_rt60(-5.0, -35.0)
    max_abs = max(max(abs(x) for x in L), max(abs(x) for x in R))
    win_err = [round(win_db[k] - TARGET_WINDOWS_DB[k], 2) for k in range(len(TARGET_WINDOWS_DB))]

    return {
        "l2L": round(l2_l, 6),
        "l2R": round(l2_r, 6),
        "meanL2": round(mean_l2, 6),
        "rLR": round(r_lr, 4),
        "t20": round(t20, 4),
        "t30": round(t30, 4),
        "peak": max_abs,
        "windowDb": win_db,
        "windowErrDb": win_err,
    }


def generate_ir() -> tuple[bytes, float, dict]:
    rng = random.Random(PRNG_SEED)

    early_l, early_r = synthesize_early_reflections(rng)
    late_l, late_r = synthesize_late_fdn(early_l, early_r, rng, t60_low=0.675, t60_high=0.455)

    # Normalize early and late branches separately before blending for deterministic energy balance
    e_early = 0.5 * (sum(x * x for x in early_l) + sum(x * x for x in early_r))
    e_late = 0.5 * (sum(x * x for x in late_l) + sum(x * x for x in late_r))
    s_early = 1.0 / math.sqrt(max(e_early, 1e-18))
    s_late = 1.0 / math.sqrt(max(e_late, 1e-18))

    # Blend early image-source field (0..65 ms) + diffuse 16-ch FDN tail
    w_early = 0.87
    w_late = 0.60
    # Apply subtle stereo cross-blend on early field so broadband rLR sits cleanly in [0.78, 0.85]
    # while retaining real ITD/ILD from the 3D spaced-mic image-source model
    L = [0.0] * FRAMES
    R = [0.0] * FRAMES
    for i in range(FRAMES):
        el = early_l[i] * s_early
        er = early_r[i] * s_early
        em = 0.5 * (el + er)
        es = 0.5 * (el - er)
        el_b = em + 0.31 * es
        er_b = em - 0.31 * es
        L[i] = w_early * el_b + w_late * late_l[i] * s_late
        R[i] = w_early * er_b + w_late * late_r[i] * s_late

    # Smooth 2 ms onset fade-in (zero click at t=0) and 35 ms raised-cosine fade-out to exact 0
    fade_in = int(0.002 * SAMPLE_RATE)
    for i in range(fade_in):
        w = 0.5 - 0.5 * math.cos(math.pi * i / fade_in)
        L[i] *= w
        R[i] *= w

    # Hardwood room spectral absorption tilt (smooth pink-ish equal-energy-per-octave studio
    # balance across 500..6200 Hz without 250..400 Hz low-mid boom) + 2nd-order Butterworth
    # 240 Hz HPF and 6.2 kHz LPF matching wood228Bus voicing expectations.
    wood_tilt = biquad_highshelf(1800.0, -3.4, SAMPLE_RATE, slope=0.55)
    hp_coeffs = biquad_butterworth("hp", 240.0, SAMPLE_RATE)
    lp_coeffs = biquad_butterworth("lp", 6200.0, SAMPLE_RATE)
    L = apply_biquad(apply_biquad(apply_biquad(L, wood_tilt), hp_coeffs), lp_coeffs)
    R = apply_biquad(apply_biquad(apply_biquad(R, wood_tilt), hp_coeffs), lp_coeffs)

    # Apply 35 ms raised-cosine fade-out to exact 0.0 AFTER filtering so tail ends cleanly at zero
    fade_out = int(0.035 * SAMPLE_RATE)
    fade_start = FRAMES - fade_out
    for i in range(fade_out):
        w = 0.5 + 0.5 * math.cos(math.pi * (i + 1) / fade_out)
        L[fade_start + i] *= w
        R[fade_start + i] *= w
    L[-1] = 0.0
    R[-1] = 0.0

    # Remove tiny residual DC offset (preserving exact 0 at tail end via gentle window)
    dc_l = sum(L) / FRAMES
    dc_r = sum(R) / FRAMES
    for i in range(fade_start):
        L[i] -= dc_l
        R[i] -= dc_r

    # Normalize to exact unit mean stereo L2 energy
    l2_l = sum(x * x for x in L)
    l2_r = sum(x * x for x in R)
    mean_l2 = 0.5 * (l2_l + l2_r)
    norm_gain = 1.0 / math.sqrt(max(mean_l2, 1e-18))
    L = [x * norm_gain for x in L]
    R = [x * norm_gain for x in R]

    # Quantize to 16-bit signed LE PCM and refine `peak` so reconstructed mean L2 == 1.0000
    peak_raw = max(max(abs(x) for x in L), max(abs(x) for x in R))
    inv_peak = 32767.0 / peak_raw
    qL = [max(-32767, min(32767, int(round(x * inv_peak)))) for x in L]
    qR = [max(-32767, min(32767, int(round(x * inv_peak)))) for x in R]

    q_mean_l2 = 0.5 * (sum(v * v for v in qL) + sum(v * v for v in qR))
    # Since reconstructed sample is q * (peak / 32767), exact unit L2 requires:
    # q_mean_l2 * (peak / 32767)^2 = 1.0  =>  peak = 32767 / sqrt(q_mean_l2)
    peak = round(32767.0 / math.sqrt(max(q_mean_l2, 1e-18)), 8)

    scale = peak / 32767.0
    rec_L = [v * scale for v in qL]
    rec_R = [v * scale for v in qR]
    metrics = compute_metrics(rec_L, rec_R)

    # Pack interleaved stereo int16 LE PCM
    pcm = bytearray(EXPECTED_BYTES)
    pack_into = struct.pack_into
    for i in range(FRAMES):
        pack_into("<hh", pcm, i * 4, qL[i], qR[i])
    return bytes(pcm), peak, metrics


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Genmu CC0 1.0 3D wood-studio room IR.")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=ROOT / "assets" / "ir",
        help="Output directory (default: assets/ir)",
    )
    parser.add_argument(
        "--check-only",
        action="store_true",
        help="Generate in memory and print metrics without writing files.",
    )
    args = parser.parse_args()

    pcm_bytes, peak, metrics = generate_ir()
    assert len(pcm_bytes) == EXPECTED_BYTES, f"Expected {EXPECTED_BYTES} bytes, got {len(pcm_bytes)}"
    sha256_hex = hashlib.sha256(pcm_bytes).hexdigest()

    meta = {
        "id": "room_wood228",
        "sampleRate": SAMPLE_RATE,
        "peak": peak,
        "frames": FRAMES,
        "cents": 0,
        "channels": CHANNELS,
        "bytes": len(pcm_bytes),
        "sha256": sha256_hex,
        "license": LICENSE_ID,
        "label": LABEL,
        "generator": "tools/gen-wood228-room-ir.py",
        "seed": PRNG_SEED,
        "metrics": {
            "l2L": metrics["l2L"],
            "l2R": metrics["l2R"],
            "meanL2": metrics["meanL2"],
            "rLR": metrics["rLR"],
            "t20": metrics["t20"],
            "t30": metrics["t30"],
            "windowDb": metrics["windowDb"],
        },
    }

    print(
        f"Generated {LABEL}\n"
        f"  Frames / Bytes : {FRAMES} stereo frames ({FRAMES / SAMPLE_RATE:.4f} s) / {len(pcm_bytes)} B\n"
        f"  SHA-256        : {sha256_hex}\n"
        f"  Peak scale     : {peak:.8f}\n"
        f"  L2 energy      : L={metrics['l2L']:.6f}, R={metrics['l2R']:.6f}, mean={metrics['meanL2']:.6f}\n"
        f"  Stereo rLR     : {metrics['rLR']:.4f} (target 0.78..0.85)\n"
        f"  Schroeder RT60 : T20={metrics['t20']:.4f} s, T30={metrics['t30']:.4f} s (target 0.66 +- 0.04 s)\n"
        f"  5-window dB    : {metrics['windowDb']}\n"
        f"  5-window err   : {metrics['windowErrDb']} (target +-1.5 dB)"
    )

    if not args.check_only:
        args.out_dir.mkdir(parents=True, exist_ok=True)
        (args.out_dir / "room_wood228.pcm").write_bytes(pcm_bytes)
        (args.out_dir / "room_wood228.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )
        print(f"Wrote {args.out_dir / 'room_wood228.pcm'} and {args.out_dir / 'room_wood228.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
