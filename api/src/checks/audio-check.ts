import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const execFileAsync = promisify(execFile);

const MIN_SILENCE_SECONDS = 2;
// -45 dB avoids flagging soft speech while still catching dead air with light room tone.
const SILENCE_NOISE_THRESHOLD = '-45dB';
const CLIPPING_MAX_DB = -0.5;
const TOO_QUIET_MEAN_DB = -35;
const MAX_FFMPEG_STDERR_BYTES = 10 * 1024 * 1024;

export type IssueSeverity = 'info' | 'warning' | 'error';

export interface DetectedAudioIssue {
  source: 'ffmpeg';
  timestampSec: number | null;
  ruleText: string;
  detail: string;
  severity: IssueSeverity;
}

export interface ProbeAudioInfo {
  hasAudioStream: boolean;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
}

export interface SilenceSegment {
  startSec: number;
  endSec: number | null;
  durationSec: number | null;
}

export interface VolumeMetrics {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
}

export interface AudioCheckOutcome {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  hasAudioStream: boolean;
  status: 'passed' | 'issues_found';
  summary: string;
  issues: DetectedAudioIssue[];
}

function parseDbValue(rawDb: string): number | null {
  const trimmed = rawDb.trim().toLowerCase();
  if (trimmed === '-inf') {
    return -Infinity;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDb(value: number): string {
  return value === -Infinity ? '-inf dB' : `${value.toFixed(1)} dB`;
}

function parseFrameRate(rawRate: unknown): number | null {
  if (typeof rawRate !== 'string' || rawRate.trim() === '') {
    return null;
  }
  const parts = rawRate.trim().split('/');
  if (parts.length === 2) {
    const numerator = Number(parts[0]);
    const denominator = Number(parts[1]);
    if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0 && numerator > 0) {
      return Math.round((numerator / denominator) * 100) / 100;
    }
    return null;
  }
  const single = Number(rawRate);
  return Number.isFinite(single) && single > 0 ? Math.round(single * 100) / 100 : null;
}

export function parseFfprobeOutput(stdout: string): ProbeAudioInfo {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (parseError) {
    const message = parseError instanceof Error ? parseError.message : String(parseError);
    throw new Error(`Could not parse ffprobe JSON output: ${message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Unexpected ffprobe output shape: expected JSON object.');
  }

  const probeObject = parsed as {
    streams?: unknown;
    format?: { duration?: unknown };
  };

  const streams = Array.isArray(probeObject.streams) ? probeObject.streams : [];
  const hasAudioStream = streams.some(
    (stream) =>
      typeof stream === 'object' &&
      stream !== null &&
      (stream as { codec_type?: unknown }).codec_type === 'audio',
  );

  const videoStream = streams.find(
    (stream) =>
      typeof stream === 'object' &&
      stream !== null &&
      (stream as { codec_type?: unknown }).codec_type === 'video',
  ) as { width?: unknown; height?: unknown; r_frame_rate?: unknown } | undefined;

  const width =
    typeof videoStream?.width === 'number' && Number.isInteger(videoStream.width) && videoStream.width > 0
      ? videoStream.width
      : null;
  const height =
    typeof videoStream?.height === 'number' && Number.isInteger(videoStream.height) && videoStream.height > 0
      ? videoStream.height
      : null;
  const fps = parseFrameRate(videoStream?.r_frame_rate);

  const rawDuration = probeObject.format?.duration;
  const numericDuration = rawDuration === undefined ? NaN : Number(rawDuration);
  const durationSec =
    Number.isFinite(numericDuration) && numericDuration >= 0 ? numericDuration : null;

  return { hasAudioStream, durationSec, width, height, fps };
}

export function parseSilenceDetectStderr(stderr: string): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  const silenceEventPattern =
    /silence_start:\s*(-?\d+(?:\.\d+)?)|silence_end:\s*(-?\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(-?\d+(?:\.\d+)?)/g;

  let activeStartSec: number | null = null;
  let match: RegExpExecArray | null;

  while ((match = silenceEventPattern.exec(stderr)) !== null) {
    if (match[1] !== undefined) {
      if (activeStartSec !== null) {
        segments.push({ startSec: activeStartSec, endSec: null, durationSec: null });
      }
      activeStartSec = Number(match[1]);
      continue;
    }

    const endSec = Number(match[2]);
    const durationSec = Number(match[3]);
    const startSec = activeStartSec ?? Math.max(0, endSec - durationSec);
    segments.push({ startSec, endSec, durationSec });
    activeStartSec = null;
  }

  if (activeStartSec !== null) {
    segments.push({ startSec: activeStartSec, endSec: null, durationSec: null });
  }

  return segments;
}

export function parseVolumeDetectStderr(stderr: string): VolumeMetrics {
  const meanMatch = /mean_volume:\s*(-inf|-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
  const maxMatch = /max_volume:\s*(-inf|-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);

  return {
    meanVolumeDb: meanMatch ? parseDbValue(meanMatch[1]) : null,
    maxVolumeDb: maxMatch ? parseDbValue(maxMatch[1]) : null,
  };
}

export function buildAudioIssues(
  probeInfo: ProbeAudioInfo,
  ffmpegStderr: string,
): DetectedAudioIssue[] {
  if (!probeInfo.hasAudioStream) {
    return [
      {
        source: 'ffmpeg',
        timestampSec: null,
        ruleText: 'Video must include an audio stream.',
        detail: 'No audio stream was found by ffprobe.',
        severity: 'error',
      },
    ];
  }

  const issues: DetectedAudioIssue[] = [];
  const silenceSegments = parseSilenceDetectStderr(ffmpegStderr);

  for (const segment of silenceSegments) {
    const durationSec =
      segment.durationSec ??
      (probeInfo.durationSec !== null ? probeInfo.durationSec - segment.startSec : null);

    if (durationSec === null || durationSec <= MIN_SILENCE_SECONDS) {
      continue;
    }

    const roundedStart = Math.round(segment.startSec * 100) / 100;
    const rangeDetail =
      segment.endSec !== null
        ? `from ${segment.startSec.toFixed(2)}s to ${segment.endSec.toFixed(2)}s`
        : `from ${segment.startSec.toFixed(2)}s to end of video`;

    issues.push({
      source: 'ffmpeg',
      timestampSec: roundedStart,
      ruleText: `Audio must not have silence longer than ${MIN_SILENCE_SECONDS} seconds.`,
      detail: `Silence lasted ${durationSec.toFixed(2)}s (${rangeDetail}).`,
      severity: 'warning',
    });
  }

  const volumeMetrics = parseVolumeDetectStderr(ffmpegStderr);

  if (volumeMetrics.maxVolumeDb !== null && volumeMetrics.maxVolumeDb >= CLIPPING_MAX_DB) {
    issues.push({
      source: 'ffmpeg',
      timestampSec: null,
      ruleText: `Peak audio volume must stay below ${CLIPPING_MAX_DB} dB to avoid clipping.`,
      detail: `Measured max_volume is ${formatDb(volumeMetrics.maxVolumeDb)} (threshold: >= ${CLIPPING_MAX_DB} dB).`,
      severity: 'warning',
    });
  }

  if (volumeMetrics.meanVolumeDb !== null && volumeMetrics.meanVolumeDb <= TOO_QUIET_MEAN_DB) {
    issues.push({
      source: 'ffmpeg',
      timestampSec: null,
      ruleText: `Average audio volume must be above ${TOO_QUIET_MEAN_DB} dB.`,
      detail: `Measured mean_volume is ${formatDb(volumeMetrics.meanVolumeDb)} (threshold: <= ${TOO_QUIET_MEAN_DB} dB).`,
      severity: 'warning',
    });
  }

  return issues;
}

export function summarizeAudioCheck(
  hasAudioStream: boolean,
  durationSec: number | null,
  issues: DetectedAudioIssue[],
): { status: 'passed' | 'issues_found'; summary: string } {
  if (!hasAudioStream) {
    return {
      status: 'issues_found',
      summary: 'No audio stream found in the uploaded video.',
    };
  }

  if (issues.length === 0) {
    return {
      status: 'passed',
      summary:
        durationSec !== null
          ? `Audio checks passed (${durationSec.toFixed(1)}s).`
          : 'Audio checks passed.',
    };
  }

  const noun = issues.length === 1 ? 'issue' : 'issues';
  return {
    status: 'issues_found',
    summary: `Found ${issues.length} audio ${noun}.`,
  };
}

export async function runAudioCheck(videoFilePath: string): Promise<AudioCheckOutcome> {
  const ffprobePath = ffprobeStatic.path;
  if (!ffprobePath) {
    throw new Error('ffprobe-static did not provide a binary path.');
  }

  const probeExecution = await execFileAsync(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,width,height,r_frame_rate:format=duration',
      '-of',
      'json',
      videoFilePath,
    ],
    { maxBuffer: MAX_FFMPEG_STDERR_BYTES },
  );

  const probeInfo = parseFfprobeOutput(probeExecution.stdout);
  if (!probeInfo.hasAudioStream) {
    const issues = buildAudioIssues(probeInfo, '');
    const { status, summary } = summarizeAudioCheck(false, probeInfo.durationSec, issues);
    return {
      durationSec: probeInfo.durationSec,
      width: probeInfo.width,
      height: probeInfo.height,
      fps: probeInfo.fps,
      hasAudioStream: false,
      status,
      summary,
      issues,
    };
  }

  if (!ffmpegStatic) {
    throw new Error('ffmpeg-static did not provide a binary path.');
  }

  const ffmpegExecution = await execFileAsync(
    ffmpegStatic,
    [
      '-hide_banner',
      '-nostats',
      '-i',
      videoFilePath,
      '-vn',
      '-af',
      `silencedetect=noise=${SILENCE_NOISE_THRESHOLD}:d=${MIN_SILENCE_SECONDS},volumedetect`,
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: MAX_FFMPEG_STDERR_BYTES },
  );

  const issues = buildAudioIssues(probeInfo, ffmpegExecution.stderr);
  const { status, summary } = summarizeAudioCheck(true, probeInfo.durationSec, issues);

  return {
    durationSec: probeInfo.durationSec,
    width: probeInfo.width,
    height: probeInfo.height,
    fps: probeInfo.fps,
    hasAudioStream: true,
    status,
    summary,
    issues,
  };
}
