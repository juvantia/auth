'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { SessionAuth, useSessionContext } from 'supertokens-auth-react/recipe/session';
import { signOut } from 'supertokens-auth-react/recipe/passwordless';
import { ShieldCheck } from 'lucide-react';
import VitrumRoot from '@/components/vitrum/VitrumRoot';
import Plate from '@/components/vitrum/Plate';
import GlassKey, { type KeyOutcome } from '@/components/vitrum/GlassKey';
import FlatKey from '@/components/vitrum/FlatKey';
import CitizenHeader from '@/components/auth/CitizenHeader';
import '@/components/auth/citizen.css';

interface ScopeDescriptor {
  scope: string;
  title: string;
  description: string;
}

interface ConsentPayload {
  client: {
    clientId: string;
    clientName: string;
    isDynamic: boolean;
  };
  scopes: ScopeDescriptor[];
}

function AuthorizeFlow() {
  const session = useSessionContext();
  const [consent, setConsent] = useState<ConsentPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [redirectTo, setRedirectTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (session.loading || !session.doesSessionExist) return;
    let active = true;
    const query = window.location.search;
    void fetch(`/api/oauth/authorize${query}`, { credentials: 'include' })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !body?.success) {
          setError(body?.error?.message || 'The authorization request is invalid.');
          return;
        }
        setConsent(body.data as ConsentPayload);
      })
      .catch(() => {
        if (active) setError('Unable to reach Juvantia Auth.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session]);

  const submitDecision = async (decision: 'approve' | 'deny'): Promise<KeyOutcome> => {
    if (submitting) return 'invalid';
    setSubmitting(true);
    setError('');
    try {
      const sp = new URLSearchParams(window.location.search);
      const payload: Record<string, string> = {
        client_id: sp.get('client_id') || '',
        redirect_uri: sp.get('redirect_uri') || '',
        code_challenge: sp.get('code_challenge') || '',
        code_challenge_method: sp.get('code_challenge_method') || '',
        response_type: sp.get('response_type') || '',
        decision,
      };
      const scope = sp.get('scope');
      const state = sp.get('state');
      const resource = sp.get('resource');
      if (scope) payload.scope = scope;
      if (state) payload.state = state;
      if (resource) payload.resource = resource;

      const res = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || typeof body.data?.redirectTo !== 'string') {
        setError(body?.error?.message || 'Unable to complete authorization.');
        setSubmitting(false);
        return 'failed';
      }
      if (decision === 'deny') {
        window.location.href = body.data.redirectTo;
        return 'done';
      }
      setRedirectTo(body.data.redirectTo);
      return 'done';
    } catch {
      setError('Network error while authorizing client.');
      setSubmitting(false);
      return 'failed';
    }
  };

  const handleDone = () => {
    if (redirectTo) {
      window.location.href = redirectTo;
    }
  };

  const handleSignOut = () => {
    void signOut();
  };

  return (
    <VitrumRoot moment={false} screen="oauth-authorize">
      <CitizenHeader onSignOut={handleSignOut} />
      <Plate title="External access">
        {loading ? (
          <p className="vt-note vt-rise" style={{ '--at': '260ms' } as CSSProperties}>
            Checking authorization request…
          </p>
        ) : error && !consent ? (
          <p className="vt-error" role="alert">
            {error}
          </p>
        ) : consent ? (
          <>
            <div className="vt-civitas vt-rise" style={{ '--at': '280ms' } as CSSProperties}>
              <span className="vt-label">Application</span>
              <p className="vt-oauth-client-name">{consent.client.clientName}</p>
            </div>
            <p className="vt-note vt-rise" style={{ '--at': '340ms' } as CSSProperties}>
              This client requests access to your JUVANTIA session with the following capabilities:
            </p>
            <span className="vt-rule" aria-hidden="true" />
            <ul className="vt-oauth-list vt-rise" style={{ '--at': '400ms' } as CSSProperties}>
              {consent.scopes.map((item) => (
                <li key={item.scope} className="vt-oauth-item">
                  <span className="vt-oauth-item-title">{item.title}</span>
                  <p className="vt-oauth-item-desc">{item.description}</p>
                </li>
              ))}
            </ul>
            <span className="vt-rule" aria-hidden="true" />
            <p className="vt-note vt-rise" style={{ '--at': '460ms' } as CSSProperties}>
              On-chain transfers and payments always require biometric confirmation in Juvantia Citizen. You can revoke this client at any time from your profile.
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
                  title="Approve access"
                  disabled={submitting}
                  action={() => submitDecision('approve')}
                  onDone={handleDone}
                />
              </div>
              <div className="vt-oauth-secondary">
                <FlatKey
                  exit
                  label="Deny"
                  disabled={submitting}
                  onClick={() => {
                    void submitDecision('deny');
                  }}
                />
              </div>
            </div>
          </>
        ) : null}
      </Plate>
    </VitrumRoot>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <SessionAuth>
      <AuthorizeFlow />
    </SessionAuth>
  );
}
