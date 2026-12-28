import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAudioIssues,
  parseFfprobeOutput,
  parseSilenceDetectStderr,
  parseVolumeDetectStderr,
  summarizeAudioCheck,
} from './audio-check';

describe('parseFfprobeOutput', () => {
  it('detects an audio stream and parses duration and video metadata', () => {
    const stdout = JSON.stringify({
      streams: [
        { codec_type: 'video', width: 1080, height: 1920, r_frame_rate: '30/1' },
        { codec_type: 'audio' },
      ],
      format: { duration: '14.750000' },
    });

    assert.deepEqual(parseFfprobeOutput(stdout), {
      hasAudioStream: true,
      durationSec: 14.75,
      width: 1080,
      height: 1920,
      fps: 30,
    });
  });

  it('reports missing audio stream and null duration for N/A', () => {
    const stdout = JSON.stringify({
      streams: [{ codec_type: 'video' }],
      format: { duration: 'N/A' },
    });

    assert.deepEqual(parseFfprobeOutput(stdout), {
      hasAudioStream: false,
      durationSec: null,
      width: null,
      height: null,
      fps: null,
    });
  });

  it('throws on invalid JSON output', () => {
    assert.throws(() => parseFfprobeOutput('not-json'), /Could not parse ffprobe JSON output/);
  });
});

describe('parseSilenceDetectStderr', () => {
  it('parses multiple closed silence intervals', () => {
    const stderr = [
      '[silencedetect @ 000001] silence_start: 3.25',
      '[silencedetect @ 000001] silence_end: 6.10 | silence_duration: 2.85',
      '[silencedetect @ 000001] silence_start: 10.0',
      '[silencedetect @ 000001] silence_end: 12.0 | silence_duration: 2.0',
    ].join('\n');

    assert.deepEqual(parseSilenceDetectStderr(stderr), [
      { startSec: 3.25, endSec: 6.1, durationSec: 2.85 },
      { startSec: 10, endSec: 12, durationSec: 2 },
    ]);
  });

  it('keeps trailing unclosed silence_start at end of video', () => {
    const stderr = '[silencedetect @ 000001] silence_start: 8.5\n';

    assert.deepEqual(parseSilenceDetectStderr(stderr), [
      { startSec: 8.5, endSec: null, durationSec: null },
    ]);
  });
});

describe('parseVolumeDetectStderr', () => {
  it('parses mean and max volume in dB', () => {
    const stderr = [
      '[Parsed_volumedetect_1 @ 000002] mean_volume: -18.4 dB',
      '[Parsed_volumedetect_1 @ 000002] max_volume: -0.2 dB',
    ].join('\n');

    assert.deepEqual(parseVolumeDetectStderr(stderr), {
      meanVolumeDb: -18.4,
      maxVolumeDb: -0.2,
    });
  });

  it('parses -inf dB for digital silence', () => {
    const stderr = [
      '[Parsed_volumedetect_1 @ 000002] mean_volume: -inf dB',
      '[Parsed_volumedetect_1 @ 000002] max_volume: -inf dB',
    ].join('\n');

    assert.deepEqual(parseVolumeDetectStderr(stderr), {
      meanVolumeDb: -Infinity,
      maxVolumeDb: -Infinity,
    });
  });

  it('returns null metrics when lines are missing', () => {
    assert.deepEqual(parseVolumeDetectStderr(''), {
      meanVolumeDb: null,
      maxVolumeDb: null,
    });
  });
});

describe('buildAudioIssues', () => {
  const baseProbe = { width: 1080, height: 1920, fps: 30 };

  it('flags missing audio stream immediately', () => {
    const issues = buildAudioIssues({ hasAudioStream: false, durationSec: 10, ...baseProbe }, '');
    assert.equal(issues.length, 1);
    assert.equal(issues[0].severity, 'error');
    assert.equal(issues[0].timestampSec, null);
    assert.equal(summarizeAudioCheck(false, 10, issues).status, 'issues_found');
  });

  it('flags silence strictly longer than 2s and ignores 2.00s or shorter', () => {
    const stderr = [
      '[silencedetect @ 1] silence_start: 1.00',
      '[silencedetect @ 1] silence_end: 3.00 | silence_duration: 2.00',
      '[silencedetect @ 1] silence_start: 5.50',
      '[silencedetect @ 1] silence_end: 8.75 | silence_duration: 3.25',
      '[silencedetect @ 1] silence_start: 12.00',
      '[Parsed_volumedetect_1 @ 2] mean_volume: -16.0 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -3.0 dB',
    ].join('\n');

    const issues = buildAudioIssues({ hasAudioStream: true, durationSec: 15.0, ...baseProbe }, stderr);
    assert.equal(issues.length, 2);
    assert.equal(issues[0].timestampSec, 5.5);
    assert.match(issues[0].detail, /3\.25s/);
    assert.equal(issues[1].timestampSec, 12);
    assert.match(issues[1].detail, /end of video/);
  });

  it('flags clipping risk at -0.5 dB boundary and ignores -0.6 dB', () => {
    const clippingStderr = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -14.0 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -0.5 dB',
    ].join('\n');
    const safeStderr = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -14.0 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -0.6 dB',
    ].join('\n');

    const clippingIssues = buildAudioIssues({ hasAudioStream: true, durationSec: 10, ...baseProbe }, clippingStderr);
    assert.equal(clippingIssues.length, 1);
    assert.match(clippingIssues[0].detail, /max_volume is -0\.5 dB/);

    const safeIssues = buildAudioIssues({ hasAudioStream: true, durationSec: 10, ...baseProbe }, safeStderr);
    assert.equal(safeIssues.length, 0);
  });

  it('flags too-quiet audio at -35 dB boundary and -inf dB', () => {
    const quietBoundary = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -35.0 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -10.0 dB',
    ].join('\n');
    const digitalSilence = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -inf dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -inf dB',
    ].join('\n');
    const acceptableLoudness = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -34.9 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -10.0 dB',
    ].join('\n');

    assert.equal(buildAudioIssues({ hasAudioStream: true, durationSec: 10, ...baseProbe }, quietBoundary).length, 1);

    const silenceIssues = buildAudioIssues({ hasAudioStream: true, durationSec: 10, ...baseProbe }, digitalSilence);
    assert.equal(silenceIssues.length, 1);
    assert.match(silenceIssues[0].detail, /-inf dB/);

    assert.equal(buildAudioIssues({ hasAudioStream: true, durationSec: 10, ...baseProbe }, acceptableLoudness).length, 0);
  });

  it('returns passed summary when no audio issues are found', () => {
    const cleanStderr = [
      '[Parsed_volumedetect_1 @ 2] mean_volume: -16.2 dB',
      '[Parsed_volumedetect_1 @ 2] max_volume: -2.4 dB',
    ].join('\n');

    const issues = buildAudioIssues({ hasAudioStream: true, durationSec: 22.34, ...baseProbe }, cleanStderr);
    assert.equal(issues.length, 0);
    assert.deepEqual(summarizeAudioCheck(true, 22.34, issues), {
      status: 'passed',
      summary: 'Audio checks passed (22.3s).',
    });
  });
});
