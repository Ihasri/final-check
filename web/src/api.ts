export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:4000'
).replace(/\/+$/, '');

export interface ClientRecord {
  id: number;
  name: string;
  delivery_rules: string;
  created_at: string;
}

export interface CheckRecord {
  id: number;
  client_id: number;
  original_filename: string;
  status: string;
  summary: string;
  created_at: string;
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

async function readErrorMessage(response: Response): Promise<string> {
  const fallback = `Request failed with status ${response.status}.`;
  try {
    const errorBody: unknown = await response.json();
    if (typeof errorBody === 'object' && errorBody !== null && 'message' in errorBody) {
      const rawMessage = (errorBody as { message: unknown }).message;
      if (typeof rawMessage === 'string' && rawMessage.trim() !== '') {
        return rawMessage;
      }
      if (Array.isArray(rawMessage) && rawMessage.length > 0) {
        return rawMessage.join(' ');
      }
    }
    return fallback;
  } catch {
    return fallback;
  }
}

async function requestJson<ResponseType>(
  path: string,
  init?: RequestInit,
): Promise<ResponseType> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return (await response.json()) as ResponseType;
}

export function fetchClients(): Promise<ClientRecord[]> {
  return requestJson<ClientRecord[]>('/clients');
}

export function createClient(clientName: string, deliveryRules: string): Promise<ClientRecord> {
  return requestJson<ClientRecord>('/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: clientName,
      delivery_rules: deliveryRules,
    }),
  });
}

export function updateClient(
  clientId: number,
  clientName: string,
  deliveryRules: string,
): Promise<ClientRecord> {
  return requestJson<ClientRecord>(`/clients/${clientId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: clientName,
      delivery_rules: deliveryRules,
    }),
  });
}

export function deleteClient(clientId: number): Promise<{ deleted: boolean; id: number }> {
  return requestJson<{ deleted: boolean; id: number }>(`/clients/${clientId}`, {
    method: 'DELETE',
  });
}

export function uploadVideoCheck(clientId: number, videoFile: File): Promise<CheckDetail> {
  const formData = new FormData();
  formData.append('clientId', String(clientId));
  formData.append('video', videoFile);

  return requestJson<CheckDetail>('/checks', {
    method: 'POST',
    body: formData,
  });
}

export function fetchChecks(): Promise<CheckRecord[]> {
  return requestJson<CheckRecord[]>('/checks');
}

export function fetchCheckDetail(checkId: number): Promise<CheckDetail> {
  return requestJson<CheckDetail>(`/checks/${checkId}`);
}
