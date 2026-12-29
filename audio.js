'use strict';

class KonturAudio {
  constructor() {
    this.context = new AudioContext();
    const ctx = this.context;
    this.master = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.12;
    this.master.connect(this.limiter).connect(ctx.destination);

    const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.6), ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
      }
    }
    this.channels = [this.createChannel(impulse), this.createChannel(impulse)];
  }

  createChannel(impulse) {
    const ctx = this.context;
    const input = ctx.createGain();
    const delay = ctx.createDelay(2);
    const feedback = ctx.createGain();
    const echo = ctx.createGain();
    const reverb = ctx.createConvolver();
    const room = ctx.createGain();
    const bus = ctx.createGain();
    const volume = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    feedback.gain.value = 0.33;
    reverb.buffer = impulse;
    input.connect(bus);
    input.connect(delay).connect(feedback).connect(delay);
    delay.connect(echo).connect(bus);
    input.connect(reverb).connect(room).connect(bus);
    bus.connect(volume).connect(pan).connect(analyser).connect(this.master);
    return { input, echo, delay, room, volume, pan, analyser, previousPitch: null };
  }

  setMix(settings, master, bpm) {
    const now = this.context.currentTime;
    const smooth = (param, value) => param.setTargetAtTime(value, now, 0.022);
    const solo = settings.some(channel => channel.solo);
    this.channels.forEach((channel, index) => {
      const controls = settings[index];
      smooth(channel.volume.gain, controls.mute || (solo && !controls.solo) ? 0 : controls.level / 100);
      smooth(channel.pan.pan, controls.pan / 100);
      smooth(channel.echo.gain, controls.delay / 125);
      smooth(channel.room.gain, controls.reverb / 100);
      smooth(channel.delay.delayTime, (60 / bpm) * 0.75);
    });
    smooth(this.master.gain, master.volume / 100);
    smooth(this.limiter.threshold, master.limit);
  }

  note(index, settings, note, time, duration, bpm, timbre = index) {
    const ctx = this.context;
    const channel = this.channels[index];
    const start = Math.max(time, ctx.currentTime);
    const frequency = 440 * 2 ** ((note.pitch - 69) / 12);
    const attack = settings.attack / 1000;
    const decay = settings.decay / 1000;
    const peak = (timbre === 0 ? 0.24 : 0.16) * note.accent / 100;
    const sustain = peak * settings.sustain / 100;
    const envelope = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(14000, settings.cutoff * ((note.cutoff ?? 2600) / 2600));
    filter.Q.value = timbre === 0 ? settings.resonance / 13 : 1.2;
    const carrier = ctx.createOscillator();
    const secondary = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    const secondaryDepth = ctx.createGain();
    const glide = note.glide / 1000;
    const from = glide && note.sequenced ? channel.previousPitch ?? frequency : frequency;
    if (note.sequenced) channel.previousPitch = frequency;
    function pitch(param, ratio) {
      param.setValueAtTime(from * ratio, start);
      if (glide) param.exponentialRampToValueAtTime(frequency * ratio, start + glide);
    }
    pitch(carrier.frequency, 1);
    carrier.type = settings.wave;
    carrier.connect(filter);
    if (timbre === 0) {
      pitch(secondary.frequency, 0.5);
      secondary.type = 'sine';
      secondaryDepth.gain.value = 0.45;
      secondary.connect(secondaryDepth).connect(filter);
      lfoDepth.gain.value = filter.frequency.value * settings.depth / 140;
      lfoDepth.connect(filter.frequency);
      const drive = ctx.createWaveShaper();
      drive.curve = Float32Array.from({ length: 1024 }, (_, i) => {
        const sample = i / 511.5 - 1;
        const amount = 1 + settings.character / 12;
        return Math.tanh(sample * amount) / Math.tanh(amount);
      });
      filter.connect(drive).connect(envelope);
    } else {
      pitch(secondary.frequency, settings.ratio);
      secondaryDepth.gain.value = settings.character * frequency;
      secondary.connect(secondaryDepth).connect(carrier.frequency);
      lfoDepth.gain.value = frequency * settings.depth / 28;
      lfoDepth.connect(secondaryDepth.gain);
      filter.connect(envelope);
    }
    const lfoRate = (bpm / 60) * settings.rate;
    lfo.frequency.value = lfoRate;
    lfo.connect(lfoDepth);
    envelope.connect(channel.input);
    const gain = envelope.gain;
    gain.setValueAtTime(0, start);
    gain.linearRampToValueAtTime(peak, start + attack);
    gain.linearRampToValueAtTime(sustain, start + attack + decay);
    const oscillators = [carrier, secondary, lfo];
    oscillators.forEach(oscillator => oscillator.start(start));
    let end = Infinity;
    function release(when = ctx.currentTime, immediate = false) {
      const at = Math.max(start, when);
      const tail = immediate ? 0.012 : settings.release / 1000;
      if (at + tail >= end) return;
      const elapsed = at - start;
      const level = elapsed < attack ? peak * elapsed / attack
        : elapsed < attack + decay ? peak + (sustain - peak) * (elapsed - attack) / decay : sustain;
      gain.cancelScheduledValues(at);
      if (elapsed < attack + decay && at > start) gain.linearRampToValueAtTime(level, at);
      else gain.setValueAtTime(level, at);
      gain.linearRampToValueAtTime(0, at + tail);
      end = at + tail;
      oscillators.forEach(oscillator => oscillator.stop(end + 0.01));
    }
    carrier.onended = () => {
      oscillators.forEach(oscillator => oscillator.disconnect());
      filter.disconnect();
      envelope.disconnect();
    };
    if (duration !== null) release(start + duration);
    return release;
  }
}
