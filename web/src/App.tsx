import { useEffect, useState } from 'react';
import { ClientRecord, fetchClients } from './api';
import { CheckVideoTab } from './CheckVideoTab';
import { ClientsTab } from './ClientsTab';

type ActiveTab = 'clients' | 'check';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('clients');
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [isLoadingClients, setIsLoadingClients] = useState(true);
  const [clientsLoadError, setClientsLoadError] = useState<string | null>(null);

  async function loadClients() {
    setIsLoadingClients(true);
    setClientsLoadError(null);
    try {
      const savedClients = await fetchClients();
      setClients(savedClients);
    } catch (error) {
      setClientsLoadError(
        error instanceof Error ? error.message : 'Could not load clients from API.',
      );
    } finally {
      setIsLoadingClients(false);
    }
  }

  useEffect(() => {
    void loadClients();
  }, []);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>Final Check</h1>
          <p className="subtitle">Verify client videos against editing delivery rules.</p>
        </div>
        <nav className="tabs" aria-label="Primary">
          <button
            type="button"
            className={`tab-button ${activeTab === 'clients' ? 'tab-active' : ''}`}
            onClick={() => setActiveTab('clients')}
          >
            Clients
          </button>
          <button
            type="button"
            className={`tab-button ${activeTab === 'check' ? 'tab-active' : ''}`}
            onClick={() => setActiveTab('check')}
          >
            Check Video
          </button>
        </nav>
      </header>

      <main className="app-main">
        {activeTab === 'clients' ? (
          <ClientsTab
            clients={clients}
            isLoadingClients={isLoadingClients}
            loadError={clientsLoadError}
            onClientsChanged={setClients}
            onRetryLoad={() => void loadClients()}
          />
        ) : (
          <CheckVideoTab clients={clients} isLoadingClients={isLoadingClients} />
        )}
      </main>
    </div>
  );
}
