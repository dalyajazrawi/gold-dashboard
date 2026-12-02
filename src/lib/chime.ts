type AudioCtor = typeof AudioContext;

let context: AudioContext | null = null;

function ctor(): AudioCtor | null {
  if (typeof window === "undefined") return null;
  const webkit = (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  return window.AudioContext ?? webkit ?? null;
}

/** Call from a tap. Safari only lets sound start inside that gesture. */
export function unlockAudio(): Promise<boolean> {
  const Audio = ctor();
  if (!Audio) return Promise.resolve(false);
  try {
    if (!context || context.state === "closed") context = new Audio();
    try {
      const buffer = context.createBuffer(1, 1, 22050);
      const blip = context.createBufferSource();
      blip.buffer = buffer;
      blip.connect(context.destination);
      blip.start();
    } catch {
      // Some browsers reject a buffer until resume() settles. The resume call is the unlock.
    }
    return context.resume().then(() => context?.state === "running").catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

export function audioIsRunning() {
  return context?.state === "running";
}

export function suspendAudio() {
  if (context && context.state === "running") void context.suspend();
}

function voice(freq: number, start: number, duration: number, peak: number, harmonic: boolean) {
  if (!context) return;
  const gain = context.createGain();
  gain.connect(context.destination);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  const osc = context.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, start);
  osc.connect(gain);
  osc.start(start);
  osc.stop(start + duration + 0.03);
  if (!harmonic) return;
  const overtone = context.createOscillator();
  const quiet = context.createGain();
  overtone.type = "sine";
  overtone.frequency.setValueAtTime(freq * 2.01, start);
  quiet.gain.setValueAtTime(0.22, start);
  overtone.connect(quiet);
  quiet.connect(gain);
  overtone.start(start);
  overtone.stop(start + duration + 0.03);
}

/** A short high chime for a target, or a lower two-note tone for a stop. Returns when the next sound can start. */
export function playHit(kind: "target" | "stop", at = context?.currentTime ?? 0) {
  if (!context || context.state !== "running") return at;
  if (kind === "target") {
    voice(784, at, 0.18, 0.07, true);
    voice(1046, at + 0.12, 0.26, 0.05, true);
    return at + 0.42;
  }
  voice(196, at, 0.32, 0.06, false);
  voice(146, at + 0.14, 0.4, 0.045, false);
  return at + 0.58;
}

export function playHits(kinds: Array<"target" | "stop">) {
  if (!context || context.state !== "running") return;
  let at = context.currentTime + 0.02;
  for (const kind of kinds) at = playHit(kind, at);
}
