# How the UHF beacon works (browser demo)

This document describes the beacon computed by the demo: what it computes, how anybody can
check and reproduce it, what it guarantees and what it does not, why its components were
chosen, and what a real deployment would need. It fixes every choice that the paper leaves to
the implementation, so that a value can be recomputed from public data. Section, equation and
result numbers refer to the paper: S. Onofri, A. Shternshis, S. Marmi, J. Clark,
*High-Frequency Financial Data for Public Randomness*, arXiv:2611.38999, version 1 (November
2026), https://arxiv.org/abs/2611.38999.

The demo implements the **basic version** of the paper (§4.4, "The basic beacon"): a window of
trades is read, a circuit breaker checks the entropy of the reading, and the reading is hashed
into a seed, delayed by a verifiable delay function (VDF) and hashed again. The visitor's
browser does all of it; there is no publisher and no public log (§10). The consensus version
of the paper, which adds reporters, commitments and a vote so that the beacon stays auditable
when honest readings differ, is not implemented.

## 1. Overview

Time is divided into epochs of length $\tau$. Epoch $e$ observes the window
$W_e=[t_e,t_e+\tau)$ with $t_e=e\tau$ (Unix time), and produces either a value
$B_e\in\{0,1\}^{256}$ or a refusal:

$$
W_e \xrightarrow{\ \text{tick test}\ } b_e\in\{0,1\}^{*}
\xrightarrow{\ \text{gate}\ } g_e\in\{0,1\}
\xrightarrow{\ H\ } s_e
\xrightarrow{\ \mathsf{Eval}\ } (y_e,\pi_e)
\xrightarrow{\ H\ } B_e .
$$

1. **Reading.** Every trade of every observed market in $W_e$ is compared with the previous
   trade of the same market: a higher price gives 1, a lower price 0, an equal price nothing.
   The per-market strings are merged by timestamp into $b_e$ (§3).
2. **Circuit breaker.** A block estimator of the entropy rate gives a conservative bound
   $\mathcal E^-(b_e)$ on the entropy of the string; the gate is open, $g_e=1$, iff
   $\mathcal E^-(b_e)\ge\eta=512$ (§4).
3. **Seed.** $s_e=H(\mathtt{D1}\,\|\,\langle e\rangle\,\|\,s_{e-1}\,\|\,\mathrm{enc}(b_e))$ if
   $g_e=1$, and $s_e=H(\mathtt{D0}\,\|\,\langle e\rangle\,\|\,s_{e-1})$ otherwise, so that the
   chain of seeds goes on through refused epochs (§5).
4. **Delay.** $(y_e,\pi_e)=\mathsf{Eval}(pp,s_e)$: $y_e=x^{2^T}$ in
   $\mathbb Z_N^{*}/\{\pm1\}$ with $x=\mathsf{HG}(s_e)$, and Wesolowski's proof $\pi_e$ (§5).
5. **Value.** $B_e=H(\mathtt{D2}\,\|\,\langle e\rangle\,\|\,s_e\,\|\,|y_e|)$ (§5).

**One epoch per run.** A beacon is a chain of epochs from a first epoch $e_0$ fixed by its
parameters, with the genesis seed $s_{e_0-1}=H(\mathtt{G0}\,\|\,\mathsf{pid})$ (§2). Each run
of the demo is a chain of a single epoch: its parameters contain $e_0=e$, so that
$s_{e-1}$ is the genesis seed and $B_e$ depends only on the parameters and on the window. This
is what makes a run reproducible without a public log (§6.3).

The timeline of one epoch:

```
 t_e                 t_e+τ     t_e+τ+ρ_fin                                   B_e
  |--- observation ----|-- wait --|---------------- delay Δ ------------------|
       window W_e        records    Eval(pp, s_e), then the proof π_e
                         final
```

A replay reads a window that closed at least $\rho_{\mathrm{fin}}=10$ s earlier, from Binance's
archive of trades. The live mode records the window from the market streams while it happens,
computes the epoch as soon as it closes, then reads the window again from the archive after
$\rho_{\mathrm{fin}}$ to compare (§6.3). In the complete version a publisher reads each window
60 s after it closes, and epochs are pipelined: a pulse every $\tau$, each about
$\tau+\rho_{\mathrm{fin}}+\Delta$ after its window opened.

The two hashings do different work. The first extracts the entropy of the window into a
256-bit seed. The second is needed because the VDF makes $y_e$ unpredictable but not
uniform; it consumes no entropy of the source.

## 2. Public parameters and encodings

| Symbol | Value in the demo |
|---|---|
| venue | Binance spot, aggregate trades (`aggTrades`) |
| markets $T_1,\dots,T_J$ | by default the paper's ADAUSDT, BCHUSDT, BNBUSDT, BTCUSDT, DOGEUSDT, ETHUSDT, LINKUSDT, SOLUSDT, TRXUSDT, XLMUSDT, XRPUSDT ($J=11$, in this order). The visitor can choose any set of Binance spot symbols; it is always taken in canonical form, sorted and without repetitions, because the order breaks ties in the merge |
| $\tau$ | 300, 120, 60, 30, 20 or 10 s, chosen by the visitor (a reproduction link may carry any length from 1 s to one hour) |
| $\eta$, margin | 512 bits, $3\hat\sigma$ |
| $\lambda$, $H$ | 256, SHA-256 |
| VDF | Wesolowski, group $\mathbb Z_N^{*}/\{\pm1\}$, $N$ = RSA-2048 challenge modulus, 256-bit prime challenge |
| $T$ | the toy delay $2^{20}$ (default), or the true delay $T=\lceil1.05\,A\tau s\rceil$ with $A=10$ and $s$ the squarings per second measured on the visitor's device, rounded up to three significant digits (§8.2); a link may carry $2^{10}\le T\le2^{36}$ |
| $\rho_{\mathrm{fin}}$ | 10 s |
| $e_0$ | the epoch of the run itself, $e_0=e$ |

The parameters are an object with `spec: 2`, `protocol: "basic: hash, delay, hash"`, the
values above and fixed descriptions of the encoding, merge, estimator and VDF
(`makeParams` in `docs/js/core/params.js`); the downloaded record of a run contains it. Written
as canonical JSON (keys sorted, no whitespace), it identifies the chain by
$$\mathsf{pid}=H(\mathtt{PP}\,\|\,\mathrm{json}(\text{params})),$$
and its genesis seed is $s_{e_0-1}=H(\mathtt{G0}\,\|\,\mathsf{pid})$. There is no key and no
registry: anybody holding the parameters and reading the same market computes the same values.
A run is determined by the markets, $\tau$, $T$ and $e$, which a reproduction link carries
(§6.3).

**Domain separators** are 16-byte ASCII strings, pairwise distinct and of fixed length, so
that the sets of points at which $H$ is queried for different purposes are disjoint:

| Name | Bytes | Use |
|---|---|---|
| `D0` | `uhf-beacon/v2/D0` | seed of a refused epoch |
| `D1` | `uhf-beacon/v2/D1` | seed of an epoch with an open gate |
| `D2` | `uhf-beacon/v2/D2` | value of the epoch |
| `HG` | `uhf-beacon/v2/HG` | hash to the VDF group |
| `HP` | `uhf-beacon/v2/HP` | hash to a prime (Wesolowski challenge) |
| `G0` | `uhf-beacon/v2/G0` | genesis seed |
| `PP` | `uhf-beacon/v2/PP` | parameter identifier |

**Encodings.**

* $\langle e\rangle$: 8-byte unsigned big-endian integer.
* For $b\in\{0,1\}^N$: $\mathrm{enc}(b)=\langle N\rangle\,\|\,\mathrm{pack}(b)$, where
  $\langle N\rangle$ is 8-byte big-endian and $\mathrm{pack}$ writes the bits
  most-significant-first into $\lceil N/8\rceil$ bytes, zero-padding the last one. The length
  prefix makes $\mathrm{enc}$ injective, which the random-oracle argument needs.
* Group elements: $|z|=\min(z,N-z)$ is the canonical representative of the class of $z$ in
  $\mathbb Z_N^{*}/\{\pm1\}$, written as 256 bytes big-endian.

## 3. Reading a window (paper §2.2)

For each market $T_j$ let $(a_i,p_i,t_i)$ be its aggregate trades in the order of the
aggregate id $a$ (price $p_i$ as a decimal string, time $t_i$ in milliseconds). For the window
$[t_0,t_1)$:

1. the trades of the window are those with $t_0\le t_i<t_1$; the predecessor of the first is
   the trade with id $a_{\mathrm{first}}-1$, possibly older than $t_0$;
2. every trade $i$ of the window emits, against the previous trade $i-1$ of the same market,
   $1$ if $p_i>p_{i-1}$, $0$ if $p_i<p_{i-1}$ and nothing if $p_i=p_{i-1}$ (prices are
   compared exactly, as decimals); the bit carries the time $t_i$;
3. the per-market streams are merged with the semantics of Python's `heapq.merge` on the keys
   $(t,\text{bit})$, ties broken by market order, exactly as in the analysis code of the
   paper (`pipeline/pool_tickers.py` in its public repository). The merged sequence is the
   reading $b$.

*Aggregate and raw trades.* Binance aggregates the fills of one taker order at the same price
and time. Inside an aggregate the price ratio is 1, so no bit is lost, and the ratio between
consecutive aggregates equals the ratio between the corresponding raw trades: the reading from
`aggTrades` equals the reading from raw trades, with fewer records to download.

*Differences with the empirical pipeline of the paper.* Timestamps are in milliseconds (the
2025 archive files are in microseconds, so ties are slightly more frequent), and the
predecessor of the first trade of a window is taken across day boundaries.

The browser reads the window through Binance's WebSocket API (`trades.aggregate`); the
publisher of the complete version uses the REST API, which returns the same records. The live
mode reads the market streams during the window instead, then reads the window again from the
archive to compare (§6.3).

## 4. The circuit breaker (paper §2.3 and §3)

$\mathsf{EntRate}(b)$, for $|b|=N$: undefined if $N<4$; otherwise
$k=\lfloor\lfloor\log_2N\rfloor/2\rfloor$, $c=N-k+1$, and $p_w$ the empirical frequency of the
overlapping $k$-block $w$ among the $c$ blocks of $b$;
$$
H_k=-\sum_w p_w\ln p_w,\qquad
V=\max\Bigl\{\tfrac1c\bigl(\textstyle\sum_w p_w\ln^2p_w-H_k^2\bigr),0\Bigr\},\qquad
\hat h=\frac{H_k}{k\ln2},\qquad \hat\sigma_h=\frac{\sqrt V}{k\ln2}.
$$
This is Algorithm 1 of the paper, with eqs. (2)–(4); the unit tests check the JavaScript
against a Python reference implementation (`tests/ref/entropy_ref.py`). Then $\mathcal E=N\hat h$, $\mathcal E^-=N(\hat h-3\hat\sigma_h)$ and
$$g_e=1\iff \mathcal E^-(b_e)\ge\eta .$$
This is eq. (5) of the paper. The target $\eta=512=2\lambda$ is the entropy that the
leftover hash lemma asks for to extract $\lambda=256$ bits (Remark 3 of the paper). A window that fails the gate is a refusal: no delay and no value.
In a chain the seed still advances, $s_e=H(\mathtt{D0}\,\|\,\langle e\rangle\,\|\,s_{e-1})$,
so that the next epoch is well defined; a run of the demo computes this seed and records it.

The estimator measures an empirical entropy rate of one realized string; it is a proxy for
the min-entropy $\eta^{*}$ that the security argument needs (Assumption 3; Remark 2 in §3.2
of the paper), not a certificate of it. Each trade gives at most one bit, so
$\mathcal E^-\le\mathcal E\le N\le$ number of trades in the window.

## 5. Seed, delay, value

**Seed.**
$$
s_e=\begin{cases}H(\mathtt{D1}\,\|\,\langle e\rangle\,\|\,s_{e-1}\,\|\,\mathrm{enc}(b_e)) & g_e=1,\\[2pt]
H(\mathtt{D0}\,\|\,\langle e\rangle\,\|\,s_{e-1}) & g_e=0.\end{cases}
$$

**Delay.** Wesolowski's VDF in the group $G=\mathbb Z_N^{*}/\{\pm1\}$, with $N$ the
2048-bit RSA challenge number. Quotienting by $\pm1$ removes the only known element of small
order.

* $\mathsf{HG}(s)=\bigl|\,\mathrm{int}\bigl(\|_{u=0}^{8}H(\mathtt{HG}\,\|\,s\,\|\,u)\bigr)\bmod N\,\bigr|$,
  with $u$ one byte: 2304 bits reduced modulo $N$.
* $\mathsf{Eval}$: $x=\mathsf{HG}(s_e)$, $y=|x^{2^T}\bmod N|$, by $T$ sequential squarings.
* Challenge: $\ell=\mathsf{HP}(x,y)$ is the first
  $L_c=\mathrm{int}\bigl(H(\mathtt{HP}\,\|\,\langle T\rangle\,\|\,|x|\,\|\,|y|\,\|\,\langle c\rangle_4)\bigr)\vee2^{255}\vee1$,
  $c=0,1,\dots$, that passes trial division and Miller–Rabin with the first 20 prime bases.
* Proof: $\pi=|x^{\lfloor2^T/\ell\rfloor}\bmod N|$.
* $\mathsf{Vf}$: recompute $x$ and $\ell$, $r=2^T\bmod\ell$, accept iff
  $|\pi^{\ell}x^{r}\bmod N|=y$.

The proof is computed from checkpoints $C_i=x^{2^{\kappa i}}$, $0\le i<\lfloor T/\kappa\rfloor$,
stored during the evaluation, and the base-$2^\kappa$ digits
$d_i=\lfloor2^\kappa(2^{T-\kappa(i+1)}\bmod\ell)/\ell\rfloor$ of $\lfloor2^T/\ell\rfloor$:
$\pi=\prod_{d}\bigl(\prod_{d_i=d}C_i\bigr)^{d}$, about $T/\kappa+2^{\kappa+1}$
multiplications instead of $T$ ($\kappa=12$ for $T=2^{20}$).

At most $M=2^{17}$ group elements are stored (32 MB). For a long delay, where
$\lfloor T/\kappa\rfloor>M$, only one checkpoint in $\gamma=\lceil\lfloor T/\kappa\rfloor/M\rceil$ is
kept, $C'_a=C_{a\gamma}$, and since $C_{a\gamma+b}=C_a'^{\,2^{\kappa b}}$,
$$
\pi=\prod_{b=0}^{\gamma-1}P_b^{\,2^{\kappa b}},\qquad P_b=\prod_a C_a'^{\,d_{a\gamma+b}},
$$
computed by Horner's rule in $b$, each $P_b$ by the same grouping by digit; the digits are
recomputed in each pass, since $2^{T-\kappa(i+1)}\bmod\ell$ moves from $i$ to $i-\gamma$ by a
multiplication by $2^{\kappa\gamma}\bmod\ell$. This costs about
$T/\kappa+\gamma(2^{\kappa+1}+\kappa)$ multiplications, minimized over $\kappa$: with $M=2^{17}$
the optimum is $\kappa=13$ and the proof adds about 8.7% to the evaluation, whatever $T$. The
proof is the same group element whichever way it is computed; the unit tests compare the two
methods.

**Value.** $B_e=H(\mathtt{D2}\,\|\,\langle e\rangle\,\|\,s_e\,\|\,|y_e|)$, 32 bytes, written in
hexadecimal.

## 6. Records, reproduction links and checks

### 6.1 The record of a run

A run produces a record in the format of the complete version:

| Field | Content |
|---|---|
| `format` | `uhf-beacon-pulse/2` |
| `params_id` | $\mathsf{pid}$ in hexadecimal |
| `epoch`, `window` | $e$ and $[e\tau,(e+1)\tau)$ |
| `reading` | the string $b_e$ (`N` and `bits`, base64 of $\mathrm{pack}(b_e)$), its fingerprint `digest` $=\mathrm{SHA\text{-}256}(\mathrm{enc}(b_e))$, per-market counts of trades and bits, the source, irregularities found in the records |
| `gate` | $N$, $k$, $\hat h$, $\hat\sigma_h$, $\mathcal E$, $\mathcal E^-$, $\eta$, $g_e$ and the reason of a refusal |
| `seed_prev`, `seed` | $s_{e-1}$ (here the genesis seed) and $s_e$ |
| `vdf` | scheme, $T$, $y_e$ and $\pi_e$ (base64 of 256 bytes each), $\kappa$ (`null` when $y_e$ and $\pi_e$ came with a link, §6.3), timings |
| `value` | $B_e$, or `null` for a refusal |
| `timing`, `software` | when the window closed, when the delay ran, when the record was completed |

*Download record* saves a JSON file `{note, params, record, link}`: the parameters, the
record and the reproduction link of §6.3. The example of the page,
`docs/example/pulse.json`, is a file of the same shape.

The paper's basic version broadcasts only $(B_e,y_e,\pi_e)$. The record also contains the
string and the seeds: they cost a few kilobytes, let anyone check a record without market data
(§6.2), and explain a failed reproduction (§6.3).

### 6.2 Check of a record (no market data)

Given the parameters and the record of epoch $e=e_0$, recompute: $\mathsf{pid}$; the window;
$s_{e-1}=H(\mathtt{G0}\,\|\,\mathsf{pid})$; the fingerprint of the published string; the gate
on that string; $s_e$; $x=\mathsf{HG}(s_e)$ and $\mathsf{Vf}(pp,s_e,y_e,\pi_e)$; $B_e$. This
takes a few milliseconds whatever $T$ is, and shows that the record is internally consistent:
the value is the one that the recorded string determines. The page verifies the proof of every
run in its Delay step, and the unit tests check the example this way.

### 6.3 Reproduction with your own reading

A **reproduction link** is the address of the page with the parameters of a run and its
outcome:

| Parameter | Content |
|---|---|
| `markets` | the basket, comma-separated, in canonical order |
| `tau` | $\tau$ in seconds |
| `e` | the epoch, so the window $[e\tau,(e+1)\tau)$ |
| `T` | the number of squarings |
| `B` | $B_e$ in hexadecimal, or `refused` |
| `N`, `d` | the number of bits of $b_e$ and the first 16 hexadecimal digits of its fingerprint |
| `y`, `pi` | for $T>2^{22}$: $y_e$ and $\pi_e$, base64 (URL-safe alphabet) of their 256 bytes |

Opening the link fills the form (mode *Replay*, the window start, $\tau$, $T$, the markets) and
shows the pulse to reproduce; *Start* reads the window from Binance's archive, obtaining $b_V$,
and recomputes $B_V$ with the same parameters. The parameters, hence $\mathsf{pid}$ and
$s_{e-1}$, are the same, so $B_V$ is a function of $b_V$ alone and, up to collisions of $H$,
$$
B_V=B_e\iff b_V=b_e .
$$
When the values differ, `N` and `d` tell the two cases apart: either the readings differ, and
then nothing downstream can agree, or the readings coincide and the value in the link was not
computed from this window with these parameters. Changing the window or a parameter in the
form drops the pulse to reproduce. The *Example* button puts in the form the window and the
parameters of a pulse computed once from real data (26 October 2026, 16:40–16:45 UTC), with
its value.

*Reproduction by the proof.* Repeating $T$ squarings takes one to a few seconds with the toy delay
and as long as the delay itself with the true one. So the link of a run with $T>2^{22}$ also carries
$y_e$ and $\pi_e$, and its reproduction is the audit of the paper (Proposition 1): the
verifier forms $s_V=H(\mathtt D1\,\|\,\langle e\rangle\,\|\,s_{e-1}\,\|\,\mathrm{enc}(b_V))$
from its own reading and answers yes iff
$\mathsf{Vf}(pp,s_V,y_e,\pi_e)=1$ and $B_e=H(\mathtt D2\,\|\,\langle e\rangle\,\|\,s_V\,\|\,|y_e|)$,
in milliseconds. Up to the soundness error of the VDF and collisions of $H$ the answer is
again yes iff $b_V=b_e$. When the proof does not verify, the page shows no value and offers
no record.

*When honest readings differ.* Both checks decide whether a value was derived from the
verifier's own reading. That is the same question as "was it computed honestly?" only when
the two readings coincide. Assumption 4 of the paper allows two honest readings to differ by
an edit distance $\varepsilon$ (dropped, late or revised records). When $\varepsilon>0$ no
check that sees only the published outcome and the verifier's reading can accept every
faithful value and reject every unfaithful one (Proposition 2): hashes do not compare
approximately. Replays of a closed window read Binance's archive, which normally does not
change once the records are final, so two replays coincide. The live mode shows the other
case: it compares its reading of the market streams with the archive and reports the edit
distance; when they differ, the value of the live run cannot be reproduced from the archive.

## 7. Security, in short

The paper proves (Theorem 1 in §4.4, proof in §5.1) that, with $H$ a random oracle and a VDF
that is correct, sound and sequential, under

* **Assumption 1a** (honest publisher; in the demo, the visitor's browser): the publisher
  reads the window and follows §3–§5;
* **Assumption 2a** (delay dominance): $\Delta>A\tau$, where $\Delta$ is the time the honest
  evaluator needs for $\mathsf{Eval}$ and $A$ the speed-up of the adversary's hardware over it;
* **Assumption 3** (source entropy): given the adversary's view at $t_e$, including its own
  trading strategy, the reading of the window has min-entropy at least $\eta^{*}$;

the basic beacon is $\beta_0/p_{\min}$-unbiasable and unpredictable until $t_e+\Delta/A$
except with probability $\beta_0+q_H2^{-\lambda}$, where
$$\beta_0=q_H2^{-\eta^{*}}+(q_H+1)\,q_E2^{-\lambda}+\epsilon_{\mathrm{seq}},$$
$q_H$ and $q_E$ are the adversary's numbers of hash queries and of VDF evaluations, and
$p_{\min}$ bounds the probability that the gate is open. Assumption 2a is what keeps a
trader who watches the window fill from evaluating candidate values before the window
closes: without the delay, $m$ alternative continuations of the window buy a bias of about
$1-(1-p_E)^m$ towards any event $E$. Verifiability holds only at $\varepsilon=0$ (§6.3).

**What the demo does not achieve.** The toy delay lasts one to a few seconds, while
Assumption 2a asks for more than $A\tau$, fifty minutes or more for a five-minute window (§8):
with the toy delay an adversary with ordinary hardware can compute candidate values inside the
window and bias the output. The true delay lasts $A\tau$ with $A=10$ against the visitor's own device,
but a dedicated circuit squares hundreds of times faster than a browser, so $A=10$ protects
only against adversaries with similar hardware (§8.3). Moreover nothing fixes the parameters
before the window: whoever runs the demo chooses the markets, $\tau$, $T$ and the window,
possibly after seeing several outcomes, and can show the one they like. A reproduction proves that a value was computed correctly from its
parameters, not that the parameters were chosen in advance; a beacon commits to its parameters
and to its schedule beforehand (`params.json` and $e_0$ in the complete version) and publishes
every epoch, refusals included. The gate certifies an estimate, not min-entropy. There is one
venue. The values must not be used for anything.

## 8. Design choices

### 8.1 Why Wesolowski's VDF in the RSA-2048 group

The paper uses the VDF as a black box with three properties (correctness, soundness and
sequentiality, §4.3) and notes that the constructions of Wesolowski and of
Pietrzak both have them. Both evaluate $y=x^{2^T}$ by repeated squaring in a group of unknown
order, so for the same $T$ they impose the same delay; they differ in the proof.

* **Wesolowski**: the proof is one group element (256 bytes) and verification costs two
  exponentiations with exponents of about 256 bits, a few milliseconds in a browser (4.5 ms
  measured on the example pulse). Security rests on the adaptive root assumption, with the
  challenge $\ell$ derived by Fiat–Shamir.
* **Pietrzak**: the proof has $\log_2T$ elements (31 for $T=2^{31}$) and verification costs
  about $2\log_2T$ short exponentiations. Proving is cheaper and the assumption weaker (the
  low-order assumption, implied by adaptive root).

For a beacon whose pulses are verified in the visitors' browsers and stored one record per
epoch, the shortest proof and the cheapest verification decide: Wesolowski. Pietrzak would
be a reasonable alternative for whoever prefers the weaker assumption.

The group must have unknown order. Two families are used in practice:

* **RSA groups** $\mathbb Z_N^{*}/\{\pm1\}$: modular squaring is the fastest operation per bit
  of security, it is what the VDF hardware efforts (the VDF Alliance FPGA competition, the
  ASICs planned for Ethereum) optimized, and it is plain `BigInt` arithmetic in JavaScript.
  The catch is that whoever knows the factorization of $N$ knows the order and can skip the
  squarings, so $N$ needs a trusted setup. The demo uses the RSA-2048 challenge number,
  whose factors RSA Laboratories state were destroyed when it was generated, so the demo
  runs no setup of its own; trusting that statement is an assumption. A real deployment can
  instead generate $N$ by a multiparty ceremony.
* **Class groups** of imaginary quadratic fields need no trusted setup at all (Chia uses them,
  with Wesolowski proofs), but a squaring is slower and the arithmetic of binary quadratic
  forms is considerably more code.

Other designs were not suitable here: the isogeny-based VDF of De Feo, Masson, Petit and
Sanso needs a trusted setup and storage linear in $T$; sequential functions such as Sloth or
MinRoot have no short proof unless combined with a SNARK, and the 2023 analysis of MinRoot
commissioned by the Ethereum Foundation found large parallel speed-ups; lattice-based
proposals are recent and have large proofs. None of the group-based VDFs is post-quantum: a
quantum computer that factors $N$ or computes a class number learns the order of the group
and skips the delay.

### 8.2 Toy delay and true delay

The VDF of the demo is the real algorithm: real evaluation, real proof, real verification.
What differs between the two delays is $T$. Assumption 2a with $\tau=300$ s and $A=10$ asks for
$\Delta>3000$ s, fifty minutes of sequential squaring per epoch. At the speeds measured for
this project (a 2048-bit modular squaring takes about 2 to 8 µs with JavaScript `BigInt`,
about 1.35 µs with GMP on a 2.1 GHz server core) that is $T\approx4\cdot10^8$ to
$2\cdot10^9$ squarings per epoch, and, since a new epoch starts every $\tau$ while each
evaluation lasts $\Delta$, about $\Delta/\tau=A$ evaluations running at once, all the time.

The **toy delay**, $T=2^{20}$, takes one to a few seconds in a browser, depending on the
device, so that the whole epoch fits in a page view. The price is the guarantee: its values
are not unpredictable during the window, which is why they must not be used.

The **true delay** shows what the guarantee costs. The page measures the squarings per second
$s$ of the visitor's device, in its Web Worker after a short warm-up, and sets
$T=\lceil1.05\,A\tau s\rceil$ (three significant digits), so that on that device the delay
outlasts $A\tau$ (50 minutes for a five-minute window, 10 minutes for one minute, 100 seconds
for ten seconds) by about 5%, a margin for the error of the measurement; the proof adds about
8.7% (§5). Before the run, the plan line says how long it will take; during the run,
the progress bar gives the time left. The tab must stay open and the computer awake: browsers
may slow down or suspend a background tab. Since its reproduction checks the proof (§6.3),
whoever replays the window does not have to wait. The *Delay cost* section computes the
requirement for other values of $A$ and $\tau$.

### 8.3 What a real deployment needs

**Choose $A$ by the hardware.** $A$ is the speed-up of the best hardware an adversary may own
over the honest evaluator's. Measured and published figures for one squaring: 2048-bit with
JavaScript, 2–8 µs; 2048-bit with GMP on a CPU core, about 1–1.4 µs; 1024-bit on the best FPGA
of the VDF Alliance competition, 25 ns (round 2, 2019); 2048-bit on an FPGA, about 70 ns
reported for the solution of the LCS35 puzzle; 2048-bit on the ASICs planned for Ethereum,
projected at a few nanoseconds. An honest evaluator on CPUs therefore faces $A\approx20$
against an FPGA and $A$ in the hundreds against an ASIC; the Ethereum design assumed
$A\approx10$ only because the honest side would run ASICs too. A serious deployment either
runs fast hardware itself or accepts a large $A$.

**Size the delay.** $\Delta=A\tau$ (plus a margin), and $T=\Delta/t_{\mathrm{sq}}$ for the
honest squaring time $t_{\mathrm{sq}}$. Example with GMP, $t_{\mathrm{sq}}\approx1.35$ µs,
$\tau=300$ s, $A=10$: $\Delta=50$ min, $T\approx2.2\cdot10^9\approx2^{31}$.

**Computation.**

* $\Delta/\tau=A$ evaluations at once: about ten dedicated cores for the example, plus one or
  two for the proofs and the rest. The count does not depend on $\tau$: shorter windows mean
  shorter delays, not fewer cores.
* The proof needs the checkpoints of the whole evaluation. Storing only every $\gamma$-th one
  gives a trade-off: about $T/\kappa+\gamma2^{\kappa+1}$ multiplications with
  $T/(\kappa\gamma)$ stored elements. For $T=2^{31}$, $\kappa=16$ and $\gamma=256$: about 8%
  of the evaluation's work and about 130 MB per evaluation. The proof can only start once
  $y_e$ is known, so it adds a few minutes of latency unless it is split across cores.
* A pulse then appears about $\tau+\rho_{\mathrm{fin}}+\Delta\approx1$ hour after its window
  opened, still one every five minutes.

**Machines and services.**

* An always-on publisher with reliable access to the data (Binance refuses some countries and
  some datacenter addresses), with its clock synchronized by NTP.
* A second publisher for availability: the basic beacon is deterministic, so two honest
  publishers with the same parameters write the same log when their readings coincide.
* Monitoring of refusals, late pulses and irregularities in the records.
* Storage of the log, about 5 KB per pulse (0.5 GB a year), and static hosting of the website
  (GitHub Pages is enough).
* Verifiers need nothing special: checking a pulse costs milliseconds.

**Orders of magnitude of cost.** A dedicated server with 16 cores rents for about
€100–260 a month in 2026 (Hetzner AX102: €259 list price after the June 2026 increase, used
servers at auction around €100). A GARR Cloud virtual machine can be requested by an Italian
research institution through its technical contact, against a contribution to the costs.
FPGA or ASIC evaluation, needed to keep $A$ small against strong adversaries, is a separate
budget.

**Beyond computation.** A modulus without a trusted dealer (multiparty generation) or class
groups; more than one venue, so that one exchange's outage or revision does not stop the
beacon; a certified lower bound on the min-entropy of the source rather than an estimate;
and, when honest readings can differ, the consensus version of the paper.

## 9. Differences between the demo and the paper

* Only the basic version is implemented, and each run is a chain of one epoch, $e_0=e$ (§1).
* There is no publisher and no public log; reproduction links let anybody recompute a value
  (§6.3).
* The record contains the string and the seeds besides $(B_e,y_e,\pi_e)$ (§6.1).
* $\mathrm{enc}(b)$ carries a length prefix; timestamps are in milliseconds (§2, §3).
* Visitors choose the markets (any Binance spot symbols), the window length (10 s to 5 min)
  and the delay (the toy one, or the true one of §8.2); the paper uses eleven markets and
  five-minute windows.

## 10. The demo and the complete version

The complete version of the pilot, kept for a later implementation, adds a publisher that
computes every epoch of a chain from a fixed $e_0$ and writes a public log, a list of the
published pulses on the page, and an audit section that implements §6.2 and Proposition 1
of the paper on published records. A static site such as GitHub Pages cannot run the publisher,
which needs a machine that stays on; it can serve everything else.

The protocol code, `docs/js/core/`, is shared by both. Apart from comments, only `vdf.js`
differs: the demo's can also prove a long delay from sparse checkpoints (§5); for
$T\le2^{21}$ it proves in the same way as the complete version, and the proof is the same
group element in any case. The run of the demo for epoch $e$ with markets, $\tau$ and $T$ is
therefore, bit for bit, the first pulse of the complete version's chain with the same
parameters and $e_0=e$; the example of the demo is such a pulse.
