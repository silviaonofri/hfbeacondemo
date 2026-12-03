"""Reference for the unit tests: entropy_rate() of pipeline/entropy_rate.py in the analysis code
of the paper, https://github.com/silviaonofri/High-Frequency-Financial-Data-for-Public-Randomness
(Section 2.3 and Algorithm 1 of the paper), copied unchanged. Reads one bit string per line on
stdin and prints "h std" per line, with repr precision."""
import sys

import numpy as np


def entropy_rate(binstring, A=2):
    """Return (h, sigma_h) for a sequence of symbols in {0, ..., A-1}; (nan, nan) if it is too short."""
    N = len(binstring)
    if N < 4:
        return float("nan"), float("nan")
    k = int(np.log(N) / np.log(A) / 2)
    if k < 1:
        return float("nan"), float("nan")
    n = N - k + 1
    # counts of the n overlapping k-blocks, each block read as an integer in base A; this is the counting loop
    # of Algorithm 1 (Count[sum_j x[i+j] A^(k-1-j)] += 1 for i = 0..n-1), vectorized
    x = np.asarray(binstring).astype(np.int64)
    idx = np.zeros(n, dtype=np.int64)
    for j in range(k):
        idx = idx * A + x[j:j + n]
    Count = np.bincount(idx, minlength=A ** k)
    H = 0.0
    sq = 0.0
    for c in Count:
        if c > 0:
            p = c / n
            H -= p * np.log(p)
            sq += p * np.log(p) ** 2
    var = (sq - H ** 2) / n
    # var >= 0 in exact arithmetic; the clip guards against round-off
    std = np.sqrt(max(var, 0.0)) / k / np.log(A)
    return H / k / np.log(A), std


for line in sys.stdin:
    s = line.strip()
    b = np.array([int(ch) for ch in s], dtype=float)
    h, sd = entropy_rate(b)
    print(repr(float(h)), repr(float(sd)))
