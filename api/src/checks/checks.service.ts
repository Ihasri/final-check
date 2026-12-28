import { basename } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { clientDbPool } from '../db';
import { runAudioCheck } from './audio-check';
import { runVisualCheck, sanitizeSecret } from './visual-check';

const MAX_FILENAME_LENGTH = 255;

export interface CheckRecord {
  id: number;
  client_id: number;
  original_filename: string;
  status: string;
  summary: string;
  created_at: Date;
}

export interface CheckIssueRecord {
  id: number;
  check_id: number;
  source: string;
  timestamp_sec: string | number | null;
  rule_text: string;
  detail: string;
  severity: string;
}

export interface CheckDetail extends CheckRecord {
  check_issues: CheckIssueRecord[];
}

interface ClientRulesRow extends RowDataPacket {
  id: number;
  delivery_rules: string;
}

interface CheckRow extends RowDataPacket, CheckRecord {}

interface CheckIssueRow extends RowDataPacket, CheckIssueRecord {}

interface CombinedIssue {
  source: 'ffmpeg' | 'gemini';
  timestampSec: number | null;
  ruleText: string;
  detail: string;
  severity: 'info' | 'warning' | 'error';
}

function buildCombinedSummary(
  audioIssueCount: number,
  visualIssueCount: number,
  frameCount: number,
  visualFailureReason: string | null,
): { status: 'pass' | 'issues_found' | 'partial'; summary: string } {
  if (visualFailureReason !== null) {
    const audioPart =
      audioIssueCount === 0
        ? 'Audio checks passed.'
        : `Audio found ${audioIssueCount} ${audioIssueCount === 1 ? 'issue' : 'issues'}.`;
    return {
      status: 'partial',
      summary: `${audioPart} Visual check failed: ${visualFailureReason}`,
    };
  }

  const totalIssues = audioIssueCount + visualIssueCount;
  if (totalIssues === 0) {
    return {
      status: 'pass',
      summary: `All checks passed (audio + ${frameCount} visual frames).`,
    };
  }

  const noun = totalIssues === 1 ? 'issue' : 'issues';
  return {
    status: 'issues_found',
    summary: `Found ${totalIssues} ${noun} (${audioIssueCount} audio, ${visualIssueCount} visual).`,
  };
}

@Injectable()
export class ChecksService {
  async clientExists(clientId: number): Promise<boolean> {
    const deliveryRules = await this.findClientDeliveryRules(clientId);
    return deliveryRules !== null;
  }

  private async findClientDeliveryRules(clientId: number): Promise<string | null> {
    const [clientRows] = await clientDbPool.query<ClientRulesRow[]>(
      'SELECT id, delivery_rules FROM clients WHERE id = ?',
      [clientId],
    );
    return clientRows[0]?.delivery_rules ?? null;
  }

  async runAndSaveCheck(
    clientId: number,
    originalFilename: string,
    tempVideoPath: string,
  ): Promise<CheckDetail> {
    const deliveryRules = await this.findClientDeliveryRules(clientId);
    if (deliveryRules === null) {
      throw new Error(`Client ${clientId} was not found while loading delivery rules.`);
    }

    const safeFilename = basename(originalFilename).slice(0, MAX_FILENAME_LENGTH);
    const audioOutcome = await runAudioCheck(tempVideoPath);

    let visualIssues: CombinedIssue[] = [];
    let frameCount = 0;
    let visualFailureReason: string | null = null;

    try {
      const visualOutcome = await runVisualCheck(tempVideoPath, deliveryRules, {
        durationSec: audioOutcome.durationSec,
        width: audioOutcome.width,
        height: audioOutcome.height,
        fps: audioOutcome.fps,
      });
      frameCount = visualOutcome.frameCount;
      visualIssues = visualOutcome.issues;
    } catch (visualError) {
      const rawMessage = visualError instanceof Error ? visualError.message : String(visualError);
      visualFailureReason = sanitizeSecret(rawMessage, process.env.GEMINI_API_KEY?.trim());
    }

    const allIssues: CombinedIssue[] = [...audioOutcome.issues, ...visualIssues];
    const { status, summary } = buildCombinedSummary(
      audioOutcome.issues.length,
      visualIssues.length,
      frameCount,
      visualFailureReason,
    );

    const connection = await clientDbPool.getConnection();
    let insertedCheckId: number;

    try {
      await connection.beginTransaction();

      const [insertCheckResult] = await connection.execute<ResultSetHeader>(
        'INSERT INTO checks (client_id, original_filename, status, summary) VALUES (?, ?, ?, ?)',
        [clientId, safeFilename, status, summary],
      );
      insertedCheckId = insertCheckResult.insertId;

      for (const issue of allIssues) {
        await connection.execute<ResultSetHeader>(
          'INSERT INTO check_issues (check_id, source, timestamp_sec, rule_text, detail, severity) VALUES (?, ?, ?, ?, ?, ?)',
          [
            insertedCheckId,
            issue.source,
            issue.timestampSec,
            issue.ruleText,
            issue.detail,
            issue.severity,
          ],
        );
      }

      await connection.commit();
    } catch (databaseError) {
      await connection.rollback();
      throw databaseError;
    } finally {
      connection.release();
    }

    const savedCheck = await this.getCheckById(insertedCheckId);
    if (!savedCheck) {
      throw new Error(`Saved check ${insertedCheckId} could not be read back.`);
    }
    return savedCheck;
  }

  async listChecks(clientId?: number): Promise<CheckRecord[]> {
    if (clientId !== undefined) {
      const [checkRows] = await clientDbPool.query<CheckRow[]>(
        'SELECT id, client_id, original_filename, status, summary, created_at FROM checks WHERE client_id = ? ORDER BY created_at DESC, id DESC',
        [clientId],
      );
      return checkRows;
    }

    const [checkRows] = await clientDbPool.query<CheckRow[]>(
      'SELECT id, client_id, original_filename, status, summary, created_at FROM checks ORDER BY created_at DESC, id DESC',
    );
    return checkRows;
  }

  async getCheckById(checkId: number): Promise<CheckDetail | null> {
    const [checkRows] = await clientDbPool.query<CheckRow[]>(
      'SELECT id, client_id, original_filename, status, summary, created_at FROM checks WHERE id = ?',
      [checkId],
    );

    const checkRecord = checkRows[0];
    if (!checkRecord) {
      return null;
    }

    const [issueRows] = await clientDbPool.query<CheckIssueRow[]>(
      'SELECT id, check_id, source, timestamp_sec, rule_text, detail, severity FROM check_issues WHERE check_id = ? ORDER BY id ASC',
      [checkId],
    );

    return {
      ...checkRecord,
      check_issues: issueRows,
    };
  }
}
