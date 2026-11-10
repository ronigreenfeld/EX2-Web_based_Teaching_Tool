const test = require('node:test');
const assert = require('node:assert');
const AcousticComparator = require('../server/acousticComparator');

test('AcousticComparator - Identical In-Room vectors match with high confidence', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.65, peakOverlapThreshold: 0.60 });

  const vectorA = [0.1, 0.8, 0.5, 0.12, 0.05, 0.9, 0.4];
  const peaksA = [120, 240, 360, 500, 1200];

  const studentSlice = {
    normalizedSpectrum: vectorA,
    dominantPeaks: peaksA
  };

  const hostSlice = {
    normalizedSpectrum: vectorA,
    dominantPeaks: peaksA
  };

  const result = comparator.compare(studentSlice, hostSlice);

  assert.strictEqual(result.isVerified, true);
  assert.strictEqual(result.status, 'VERIFIED_IN_ROOM');
  assert.ok(result.cosineSimilarity >= 0.99);
  assert.ok(result.confidenceScore >= 90);
});

test('AcousticComparator - Hallway/Bedroom noise fails with ACOUSTIC_MISMATCH', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.65, peakOverlapThreshold: 0.60 });

  // Classroom vector with distinct HVAC peaks
  const hostSlice = {
    normalizedSpectrum: [0.05, 0.9, 0.6, 0.1, 0.8, 0.05],
    dominantPeaks: [120, 240, 360, 500, 1200]
  };

  // Quiet bedroom vector with flat floor noise and unrelated peaks
  const studentSlice = {
    normalizedSpectrum: [0.8, 0.05, 0.02, 0.9, 0.01, 0.7],
    dominantPeaks: [60, 180, 800, 2200, 4500]
  };

  const result = comparator.compare(studentSlice, hostSlice);

  assert.strictEqual(result.isVerified, false);
  assert.strictEqual(result.status, 'ACOUSTIC_MISMATCH');
  assert.ok(result.cosineSimilarity < 0.65);
});

test('AcousticComparator - Hardware variance within frequency tolerance passes', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.65, peakOverlapThreshold: 0.60, freqToleranceHz: 25 });

  // Host peaks
  const hostSlice = {
    normalizedSpectrum: [0.1, 0.7, 0.4, 0.1, 0.8],
    dominantPeaks: [120, 240, 360, 500, 1200]
  };

  // Student mic with slight hardware shift (+5Hz to +10Hz)
  const studentSlice = {
    normalizedSpectrum: [0.12, 0.68, 0.42, 0.11, 0.79],
    dominantPeaks: [125, 238, 365, 505, 1210]
  };

  const result = comparator.compare(studentSlice, hostSlice);

  assert.strictEqual(result.isVerified, true);
  assert.strictEqual(result.peakOverlapRatio, 1.0); // All 5 match within 25Hz tolerance
});
