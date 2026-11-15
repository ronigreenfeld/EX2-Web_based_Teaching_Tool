/**
 * RollingBufferManager
 * In-memory circular buffer preserving lecturer host 1-second FFT slices and
 * continuous 50ms speech energy envelope frames over a 25s TTL window.
 */

class RollingBufferManager {
  constructor(windowDurationSeconds = 25) {
    this.windowSeconds = windowDurationSeconds;
    this.slices = []; // Array of { timestamp: number, spectrum: number[], peaks: number[] }
    this.speechFrames = []; // Array of { timestamp: number, energy: number }
    this.isActive = false;
  }

  /**
   * Arm the buffer for an active checkpoint window.
   */
  start() {
    this.slices = [];
    this.speechFrames = [];
    this.isActive = true;
  }

  stop() {
    this.isActive = false;
    this.slices = [];
    this.speechFrames = [];
  }

  /**
   * Ingests audio slices and continuous speech frames from the host monitor.
   */
  ingest(slice) {
    if (!this.isActive) return;
    this.slices.push(slice);

    // If slice carries speech energy frames (from 50ms interval)
    if (Array.isArray(slice.speechFrames)) {
      this.speechFrames.push(...slice.speechFrames);
    } else if (typeof slice.energy === 'number') {
      this.speechFrames.push({ timestamp: slice.timestamp || Date.now(), energy: slice.energy });
    } else if (Array.isArray(slice.speechEnvelope)) {
      const frameStep = (slice.durationMs || 3000) / slice.speechEnvelope.length;
      const baseTime = slice.timestamp || Date.now();
      slice.speechEnvelope.forEach((energy, idx) => {
        this.speechFrames.push({ timestamp: baseTime + (idx * frameStep), energy });
      });
    }

    // Keep only the most recent N seconds
    const now = slice.timestamp || Date.now();
    const cutoff = now - (this.windowSeconds * 1000);
    this.slices = this.slices.filter(s => s.timestamp >= cutoff);
    this.speechFrames = this.speechFrames.filter(f => f.timestamp >= cutoff);
  }

  /**
   * Extracts a composite baseline slice matching a student's exact sampling window.
   * @param {number} startMs - UTC start time in ms
   * @param {number} stopMs - UTC stop time in ms
   * @returns {Object} Composite slice including speechEnvelope and spectrum
   */
  extractMatchingSlice(startMs, stopMs) {
    // If we have speechFrames, construct a 60-point speech envelope matching [startMs, stopMs]
    let matchingSpeechEnvelope = null;
    if (this.speechFrames.length > 0) {
      const windowFrames = this.speechFrames.filter(f => f.timestamp >= startMs && f.timestamp <= stopMs);
      if (windowFrames.length >= 8) {
        // Resample/interpolate to exactly 60 points (50ms interval across 3000ms)
        const targetCount = 60;
        matchingSpeechEnvelope = [];
        const step = (stopMs - startMs) / targetCount;
        for (let i = 0; i < targetCount; i++) {
          const t = startMs + (i * step);
          let nearest = windowFrames[0];
          let minDiff = Math.abs(nearest.timestamp - t);
          for (const f of windowFrames) {
            const diff = Math.abs(f.timestamp - t);
            if (diff < minDiff) {
              minDiff = diff;
              nearest = f;
            }
          }
          matchingSpeechEnvelope.push(nearest ? nearest.energy : 0);
        }
      }
    }

    if (this.slices.length === 0 && (!matchingSpeechEnvelope || matchingSpeechEnvelope.length === 0)) {
      return null;
    }

    // Find all host slices overlapping [startMs, stopMs]
    const matching = this.slices.filter(s => {
      const sStart = s.timestamp;
      const sStop = s.timestamp + (s.durationMs || 500);
      return (sStart <= stopMs && sStop >= startMs);
    });

    let averagedSpectrum = [];
    let dominantPeaks = [];
    let sampleRate = 48000;

    if (matching.length > 0) {
      const binCount = matching[0].spectrum ? matching[0].spectrum.length : 0;
      if (binCount > 0) {
        averagedSpectrum = new Array(binCount).fill(0);
        const allPeaks = [];
        for (const slice of matching) {
          if (slice.spectrum) {
            for (let i = 0; i < binCount; i++) {
              averagedSpectrum[i] += slice.spectrum[i] || 0;
            }
          }
          if (slice.peaks) allPeaks.push(...slice.peaks);
        }
        for (let i = 0; i < binCount; i++) averagedSpectrum[i] /= matching.length;
        dominantPeaks = [...new Set(allPeaks)].slice(0, 5);
      }
      sampleRate = matching[0].sampleRate || 48000;
    } else if (this.slices.length > 0) {
      const fallback = this.slices[this.slices.length - 1];
      averagedSpectrum = fallback.spectrum || [];
      dominantPeaks = fallback.peaks || [];
      sampleRate = fallback.sampleRate || 48000;
    }

    return {
      timestampStart: startMs,
      timestampStop: stopMs,
      normalizedSpectrum: averagedSpectrum,
      dominantPeaks: dominantPeaks.length > 0 ? dominantPeaks : (matching[0] ? matching[0].peaks : [240, 500, 1200]),
      sampleRate,
      speechEnvelope: matchingSpeechEnvelope
    };
  }
}

module.exports = RollingBufferManager;
