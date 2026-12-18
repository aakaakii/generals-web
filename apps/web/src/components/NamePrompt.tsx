import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAppStore } from '../store.js';
import { NICKNAME_MAX_LENGTH, isValidNickname, normalizeNickname } from './nickname.js';

/**
 * First-visit gate. Rendered instead of the app shell when no saved nickname
 * exists, so there is no background control to bypass the mask. Clicking the
 * backdrop or pressing Escape does nothing; only a non-empty name gets through.
 */
export function NamePrompt() {
  const setNickname = useAppStore((state) => state.setNickname);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValidNickname(draft)) {
      setError('先输入一个昵称，才能进入大厅');
      inputRef.current?.focus();
      return;
    }
    const normalized = normalizeNickname(draft);
    setError(null);
    setNickname(normalized);
  };

  return (
    <div className="name-prompt" role="dialog" aria-modal="true" aria-labelledby="name-prompt-title">
      <div className="name-prompt-glow" aria-hidden="true" />
      <form className="name-prompt-card" onSubmit={submit} noValidate>
        <div className="name-prompt-wordmark" aria-hidden="true">
          GENERALS
        </div>
        <h1 id="name-prompt-title">先报上名号</h1>
        <p className="name-prompt-sub">它会显示在房间和战场上，之后可在顶栏改名。</p>
        <label className="name-prompt-label" htmlFor="name-prompt-input">
          昵称
        </label>
        <div className="name-prompt-field">
          <input
            ref={inputRef}
            id="name-prompt-input"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error) setError(null);
            }}
            maxLength={NICKNAME_MAX_LENGTH}
            placeholder="输入你的昵称"
            autoComplete="off"
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'name-prompt-error' : undefined}
          />
          <button type="submit" className="name-prompt-submit">
            进入大厅
          </button>
        </div>
        {error ? (
          <p id="name-prompt-error" className="name-prompt-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="name-prompt-hint">1–{NICKNAME_MAX_LENGTH} 个字符</p>
        )}
      </form>
    </div>
  );
}
