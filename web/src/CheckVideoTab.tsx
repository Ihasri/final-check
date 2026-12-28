import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import {
  CheckDetail,
  CheckRecord,
  ClientRecord,
  fetchCheckDetail,
  fetchChecks,
  uploadVideoCheck,
} from './api';
import {
  formatDateTime,
  formatTimestamp,
  getSeverityBadgeClass,
  getStatusBadgeClass,
  getStatusLabel,
} from './format';

const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.mp4', '.mov'];

interface CheckVideoTabProps {
  clients: ClientRecord[];
  isLoadingClients: boolean;
}

function validateSelectedVideo(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const hasValidExtension = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasValidExtension) {
    return 'Only .mp4 and .mov files are supported.';
  }
  if (file.size > MAX_VIDEO_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return `File is ${sizeMb} MB. Maximum allowed size is 25 MB.`;
  }
  return null;
}

export function CheckVideoTab({ clients, isLoadingClients }: CheckVideoTabProps) {
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [selectedVideo, setSelectedVideo] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const [activeReport, setActiveReport] = useState<CheckDetail | null>(null);
  const [pastChecks, setPastChecks] = useState<CheckRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    if (clients.length === 0) {
      setSelectedClientId('');
      return;
    }

    const stillExists = clients.some((client) => String(client.id) === selectedClientId);
    if (!stillExists) {
      setSelectedClientId(String(clients[0].id));
    }
  }, [clients, selectedClientId]);

  useEffect(() => {
    void loadPastChecks();
  }, []);

  async function loadPastChecks() {
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const checks = await fetchChecks();
      setPastChecks(checks);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : 'Could not load past checks.');
    } finally {
      setIsLoadingHistory(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    const pickedFile = event.target.files?.[0] ?? null;
    if (!pickedFile) {
      setSelectedVideo(null);
      return;
    }

    const validationError = validateSelectedVideo(pickedFile);
    if (validationError) {
      setSelectedVideo(null);
      setUploadError(validationError);
      return;
    }

    setSelectedVideo(pickedFile);
  }

  async function handleUploadAndCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError(null);
    setDetailError(null);

    const clientId = Number(selectedClientId);
    if (!Number.isInteger(clientId) || clientId <= 0) {
      setUploadError('Select a client before uploading a video.');
      return;
    }
    if (!selectedVideo) {
      setUploadError('Choose a .mp4 or .mov video file to check.');
      return;
    }

    const validationError = validateSelectedVideo(selectedVideo);
    if (validationError) {
      setUploadError(validationError);
      return;
    }

    setIsChecking(true);
    try {
      const checkReport = await uploadVideoCheck(clientId, selectedVideo);
      setActiveReport(checkReport);
      setSelectedVideo(null);
      setFileInputKey((previous) => previous + 1);
      await loadPastChecks();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Video check failed.');
    } finally {
      setIsChecking(false);
    }
  }

  async function handleSelectPastCheck(checkId: number) {
    setDetailError(null);
    setIsLoadingDetail(true);
    try {
      const detail = await fetchCheckDetail(checkId);
      setActiveReport(detail);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : 'Could not load check report.');
    } finally {
      setIsLoadingDetail(false);
    }
  }

  function findClientName(clientId: number): string {
    const matchedClient = clients.find((client) => client.id === clientId);
    return matchedClient ? matchedClient.name : `Client #${clientId}`;
  }

  const fileSizeLabel = selectedVideo
    ? `${(selectedVideo.size / (1024 * 1024)).toFixed(2)} MB`
    : null;

  return (
    <section className="stack">
      <div className="panel">
        <h2>Run a video check</h2>
        {isLoadingClients ? (
          <p className="muted-text">Loading clients...</p>
        ) : clients.length === 0 ? (
          <p className="muted-text">Add a client on the Clients tab first.</p>
        ) : (
          <form className="check-form" onSubmit={handleUploadAndCheck}>
            <label className="field">
              <span>Client</span>
              <select
                value={selectedClientId}
                onChange={(event) => setSelectedClientId(event.target.value)}
                disabled={isChecking}
              >
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Video file (.mp4 or .mov, max 25 MB)</span>
              <input
                key={fileInputKey}
                type="file"
                accept=".mp4,.mov"
                onChange={handleFileChange}
                disabled={isChecking}
              />
              {fileSizeLabel && <small className="muted-text">Selected: {selectedVideo?.name} ({fileSizeLabel})</small>}
            </label>

            {uploadError && <p className="error-message">{uploadError}</p>}

            <div className="form-actions">
              <button
                type="submit"
                className="btn-primary"
                disabled={isChecking || !selectedVideo || !selectedClientId}
              >
                {isChecking ? 'Checking audio and frames...' : 'Upload & Check'}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="panel">
        <div className="panel-header">
          <h2>Current report</h2>
          {isLoadingDetail && <span className="muted-text">Loading report...</span>}
        </div>

        {detailError && <p className="error-message">{detailError}</p>}

        {!activeReport ? (
          <p className="muted-text">
            Upload a video above or click a row in Past checks to view its report.
          </p>
        ) : (
          <div className="report">
            <div className="report-meta">
              <div>
                <div className="report-filename">{activeReport.original_filename}</div>
                <div className="muted-text">
                  {findClientName(activeReport.client_id)} &middot; {formatDateTime(activeReport.created_at)}
                </div>
              </div>
              <span className={getStatusBadgeClass(activeReport.status)}>
                {getStatusLabel(activeReport.status)}
              </span>
            </div>

            <p className="report-summary">{activeReport.summary}</p>

            {activeReport.check_issues.length === 0 ? (
              <p className="muted-text">No issues recorded for this check.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Timestamp</th>
                      <th>Severity</th>
                      <th>Rule</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeReport.check_issues.map((issue) => (
                      <tr key={issue.id}>
                        <td className="mono">{issue.source}</td>
                        <td className="mono nowrap">{formatTimestamp(issue.timestamp_sec)}</td>
                        <td>
                          <span className={getSeverityBadgeClass(issue.severity)}>
                            {issue.severity}
                          </span>
                        </td>
                        <td>{issue.rule_text}</td>
                        <td>{issue.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-header">
          <h2>Past checks ({pastChecks.length})</h2>
          {historyError && (
            <button type="button" className="btn-secondary" onClick={() => void loadPastChecks()}>
              Retry
            </button>
          )}
        </div>

        {historyError && <p className="error-message">{historyError}</p>}

        {isLoadingHistory ? (
          <p className="muted-text">Loading past checks...</p>
        ) : pastChecks.length === 0 ? (
          <p className="muted-text">No checks have been run yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Client</th>
                  <th>Status</th>
                  <th>Summary</th>
                  <th>Checked</th>
                </tr>
              </thead>
              <tbody>
                {pastChecks.map((check) => {
                  const isSelected = activeReport?.id === check.id;
                  return (
                    <tr
                      key={check.id}
                      className={`clickable-row ${isSelected ? 'selected-row' : ''}`}
                      onClick={() => void handleSelectPastCheck(check.id)}
                    >
                      <td><strong>{check.original_filename}</strong></td>
                      <td>{findClientName(check.client_id)}</td>
                      <td>
                        <span className={getStatusBadgeClass(check.status)}>
                          {getStatusLabel(check.status)}
                        </span>
                      </td>
                      <td>{check.summary}</td>
                      <td className="nowrap muted-text">{formatDateTime(check.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
