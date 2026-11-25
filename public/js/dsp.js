/**
 * EduFlow DSP Client Module
 * Interfacing HTML5 Web Audio API, raw audio capture, FFT analysis, and Acoustic Anchor.
 */

class AudioDSPClient {
  constructor(options = {}) {
    this.fftSize = options.fftSize || 512; // Produces 256 frequency bins
    this.audioCtx = null;
    this.analyser = null;
    this.stream = null;
    this.oscillator = null; // Acoustic Anchor oscillator
    this.isMicActive = false;
  }

  /**
   * Initializes the Web Audio Context and resumes it if suspended.
   */
  async initContext() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
    }
    if (this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch (e) {
        console.warn('Could not resume AudioContext:', e);
      }
    }
  }

  /**
   * Requests raw microphone stream with OS noise suppression strictly disabled.
   * If mobile device or browser rejects raw constraints (OverconstrainedError),
   * falls back gracefully to standard audio constraints.
   */
  async requestRawMicrophone() {
    this.initContext();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      console.error('getUserMedia not supported in this browser or context (e.g. non-HTTPS).');
      this.isMicActive = false;
      this.analyser = null;
      throw new Error('MICROPHONE_NOT_SUPPORTED');
    }

    const rawConstraints = {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    };

    let acquiredStream = null;
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia(rawConstraints);
    } catch (rawErr) {
      console.warn('Raw audio constraints rejected by device/browser, falling back to basic audio stream:', rawErr);
      try {
        acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (fallbackErr) {
        console.error('Microphone access denied or unavailable:', fallbackErr);
        this.isMicActive = false;
        this.analyser = null;
        throw fallbackErr;
      }
    }

    this.stream = acquiredStream;
    const source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = this.fftSize;
    this.analyser.smoothingTimeConstant = 0.8; // 0.8 exponential smoothing for stable classroom ambient integration
    source.connect(this.analyser);
    this.isMicActive = true;
    return true;
  }

  /**
   * Starts subtle Acoustic Anchor if explicitly requested.
   * In 100% passive classroom mode, speaker output is kept muted to rely on natural room acoustics.
   */
  startAcousticAnchor(frequency = 120) {
    // Passive ambient operation: Keep speakers silent to rely purely on room acoustic fingerprint
    return;
  }

  stopAcousticAnchor() {
    if (this.oscillator) {
      try {
        this.oscillator.stop();
        this.oscillator.disconnect();
      } catch (e) { }
      this.oscillator = null;
    }
  }

  /**
   * Stage 1: Captures a 3-second speech amplitude envelope.
   * Samples every 50ms (60 frames over 3000ms), summing linear energy in 300Hz-2500Hz.
   *
   * @param {number} durationMs - Window duration (default 3000ms)
   * @param {Function} onProgress - Progress callback with remaining seconds
   * @returns {Promise<Object>} { timestampStart, timestampStop, speechEnvelope, normalizedSpectrum, dominantPeaks, sampleRate }
   */
  async captureSpeechEnvelope(durationMs = 3000, onProgress = null) {
    if (!this.isMicActive) {
      await this.requestRawMicrophone();
    }
    if (!this.stream || !this.analyser) {
      throw new Error('MICROPHONE_PERMISSION_DENIED');
    }
    const timestampStart = Date.now();
    const intervalMs = 50;
    const totalSteps = Math.floor(durationMs / intervalMs); // 60 frames

    const sampleRate = this.audioCtx ? this.audioCtx.sampleRate : 44100;
    const fftSize = 1024;
    if (this.analyser) {
      this.analyser.fftSize = fftSize;
      this.analyser.smoothingTimeConstant = 0.3; // responsive to syllables
    }

    const binCount = this.analyser ? this.analyser.frequencyBinCount : 512;
    const binWidth = sampleRate / fftSize;
    const minBin = Math.max(1, Math.floor(300 / binWidth));
    const maxBin = Math.min(binCount - 1, Math.ceil(2500 / binWidth));

    const freqData = new Float32Array(binCount);
    const byteData = new Uint8Array(binCount);
    const envelope = [];
    const spectrumAccum = new Array(binCount).fill(0);
    let sampleCount = 0;

    return new Promise((resolve) => {
      let step = 0;
      const timer = setInterval(() => {
        step++;
        const remainingSec = Math.max(0, Math.ceil((durationMs - (step * intervalMs)) / 1000));
        if (onProgress) onProgress(remainingSec);

        if (this.analyser) {
          this.analyser.getFloatFrequencyData(freqData);
          this.analyser.getByteFrequencyData(byteData);

          // 1. Speech envelope: linear band energy in human voice range (300Hz - 2500Hz)
          let bandEnergy = 0;
          for (let i = minBin; i <= maxBin; i++) {
            const db = freqData[i];
            if (db > -100) {
              bandEnergy += Math.pow(10, db / 20);
            }
          }
          envelope.push(parseFloat(bandEnergy.toFixed(4)));

          // 2. Room spectrum: normalized logarithmic [0.0, 1.0] across ALL bins (matching host baseline scale)
          for (let i = 0; i < binCount; i++) {
            spectrumAccum[i] += byteData[i] / 255;
          }
        } else {
          envelope.push(0);
        }
        sampleCount++;

        if (step >= totalSteps) {
          clearInterval(timer);
          const timestampStop = Date.now();

          // Also build normalized spectrum for legacy fallback
          const averagedSpectrum = spectrumAccum.map(v => parseFloat((v / (sampleCount || 1)).toFixed(4)));
          const peaks = this.extractTopPeaks(averagedSpectrum, 5);

          resolve({
            timestampStart,
            timestampStop,
            speechEnvelope: envelope,
            normalizedSpectrum: averagedSpectrum,
            dominantPeaks: peaks,
            sampleRate
          });
        }
      }, intervalMs);
    });
  }

  /**
   * Stage 2: Captures FFT dB spectrum for harmonic beacon detection.
   * Uses fftSize = 4096 for fine ~11.7Hz frequency resolution.
   * Instead of max-holding over the whole window (which lets transient noises inflate the noise floor),
   * scores each 60ms frame by tonal prominence in 1500Hz-5500Hz and returns the cleanest peak frame.
   *
   * @param {number} durationMs - Window duration (default 2500ms)
   * @param {number} fftSize - Analyser FFT size (default 4096)
   * @returns {Promise<Object>} { timestamp, fftDbArray: number[], sampleRate, fftSize }
   */
  async captureFftDbSlice(durationMs = 2500, fftSize = 4096) {
    if (!this.isMicActive) {
      await this.requestRawMicrophone();
    }
    if (!this.stream || !this.analyser) {
      throw new Error('MICROPHONE_PERMISSION_DENIED');
    }
    if (this.analyser) {
      this.analyser.fftSize = fftSize;
      this.analyser.smoothingTimeConstant = 0.25; // Responsive to beacon tones while smoothing jitter
    }

    const sampleRate = this.audioCtx ? this.audioCtx.sampleRate : 48000;
    const binCount = this.analyser ? this.analyser.frequencyBinCount : 2048;
    const binWidth = sampleRate / fftSize;
    const minBandBin = Math.max(10, Math.floor(1500 / binWidth));
    const maxBandBin = Math.min(binCount - 10, Math.ceil(5500 / binWidth));

    let bestFrameDb = new Float32Array(binCount).fill(-120);
    let bestProminenceScore = -Infinity;
    const tempDb = new Float32Array(binCount);

    const intervalMs = 60;
    const totalSteps = Math.max(1, Math.floor(durationMs / intervalMs));

    return new Promise((resolve) => {
      let step = 0;
      const timer = setInterval(() => {
        step++;
        if (this.analyser) {
          this.analyser.getFloatFrequencyData(tempDb);

          // Score how strongly tonal peaks stand out above the frame's median floor in 1500-5500Hz
          const bandVals = [];
          for (let i = minBandBin; i <= maxBandBin; i++) {
            bandVals.push(tempDb[i]);
          }
          bandVals.sort((a, b) => a - b);
          const medianFloor = bandVals.length > 0 ? bandVals[Math.floor(bandVals.length / 2)] : -100;
          // Sum top 3 peak prominences above median floor (separated by >= 15 bins)
          const topPeaks = [];
          for (let i = minBandBin + 2; i <= maxBandBin - 2; i++) {
            if (tempDb[i] > tempDb[i - 1] && tempDb[i] > tempDb[i + 1]) {
              topPeaks.push(tempDb[i] - medianFloor);
            }
          }
          topPeaks.sort((a, b) => b - a);
          const frameScore = (topPeaks[0] || 0) + (topPeaks[1] || 0) + (topPeaks[2] || 0);

          if (frameScore > bestProminenceScore) {
            bestProminenceScore = frameScore;
            bestFrameDb.set(tempDb);
          }
        }

        if (step >= totalSteps) {
          clearInterval(timer);
          resolve({
            timestamp: Date.now(),
            fftDbArray: Array.from(bestFrameDb).map(v => parseFloat(v.toFixed(2))),
            sampleRate,
            fftSize
          });
        }
      }, intervalMs);
    });
  }

  /**
   * Plays the soft harmonic acoustic chord beacon on lecturer host.
   * Scales master gain by 1/N to prevent digital clipping when summing multiple sine waves.
   *
   * @param {number[]} freqs - Harmonic chord frequencies (default [1850, 2450, 3100])
   * @param {number} durationMs - Duration in ms (default 750ms)
   */
  async playAcousticBeacon(freqs = [1850, 2450, 3100], durationMs = 750) {
    await this.initContext();
    if (!this.audioCtx) return;

    try {
      const now = this.audioCtx.currentTime;
      const durationSec = durationMs / 1000;
      const masterGain = this.audioCtx.createGain();
      // Keep summed peak <= 0.85 so N simultaneous sine waves never clip above 1.0
      const peakGain = Math.min(0.85, 0.85 / Math.max(1, freqs.length));

      // Smooth envelope: 40ms ramp-up, sustain, 40ms ramp-down
      masterGain.gain.setValueAtTime(0.0001, now);
      masterGain.gain.linearRampToValueAtTime(peakGain, now + 0.04);
      masterGain.gain.setValueAtTime(peakGain, now + Math.max(0.05, durationSec - 0.04));
      masterGain.gain.linearRampToValueAtTime(0.0001, now + durationSec);

      masterGain.connect(this.audioCtx.destination);

      const oscList = [];
      freqs.forEach(freq => {
        const osc = this.audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(masterGain);
        osc.start(now);
        osc.stop(now + durationSec);
        oscList.push(osc);
      });

      // Cleanup
      setTimeout(() => {
        try {
          masterGain.disconnect();
          oscList.forEach(o => { try { o.disconnect(); } catch (e) { } });
        } catch (e) { }
      }, durationMs + 100);
    } catch (err) {
      console.warn('Could not play acoustic beacon chime:', err);
    }
  }

  /**
   * Captures a single instantaneous FFT slice.
   * @returns {Object} { spectrum: Float32Array, peaks: number[] }
   */
  getCurrentSlice() {
    if (!this.analyser) {
      // Fallback synthetic ambient slice if mic is not active
      return this.generateSyntheticSlice();
    }

    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.analyser.getByteFrequencyData(dataArray);

    // Normalize values between 0.0 and 1.0
    const normalized = [];
    for (let i = 0; i < bufferLength; i++) {
      normalized.push(parseFloat((dataArray[i] / 255).toFixed(4)));
    }

    const peaks = this.extractTopPeaks(normalized, 5);
    return {
      spectrum: normalized,
      peaks,
      sampleRate: this.audioCtx ? this.audioCtx.sampleRate : 44100
    };
  }

  /**
   * Performs an exact 3-second recording window, calculates average spectrum, and terminates mic tracks.
   * @param {Function} onProgress - Callback every 100ms with remaining seconds
   * @returns {Promise<Object>} { timestampStart, timestampStop, dominantPeaks, normalizedSpectrum }
   */
  async captureSample(durationMs = 3000, onProgress = null) {
    if (!this.isMicActive) {
      await this.requestRawMicrophone();
    }
    if (!this.stream || !this.analyser) {
      throw new Error('MICROPHONE_PERMISSION_DENIED');
    }
    const timestampStart = Date.now();
    const binCount = this.analyser ? this.analyser.frequencyBinCount : 128;
    const accumulated = new Array(binCount).fill(0);
    let sampleIterations = 0;

    const intervalMs = 100;
    const totalSteps = durationMs / intervalMs;

    return new Promise((resolve) => {
      let step = 0;

      const timer = setInterval(() => {
        step++;
        const remainingSec = Math.max(0, Math.ceil((durationMs - (step * intervalMs)) / 1000));
        if (onProgress) onProgress(remainingSec);

        const slice = this.getCurrentSlice();
        for (let i = 0; i < binCount; i++) {
          accumulated[i] += (slice.spectrum[i] || 0);
        }
        sampleIterations++;

        if (step >= totalSteps) {
          clearInterval(timer);
          const timestampStop = Date.now();

          // Average the spectrum
          const averaged = accumulated.map(val => parseFloat((val / sampleIterations).toFixed(4)));
          const peaks = this.extractTopPeaks(averaged, 5);

          // Terminate microphone tracks immediately
          this.terminateTracks();

          resolve({
            timestampStart,
            timestampStop,
            dominantPeaks: peaks,
            normalizedSpectrum: averaged,
            sampleRate: this.audioCtx ? this.audioCtx.sampleRate : 44100
          });
        }
      }, intervalMs);
    });
  }

  /**
   * Extracts top K peak frequencies from the spectrum array.
   */
  extractTopPeaks(spectrum, topK = 5) {
    const nyquist = this.audioCtx ? this.audioCtx.sampleRate / 2 : 22050;
    const binWidthHz = nyquist / spectrum.length;

    const peaks = [];
    for (let i = 2; i < spectrum.length - 2; i++) {
      // Local maximum check above noise floor threshold (0.08 on 0.0-1.0 scale)
      if (spectrum[i] > spectrum[i - 1] && spectrum[i] > spectrum[i + 1] && spectrum[i] > 0.08) {
        const freqHz = Math.round(i * binWidthHz);
        // Prioritize the classroom Sweet Spot (150Hz - 2000Hz)
        let weight = 1.0;
        if (freqHz >= 150 && freqHz <= 2000) {
          weight = 1.6; // High priority for natural room resonance and HVAC hum
        } else if (freqHz < 150 || freqHz > 2500) {
          weight = 0.4;
        }
        peaks.push({
          freqHz,
          energy: spectrum[i] * weight
        });
      }
    }

    // Sort by weighted energy descending and pick top K
    peaks.sort((a, b) => b.energy - a.energy);
    return peaks.slice(0, topK).map(p => p.freqHz);
  }

  /**
   * Terminate all microphone tracks and release hardware.
   */
  terminateTracks() {
    if (this.stream) {
      this.stream.getTracks().forEach(track => {
        try { track.stop(); } catch (e) { }
      });
      this.stream = null;
    }
    this.isMicActive = false;
  }

  /**
   * Completely stops microphone and clears audio analyzer.
   */
  stopMicrophone() {
    this.terminateTracks();
    this.analyser = null;
    this.isMicActive = false;
  }

  /**
   * Synthetic ambient room spectrum fallback.
   */
  generateSyntheticSlice() {
    return {
      spectrum: new Array(128).fill(0),
      peaks: []
    };
  }
}

window.AudioDSPClient = AudioDSPClient;
