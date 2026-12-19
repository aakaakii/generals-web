import { useState, type FormEvent } from 'react';
import { QualityMenu } from './QualityMenu.js';
import { Wordmark } from './Wordmark.js';
import '../styles/auth-profile.css';

export type AuthConnectionState = 'connecting' | 'open' | 'closed';

export interface AuthViewProps {
  /** 成功返回 null，失败返回要显示的行内错误 */
  onLogin(username: string, password: string): Promise<string | null>;
  onRegister(username: string, password: string, inviteCode: string): Promise<string | null>;
  connection: AuthConnectionState;
  /** HTTP auth endpoint availability. Defaults to the legacy connection flag. */
  authAvailable?: boolean;
}

export function canSubmitAuth(connection: AuthConnectionState, authAvailable?: boolean): boolean {
  return authAvailable ?? connection === 'open';
}

type AuthMode = 'login' | 'register';
type FieldKey = 'username' | 'password' | 'confirm' | 'invite';


export function AuthView({ onLogin, onRegister, connection, authAvailable }: AuthViewProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [invite, setInvite] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const canSubmit = canSubmitAuth(connection, authAvailable);

  const switchMode = (next: AuthMode) => {
    if (next === mode) return;
    setMode(next);
    setPassword('');
    setConfirm('');
    setFieldErrors({});
    setFormError(null);
  };

  const clearError = (key: FieldKey) => {
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
    setFormError(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !canSubmit) return;

    const name = username.trim();
    const code = invite.trim();
    const errors: Partial<Record<FieldKey, string>> = {};
    if (!name) errors.username = '请输入用户名';
    if (!password) errors.password = '请输入密码';
    if (mode === 'register') {
      if (!confirm) errors.confirm = '请再输入一次密码';
      else if (confirm !== password) errors.confirm = '两次输入的密码不一致';
      if (!code) errors.invite = '请输入邀请码';
    }
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const error =
        mode === 'login' ? await onLogin(name, password) : await onRegister(name, password, code);
      if (error) {
        setFormError(error);
      } else {
        setPassword('');
        setConfirm('');
        setInvite('');
      }
    } catch {
      setFormError('提交失败，请稍后再试');
    } finally {
      setSubmitting(false);
    }
  };

  const note = authAvailable === false ? '暂时无法连接登录服务，请稍后重试' : '';
  const isRegister = mode === 'register';

  return (
    <div className="auth-view">
      <div className="auth-corner">
        <QualityMenu variant="topbar" />
      </div>

      <main className="auth-stage">
        <Wordmark className="auth-wordmark-stage" />

        <div className="auth-panel">
          <div className="auth-segmented" role="group" aria-label="登录或注册">
            <button
              type="button"
              className={`auth-segment ${isRegister ? '' : 'is-active'}`}
              aria-pressed={!isRegister}
              onClick={() => switchMode('login')}
            >
              登录
            </button>
            <button
              type="button"
              className={`auth-segment ${isRegister ? 'is-active' : ''}`}
              aria-pressed={isRegister}
              onClick={() => switchMode('register')}
            >
              注册
            </button>
          </div>

          <form className="auth-form" onSubmit={submit} noValidate>
            <label className="ap-field">
              <span className="ap-field-label">用户名</span>
              <input
                className="ap-input"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  clearError('username');
                }}
                autoComplete="username"
                maxLength={32}
                aria-invalid={fieldErrors.username ? true : undefined}
              />
              {fieldErrors.username && (
                <span className="ap-error" role="alert">
                  {fieldErrors.username}
                </span>
              )}
            </label>

            <label className="ap-field">
              <span className="ap-field-label">密码</span>
              <input
                className="ap-input"
                type="password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  clearError('password');
                }}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                aria-invalid={fieldErrors.password ? true : undefined}
              />
              {fieldErrors.password && (
                <span className="ap-error" role="alert">
                  {fieldErrors.password}
                </span>
              )}
            </label>

            {isRegister && (
              <>
                <label className="ap-field">
                  <span className="ap-field-label">确认密码</span>
                  <input
                    className="ap-input"
                    type="password"
                    value={confirm}
                    onChange={(event) => {
                      setConfirm(event.target.value);
                      clearError('confirm');
                    }}
                    autoComplete="new-password"
                    aria-invalid={fieldErrors.confirm ? true : undefined}
                  />
                  {fieldErrors.confirm && (
                    <span className="ap-error" role="alert">
                      {fieldErrors.confirm}
                    </span>
                  )}
                </label>

                <label className="ap-field">
                  <span className="ap-field-label">邀请码</span>
                  <input
                    className="ap-input ap-code-input"
                    value={invite}
                    onChange={(event) => {
                      setInvite(event.target.value);
                      clearError('invite');
                    }}
                    autoComplete="off"
                    maxLength={32}
                    aria-invalid={fieldErrors.invite ? true : undefined}
                  />
                  {fieldErrors.invite && (
                    <span className="ap-error" role="alert">
                      {fieldErrors.invite}
                    </span>
                  )}
                </label>
              </>
            )}

            {formError && (
              <p className="ap-error ap-form-error" role="alert">
                {formError}
              </p>
            )}

            <button
              type="submit"
              className="ap-submit"
              disabled={submitting || !canSubmit}
            >
              {submitting ? '提交中…' : isRegister ? '注册' : '登录'}
            </button>

            {note && (
              <p className="ap-status" role="status">
                {note}
              </p>
            )}
            {isRegister && <p className="ap-hint">注册需要邀请码，没有邀请码请联系发码人。</p>}
          </form>
        </div>
      </main>
    </div>
  );
}
