import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

export const FRAME_INTERVAL_SECONDS = 2;
export const MAX_FRAMES = 12;
const MAX_FRAME_WIDTH_PX = 720;
const GEMINI_TIMEOUT_MS = 45_000;
const MAX_RULE_TEXT_LENGTH = 500;
const MAX_DETAIL_LENGTH = 1000;
const UPLOADS_DIRECTORY = resolve(__dirname, '..', '..', 'uploads');
const SAFE_MODEL_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

export type VisualIssueSeverity = 'warning' | 'error';

export interface DetectedVisualIssue {
  source: 'gemini';
  timestampSec: number;
  ruleText: string;
  detail: string;
  severity: VisualIssueSeverity;
}

export interface ExtractedFrame {
  timestampSec: number;
  jpegBase64: string;
}

export interface VisualCheckOutcome {
  frameCount: number;
  issues: DetectedVisualIssue[];
}

export interface VideoMetadata {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
}

export function formatVideoMetadataLines(metadata?: VideoMetadata, frameCount?: number): string {
  const lines: string[] = [];
  if (metadata?.durationSec !== null && metadata?.durationSec !== undefined) {
    lines.push(`- Duration: ${metadata.durationSec.toFixed(2)} seconds`);
  }
  if (metadata?.width && metadata?.height) {
    lines.push(`- Original resolution: ${metadata.width}x${metadata.height}`);
  }
  if (metadata?.fps !== null && metadata?.fps !== undefined) {
    lines.push(`- Frame rate: ${metadata.fps} fps`);
  }
  if (frameCount !== undefined) {
    lines.push(`- Sampled frames sent: ${frameCount} (every ${FRAME_INTERVAL_SECONDS}s, max ${MAX_FRAMES}, resized to max ${MAX_FRAME_WIDTH_PX}px wide)`);
  }
  return lines.length > 0 ? lines.join('\n') : '- Metadata unavailable';
}

export function sanitizeSecret(message: string, secretValue: string | undefined): string {
  if (!secretValue || secretValue.trim() === '') {
    return message;
  }
  return message.split(secretValue).join('[REDACTED]');
}

export function calculateFrameTimestamps(
  frameCount: number,
  intervalSec = FRAME_INTERVAL_SECONDS,
  maxFrames = MAX_FRAMES,
): number[] {
  if (!Number.isInteger(frameCount) || frameCount <= 0) {
    return [];
  }
  if (!Number.isFinite(intervalSec) || intervalSec <= 0) {
    throw new Error('intervalSec must be a positive number.');
  }

  const boundedCount = Math.min(frameCount, maxFrames);
  const timestamps: number[] = [];
  for (let index = 0; index < boundedCount; index += 1) {
    timestamps.push(index * intervalSec);
  }
  return timestamps;
}

function trimToLength(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

export function parseGeminiVisualIssues(
  rawResponseText: string,
  maxTimestampSec?: number,
): DetectedVisualIssue[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawResponseText);
  } catch (parseError) {
    const reason = parseError instanceof Error ? parseError.message : String(parseError);
    throw new Error(`Gemini returned malformed JSON: ${reason}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Gemini returned unexpected JSON shape: expected an object.');
  }

  const rawIssues = (parsed as { issues?: unknown }).issues;
  if (!Array.isArray(rawIssues)) {
    throw new Error('Gemini JSON response is missing an "issues" array.');
  }

  const validIssues: DetectedVisualIssue[] = [];

  for (const candidate of rawIssues) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      continue;
    }

    const entry = candidate as {
      timestampSec?: unknown;
      ruleText?: unknown;
      detail?: unknown;
      severity?: unknown;
    };

    if (
      typeof entry.timestampSec !== 'number' ||
      !Number.isFinite(entry.timestampSec) ||
      entry.timestampSec < 0
    ) {
      continue;
    }
    if (maxTimestampSec !== undefined && entry.timestampSec > maxTimestampSec) {
      continue;
    }

    if (typeof entry.ruleText !== 'string' || entry.ruleText.trim() === '') {
      continue;
    }
    if (typeof entry.detail !== 'string' || entry.detail.trim() === '') {
      continue;
    }
    if (entry.severity !== 'warning' && entry.severity !== 'error') {
      continue;
    }

    validIssues.push({
      source: 'gemini',
      timestampSec: Math.round(entry.timestampSec * 100) / 100,
      ruleText: trimToLength(entry.ruleText.trim(), MAX_RULE_TEXT_LENGTH),
      detail: trimToLength(entry.detail.trim(), MAX_DETAIL_LENGTH),
      severity: entry.severity,
    });
  }

  return validIssues;
}

function readGeminiConfig(): { apiKey: string; modelName: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new Error('Missing required environment variable: GEMINI_API_KEY');
  }

  const modelName = process.env.GEMINI_MODEL?.trim() ?? '';
  if (!modelName) {
    throw new Error('Missing required environment variable: GEMINI_MODEL');
  }

  if (!SAFE_MODEL_NAME_PATTERN.test(modelName)) {
    throw new Error('GEMINI_MODEL contains invalid characters.');
  }

  return { apiKey, modelName };
}

export function buildVisualPrompt(
  deliveryRules: string,
  videoMetadata?: VideoMetadata,
  frameCount?: number,
): string {
  return [
    'You are reviewing still frames and ffprobe metadata from a finished client video.',
    'Check every frame and the metadata below for:',
    '1. Violations of the client delivery rules below.',
    '2. English spelling errors in any visible on-screen text.',
    '3. Cut-off, truncated, or clipped on-screen text near frame edges or overlapping boxes.',
    '4. Any duration, resolution, aspect-ratio, or frame-rate rule using the exact ffprobe metadata below. Frames were downscaled, so do NOT judge pixel resolution from the images alone. Never silently pass a rule you cannot verify.',
    '',
    'Exact video metadata (from ffprobe):',
    formatVideoMetadataLines(videoMetadata, frameCount),
    '',
    'Client delivery rules:',
    deliveryRules,
    '',
    'Return strict JSON matching this schema:',
    '{"issues":[{"timestampSec":number,"ruleText":string,"detail":string,"severity":"warning"|"error"}]}',
    'Use the exact frame timestamp for visual issues, or 0 (or durationSec) for whole-video metadata issues.',
    'If no issues are found, return {"issues":[]}.',
  ].join('\n');
}

function extractCandidateText(responseBody: unknown): string {
  if (typeof responseBody !== 'object' || responseBody === null) {
    throw new Error('Gemini returned an empty or non-object response.');
  }

  const envelope = responseBody as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: unknown }> };
    }>;
  };

  if (envelope.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked the request (${envelope.promptFeedback.blockReason}).`);
  }

  const firstCandidate = envelope.candidates?.[0];
  if (!firstCandidate) {
    throw new Error('Gemini returned no candidates.');
  }

  const textParts = (firstCandidate.content?.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .filter((part) => part !== '');

  if (textParts.length === 0) {
    const finishReason = firstCandidate.finishReason ?? 'unknown';
    throw new Error(`Gemini returned no text output (finishReason: ${finishReason}).`);
  }

  return textParts.join('');
}

async function readGeminiHttpError(response: Response, apiKey: string): Promise<string> {
  if (response.status === 429) {
    return 'Gemini rate limit reached (HTTP 429). Retry shortly.';
  }

  let errorDetail = '';
  try {
    const bodyText = await response.text();
    if (bodyText) {
      try {
        const parsed = JSON.parse(bodyText) as { error?: { message?: unknown } };
        if (typeof parsed.error?.message === 'string') {
          errorDetail = parsed.error.message;
        }
      } catch {
        errorDetail = bodyText.slice(0, 200);
      }
    }
  } catch {
    errorDetail = '';
  }

  const safeDetail = sanitizeSecret(errorDetail.trim(), apiKey);
  return safeDetail
    ? `Gemini request failed (HTTP ${response.status}): ${safeDetail}`
    : `Gemini request failed (HTTP ${response.status}).`;
}

async function extractFrames(videoFilePath: string, framesDirectory: string): Promise<ExtractedFrame[]> {
  if (!ffmpegStatic) {
    throw new Error('ffmpeg-static did not provide a binary path.');
  }

  const outputPattern = join(framesDirectory, 'frame-%02d.jpg');
  // select picks t=0s, 2s, 4s... consistently across containers with variable frame timing.
  const videoFilter = `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${FRAME_INTERVAL_SECONDS})',scale='min(${MAX_FRAME_WIDTH_PX}\\,iw)':-2`;

  await execFileAsync(
    ffmpegStatic,
    [
      '-hide_banner',
      '-nostats',
      '-i',
      videoFilePath,
      '-an',
      '-vf',
      videoFilter,
      '-fps_mode',
      'vfr',
      '-frames:v',
      String(MAX_FRAMES),
      '-q:v',
      '5',
      outputPattern,
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  );

  const frameFiles = (await readdir(framesDirectory))
    .filter((fileName) => fileName.endsWith('.jpg'))
    .sort();

  const timestamps = calculateFrameTimestamps(frameFiles.length);
  const frames: ExtractedFrame[] = [];

  for (let index = 0; index < frameFiles.length; index += 1) {
    const frameBytes = await readFile(join(framesDirectory, frameFiles[index]));
    frames.push({
      timestampSec: timestamps[index],
      jpegBase64: frameBytes.toString('base64'),
    });
  }

  return frames;
}

async function callGeminiVisualCheck(
  frames: ExtractedFrame[],
  deliveryRules: string,
  videoMetadata?: VideoMetadata,
): Promise<DetectedVisualIssue[]> {
  const { apiKey, modelName } = readGeminiConfig();
  const endpointUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;

  const requestParts: Array<
    | { text: string }
    | { inline_data: { mime_type: string; data: string } }
  > = [{ text: buildVisualPrompt(deliveryRules, videoMetadata, frames.length) }];

  for (const frame of frames) {
    requestParts.push({ text: `Frame at ${frame.timestampSec}s:` });
    requestParts.push({
      inline_data: {
        mime_type: 'image/jpeg',
        data: frame.jpegBase64,
      },
    });
  }

  const requestBody = {
    contents: [{ parts: requestParts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          issues: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                timestampSec: { type: 'NUMBER' },
                ruleText: { type: 'STRING' },
                detail: { type: 'STRING' },
                severity: { type: 'STRING', enum: ['warning', 'error'] },
              },
              required: ['timestampSec', 'ruleText', 'detail', 'severity'],
            },
          },
        },
        required: ['issues'],
      },
    },
  };

  let response: Response;
  try {
    response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Header avoids placing the API key inside request URLs that could appear in logs.
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });
  } catch (fetchError) {
    if (
      fetchError instanceof Error &&
      (fetchError.name === 'TimeoutError' || fetchError.name === 'AbortError')
    ) {
      throw new Error(`Gemini visual check timed out after ${GEMINI_TIMEOUT_MS / 1000} seconds.`);
    }
    const rawMessage = fetchError instanceof Error ? fetchError.message : String(fetchError);
    throw new Error(`Gemini request failed: ${sanitizeSecret(rawMessage, apiKey)}`);
  }

  if (!response.ok) {
    throw new Error(await readGeminiHttpError(response, apiKey));
  }

  let responseJson: unknown;
  try {
    responseJson = await response.json();
  } catch (jsonError) {
    const reason = jsonError instanceof Error ? jsonError.message : String(jsonError);
    throw new Error(`Gemini returned invalid JSON envelope: ${sanitizeSecret(reason, apiKey)}`);
  }

  const candidateText = extractCandidateText(responseJson);
  const lastFrameTimestamp = frames[frames.length - 1]?.timestampSec ?? 0;
  // Allow metadata issues reported at exact video end (e.g. 12.30s when last frame was 12s).
  const maxAllowedTimestamp = Math.max(lastFrameTimestamp, videoMetadata?.durationSec ?? 0);
  return parseGeminiVisualIssues(candidateText, maxAllowedTimestamp);
}

export async function runVisualCheck(
  videoFilePath: string,
  deliveryRules: string,
  videoMetadata?: VideoMetadata,
): Promise<VisualCheckOutcome> {
  const framesDirectory = join(UPLOADS_DIRECTORY, `frames-${randomUUID()}`);
  await mkdir(framesDirectory, { recursive: true });

  try {
    const frames = await extractFrames(videoFilePath, framesDirectory);
    if (frames.length === 0) {
      throw new Error('FFmpeg did not extract any video frames.');
    }

    const issues = await callGeminiVisualCheck(frames, deliveryRules, videoMetadata);
    return { frameCount: frames.length, issues };
  } finally {
    await rm(framesDirectory, { recursive: true, force: true });
  }
}
