'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { SessionAuth, useSessionContext } from 'supertokens-auth-react/recipe/session';
import { signOut } from 'supertokens-auth-react/recipe/passwordless';
import { Terminal, ShieldCheck } from 'lucide-react';
import VitrumRoot from '@/components/vitrum/VitrumRoot';
import Plate from '@/components/vitrum/Plate';
import GlassKey, { type GlassKeyHandle, type KeyOutcome } from '@/components/vitrum/GlassKey';
import FlatKey from '@/components/vitrum/FlatKey';
import CitizenHeader from '@/components/auth/CitizenHeader';
import { focusField } from '@/components/auth/fields';
import '@/components/auth/citizen.css';

interface ScopeDescriptor {
  scope: string;
  title: string;
  description: string;
}

interface DeviceLookup {
  userCode: string;
  clientId: string;
  clientName: string;
  expiresAt: string;
  scopes: ScopeDescriptor[];
}

function DeviceFlow() {
  const session = useSessionContext();
  const [userCodeInput, setUserCodeInput] = useState('');
  const [lookup, setLookup] = useState<DeviceLookup | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lookupKeyRef = useRef<GlassKeyHandle>(null);

  const fetchLookup = useCallback(async (rawCode: string): Promise<KeyOutcome> => {
    const trimmed = rawCode.trim();
    if (!trimmed) {
      setError('Enter the 8-character code displayed in your terminal.');
      return 'invalid';
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/oauth/device/verify?user_code=${encodeURIComponent(trimmed)}`, {
        credentials: 'include',
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setLookup(null);
        setError(body?.error?.message || 'This device code is invalid or expired.');
        return 'failed';
      }
      setLookup(body.data as DeviceLookup);
      return 'done';
    } catch {
      setError('Unable to verify device code.');
      return 'failed';
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (session.loading || !session.doesSessionExist) return;
    const sp = new URLSearchParams(window.location.search);
    const preset = sp.get('user_code');
    if (preset) {
      setUserCodeInput(preset);
      void fetchLookup(preset);
    }
  }, [session, fetchLookup]);

  const decide = async (decision: 'approve' | 'deny'): Promise<KeyOutcome> => {
    if (!lookup || busy) return 'invalid';
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/oauth/device/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ user_code: lookup.userCode, decision }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || 'Unable to update terminal request.');
        return 'failed';
      }
      setStatusMessage(
        decision === 'approve'
          ? 'Terminal session approved. Return to your terminal to continue.'
          : 'Terminal session denied. You may close this window.',
      );
      setLookup(null);
      return 'done';
    } catch {
      setError('Network error while updating terminal request.');
      return 'failed';
    } finally {
      setBusy(false);
    }
  };

  const submitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    lookupKeyRef.current?.trigger();
  };

  return (
    <VitrumRoot moment={false} screen="oauth-device">
      <CitizenHeader onSignOut={() => { void signOut(); }} />
      <Plate title="Terminal verification">
        {statusMessage ? (
          <p className="vt-note vt-rise" style={{ '--at': '260ms' } as CSSProperties} role="status">
            {statusMessage}
          </p>
        ) : lookup ? (
          <>
            <div className="vt-civitas vt-rise" style={{ '--at': '280ms' } as CSSProperties}>
              <span className="vt-label">Device code</span>
              <p className="vt-oauth-code">{lookup.userCode}</p>
            </div>
            <div className="vt-civitas vt-rise" style={{ '--at': '340ms' } as CSSProperties}>
              <span className="vt-label">Application</span>
              <p className="vt-oauth-client-name">{lookup.clientName}</p>
            </div>
            <span className="vt-rule" aria-hidden="true" />
            <ul className="vt-oauth-list vt-rise" style={{ '--at': '400ms' } as CSSProperties}>
              {lookup.scopes.map((item) => (
                <li key={item.scope} className="vt-oauth-item">
                  <span className="vt-oauth-item-title">{item.title}</span>
                  <p className="vt-oauth-item-desc">{item.description}</p>
                </li>
              ))}
            </ul>
            <span className="vt-rule" aria-hidden="true" />
            <p className="vt-note vt-rise" style={{ '--at': '460ms' } as CSSProperties}>
              Confirm that this code matches your terminal before approving. On-chain payments always require biometric confirmation in Juvantia Citizen.
            </p>
            {error ? (
              <p className="vt-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="vt-oauth-actions">
              <div className="vt-key-slot">
                <GlassKey
                  icon={<ShieldCheck strokeWidth={1.6} aria-hidden />}
                  title="Approve terminal"
                  disabled={busy}
                  action={() => decide('approve')}
                />
              </div>
              <div className="vt-oauth-secondary">
                <FlatKey
                  exit
                  label="Deny"
                  disabled={busy}
                  onClick={() => {
                    void decide('deny');
                  }}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <p className="vt-note vt-rise" style={{ '--at': '280ms' } as CSSProperties}>
              Enter the code shown by your terminal or CLI to connect it to your JUVANTIA account.
            </p>
            <div className="vt-field-block vt-rise" style={{ '--at': '340ms' } as CSSProperties}>
              <label className="vt-label" htmlFor="vt-device-code">
                Device code
              </label>
              <div className={error ? 'vt-field is-invalid' : 'vt-field'} onPointerDown={focusField}>
                <input
                  className="vt-field-input"
                  id="vt-device-code"
                  maxLength={16}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="XXXX-XXXX"
                  value={userCodeInput}
                  onChange={(event) => setUserCodeInput(event.target.value.toUpperCase())}
                  onKeyDown={submitOnEnter}
                />
              </div>
            </div>
            {error ? (
              <p className="vt-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="vt-key-slot">
              <GlassKey
                handle={lookupKeyRef}
                icon={<Terminal strokeWidth={1.6} aria-hidden />}
                title="Verify code"
                disabled={busy}
                action={() => fetchLookup(userCodeInput)}
              />
            </div>
          </>
        )}
      </Plate>
    </VitrumRoot>
  );
}

export default function DeviceVerificationPage() {
  return (
    <SessionAuth>
      <DeviceFlow />
    </SessionAuth>
  );
}
