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

test('AcousticComparator - Cross-device Sample Rate alignment (48kHz Host vs 44.1kHz Mobile)', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.60, confidenceThreshold: 60, freqToleranceHz: 120 });

  // Generate 256-bin spectrum for Host (48kHz, bin = 93.75 Hz)
  const hostBins = 256;
  const hostSpectrum = new Array(hostBins).fill(0.02);
  // Shared room peak at ~500Hz (Host bin index ~5: 5 * 93.75 = 468.75 Hz)
  hostSpectrum[5] = 0.85;
  // Shared room peak at ~1000Hz (Host bin index ~11: 11 * 93.75 = 1031.25 Hz)
  hostSpectrum[11] = 0.75;
  // Shared room peak at ~1500Hz (Host bin index ~16: 16 * 93.75 = 1500 Hz)
  hostSpectrum[16] = 0.65;

  // Generate 256-bin spectrum for Student (44.1kHz, bin = 86.13 Hz)
  const studentBins = 256;
  const studentSpectrum = new Array(studentBins).fill(0.02);
  // Shared room peak at ~500Hz (Student bin index ~6: 6 * 86.13 = 516.8 Hz)
  studentSpectrum[6] = 0.82;
  // Shared room peak at ~1000Hz (Student bin index ~12: 12 * 86.13 = 1033.6 Hz)
  studentSpectrum[12] = 0.72;
  // Shared room peak at ~1500Hz (Student bin index ~17: 17 * 86.13 = 1464.2 Hz)
  studentSpectrum[17] = 0.62;

  const hostSlice = {
    normalizedSpectrum: hostSpectrum,
    dominantPeaks: [469, 1031, 1500],
    sampleRate: 48000
  };

  const studentSlice = {
    normalizedSpectrum: studentSpectrum,
    dominantPeaks: [517, 1034, 1464],
    sampleRate: 44100
  };

  const result = comparator.compare(studentSlice, hostSlice);

  assert.strictEqual(result.isVerified, true, 'Should verify despite different hardware sample rates');
  assert.ok(result.cosineSimilarity >= 0.75, `Cosine similarity was ${result.cosineSimilarity}, expected >= 0.75`);
  assert.ok(result.peakOverlapRatio >= 0.99, 'Peaks within 120Hz tolerance should match 100%');
  assert.ok(result.confidenceScore >= 75, `Confidence was ${result.confidenceScore}, expected >= 75`);
});

test('AcousticComparator - Closed door hallway / quiet noise fails verification (< 30% confidence)', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.60, confidenceThreshold: 60, freqToleranceHz: 120 });

  // Host in room playing lecture / TV audio with prominent peaks
  const hostBins = 256;
  const hostSpectrum = new Array(hostBins).fill(0.01);
  hostSpectrum[5] = 0.75;
  hostSpectrum[11] = 0.65;
  hostSpectrum[16] = 0.55;
  const hostSlice = {
    normalizedSpectrum: hostSpectrum,
    dominantPeaks: [469, 1031, 1500],
    sampleRate: 48000
  };

  // Student outside closed door with flat floor noise and 0 or 1 stray peak
  const outsideSpectrum = new Array(hostBins).fill(0.01).map(() => 0.008 + Math.random() * 0.004);
  const outsideSlice = {
    normalizedSpectrum: outsideSpectrum,
    dominantPeaks: [350], // 1 stray low frequency hum
    sampleRate: 44100
  };

  const result = comparator.compare(outsideSlice, hostSlice);

  assert.strictEqual(result.isVerified, false, 'Student outside closed door must fail verification');
  assert.strictEqual(result.status, 'ACOUSTIC_MISMATCH');
  assert.ok(result.confidenceScore < 30, `Confidence was ${result.confidenceScore}%, expected < 30%`);
  assert.ok(result.cosineSimilarity < 0.35, `Spectral correlation was ${result.cosineSimilarity}, expected < 0.35`);
});

test('AcousticComparator - Heavy exterior door muffled bass leakage fails (< 30% confidence)', () => {
  const comparator = new AcousticComparator({ cosineThreshold: 0.60, confidenceThreshold: 60, freqToleranceHz: 120 });

  // Host in room: TV audio with low base AND mid-high formants (375Hz, 937Hz, 1500Hz)
  const hostBins = 256;
  const hostSpectrum = new Array(hostBins).fill(0.01);
  hostSpectrum[2] = 0.85;  // 375Hz (Low)
  hostSpectrum[5] = 0.75;  // 937Hz (Mid)
  hostSpectrum[8] = 0.65;  // 1500Hz (High)
  const hostSlice = {
    normalizedSpectrum: hostSpectrum,
    dominantPeaks: [375, 937, 1500],
    sampleRate: 48000
  };

  // Student outside heavy door: Low bass (344Hz) leaked and amplified by AGC, but 937Hz and 1500Hz blocked!
  const outsideSpectrum = new Array(hostBins).fill(0.005);
  outsideSpectrum[2] = 0.80; // Leaked bass
  const outsideSlice = {
    normalizedSpectrum: outsideSpectrum,
    dominantPeaks: [344], // Only the leaked low bass
    sampleRate: 44100
  };

  const result = comparator.compare(outsideSlice, hostSlice);

  assert.strictEqual(result.isVerified, false, 'Student outside heavy door must fail verification');
  assert.strictEqual(result.status, 'ACOUSTIC_MISMATCH');
  assert.ok(result.confidenceScore <= 28, `Confidence was ${result.confidenceScore}%, expected <= 28%`);
  assert.ok(result.reason.includes('Muffled acoustic profile'), `Reason was: ${result.reason}`);
});



