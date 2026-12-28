import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildVisualPrompt,
  calculateFrameTimestamps,
  formatVideoMetadataLines,
  parseGeminiVisualIssues,
} from './visual-check';

describe('calculateFrameTimestamps', () => {
  it('returns empty array for zero or negative frame counts', () => {
    assert.deepEqual(calculateFrameTimestamps(0), []);
    assert.deepEqual(calculateFrameTimestamps(-3), []);
  });

  it('spaces frames every 2 seconds starting at 0', () => {
    assert.deepEqual(calculateFrameTimestamps(4), [0, 2, 4, 6]);
  });

  it('caps frame timestamps at MAX_FRAMES (12)', () => {
    assert.deepEqual(calculateFrameTimestamps(20), [
      0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22,
    ]);
  });

  it('supports custom intervals', () => {
    assert.deepEqual(calculateFrameTimestamps(3, 5, 10), [0, 5, 10]);
  });
});

describe('parseGeminiVisualIssues', () => {
  it('parses valid issues and attaches gemini source', () => {
    const raw = JSON.stringify({
      issues: [
        {
          timestampSec: 4.126,
          ruleText: '  Logo must appear in top-right corner.  ',
          detail: '  Logo is missing in the intro frame. ',
          severity: 'error',
        },
        {
          timestampSec: 8,
          ruleText: 'No spelling errors on screen.',
          detail: '"Recieve" should be spelled "Receive".',
          severity: 'warning',
        },
      ],
    });

    assert.deepEqual(parseGeminiVisualIssues(raw, 10), [
      {
        source: 'gemini',
        timestampSec: 4.13,
        ruleText: 'Logo must appear in top-right corner.',
        detail: 'Logo is missing in the intro frame.',
        severity: 'error',
      },
      {
        source: 'gemini',
        timestampSec: 8,
        ruleText: 'No spelling errors on screen.',
        detail: '"Recieve" should be spelled "Receive".',
        severity: 'warning',
      },
    ]);
  });

  it('returns empty array for valid empty issues list', () => {
    assert.deepEqual(parseGeminiVisualIssues('{"issues":[]}', 12), []);
  });

  it('throws on malformed JSON or missing issues array', () => {
    assert.throws(() => parseGeminiVisualIssues('{broken', 12), /malformed JSON/);
    assert.throws(() => parseGeminiVisualIssues('[]', 12), /expected an object/);
    assert.throws(() => parseGeminiVisualIssues('{}', 12), /missing an "issues" array/);
  });

  it('drops invalid items and only allows warning or error severity', () => {
    const raw = JSON.stringify({
      issues: [
        null,
        'not-an-object',
        { timestampSec: -1, ruleText: 'Rule', detail: 'Detail', severity: 'warning' },
        { timestampSec: '4', ruleText: 'Rule', detail: 'Detail', severity: 'warning' },
        { timestampSec: 18, ruleText: 'Rule', detail: 'Detail', severity: 'warning' },
        { timestampSec: 2, ruleText: '   ', detail: 'Detail', severity: 'warning' },
        { timestampSec: 2, ruleText: 'Rule', detail: '', severity: 'warning' },
        { timestampSec: 2, ruleText: 'Rule', detail: 'Detail', severity: 'info' },
        { timestampSec: 6, ruleText: 'Clipped text', detail: 'Right edge cut off.', severity: 'warning' },
      ],
    });

    assert.deepEqual(parseGeminiVisualIssues(raw, 10), [
      {
        source: 'gemini',
        timestampSec: 6,
        ruleText: 'Clipped text',
        detail: 'Right edge cut off.',
        severity: 'warning',
      },
    ]);
  });

  it('trims overly long ruleText and detail strings', () => {
    const raw = JSON.stringify({
      issues: [
        {
          timestampSec: 0,
          ruleText: 'r'.repeat(700),
          detail: 'd'.repeat(1300),
          severity: 'error',
        },
      ],
    });

    const parsed = parseGeminiVisualIssues(raw, 10);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].ruleText.length, 500);
    assert.equal(parsed[0].detail.length, 1000);
  });
});

describe('formatVideoMetadataLines and buildVisualPrompt', () => {
  it('includes duration, resolution, fps, and sampled frame count', () => {
    const text = formatVideoMetadataLines(
      { durationSec: 12.3, width: 1080, height: 1920, fps: 30 },
      7,
    );
    assert.match(text, /Duration: 12\.30 seconds/);
    assert.match(text, /Original resolution: 1080x1920/);
    assert.match(text, /Frame rate: 30 fps/);
    assert.match(text, /Sampled frames sent: 7/);
  });

  it('embeds metadata and warns Gemini not to silently pass unverifiable rules', () => {
    const prompt = buildVisualPrompt(
      '1080p, video length 15 seconds',
      { durationSec: 12.3, width: 1080, height: 1920, fps: 30 },
      7,
    );
    assert.match(prompt, /12\.30 seconds/);
    assert.match(prompt, /1080x1920/);
    assert.match(prompt, /Never silently pass a rule you cannot verify/);
  });
});
