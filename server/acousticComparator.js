/**
 * AcousticComparator
 * Mathematical DSP comparison engine for EduFlow.
 * Calculates Normalized Cosine Similarity and Peak Overlap Ratio (POR).
 */

class AcousticComparator {
  constructor(options = {}) {
    this.cosineThreshold = options.cosineThreshold || 0.60;
    this.peakOverlapThreshold = options.peakOverlapThreshold || 0.50;
    this.confidenceThreshold = options.confidenceThreshold || 65;
    this.freqToleranceHz = options.freqToleranceHz || 25; // Hz tolerance for bin resolution
  }

  /**
   * Compares a student's acoustic slice against the lecturer's baseline slice.
   * @param {Object} studentSlice - { dominantPeaks: number[], normalizedSpectrum: number[] }
   * @param {Object} hostSlice - { dominantPeaks: number[], normalizedSpectrum: number[] }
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

    const cosineSim = this.calculateCosineSimilarity(
      studentSlice.normalizedSpectrum || [],
      hostSlice.normalizedSpectrum || []
    );

    const peakOverlap = this.calculatePeakOverlap(
      studentSlice.dominantPeaks || [],
      hostSlice.dominantPeaks || []
    );

    const confidenceScore = Math.round(((cosineSim * 0.7) + (peakOverlap * 0.3)) * 100);

    // Verified if confidence score meets threshold (>= 65%) OR both individual metrics meet baseline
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
        `Acoustic match (${confidenceScore}%) below classroom threshold (${this.confidenceThreshold}%)`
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
