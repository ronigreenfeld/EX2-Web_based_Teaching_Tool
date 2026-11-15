const test = require('node:test');
const assert = require('node:assert');
const RollingBufferManager = require('../server/rollingBuffer');

test('RollingBufferManager - Ingests slices and limits capacity to window duration', () => {
  const buffer = new RollingBufferManager(5); // 5-second window
  buffer.start();

  const baseTime = 1000000;
  // Ingest 10 sequential 1-second slices
  for (let i = 0; i < 10; i++) {
    buffer.ingest({
      timestamp: baseTime + (i * 1000),
      spectrum: [0.1 * i, 0.2 * i],
      peaks: [100 + i]
    });
  }

  // Slices older than baseTime + 9000 - 5000 = baseTime + 4000 should be purged
  assert.ok(buffer.slices.length <= 6);
  assert.strictEqual(buffer.slices[buffer.slices.length - 1].timestamp, baseTime + 9000);
});

test('RollingBufferManager - Extracts matching slice for specific student timestamp window', () => {
  const buffer = new RollingBufferManager(25);
  buffer.start();

  const baseTime = 2000000;
  for (let i = 0; i < 10; i++) {
    buffer.ingest({
      timestamp: baseTime + (i * 1000),
      spectrum: [0.5, 0.5],
      peaks: [120, 240]
    });
  }

  // Student sampled between t=3s and t=6s
  const extracted = buffer.extractMatchingSlice(baseTime + 3000, baseTime + 6000);
  assert.ok(extracted !== null);
  assert.strictEqual(extracted.normalizedSpectrum.length, 2);
  assert.deepStrictEqual(extracted.dominantPeaks, [120, 240]);
});
