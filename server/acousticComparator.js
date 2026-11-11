/**
 * AcousticComparator
 * Mathematical DSP comparison engine for EduFlow.
 * Calculates Normalized Cosine Similarity and Peak Overlap Ratio (POR).
 * Integrates Low-Mid Spectral Weighting (150Hz - 2000Hz) and Sample Rate Alignment.
 */

class AcousticComparator {
  constructor(options = {}) {
    this.cosineThreshold = options.cosineThreshold || 0.60;
    this.peakOverlapThreshold = options.peakOverlapThreshold || 0.40;
    this.confidenceThreshold = options.confidenceThreshold || 60;
    this.freqToleranceHz = options.freqToleranceHz || 120; // 120 Hz tolerance for classroom reverb & bin resolution
  }

  /**
   * Resamples and weights a spectrum into standard physical frequency bands (100Hz - 3000Hz),
   * with strong emphasis on the Low-Mid band (150Hz - 2000Hz Classroom Sweet Spot).
   * Ensures identical physical frequencies are compared even if devices run at 44.1kHz vs 48kHz.
   *
   * @param {number[]} rawSpectrum - Raw FFT bins
   * @param {number} sampleRate - Hardware sample rate of recording device (e.g. 44100 or 48000)
   * @returns {number[]} Standardized and weighted frequency vector
   */
  alignAndWeightSpectrum(rawSpectrum, sampleRate = 44100) {
    if (!rawSpectrum || rawSpectrum.length < 32) {
      // Mock / short test vectors pass through directly for backward compatibility
      return rawSpectrum || [];
    }

    const nyquist = sampleRate / 2;
    const rawBinCount = rawSpectrum.length;
    const rawBinWidth = nyquist / rawBinCount;

    // Standardized bins: 100Hz to 3000Hz in 50Hz increments (59 bins)
    const startFreq = 100;
    const endFreq = 3000;
    const stepFreq = 50;
    const aligned = [];

    for (let f = startFreq; f <= endFreq; f += stepFreq) {
      const rawIdx = f / rawBinWidth;
      const lower = Math.floor(rawIdx);
      const upper = Math.min(rawBinCount - 1, Math.ceil(rawIdx));
      const frac = rawIdx - lower;

      let energy = 0;
      if (lower < rawBinCount) {
        energy = (1 - frac) * (rawSpectrum[lower] || 0) + frac * (rawSpectrum[upper] || 0);
      }

      // Low-Mid Weighting curve (Classroom Sweet Spot: 150Hz - 2000Hz):
      // - < 150Hz: 0.35 (suppress sub-bass, prevents hallway leakage through doors & handling noise)
      // - 150Hz - 2000Hz: 1.0 (Sweet Spot: room HVAC airflow, classroom natural resonance, speech body)
      // - 2000Hz - 2500Hz: roll-off from 1.0 to 0.4
      // - > 2500Hz: 0.15 (de-emphasize high frequencies prone to air absorption and phone mic differences)
      let weight = 1.0;
      if (f < 150) {
        weight = 0.35;
      } else if (f <= 2000) {
        weight = 1.0;
      } else if (f <= 2500) {
        weight = 1.0 - ((f - 2000) / 500) * 0.6;
      } else {
        weight = 0.15;
      }

      aligned.push(energy * weight);
    }

    return aligned;
  }

  /**
   * Compares a student's acoustic slice against the lecturer's baseline slice.
   * @param {Object} studentSlice - { dominantPeaks: number[], normalizedSpectrum: number[], sampleRate?: number }
   * @param {Object} hostSlice - { dominantPeaks: number[], normalizedSpectrum: number[], sampleRate?: number }
   * @returns {Object} VerificationResult
   */
  compare(studentSlice, hostSlice) {
    if (!studentSlice || !hostSlice) {
      return {
        isVerified: false,
        cosineSimilarity: 0.0,
        peakOverlapRatio: 0.0,
        confidenceScore: 0,
        status: 'ACOUSTIC_MISMATCH',
        reason: 'Missing reference slice'
      };
    }

    const studentSR = studentSlice.sampleRate || 44100;
    const hostSR = hostSlice.sampleRate || 48000;

    const alignedStudent = this.alignAndWeightSpectrum(studentSlice.normalizedSpectrum || [], studentSR);
    const alignedHost = this.alignAndWeightSpectrum(hostSlice.normalizedSpectrum || [], hostSR);

    const cosineSim = this.calculateCosineSimilarity(alignedStudent, alignedHost);

    const peakOverlap = this.calculatePeakOverlap(
      studentSlice.dominantPeaks || [],
      hostSlice.dominantPeaks || []
    );

    const confidenceScore = Math.round(((cosineSim * 0.7) + (peakOverlap * 0.3)) * 100);

    // Verified if confidence score meets threshold (>= 60%) OR both individual metrics meet baseline
    const isVerified = confidenceScore >= this.confidenceThreshold || 
      (cosineSim >= this.cosineThreshold && peakOverlap >= this.peakOverlapThreshold);

    return {
      isVerified,
      cosineSimilarity: parseFloat(cosineSim.toFixed(4)),
      peakOverlapRatio: parseFloat(peakOverlap.toFixed(4)),
      confidenceScore: Math.min(100, Math.max(0, confidenceScore)),
      status: isVerified ? 'VERIFIED_IN_ROOM' : 'ACOUSTIC_MISMATCH',
      reason: isVerified ? 
        'Acoustic signature match confirmed' : 
        `Acoustic match (${confidenceScore}%) below classroom threshold (${this.confidenceThreshold}%)`,
      studentSampleRate: studentSR,
      hostSampleRate: hostSR
    };
  }

  /**
   * Cosine Similarity: (A . B) / (||A|| * ||B||)
   */
  calculateCosineSimilarity(vecA, vecB) {
    if (!vecA.length || !vecB.length) return 0;
    const len = Math.min(vecA.length, vecB.length);
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < len; i++) {
      const a = vecA[i];
      const b = vecB[i];
      dotProduct += a * b;
      normA += a * a;
      normB += b * b;
    }

    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dotProduct / denom : 0;
  }

  /**
   * Calculates what percentage of student peaks match host peaks within tolerance.
   */
  calculatePeakOverlap(peaksA, peaksB) {
    if (!peaksA.length || !peaksB.length) return 0;
    let matches = 0;

    for (const pA of peaksA) {
      const hasMatch = peaksB.some(pB => Math.abs(pA - pB) <= this.freqToleranceHz);
      if (hasMatch) matches++;
    }

    return matches / Math.max(peaksA.length, 1);
  }
}

module.exports = AcousticComparator;
