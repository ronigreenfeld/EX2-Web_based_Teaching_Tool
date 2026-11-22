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
  const outsideSpectrum = new Array(hostBins).fill(0.01);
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

test('AcousticComparator (Waterfall) - Scale Invariance: 10x volume difference yields correlation ~ 1.0', () => {
  const comparator = new AcousticComparator();

  // Synthetic 60-frame speech cadence envelope (syllables and pauses)
  const baseEnvelope = [];
  for (let i = 0; i < 60; i++) {
    const syllable = Math.sin(i * 0.4) > 0 ? (Math.sin(i * 0.4) * 0.8 + 0.2) : 0.05;
    baseEnvelope.push(syllable);
  }

  // Student 15m away: 10x lower amplitude (volume attenuation)
  const studentEnvelope = baseEnvelope.map(v => v * 0.10);

  const r = comparator.correlateSpeechEnvelopes(studentEnvelope, baseEnvelope, 3);
  assert.ok(r >= 0.98, `Correlation was ${r}, expected >= 0.98`);
});

test('AcousticComparator (Waterfall) - Acoustic & Network Lag Tolerance: 2 frames shift (100ms) passes r >= 0.60', () => {
  const comparator = new AcousticComparator();

  const hostEnvelope = [];
  for (let i = 0; i < 60; i++) {
    const val = (i % 8 < 5) ? 0.75 + Math.sin(i) * 0.2 : 0.05; // words and pauses
    hostEnvelope.push(val);
  }

  // Student envelope delayed by 2 frames (100ms lag)
  const studentEnvelope = [0.05, 0.05, ...hostEnvelope.slice(0, 58)];

  const r = comparator.correlateSpeechEnvelopes(studentEnvelope, hostEnvelope, 3);
  assert.ok(r >= 0.80, `Correlation with 2-frame lag was ${r}, expected >= 0.80`);
});

test('AcousticComparator (Waterfall) - Mobile & iOS Latency Tolerance: 5 frames shift (250ms) passes with maxLag=8', () => {
  const comparator = new AcousticComparator();

  const hostEnvelope = [];
  for (let i = 0; i < 60; i++) {
    const val = (i % 8 < 5) ? 0.75 + Math.sin(i) * 0.2 : 0.05;
    hostEnvelope.push(val);
  }

  // Student envelope delayed by 5 frames (250ms lag typical on iOS)
  const studentEnvelope = [0.05, 0.05, 0.05, 0.05, 0.05, ...hostEnvelope.slice(0, 55)];

  const r = comparator.correlateSpeechEnvelopes(studentEnvelope, hostEnvelope, 8);
  assert.ok(r >= 0.80, `Correlation with 5-frame lag was ${r}, expected >= 0.80`);
});

test('AcousticComparator (Waterfall) - Uncorrelated Noise Rejection: Random hallway noise fails r < 0.30', () => {
  const comparator = new AcousticComparator();

  const hostEnvelope = [];
  for (let i = 0; i < 60; i++) {
    hostEnvelope.push((i % 10 < 6) ? 0.9 : 0.1);
  }

  // Uncorrelated random / flat hallway noise
  const hallwayEnvelope = [];
  for (let i = 0; i < 60; i++) {
    hallwayEnvelope.push(0.3 + ((i * 17) % 7) * 0.05); // Pseudorandom unrelated pattern
  }

  const r = comparator.correlateSpeechEnvelopes(hallwayEnvelope, hostEnvelope, 3);
  assert.ok(r < 0.30, `Uncorrelated correlation was ${r}, expected < 0.30`);
});

test('AcousticComparator (Waterfall) - Chord Local SNR Detection: +9dB peaks pass, flat/muffled fail', () => {
  const comparator = new AcousticComparator();
  const sampleRate = 48000;
  const fftSize = 4096;
  const binWidth = sampleRate / fftSize; // ~11.71875 Hz

  // 1. Valid spectrum with +9dB peaks at 1850Hz and 2450Hz
  const validDb = new Float32Array(2048).fill(-75.0); // -75 dB noise floor
  const bin1850 = Math.round(1850 / binWidth);
  const bin2450 = Math.round(2450 / binWidth);
  const bin3100 = Math.round(3100 / binWidth);

  validDb[bin1850] = -65.0; // +10 dB SNR
  validDb[bin2450] = -66.0; // +9 dB SNR
  validDb[bin3100] = -74.0; // +1 dB (noisy/missed)

  const validResult = comparator.detectChordPeaks(validDb, sampleRate, fftSize, [1850, 2450, 3100], 7.5);
  assert.strictEqual(validResult.isVerified, true, 'At least 2 tones >= 7.5dB should verify');
  assert.strictEqual(validResult.detectedCount, 2);

  // 2. Muffled spectrum with weak +3dB peaks
  const muffledDb = new Float32Array(2048).fill(-75.0);
  muffledDb[bin1850] = -72.0; // +3 dB
  muffledDb[bin2450] = -73.0; // +2 dB
  muffledDb[bin3100] = -74.0; // +1 dB

  const muffledResult = comparator.detectChordPeaks(muffledDb, sampleRate, fftSize, [1850, 2450, 3100], 7.5);
  assert.strictEqual(muffledResult.isVerified, false, 'Muffled tones < 7.5dB must fail');
  assert.strictEqual(muffledResult.detectedCount, 0);

  // 3. Cross-classroom wall leakage: 1850Hz leaks through doorway, 2450Hz attenuated, 3100Hz weak peak (-77dB) with dropped floor
  const crossClassroomDb = new Float32Array(2048).fill(-85.0);
  for (let i = bin1850 - 32; i <= bin1850 + 32; i++) crossClassroomDb[i] = -75.33;
  crossClassroomDb[bin1850] = -65.2; // Peak -65.2dB, Floor -75.33dB -> SNR 10.13dB

  for (let i = bin2450 - 32; i <= bin2450 + 32; i++) crossClassroomDb[i] = -83.91;
  crossClassroomDb[bin2450] = -81.34; // Peak -81.34dB, Floor -83.91dB -> SNR 2.57dB (blocked)

  for (let i = bin3100 - 32; i <= bin3100 + 32; i++) crossClassroomDb[i] = -90.12;
  crossClassroomDb[bin3100] = -77.07; // Peak -77.07dB, Floor -90.12dB -> SNR 13.05dB (weak peak, fails power gate)

  const crossClassroomResult = comparator.detectChordPeaks(crossClassroomDb, sampleRate, fftSize, [1850, 2450, 3100], 5.0, -70.0);
  assert.strictEqual(crossClassroomResult.isVerified, false, 'Adjacent classroom behind wall must be rejected');
  assert.strictEqual(crossClassroomResult.detectedCount, 1, 'Only 1850Hz meets both SNR and -70dB in-room power gate');
});

test('AcousticComparator (Waterfall) - End-to-End Waterfall: Early exit on Stage 1, promotion to Stage 2 on silence', () => {
  const comparator = new AcousticComparator();

  // Scenario A: Stage 1 active speech matches
  const speechPattern = [];
  for (let i = 0; i < 60; i++) speechPattern.push(Math.sin(i * 0.5) > 0 ? 0.8 : 0.1);

  const stage1Pass = comparator.evaluateWaterfall(
    { speechEnvelope: speechPattern },
    null,
    { speechEnvelope: speechPattern }
  );
  assert.strictEqual(stage1Pass.isVerified, true);
  assert.strictEqual(stage1Pass.stage, 1);
  assert.strictEqual(stage1Pass.method, 'SPEECH_ENVELOPE');

  // Scenario B: Stage 1 silent/flat room (correlation fails), Stage 2 beacon chord succeeds
  const flatSilence = new Array(60).fill(0.01);
  const sampleRate = 48000;
  const fftSize = 4096;
  const binWidth = sampleRate / fftSize;
  const chordDb = new Float32Array(2048).fill(-80.0);
  chordDb[Math.round(1850 / binWidth)] = -68.0; // +12dB
  chordDb[Math.round(2450 / binWidth)] = -69.0; // +11dB
  chordDb[Math.round(3100 / binWidth)] = -70.0; // +10dB

  const stage2Pass = comparator.evaluateWaterfall(
    { speechEnvelope: flatSilence },
    { fftDbArray: chordDb, sampleRate, fftSize },
    { speechEnvelope: flatSilence }
  );
  assert.strictEqual(stage2Pass.isVerified, true);
  assert.strictEqual(stage2Pass.stage, 2);
  assert.strictEqual(stage2Pass.method, 'HARMONIC_BEACON_CHORD');
});



