import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const scriptDir = resolve(fileURLToPath(import.meta.url), '..');
const envPath = resolve(scriptDir, '.env');

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ffmpegPath = require('ffmpeg-static');
const { runAudioCheck } = require('./dist/checks/audio-check');
const { runVisualCheck } = require('./dist/checks/visual-check');

const FONT_PATH = 'C\\:/Windows/Fonts/arial.ttf';
const PAUSE_BETWEEN_GEMINI_MS = 1500;

const SYNTHETIC_CASES = [
  {
    name: 'clean_pass',
    group: 'synthetic',
    expected: 'pass (0 issues)',
    rules: 'Subtitles must be white only. Include the word LOGO in the bottom-right corner at the end of the video.',
    matchIssue: () => false,
    expectPass: true,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf',
      `drawtext=fontfile='${FONT_PATH}':text='Welcome back':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2,` +
      `drawtext=fontfile='${FONT_PATH}':text='LOGO':fontcolor=white:fontsize=20:x=w-tw-24:y=h-th-20:enable='gte(t,3)'`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'silence_gap',
    group: 'synthetic',
    expected: 'ffmpeg silence (>2s at ~1s)',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'ffmpeg' && /silence/i.test(issue.detail),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,4),0,0.2*sin(2*PI*440*t))':d=5",
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Welcome back':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'no_audio',
    group: 'synthetic',
    expected: 'ffmpeg missing audio stream',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'ffmpeg' && /no audio stream/i.test(issue.detail),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Welcome back':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out,
    ],
  },
  {
    name: 'clipping_audio',
    group: 'synthetic',
    expected: 'ffmpeg peak clipping (>= -0.5 dB)',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'ffmpeg' && /max_volume/i.test(issue.detail),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-af', 'volume=12dB',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Welcome back':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'yellow_subtitle',
    group: 'synthetic',
    expected: 'gemini wrong subtitle color',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'gemini' && /yellow|white|color/i.test(`${issue.ruleText} ${issue.detail}`),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Welcome back':fontcolor=yellow:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'spelling_typo',
    group: 'synthetic',
    expected: 'gemini spelling error',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'gemini' && /spell|subcribe|vedio|typo/i.test(`${issue.ruleText} ${issue.detail}`),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Subcribe for more vedios':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'cutoff_text',
    group: 'synthetic',
    expected: 'gemini clipped/cut-off text',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'gemini' && /cut|clip|truncat|edge|off/i.test(`${issue.ruleText} ${issue.detail}`),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Important delivery message clipped off':fontcolor=white:fontsize=34:x=w-310:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'duration_mismatch',
    group: 'synthetic',
    expected: 'gemini duration mismatch (5s vs 10s)',
    rules: 'Video length must be 10 seconds.',
    matchIssue: (issue) => issue.source === 'gemini' && /duration|length|5\.0|5 second|10 second/i.test(`${issue.ruleText} ${issue.detail}`),
    expectPass: false,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Short export':fontcolor=white:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
  {
    name: 'brief_1s_flash',
    group: 'synthetic_blind_spot',
    expected: 'expected miss (typo only at 0.6s-1.4s)',
    rules: 'Subtitles must be white only.',
    matchIssue: (issue) => issue.source === 'gemini' && /spell|helo|typo/i.test(`${issue.ruleText} ${issue.detail}`),
    expectPass: false,
    expectedMiss: true,
    ffmpegArgs: (out) => [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-vf', `drawtext=fontfile='${FONT_PATH}':text='Helo':fontcolor=white:fontsize=44:x=(w-text_w)/2:y=(h-text_h)/2:enable='between(t,0.6,1.4)'`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
    ],
  },
];

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function main() {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static did not return a binary path.');
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'final-check-eval-'));
  const results = [];
  const modelName = process.env.GEMINI_MODEL?.trim() || 'unset';

  console.log('NOTE: All clips below are SYNTHETIC FFmpeg-generated clips (NOT real client edits or Telugu text).');
  console.log(`Gemini model: ${modelName}`);
  console.log('');

  try {
    for (let i = 0; i < SYNTHETIC_CASES.length; i += 1) {
      const testCase = SYNTHETIC_CASES[i];
      const videoPath = join(tempDir, `${testCase.name}.mp4`);
      await execFileAsync(ffmpegPath, testCase.ffmpegArgs(videoPath), { maxBuffer: 10 * 1024 * 1024 });

      const startedAt = Date.now();
      const audioOutcome = await runAudioCheck(videoPath);

      let visualIssues = [];
      let visualError = null;
      try {
        const visualOutcome = await runVisualCheck(videoPath, testCase.rules, {
          durationSec: audioOutcome.durationSec,
          width: audioOutcome.width,
          height: audioOutcome.height,
          fps: audioOutcome.fps,
        });
        visualIssues = visualOutcome.issues;
      } catch (err) {
        visualError = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = Date.now() - startedAt;
      const allIssues = [...audioOutcome.issues, ...visualIssues];

      let outcome;
      if (visualError !== null) {
        outcome = 'visual_error';
      } else if (testCase.expectPass) {
        outcome = allIssues.length === 0 ? 'pass_ok' : 'false_alarm';
      } else {
        const matched = allIssues.some(testCase.matchIssue);
        if (testCase.expectedMiss) {
          outcome = matched ? 'unexpected_catch' : 'expected_miss';
        } else {
          outcome = matched ? 'caught' : 'missed';
        }
      }

      results.push({
        name: testCase.name,
        group: testCase.group,
        expected: testCase.expected,
        outcome,
        audioIssueCount: audioOutcome.issues.length,
        visualIssueCount: visualIssues.length,
        elapsedMs,
        visualError,
        issues: allIssues,
      });

      const firstDetail = visualError
        ? `VISUAL_ERROR: ${visualError}`
        : allIssues.length === 0
          ? 'none'
          : `${allIssues.length} row(s): ${allIssues[0].detail}`;

      console.log(
        `${testCase.name.padEnd(18)} | ${outcome.padEnd(14)} | audio=${audioOutcome.issues.length} visual=${visualIssues.length} | ${String(elapsedMs).padStart(5)}ms | ${firstDetail}`,
      );

      if (i < SYNTHETIC_CASES.length - 1) {
        await sleep(PAUSE_BETWEEN_GEMINI_MS);
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  const plantedCases = results.filter((r) => r.group === 'synthetic' && r.name !== 'clean_pass');
  const caughtCount = plantedCases.filter((r) => r.outcome === 'caught').length;
  const cleanCase = results.find((r) => r.name === 'clean_pass');
  const blindSpotCase = results.find((r) => r.name === 'brief_1s_flash');
  const avgMs = Math.round(results.reduce((sum, r) => sum + r.elapsedMs, 0) / results.length);

  const report = {
    generatedAt: new Date().toISOString(),
    disclaimer: 'Synthetic FFmpeg-generated 5s clips only. Not tested on real multi-scene client edits or Telugu text.',
    model: modelName,
    summary: {
      totalClips: results.length,
      plantedMistakesCaught: `${caughtCount}/${plantedCases.length}`,
      cleanClipOutcome: cleanCase?.outcome ?? 'missing',
      blindSpotOutcome: blindSpotCase?.outcome ?? 'missing',
      avgElapsedMs: avgMs,
    },
    results,
  };

  const outputPath = resolve(scriptDir, 'eval-results.json');
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('');
  console.log(`Planted mistakes caught (excl. blind spot): ${caughtCount}/${plantedCases.length}`);
  console.log(`Clean clip: ${cleanCase?.outcome} | 1s flash blind spot: ${blindSpotCase?.outcome} | Avg latency: ${avgMs}ms`);
  console.log(`Saved raw results to ${outputPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
