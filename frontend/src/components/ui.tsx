import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { href } from '../lib/router';
import { Icon } from './Icon';

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API needs a secure context; fall back to a hidden textarea.
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  };
  return (
    <button type="button" className="btn btn-quiet btn-sm" onClick={copy} aria-label={`${label}: ${text}`}>
      <Icon name={done ? 'check' : 'copy'} />
      <span>{done ? 'Copied' : label}</span>
    </button>
  );
}

export function Command({ children }: { children: string }) {
  return (
    <div className="command">
      <code>{children}</code>
      <CopyButton text={children} />
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span className="spinner" role="status">
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <div className="loading">
      <Spinner />
      <span>{children}</span>
    </div>
  );
}

export function ErrorPanel({ error, onRetry, title }: { error: Error; onRetry?: () => void; title?: string }) {
  const code = error instanceof ApiError ? error.code : '';
  const endpointProblem = ['unreachable', 'auth', 'tls', 'timeout', 'no_endpoint', 'forbidden_url', 'bad_url'].includes(code);
  return (
    <div className="error-panel" role="alert">
      <Icon name="warning" size={20} />
      <div>
        {title && <h2 className="error-title">{title}</h2>}
        <p>{error.message}</p>
        <div className="row-actions">
          {onRetry && (
            <button type="button" className="btn btn-sm" onClick={onRetry}>
              <Icon name="refresh" /> Try again
            </button>
          )}
          {endpointProblem && (
            <a className="btn btn-sm btn-quiet" href={href({ page: 'endpoints' })}>
              <Icon name="server" /> Check endpoint settings
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** When set, the user must type this text to enable the confirm button. */
  typeToConfirm?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog(props: ConfirmProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (props.open && !dialog.open) {
      setTyped('');
      dialog.showModal();
    } else if (!props.open && dialog.open) dialog.close();
  }, [props.open]);
  const blocked = props.typeToConfirm !== undefined && typed !== props.typeToConfirm;
  return (
    <dialog
      ref={ref}
      className="dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!props.busy) props.onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !props.busy) props.onCancel();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked && !props.busy) props.onConfirm();
        }}
      >
        <h2>{props.title}</h2>
        <div className="dialog-body">{props.children}</div>
        {props.typeToConfirm !== undefined && (
          <label className="field">
            <span className="field-label">
              Type <strong>{props.typeToConfirm}</strong> to confirm
            </span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" />
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={props.onCancel} disabled={props.busy}>
            Cancel
          </button>
          <button type="submit" className={`btn ${props.danger ? 'btn-danger' : 'btn-primary'}`} disabled={blocked || props.busy}>
            {props.busy && <Spinner />}
            {props.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children && <div className="empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
