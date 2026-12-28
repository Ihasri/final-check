import { FormEvent, useState } from 'react';
import {
  ClientRecord,
  createClient,
  deleteClient,
  updateClient,
} from './api';
import { formatDateTime } from './format';

interface ClientsTabProps {
  clients: ClientRecord[];
  isLoadingClients: boolean;
  loadError: string | null;
  onClientsChanged: (updatedClients: ClientRecord[]) => void;
  onRetryLoad: () => void;
}

export function ClientsTab({
  clients,
  isLoadingClients,
  loadError,
  onClientsChanged,
  onRetryLoad,
}: ClientsTabProps) {
  const [newClientName, setNewClientName] = useState('');
  const [newDeliveryRules, setNewDeliveryRules] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSavingNew, setIsSavingNew] = useState(false);

  const [editingClientId, setEditingClientId] = useState<number | null>(null);
  const [editClientName, setEditClientName] = useState('');
  const [editDeliveryRules, setEditDeliveryRules] = useState('');
  const [rowError, setRowError] = useState<string | null>(null);
  const [busyClientId, setBusyClientId] = useState<number | null>(null);

  async function handleAddClient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);

    const trimmedName = newClientName.trim();
    const trimmedRules = newDeliveryRules.trim();
    if (!trimmedName || !trimmedRules) {
      setCreateError('Both client name and delivery rules are required.');
      return;
    }

    setIsSavingNew(true);
    try {
      const createdClient = await createClient(trimmedName, trimmedRules);
      onClientsChanged([...clients, createdClient]);
      setNewClientName('');
      setNewDeliveryRules('');
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not save client.');
    } finally {
      setIsSavingNew(false);
    }
  }

  function startEditing(client: ClientRecord) {
    setRowError(null);
    setEditingClientId(client.id);
    setEditClientName(client.name);
    setEditDeliveryRules(client.delivery_rules);
  }

  function cancelEditing() {
    setRowError(null);
    setEditingClientId(null);
    setEditClientName('');
    setEditDeliveryRules('');
  }

  async function handleSaveEdit(clientId: number) {
    setRowError(null);

    const trimmedName = editClientName.trim();
    const trimmedRules = editDeliveryRules.trim();
    if (!trimmedName || !trimmedRules) {
      setRowError('Both client name and delivery rules are required.');
      return;
    }

    setBusyClientId(clientId);
    try {
      const savedClient = await updateClient(clientId, trimmedName, trimmedRules);
      onClientsChanged(
        clients.map((client) => (client.id === clientId ? savedClient : client)),
      );
      setEditingClientId(null);
    } catch (error) {
      setRowError(error instanceof Error ? error.message : 'Could not update client.');
    } finally {
      setBusyClientId(null);
    }
  }

  async function handleDeleteClient(client: ClientRecord) {
    const confirmed = window.confirm(
      `Delete client "${client.name}"? Any saved checks for this client will also be deleted.`,
    );
    if (!confirmed) {
      return;
    }

    setRowError(null);
    setBusyClientId(client.id);
    try {
      await deleteClient(client.id);
      onClientsChanged(clients.filter((existing) => existing.id !== client.id));
      if (editingClientId === client.id) {
        setEditingClientId(null);
      }
    } catch (error) {
      setRowError(error instanceof Error ? error.message : 'Could not delete client.');
    } finally {
      setBusyClientId(null);
    }
  }

  return (
    <section className="stack">
      <div className="panel">
        <h2>Add client</h2>
        <form className="client-form" onSubmit={handleAddClient}>
          <label className="field">
            <span>Client name</span>
            <input
              type="text"
              value={newClientName}
              onChange={(event) => setNewClientName(event.target.value)}
              placeholder="Acme Studio"
              maxLength={255}
              disabled={isSavingNew}
            />
          </label>
          <label className="field">
            <span>Delivery rules</span>
            <textarea
              rows={3}
              value={newDeliveryRules}
              onChange={(event) => setNewDeliveryRules(event.target.value)}
              placeholder="1080p MP4, no silence over 2 seconds, captions burned in, logo top-right."
              disabled={isSavingNew}
            />
          </label>
          {createError && <p className="error-message">{createError}</p>}
          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={isSavingNew}>
              {isSavingNew ? 'Saving...' : 'Save client'}
            </button>
          </div>
        </form>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h2>Saved clients ({clients.length})</h2>
          {loadError && (
            <button type="button" className="btn-secondary" onClick={onRetryLoad}>
              Retry
            </button>
          )}
        </div>

        {loadError && <p className="error-message">{loadError}</p>}
        {rowError && <p className="error-message">{rowError}</p>}

        {isLoadingClients ? (
          <p className="muted-text">Loading clients...</p>
        ) : clients.length === 0 ? (
          <p className="muted-text">No clients yet. Add your first client above.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Delivery rules</th>
                  <th>Created</th>
                  <th className="col-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => {
                  const isEditing = editingClientId === client.id;
                  const isBusy = busyClientId === client.id;

                  return (
                    <tr key={client.id}>
                      <td>
                        {isEditing ? (
                          <input
                            type="text"
                            value={editClientName}
                            onChange={(event) => setEditClientName(event.target.value)}
                            maxLength={255}
                            disabled={isBusy}
                          />
                        ) : (
                          <strong>{client.name}</strong>
                        )}
                      </td>
                      <td className="rules-cell">
                        {isEditing ? (
                          <textarea
                            rows={3}
                            value={editDeliveryRules}
                            onChange={(event) => setEditDeliveryRules(event.target.value)}
                            disabled={isBusy}
                          />
                        ) : (
                          client.delivery_rules
                        )}
                      </td>
                      <td className="nowrap muted-text">{formatDateTime(client.created_at)}</td>
                      <td className="col-actions">
                        <div className="row-actions">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                className="btn-primary btn-sm"
                                onClick={() => handleSaveEdit(client.id)}
                                disabled={isBusy}
                              >
                                {isBusy ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                className="btn-secondary btn-sm"
                                onClick={cancelEditing}
                                disabled={isBusy}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn-secondary btn-sm"
                                onClick={() => startEditing(client)}
                                disabled={isBusy}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn-danger btn-sm"
                                onClick={() => handleDeleteClient(client)}
                                disabled={isBusy}
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </td>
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
