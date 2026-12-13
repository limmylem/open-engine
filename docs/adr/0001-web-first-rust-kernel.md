# ADR 0001: Web-first app with a Rust kernel in WebAssembly

- **Status:** Accepted (Sprint 1)
- **Date:** 2026-12-13

## Context

The roadmap (section 5) asks for the most realistic physics we can build, plus an editor that runs everywhere. Game-engine physics (PhysX, Chaos, Jolt) trades accuracy for stability. It is not energy-accurate and handles stiff, fast, closed-loop mechanisms such as crank trains poorly.

## Decision

- The simulation kernel is our own, written in Rust with 64-bit floats. It is compiled to `wasm32-unknown-unknown` for the browser and runs natively for validation.
- The app is TypeScript: React for the UI, Zustand for editor state, Three.js for rendering.
- The kernel runs in a dedicated Web Worker. The page sends commands with `postMessage`. The worker answers with a snapshot of every body (16 doubles each) in a transferable `ArrayBuffer`, and the page recycles the buffer.
- The kernel exposes a plain C ABI (`extern "C"` functions over numbers and a pointer to the snapshot). We do not use wasm-bindgen yet. The module has no imports, weighs about 280 KB, and is embedded in the bundle as base64.
- Collision detection uses `parry3d-f64`. Dynamics is our own code.

## Why not the roadmap's first plan in Sprint 1

- **No SharedArrayBuffer yet.** It needs cross-origin isolation headers (COOP and COEP). Many hosts cannot set them, including the claude.ai artifact the game is published to. Transferable buffers cost one copy per frame, about 10 KB for 80 bodies. That is negligible now. We will revisit this when gas dynamics needs threads.
- **No wasm-bindgen yet.** The interface is about 15 functions over numbers. A plain ABI keeps the module import-free and the build to one `cargo build`. We will add bindings when the kernel starts taking structured design documents (Phase 3).

## Consequences

- The same kernel code runs headless in CI (`fo-validate`), so every physics claim has a test against an analytic answer.
- The renderer only reads poses. It can be replaced, for example by WebGPU, without touching physics.
- If WebGL is unavailable, the page says so plainly and still shows that the kernel started.
