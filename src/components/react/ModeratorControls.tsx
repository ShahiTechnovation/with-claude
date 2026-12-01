import { useState } from 'react';
import { HIDDEN_NOT_TOLD } from '@/lib/website-update';

interface ModeratorControlsProps {
  entityType: 'builders' | 'projects';
  entityId: string;
  initialState: string;
}

export function ModeratorControls({ entityType, entityId, initialState }: ModeratorControlsProps) {
  const [loading, setLoading] = useState(false);
  // What the record is now, and whether its last takedown reached the website.
  const [state, setState] = useState(initialState);
  const [notTold, setNotTold] = useState(false);

  const isHidden = state === 'restricted' || state === 'removed';

  const handleAction = async (action: 'hide' | 'restore' | 'remove') => {
    if (!confirm(`Are you sure you want to ${action} this ${entityType.slice(0, -1)}?`)) return;

    setLoading(true);
    try {
      const res = await fetch(`/api/moderation/${entityType}/${entityId}/`, {
        credentials: 'same-origin',
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });

      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          moderationState?: string;
          websiteTold?: boolean;
        };
        // Hidden in the database, and no rebuild was started to take the public page down. A
        // reload would show a hidden record and say nothing of that, so stay, say it, and show
        // the state the record is in now. Only on a plain `false`: anything else reloads.
        if (body.websiteTold === false) {
          setState(body.moderationState ?? state);
          setNotTold(true);
          setLoading(false);
          return;
        }
        // Reload to update the banner. The buttons stay disabled until the page goes.
        window.location.reload();
        return;
      }
      // A 500 is not guaranteed to be JSON.
      const body = await res.json().catch(() => ({}));
      console.error(`[moderator] ${action} failed`, res.status, body.error);
      alert(`Failed to ${action} (${res.status})${body.error ? `: ${body.error}` : ''}`);
    } catch (err) {
      console.error(`[moderator] ${action} failed`, err);
      alert('We could not reach the server. Try again.');
    }
    setLoading(false);
  };

  return (
    <div className="panel" style={{ marginTop: 'var(--s-5)', width: '100%' }}>
      <div className="panel-head">
        <h3>Moderator Controls</h3>
      </div>
      <p className="panel-hint">
        Current State: <strong>{state}</strong>
      </p>
      {notTold && (
        <div className="notice notice--error" role="alert">
          {HIDDEN_NOT_TOLD}
        </div>
      )}

      <div className="form-actions">
        {isHidden ? (
          <button
            type="button"
            className="button button--primary"
            disabled={loading}
            onClick={() => handleAction('restore')}
          >
            {loading ? 'Processing...' : 'Restore'}
          </button>
        ) : (
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={() => handleAction('hide')}
          >
            {loading ? 'Processing...' : 'Hide (Restrict)'}
          </button>
        )}

        {state !== 'removed' && (
          <button
            type="button"
            className="button button--danger"
            disabled={loading}
            onClick={() => handleAction('remove')}
          >
            {loading ? 'Processing...' : 'Remove (Delete)'}
          </button>
        )}
      </div>
    </div>
  );
}
