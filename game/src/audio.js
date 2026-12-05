export function createAudio() {
  let ctx = null;
  let muted = false;
  let master = null;

  function ensure() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.35;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone({ freq = 440, endFreq = freq, dur = 0.15, type = 'sine', vol = 0.2, attack = 0.01, release = 0.08, pan = 0, when = 0 }) {
    const c = ensure();
    if (!c || !master) return;
    const t0 = c.currentTime + when;
    const osc = c.createOscillator();
    const gain = c.createGain();
    const panner = c.createStereoPanner ? c.createStereoPanner() : null;
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freq), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    if (panner) { panner.pan.value = pan; gain.connect(panner); panner.connect(master); }
    else gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise({ dur = 0.2, vol = 0.12, hp = 600, lp = 6000, when = 0 }) {
    const c = ensure();
    if (!c || !master) return;
    const t0 = c.currentTime + when;
    const n = Math.floor(c.sampleRate * dur);
    const buffer = c.createBuffer(1, n, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buffer;
    const gain = c.createGain();
    const hpf = c.createBiquadFilter();
    hpf.type = 'highpass'; hpf.frequency.value = hp;
    const lpf = c.createBiquadFilter();
    lpf.type = 'lowpass'; lpf.frequency.value = lp;
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(hpf); hpf.connect(lpf); lpf.connect(gain); gain.connect(master);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  function blip() { tone({ freq: 660, endFreq: 990, dur: 0.09, type: 'triangle', vol: 0.12 }); }
  function scan() {
    tone({ freq: 280, endFreq: 920, dur: 0.35, type: 'sine', vol: 0.08 });
    tone({ freq: 560, endFreq: 1120, dur: 0.25, type: 'triangle', vol: 0.05, when: 0.05 });
  }
  function mine() {
    noise({ dur: 0.12, vol: 0.09, hp: 800, lp: 5000 });
    tone({ freq: 220, endFreq: 160, dur: 0.12, type: 'square', vol: 0.04 });
  }
  function land() {
    tone({ freq: 180, endFreq: 90, dur: 0.25, type: 'sawtooth', vol: 0.06 });
    noise({ dur: 0.18, vol: 0.06, hp: 200, lp: 1800 });
  }
  function launch() {
    noise({ dur: 0.25, vol: 0.09, hp: 300, lp: 3000 });
    tone({ freq: 120, endFreq: 320, dur: 0.28, type: 'triangle', vol: 0.08 });
  }
  function pickup() {
    tone({ freq: 520, endFreq: 1040, dur: 0.12, type: 'sine', vol: 0.1 });
    tone({ freq: 780, endFreq: 1560, dur: 0.12, type: 'sine', vol: 0.06, when: 0.05 });
  }
  function hit() {
    noise({ dur: 0.2, vol: 0.14, hp: 120, lp: 2200 });
    tone({ freq: 120, endFreq: 50, dur: 0.2, type: 'square', vol: 0.06 });
  }
  function beacon() {
    [0,0.12,0.24,0.42].forEach((w,i)=> tone({ freq: 330*(i+1), endFreq: 440*(i+1), dur: 0.5, type:'sine', vol:0.05, when:w }));
    tone({ freq: 220, endFreq: 880, dur: 1.0, type:'triangle', vol:0.04, when:0.1 });
  }
  function warp() {
    noise({ dur: 0.35, vol: 0.07, hp: 900, lp: 7000 });
    tone({ freq: 180, endFreq: 1200, dur: 0.35, type:'sawtooth', vol:0.03 });
  }
  function error() { tone({ freq: 140, endFreq: 90, dur: 0.18, type:'square', vol:0.05 }); }
  function toggleMute() {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 0.35;
    if (!muted) ensure();
    return muted;
  }
  function isMuted() { return muted; }
  function unlock() { ensure(); }

  return { unlock, toggleMute, isMuted, blip, scan, mine, land, launch, pickup, hit, beacon, warp, error };
}
