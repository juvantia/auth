'use client';

import { useState } from 'react';
import Plate from '@/components/vitrum/Plate';
import FlatKey from '@/components/vitrum/FlatKey';
import './citizen.css';

export interface ConnectedClientSession {
  sessionHandle: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string;
}

interface ConnectedClientsCardProps {
  sessions: ConnectedClientSession[];
  onRevoke: (sessionHandle: string) => Promise<void>;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export default function ConnectedClientsCard({ sessions, onRevoke }: ConnectedClientsCardProps) {
  const [busyHandle, setBusyHandle] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (sessions.length === 0) return null;

  const handleRevoke = async (sessionHandle: string) => {
    setBusyHandle(sessionHandle);
    setError('');
    try {
      await onRevoke(sessionHandle);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke client session.');
    } finally {
      setBusyHandle(null);
    }
  };

  return (
    <Plate title="Connected clients" delay={240}>
      <p className="vt-note">
        AI assistants and terminals authorized with your JUVANTIA session.
      </p>
      <ul className="vt-oauth-list">
        {sessions.map((item) => (
          <li key={item.sessionHandle} className="vt-session-row">
            <div className="vt-session-copy">
              <span className="vt-session-name">{item.clientName}</span>
              <span className="vt-session-meta">
                Active since {formatDate(item.createdAt)} · {item.scopes.length} scopes
              </span>
            </div>
            <FlatKey
              exit
              label="Revoke"
              disabled={busyHandle === item.sessionHandle}
              onClick={() => {
                void handleRevoke(item.sessionHandle);
              }}
            />
          </li>
        ))}
      </ul>
      {error ? (
        <p className="vt-error" role="alert">
          {error}
        </p>
      ) : null}
    </Plate>
  );
}
