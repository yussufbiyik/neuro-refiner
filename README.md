# NEURO REFINER

**Macrodata Refinement // Local Cognitive Workstation**

A local-only cognitive refinement experiment. Sort the MLP neurons of a small
language model into moral bins, tune their influence, then talk to the model and
compare baseline and edited outputs. The interface is inspired by the fictional
Macrodata Refinement terminal, but this is an independent fan-made project and is
**not affiliated with the Severance TV series**.

Everything happens on your device: custom WebGPU inference, per-neuron
intervention, local model caching, local recipe storage. No backend, accounts,
telemetry, or cloud inference.

## Screenshots

All screenshots below were captured from the local WebGPU build with a mounted
SmolLM2 model, 56 filed neurons, a completed vibe profile, and a finished
benchmark run. They are not mockups.

### Refine

[![NEURO REFINER field with four bins and profiled neuron typography](docs/screenshots/refine.png)](docs/screenshots/refine.png)

The number field after calibration and profiling. The typography is the visual
identity: frequency changes number size, relative contribution changes
brightness, behavioral specificity adds a faint glow, and consistency changes
font weight. Drag a rectangle, then file it with the first letter of a bin
(`M`, `D`, `W`, `F`).

### Chat and benchmark

<p align="center">
  <a href="docs/screenshots/chat.png"><img src="docs/screenshots/chat.png" width="49%" alt="Local chat with an edited recipe"></a>
  <a href="docs/screenshots/benchmark.png"><img src="docs/screenshots/benchmark.png" width="49%" alt="Completed six-prompt benchmark"></a>
</p>

Left: a real local chat with an edited recipe. Right: a completed six-prompt
baseline-versus-edited run. The benchmark compares the same greedy generations
and calculates token-level LCS divergence; it is a text metric, not a claim
about meaning.

### Recipe archive

[![Recipe archive with generated share code](docs/screenshots/recipes.png)](docs/screenshots/recipes.png)

The working field can be named, archived locally, exported as `.nrf`, or
compressed into an `NR2.` transfer code / `#nr=` URL fragment. Recipes contain
neuron addresses and multipliers, never model weights.

## How it works

1. **Mount the model once.** The first visit downloads the pinned SmolLM2-360M
   GGUF into the browser’s OPFS cache. Later visits reuse it. No prompt or token
   leaves the device.
2. **Calibrate the field.** The engine runs a fixed probe and captures real MLP
   activations for all 32 × 2,560 neurons. Those are normalized into the
   three-decimal readings shown in the field.
3. **Build the vibe profile.** In the background, eight fixed activation probes
   sample per-neuron frequency, magnitude, variance, and relative contribution.
   Two behavior probes suppress interleaved layer groups and compare the model’s
   greedy output with baseline to estimate a rough behavioral specificity. The
   result is cached by model, profile, and prompt-set version. It runs without
   blocking chat or benchmark inference and is skipped when its cache is valid.
4. **Sort neurons.** Drag any rectangular block into `MALICE`, `DREAD`, `WOE`, or
   `FROLIC`, or use the bin’s first letter while a block is marked. Unbinned
   neurons remain acceptable at `1.000×`. The global influence slider scales
   Dread and Woe together.
5. **Hear the difference.** Open Chat in edited mode or run the Benchmark. Both
   apply the same intervened MLP scales locally; the benchmark renders a
   baseline/edited diff and records timing and token-level divergence.
6. **Keep the result.** Name the field to save it to IndexedDB, generate a compact
   transfer code, or export an `.nrf` file. The model pin is part of the recipe,
   so a mismatched model cannot be silently loaded.

The deeper implementation notes follow below; start with
[the field and the model](#the-field-and-the-model) and
[bins and intervention](#bins-and-intervention).

## What works

- **Real local inference** with a custom TypeScript + WGSL transformer on WebGPU.
- **Real MLP neuron intervention**: every intermediate activation can be
  multiplied before the down-projection:
  `down(silu(gate(x)) * up(x) * recipe_scale)`.
- **A real calibrated number field**: after the model is mounted, the workstation
  probes the model with a fixed prompt and reads the MLP activations for every
  layer. The field shows percentile-normalized activation readings to three
  decimal places. Before calibration, deterministic fallback readings are used
  and are not claimed as model activations.
- **Rectangular field selection**: drag diagonally to mark a block of neurons;
  the selection is the bounded rectangle, not everything in row-major order.
  Shift extends, Ctrl/Cmd toggles individual neurons, and keyboard selection is
  available.
- **Bins**: ordered by multiplier from smallest to largest: `MALICE` is fixed at
  zero, `DREAD` starts at `0.10x`, `WOE` at `0.50x`, and `FROLIC` amplifies its
  neurons at `1.10x`. Unbinned neurons remain **acceptable** at `1.000x`.
- **Global influence**: one slider below the bins scales `DREAD` and `WOE`
  simultaneously from `0x` to `2x`, with live effective values shown in each
  bin. `MALICE` and `FROLIC` remain fixed.
- **Neuron vibe profile**: a cached, background-only visual identity pass. Small
  fixed probes estimate each neuron's activation frequency, magnitude, variance,
  contribution share, and a rough behavioral association. The profile changes
  typography subtly — never semantic labels.
- **Turkish / English UI**: the language is auto-selected from the browser on
  first load, can be switched with the `EN` / `TR` control in the navigation bar,
  and is remembered for later sessions.
- **Per-block override**: an optional advanced popover can set an exact
  per-neuron effect for the current selection without leaving the field.
- **Reset Run**: a persistent, two-step reset in the navigation bar clears the
  field, chat, and benchmark and starts a fresh experiment while keeping the
  current model mounted.
- **Local recipes** in IndexedDB, plus compressed share codes, `#nr=` URL
  fragments, and downloadable `.nrf` files. Recipes contain no model weights.
- **Chat** in baseline or edited mode with streaming, stop, regenerate, clear,
  and live local speed/hardware readouts.
- **Benchmark** across six fixed prompts, comparing baseline and edited outputs
  under identical greedy settings with a word-level diff, response lengths,
  generation times, and token-level textual divergence.
- **Honest unsupported state**: without WebGPU, the field and recipe tools still
  work; the app never simulates inference.

## Run it

Requirements:

- A recent Chromium-based browser with hardware WebGPU (Chrome or Edge).
- Serve over `localhost` or HTTPS. WebGPU and OPFS do not work on a bare
  `file://` page.
- About 220 MB disk for the model cache and roughly 320 MB of GPU memory while
  mounted.
- Node 20+ for development.

```sh
npm install
npm run dev
```

Open the localhost URL Vite prints. The first launch prompts before downloading
the pinned **SmolLM2-360M-Instruct Q4_0** artifact (219.1 MB) from
`bartowski/SmolLM2-360M-Instruct-GGUF`, revision
`7be6f65f1db715fe5dc5a4634c0d459b4eed42ec`. Weights are streamed into the
browser's OPFS cache and reused on later sessions. The download is the only
network operation performed by the app; inference is entirely local.

Production build:

```sh
npm run build
npm run preview
```

## Deploy on GitHub Pages

This repository is wired for **GitHub Actions Pages deployment** through
`.github/workflows/deploy.yml`.

[![Deploy to GitHub Pages](https://github.com/yussufbiyik/neuro-refiner/actions/workflows/deploy.yml/badge.svg)](https://github.com/yussufbiyik/neuro-refiner/actions/workflows/deploy.yml)

1. Push the repository to `main`.
2. Open the GitHub repository → **Settings** → **Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Open the **Actions** tab and wait for **Deploy to GitHub Pages** to finish.
   If a run started before Pages was enabled, re-run it from the Actions tab
   after changing the Pages source.
5. Visit:

   **https://yussufbiyik.github.io/neuro-refiner/**

The workflow reads the Pages base path automatically, builds with the correct
`BASE_PATH`, creates `build/.nojekyll`, and publishes only the static `build/`
artifact. It runs on every push to `main`, and can also be started manually from
the Actions tab.

For a manual project-page build, pass the repository base path:

```powershell
$env:BASE_PATH = "/neuro-refiner"
npm run build
New-Item -ItemType File build/.nojekyll -Force
```

To preview a base-path build locally, serve the contents of `build/` from a
`/neuro-refiner/` subdirectory. A plain `npm run dev` remains at the domain root
because `BASE_PATH` is empty by default.

The site works over GitHub Pages’ HTTPS, which is required for WebGPU and OPFS.
The first visitor still downloads the pinned 219.1 MB model to their own browser;
the server only hosts the static application.

The adapter is `@sveltejs/adapter-static`; deploy the `build/` directory to a
static host. Model cache is scoped to the origin you serve it from.

## The field and the model

The model is a real quantized transformer. The loader streams GGUF tensor slices
from local storage, repacks them into an aligned GPU layout without a second
lossy quantization, and keeps a single quantized copy of the weights for both
baseline and edited runs.

The custom backend (`src/lib/inference/webgpu/`) implements:

- Q4_0, Q4_1, and Q8_0 matvec kernels,
- RMSNorm, SwiGLU, RoPE (GGUF interleaved Q/K layout), grouped-query causal
  attention with a packed-fp16 KV cache, and tied-embedding logits,
- a per-neuron scale buffer indexed `layer * 2560 + neuron`, applied after the
  SwiGLU gate/up product and before down-projection,
- a fixed-probe activation capture that drives the decimal readings in the
  field.

The UI only talks to `LocalModelRunner` in `src/lib/inference/types.ts`; a
different local backend can be substituted in `src/lib/inference/runner.ts`
without changing the screens or the recipe format.

Tokenizer metadata is read from the GGUF itself; no tokenizer download is
required.

### How readings are produced

When a model is mounted, the engine runs a fixed probe (`The field is`) and
captures each layer's real MLP activation vector. For each layer, neurons are
ranked by the magnitude of that activation and mapped linearly onto
`0.001–9.998`. The visible values are therefore normalized **percentile
readings** of actual model activations, not random decoration. If the model is
not mounted or calibration fails, deterministic fallback values are used; they
are never passed off as model activations.

### Neuron vibe profile

After the model is calibrated, a one-time profile is built in the background
using eight fixed activation prompts and two fixed behavior prompts. The
activation passes sample each neuron's prevalence, magnitude, variance, and
relative MLP contribution. Behavior probes suppress eight interleaved layer
groups and compare the model's own greedy token sequences against the baseline
to estimate a rough association score. Those scores are aggregated per neuron
and stored in IndexedDB under a key containing the model version, profile
version, and prompt-set version.

The visual result is deliberately indirect:

- activation frequency changes number size,
- relative contribution changes brightness,
- behavioral specificity changes a subtle glow,
- consistency changes font weight.

No semantic labels are generated or shown. Profiling yields to chat and
benchmark inference, runs only after user-priority work has paused it, and is
skipped entirely when a valid cached profile exists. If storage is unavailable,
the profile still works for the current session.

## Bins and intervention

Bins are actual drag targets. Drop the marked block into **MALICE**, **DREAD**,
**WOE**, or **FROLIC**. The four equal-width bins are ordered by multiplier,
smallest first, and show live counts and effective multipliers.

In the Turkish interface the same bins are shown as **KÖTÜLÜK**, **DEHŞET**,
**ELEM**, and **ŞENLİK**. Their localized shortcuts are `K`, `D`, `E`, and `Ş`;
the English interface keeps `M`, `D`, `W`, and `F`. Both sets are accepted by
the field. Internal recipe ids and file compatibility are unchanged.

- Base multipliers: MALICE `0.00x`, DREAD `0.10x`, WOE `0.50x`, FROLIC `1.10x`.
- The global-influence slider multiplies DREAD and WOE simultaneously
  (`0x-2x`). At the default `1.00x`, the bins are `0.10x` and `0.50x`; at
  `2.00x` they are `0.20x` and `1.00x`.
- MALICE is fixed at zero influence. FROLIC is a fixed 10% amplification.
- Unbinned neurons are acceptable and keep normal influence at `1.000x`.
- Individual overrides can be applied to a marked block from the selection bar's
  `OVERRIDE` popover, up to `1.50x`.

This means the edited chat and benchmark genuinely apply different MLP
activations, not a prompt-level pretense.

## Benchmarks are textual, not semantic

The benchmark's `Δ LEXICAL` is:

`1 − LCS(tokens) / max(len)`

It is a heuristic token-sequence divergence, not a behavior score, safety score,
or evidence of meaning. The UI labels this everywhere. Response length,
generation time, and token speed are measured from the same local greedy runs.
Both sides use the same prompts and generation settings.

## Recipes

A recipe stores:

- the exact model pin (id, quantization, revision, upstream SHA),
- bin assignments and per-neuron overrides,
- base bin multipliers and the global influence value,
- MALICE and FROLIC filings,
- optional name and description.

The internal neuron address is `layer * 2560 + index`. Recipes are autosaved
locally and can be named into the archive. Share codes are compressed,
checksummed binaries with the `NR2.` prefix and schema `v2`. `.nrf` files and
`#nr=` URL fragments are also supported. Import is blocked if the recipe's model
pin does not match the mounted model.

Short designations such as `R-1CGS-1GPT` are display labels only; they are not
share codes. No recipe ever contains weights, activations, or conversation data.

## Keyboard

| Context | Key | Action |
| --- | --- | --- |
| Global | `1` / `2` / `3` | Refine / Chat / Benchmark |
| Global | `Esc` | Close overlay or clear selection |
| Field | Drag diagonally | Mark a rectangular block |
| Field | `Shift` + drag/click | Extend the rectangle |
| Field | `Ctrl` / `Cmd` + click | Toggle one neuron |
| Field | Arrow keys | Move focus; `Shift` extends |
| Field | `Space` | Toggle focused neuron |
| Field | `Ctrl` / `Cmd` + `A` | Select the focused/visible layer |
| Field | `M` / `D` / `W` / `F` (TR: `K` / `D` / `E` / `Ş`) | File marked block into Malice / Dread / Woe / Frolic |
| Chat | `Enter` / `Shift+Enter` | Send / newline |

## Project map

```text
src/lib/core/         constants, addresses, designations
src/lib/i18n/         EN/TR strings, browser language detection, persistence
src/lib/inference/    GGUF reader/repacker, tokenizer, cache, WebGPU engine, WGSL
src/lib/vibes/        fixed probes, model-version profile cache, visual metrics
src/lib/recipes/      recipe schema, share codec, IndexedDB storage
src/lib/state/        app, model, field readings, chat, benchmark, recipes
src/lib/screens/      Refine, Chat, Benchmark
src/lib/overlays/     boot, system/model, recipe archive
src/lib/components/   terminal chrome, bins, diff rendering
static/fonts/         bundled IBM Plex Mono + Martian Mono (OFL)
.github/workflows/    GitHub Pages deployment
```

## Honest limitations

- The 360M model is small and can become incoherent under aggressive recipes.
  That is a real experimental outcome, not a hidden trick.
- Working context is capped at **2,048 tokens** for memory safety. The trained
  context is 8,192 and is shown separately.
- Field readings are normalized activation percentiles, not raw floating-point
  activations. Fallback values are used when the model is absent.
- The model SHA shown is the upstream LFS hash. The downloader verifies the
  pinned URL and byte size; it does not recompute the SHA over the full file.
- WebGPU support is required for inference. The registry-only mode is clearly
  labelled and never fakes a model response.

## Disclaimer

This is an unofficial, fan-made, non-commercial experiment. It is not affiliated
with, endorsed by, or connected to *Severance*, its creators, Apple, or any
related rights holder. The fictional company “Lemon” and the terminal design are
original to this project. Fonts are bundled under the SIL Open Font License; see
`static/fonts/`. Model weights remain subject to the upstream model license
(Apache-2.0 for the pinned SmolLM2 artifact).
