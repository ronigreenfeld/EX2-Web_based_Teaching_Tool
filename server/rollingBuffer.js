/**
 * RollingBufferManager
 * In-memory circular buffer preserving lecturer host 1-second FFT slices over 45s TTL window.
 */

class RollingBufferManager {
  constructor(windowDurationSeconds = 45) {
    this.windowSeconds = windowDurationSeconds;
    this.slices = []; // Array of { timestamp: number, spectrum: number[], peaks: number[] }
    this.isActive = false;
  }

  /**
   * Arm the buffer for an active checkpoint window.
   */
  start() {
    this.slices = [];
    this.isActive = true;
  }

  stop() {
    this.isActive = false;
    this.slices = [];
  }

  /**
   * Ingests a 1-second slice from the host monitor.
   */
  ingest(slice) {
    if (!this.isActive) return;
    this.slices.push(slice);

    // Keep only the most recent N seconds
    const now = slice.timestamp || Date.now();
    const cutoff = now - (this.windowSeconds * 1000);
    this.slices = this.slices.filter(s => s.timestamp >= cutoff);
  }

  /**
   * Extracts a composite baseline slice matching a student's exact sampling window.
   * @param {number} startMs - UTC start time in ms
   * @param {number} stopMs - UTC stop time in ms
   * @returns {Object} Composite slice or most recent available slice
   */
  extractMatchingSlice(startMs, stopMs) {
    if (this.slices.length === 0) {
      return null;
    }

    // Find all host slices overlapping [startMs, stopMs]
    const matching = this.slices.filter(s => {
      const sStart = s.timestamp;
      const sStop = s.timestamp + (s.durationMs || 500);
      return (sStart <= stopMs && sStop >= startMs);
    });

    if (matching.length === 0) {
      // Fallback: only permit fallback if within 5 seconds of the most recent host slice
      const fallback = this.slices[this.slices.length - 1];
      if (!fallback || Math.abs(stopMs - fallback.timestamp) > 5000) {
        return null; // Host is not actively streaming
      }
      return {
        timestampStart: startMs,
        timestampStop: stopMs,
        normalizedSpectrum: fallback.spectrum,
        dominantPeaks: fallback.peaks || [],
        sampleRate: fallback.sampleRate || 48000
      };
    }

    // Average the spectrum of matching slices
    const binCount = matching[0].spectrum.length;
    const averagedSpectrum = new Array(binCount).fill(0);
    const allPeaks = [];

    for (const slice of matching) {
      for (let i = 0; i < binCount; i++) {
        averagedSpectrum[i] += slice.spectrum[i];
      }
      if (slice.peaks) {
        allPeaks.push(...slice.peaks);
      }
    }

    for (let i = 0; i < binCount; i++) {
      averagedSpectrum[i] /= matching.length;
    }

    // Select top unique peaks
    const uniquePeaks = [...new Set(allPeaks)].slice(0, 5);

    return {
      timestampStart: startMs,
      timestampStop: stopMs,
      normalizedSpectrum: averagedSpectrum,
      dominantPeaks: uniquePeaks.length > 0 ? uniquePeaks : (matching[0].peaks || []),
      sampleRate: matching[0].sampleRate || 48000
    };
  }
}

module.exports = RollingBufferManager;
