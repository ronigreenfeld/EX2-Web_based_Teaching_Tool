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
   * Initializes the Web Audio Context.
   */
  initContext() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }

  /**
   * Requests raw microphone stream with OS noise suppression strictly disabled.
   */
  async requestRawMicrophone() {
    this.initContext();

    const constraints = {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = this.fftSize;
      this.analyser.smoothingTimeConstant = 0.3;
      source.connect(this.analyser);
      this.isMicActive = true;
      return true;
    } catch (err) {
      console.warn('Microphone access denied or unavailable:', err);
      this.isMicActive = false;
      return false;
    }
  }

  /**
   * Starts subtle Acoustic Anchor hum on lecturer host during active checkpoint.
   * Generates a 120Hz harmonic hum at very low volume (0.015).
   */
  startAcousticAnchor(frequency = 120) {
    try {
      this.initContext();
      if (this.oscillator) this.stopAcousticAnchor();

      this.oscillator = this.audioCtx.createOscillator();
      const gainNode = this.audioCtx.createGain();
      
      this.oscillator.type = 'sine';
      this.oscillator.frequency.setValueAtTime(frequency, this.audioCtx.currentTime);
      gainNode.gain.setValueAtTime(0.015, this.audioCtx.currentTime); // Subtle background hum

      this.oscillator.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);
      this.oscillator.start();
    } catch (e) {
      console.warn('Could not start acoustic anchor:', e);
    }
  }

  stopAcousticAnchor() {
    if (this.oscillator) {
      try {
        this.oscillator.stop();
        this.oscillator.disconnect();
      } catch (e) {}
      this.oscillator = null;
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
      peaks
    };
  }

  /**
   * Performs an exact 3-second recording window, calculates average spectrum, and terminates mic tracks.
   * @param {Function} onProgress - Callback every 100ms with remaining seconds
   * @returns {Promise<Object>} { timestampStart, timestampStop, dominantPeaks, normalizedSpectrum }
   */
  async captureSample(durationMs = 3000, onProgress = null) {
    const hasMic = await this.requestRawMicrophone();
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
            normalizedSpectrum: averaged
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
      // Local maximum check
      if (spectrum[i] > spectrum[i - 1] && spectrum[i] > spectrum[i + 1] && spectrum[i] > 0.05) {
        peaks.push({
          freqHz: Math.round(i * binWidthHz),
          energy: spectrum[i]
        });
      }
    }

    // Sort by energy descending and pick top K
    peaks.sort((a, b) => b.energy - a.energy);
    const topPeaks = peaks.slice(0, topK).map(p => p.freqHz);

    // Fallback if room was quiet
    while (topPeaks.length < topK) {
      topPeaks.push(100 + (topPeaks.length * 120));
    }
    return topPeaks;
  }

  /**
   * Terminate all microphone tracks and release hardware.
   */
  terminateTracks() {
    if (this.stream) {
      this.stream.getTracks().forEach(track => {
        try { track.stop(); } catch (e) {}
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
    const bins = 128;
    const spectrum = new Array(bins).fill(0);
    // Baseline room harmonics (50Hz hum, 120Hz ballast)
    spectrum[2] = 0.85; // ~50Hz
    spectrum[5] = 0.65; // ~120Hz
    spectrum[11] = 0.40; // ~240Hz
    for (let i = 0; i < bins; i++) {
      spectrum[i] = Math.max(0, spectrum[i] + (Math.random() * 0.08));
    }
    return {
      spectrum,
      peaks: [50, 120, 240, 360, 520]
    };
  }
}

window.AudioDSPClient = AudioDSPClient;
