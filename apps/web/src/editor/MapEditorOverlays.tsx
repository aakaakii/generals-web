import { useState, type ChangeEvent, type KeyboardEvent } from 'react';
import type { MapDraft } from './mapEditor.js';
import { parseMapDocument } from './mapTransfer.js';
import { Icon } from '../components/Icon.js';

interface ParsedMap {
  name: string;
  draft: MapDraft;
}

interface MapImportDialogProps {
  onClose: () => void;
  onImport: (parsed: ParsedMap) => string | null;
}

export function MapImportDialog({ onClose, onImport }: MapImportDialogProps) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    try {
      setText(await file.text());
    } catch {
      setError('无法读取所选文件');
    }
  };

  const submit = () => {
    const parsed = parseMapDocument(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const failure = onImport({ name: parsed.name, draft: parsed.draft });
    if (failure) setError(failure);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div
      className="ew-modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ew-modal ew-import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="editor-import-title"
        onKeyDown={handleKeyDown}
      >
        <header className="ew-modal-head">
          <div>
            <span className="ew-kicker">地图传输</span>
            <h2 id="editor-import-title">导入地图</h2>
          </div>
          <button
            type="button"
            className="ew-icon-btn"
            onClick={onClose}
            aria-label="关闭导入"
            title="关闭（Esc）"
          >
            <Icon name="close" size={17} />
          </button>
        </header>
        <p className="ew-modal-sub">
          选择 .json 文件，或直接粘贴 JSON。导入会作为一步可撤销操作载入草稿。
        </p>
        <label className="ew-file-pick">
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleFile}
            aria-label="选择地图 JSON 文件"
          />
          <span>{fileName ? `已选文件：${fileName}` : '选择 .json 文件'}</span>
        </label>
        <textarea
          className="ew-json-textarea"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          placeholder="在这里粘贴 .generals-map.json 内容"
          spellCheck={false}
          aria-label="地图 JSON"
          autoFocus
        />
        {error && (
          <p className="ew-modal-error" role="alert">
            {error}
          </p>
        )}
        <footer className="ew-modal-actions">
          <span className="ew-modal-tip">Ctrl+Enter 导入</span>
          <button type="button" className="ew-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="ew-btn ew-modal-primary" onClick={submit} disabled={!text.trim()}>
            载入草稿
          </button>
        </footer>
      </section>
    </div>
  );
}

