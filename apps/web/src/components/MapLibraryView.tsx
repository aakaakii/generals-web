import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { MapDetail, MapSummary, UserProfile } from '@generals/protocol';
import { useAppStore } from '../store.js';
import {
  MAP_LIMITS,
  createEmptyDraft,
  draftFromDetail,
  type MapDraft,
} from '../editor/mapEditor.js';
import { buildMapAgentPrompt, exportMapDocument, parseMapDocument } from '../editor/mapTransfer.js';
import { baseColorHex, baseColorName } from '../editor/baseColors.js';
import { decodeMapPreview, MapPreview } from './MapPreview.js';
import { Icon } from './Icon.js';
import { nextDialogFocusIndex } from './dialogFocus.js';

export interface MapEditorInitial {
  name: string;
  draft: MapDraft;
}

interface MapLibraryViewProps {
  onBack: () => void;
  backLabel?: string;
  onOpenEditor: (initial: MapEditorInitial) => void;
}

type FeedbackTone = 'info' | 'success' | 'error';

interface FeedbackState {
  tone: FeedbackTone;
  text: string;
}

function makeForkName(original: string): string {
  const source = original.trim() || '未命名地图';
  const suffix = ' · 副本';
  const limit = MAP_LIMITS.maxName;
  if (source.length + suffix.length <= limit) return `${source}${suffix}`;
  const prefix = source.slice(0, Math.max(1, limit - suffix.length)).trimEnd();
  return `${prefix}${suffix}`.slice(0, limit);
}

function safeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || 'generals-map';
}

export function canDeleteMap(map: MapSummary, profile: UserProfile | null): boolean {
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  return map.ownerId !== null && map.ownerId === profile.id;
}

function formatUpdatedAt(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function writeClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the selection-based copy path when permission is denied.
    }
  }
  if (typeof document === 'undefined') throw new Error('clipboard unavailable');
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('copy failed');
}

function LibraryModal({
  labelledBy,
  onClose,
  className = '',
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
      const nextIndex = nextDialogFocusIndex(currentIndex, event.shiftKey, focusable.length);
      event.preventDefault();
      focusable[nextIndex]?.focus();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      previous?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      className="map-modal-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        className={`map-modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        {children}
      </div>
    </div>
  );
}

export function MapLibraryView({ onBack, backLabel = '返回', onOpenEditor }: MapLibraryViewProps) {
  const maps = useAppStore((state) => state.maps);
  const mapDetails = useAppStore((state) => state.mapDetails);
  const connection = useAppStore((state) => state.connection);
  const requestMap = useAppStore((state) => state.requestMap);
  const deleteMap = useAppStore((state) => state.deleteMap);
  const reportError = useAppStore((state) => state.reportError);
  const storeError = useAppStore((state) => state.error);
  const profile = useAppStore((state) => state.profile);

  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MapSummary | null>(null);
  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingForkId, setPendingForkId] = useState<string | null>(null);
  const previousErrorRef = useRef<string | null>(storeError);

  useEffect(() => {
    if (connection !== 'open') return;
    for (const map of maps) {
      if (!mapDetails[map.id]) requestMap(map.id);
    }
  }, [connection, maps, mapDetails, requestMap]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (storeError && storeError !== previousErrorRef.current && pendingForkId) {
      setPendingForkId(null);
    }
    previousErrorRef.current = storeError;
  }, [storeError, pendingForkId]);

  useEffect(() => {
    if (!pendingForkId) return;
    if (maps.length > 0 && !maps.some((map) => map.id === pendingForkId)) {
      setPendingForkId(null);
      return;
    }
    const detail = mapDetails[pendingForkId];
    if (detail) {
      const draft = draftFromDetail(detail);
      setPendingForkId(null);
      if (!draft) {
        setFeedback({ tone: 'error', text: '地图数据无法解析，无法复制编辑' });
        return;
      }
      onOpenEditor({ name: makeForkName(detail.name), draft });
      return;
    }
    if (connection !== 'open') {
      setPendingForkId(null);
      setFeedback({ tone: 'error', text: '尚未连接到服务器，无法载入地图' });
    }
  }, [pendingForkId, mapDetails, maps, connection, onOpenEditor]);

  useEffect(() => {
    if (previewTargetId && !maps.some((map) => map.id === previewTargetId)) {
      setPreviewTargetId(null);
    }
  }, [maps, previewTargetId]);

  const previewTarget = previewTargetId
    ? maps.find((map) => map.id === previewTargetId) ?? null
    : null;
  const previewDetail = previewTarget ? mapDetails[previewTarget.id] ?? null : null;

  useEffect(() => {
    if (!previewTarget || previewDetail || connection !== 'open') return;
    requestMap(previewTarget.id);
  }, [previewTarget, previewDetail, connection, requestMap]);

  const sortedMaps = useMemo(
    () => [...maps].sort((a, b) => b.updatedAt - a.updatedAt),
    [maps],
  );
  const filteredMaps = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return sortedMaps;
    return sortedMaps.filter(
      (map) => map.name.toLowerCase().includes(query) || map.id.toLowerCase().includes(query),
    );
  }, [sortedMaps, search]);

  const previewDecoded = useMemo(
    () => (previewDetail ? decodeMapPreview(previewDetail) : null),
    [previewDetail],
  );

  const showFeedback = (tone: FeedbackTone, text: string) => {
    setFeedback({ tone, text });
  };

  const copyText = async (text: string, successMessage: string) => {
    try {
      await writeClipboard(text);
      showFeedback('success', successMessage);
    } catch {
      reportError('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const handleCopyAgentPrompt = () => {
    void copyText(buildMapAgentPrompt(), '已复制agent提示词');
  };

  const handleNewMap = () => {
    onOpenEditor({ name: '', draft: createEmptyDraft() });
  };

  const handleOpenImport = () => {
    setImportText('');
    setImportError(null);
    setImportOpen(true);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2_000_000) {
      setImportError('文件过大，地图 JSON 应小于 2 MB');
      return;
    }
    try {
      const text = await file.text();
      setImportText(text);
      setImportError(null);
      showFeedback('info', `已读取 ${file.name}，确认后即可导入`);
    } catch {
      setImportError('无法读取该文件');
    }
  };

  const handleImportSubmit = (event: FormEvent) => {
    event.preventDefault();
    const result = parseMapDocument(importText);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    setImportOpen(false);
    setImportText('');
    setImportError(null);
    onOpenEditor({ name: result.name, draft: result.draft });
  };

  const handleFork = (summary: MapSummary) => {
    const cached = mapDetails[summary.id];
    if (cached) {
      const draft = draftFromDetail(cached);
      if (!draft) {
        showFeedback('error', '地图数据无法解析，无法复制编辑');
        return;
      }
      onOpenEditor({ name: makeForkName(cached.name), draft });
      return;
    }
    if (connection !== 'open') {
      reportError('尚未连接到服务器');
      return;
    }
    setPendingForkId(summary.id);
    showFeedback('info', `正在载入《${summary.name}》…`);
    requestMap(summary.id);
  };

  const handleExport = (summary: MapSummary) => {
    const detail = mapDetails[summary.id];
    const draft = detail ? draftFromDetail(detail) : null;
    if (!detail || !draft) {
      showFeedback('info', '地图数据尚未载入，请稍后再导出');
      if (connection === 'open') requestMap(summary.id);
      return;
    }
    const json = exportMapDocument(detail.name, draft);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${safeFilename(detail.name)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showFeedback('success', `已导出《${detail.name}》`);
  };

  const confirmDelete = () => {
    if (!deleteTarget || !canDeleteMap(deleteTarget, profile)) {
      setDeleteTarget(null);
      return;
    }
    deleteMap(deleteTarget.id);
    showFeedback('info', `已请求删除《${deleteTarget.name}》`);
    setDeleteTarget(null);
  };

  return (
    <div className="map-library-view">
      <section className="map-library-header glass-card">
        <div className="map-library-heading">
          <button type="button" className="ghost-button compact map-library-back" onClick={onBack}>
            <Icon name="back" size={15} />
            {backLabel}
          </button>
          <div className="map-library-title">
            <span className="eyebrow">已发布地图</span>
            <div className="map-library-title-row">
              <h1>地图库</h1>
              <span className="map-library-count">
                {filteredMaps.length === maps.length
                  ? `${maps.length} 张`
                  : `${filteredMaps.length} / ${maps.length} 张`}
              </span>
            </div>
          </div>
        </div>

        <div className="map-library-header-controls">
          <label className="map-library-search">
            <Icon name="search" size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索名称或编号"
              aria-label="搜索地图"
            />
            {search && (
              <button
                type="button"
                className="map-library-search-clear"
                onClick={() => setSearch('')}
                aria-label="清除搜索"
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </label>
          <div className="map-library-header-actions">
            <button type="button" className="ghost-button compact" onClick={handleOpenImport}>
              <Icon name="upload" size={15} />
              导入
            </button>
            <button
              type="button"
              className="ghost-button compact map-library-prompt-button"
              onClick={handleCopyAgentPrompt}
            >
              <Icon name="copy" size={15} />
              复制agent提示词
            </button>
            <button type="button" className="primary-button compact" onClick={handleNewMap}>
              <Icon name="plus" size={15} />
              新建地图
            </button>
          </div>
        </div>
      </section>

      <div
        className={`map-library-feedback ${feedback ? 'visible' : ''} ${feedback?.tone ?? ''}`.trim()}
        role="status"
        aria-live="polite"
      >
        {feedback?.text ?? ''}
      </div>

      {filteredMaps.length === 0 ? (
        <section className="map-library-empty glass-card">
          <div className="empty-icon">
            <Icon name="library" size={24} />
          </div>
          <strong>{maps.length === 0 ? '地图库还是空的' : '没有匹配的地图'}</strong>
          <span>
            {maps.length === 0
              ? '新建一张地图，或导入已有的 JSON 文档。'
              : '换个关键词，或清除搜索查看全部已发布地图。'}
          </span>
          <div className="map-library-empty-actions">
            {maps.length === 0 ? (
              <>
                <button type="button" className="primary-button" onClick={handleNewMap}>
                  <Icon name="plus" size={15} />
                  新建地图
                </button>
                <button type="button" className="ghost-button" onClick={handleOpenImport}>
                  <Icon name="upload" size={15} />
                  导入 JSON
                </button>
              </>
            ) : (
              <button type="button" className="ghost-button" onClick={() => setSearch('')}>
                清除搜索
              </button>
            )}
          </div>
        </section>
      ) : (
        <div className="map-library-grid" aria-label="已发布地图列表">
          {filteredMaps.map((map) => {
            const detail = mapDetails[map.id];
            const decoded = detail ? decodeMapPreview(detail) : null;
            const stats = decoded?.stats;
            const deletable = canDeleteMap(map, profile);
            return (
              <article className="map-library-card glass-card" key={map.id}>
                <div className="map-library-thumb">
                  <MapPreview
                    detail={detail}
                    projection="library"
                    emptyLabel={detail ? '地图数据无法解析' : '正在读取地形…'}
                    ariaLabel={`《${map.name}》地图缩略图`}
                  />
                  <span className="map-library-id">{map.id}</span>
                </div>
                <div className="map-library-card-body">
                  <div className="map-library-card-title">
                    <h2 title={map.name}>{map.name}</h2>
                    <span className="map-library-size">
                      {map.width}×{map.height}
                    </span>
                  </div>
                  <p className="map-library-updated">更新 {formatUpdatedAt(map.updatedAt)}</p>
                  <p className="map-library-stats">
                    {stats
                      ? `山 ${stats.mountain} · 城 ${stats.city} · 海 ${stats.ocean} · 中立 ${stats.neutral} · 候选王城 ${stats.base}${stats.baseGroups.length > 0 ? ` · 候选分组 ${stats.baseGroups.length} 组` : ''}`
                      : detail ? '地形数据无法解析' : '地形统计读取中…'}
                  </p>
                  <div className="map-library-actions">
                    <button
                      type="button"
                      className="ghost-button compact"
                      onClick={() => setPreviewTargetId(map.id)}
                    >
                      <Icon name="eye" size={14} />
                      查看大预览
                    </button>
                    <button
                      type="button"
                      className="ghost-button compact"
                      onClick={() => handleFork(map)}
                      disabled={pendingForkId === map.id}
                    >
                      <Icon name="copy" size={14} />
                      {pendingForkId === map.id ? '载入中…' : '复制并编辑'}
                    </button>
                    <button
                      type="button"
                      className="ghost-button compact"
                      onClick={() => handleExport(map)}
                      disabled={!decoded}
                      title={decoded ? '导出为 JSON 文件' : '地图数据载入后可导出'}
                    >
                      <Icon name="download" size={14} />
                      导出 JSON
                    </button>
                    <button
                      type="button"
                      className="ghost-button compact danger"
                      onClick={() => setDeleteTarget(map)}
                      disabled={connection !== 'open' || !deletable}
                      title={
                        deletable
                          ? '删除地图'
                          : map.ownerId === null
                            ? '旧地图没有创建者，仅管理员可删除'
                            : '只有地图创建者或管理员可以删除'
                      }
                    >
                      <Icon name="trash" size={14} />
                      删除
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewTarget && (
        <LibraryModal
          labelledBy="map-preview-dialog-title"
          className="map-preview-modal"
          onClose={() => setPreviewTargetId(null)}
        >
          <div className="map-modal-head">
            <div>
              <span className="eyebrow">地图大预览 · {previewTarget.id}</span>
              <h2 id="map-preview-dialog-title">{previewTarget.name}</h2>
            </div>
            <button
              type="button"
              className="icon-button small"
              onClick={() => setPreviewTargetId(null)}
              aria-label="关闭大预览"
              autoFocus
            >
              <Icon name="close" size={17} />
            </button>
          </div>
          <div className="map-preview-modal-stage">
            <MapPreview
              detail={previewDetail}
              projection="library"
              showArmyLabels
              zoomable
              emptyLabel={previewDetail ? '地图数据无法解析' : '正在读取地图数据…'}
              ariaLabel={`《${previewTarget.name}》大预览`}
            />
          </div>
          <div className="map-preview-modal-meta">
            <div className="map-preview-meta-item">
              <span>尺寸</span>
              <strong>
                {previewDetail?.width ?? previewTarget.width}×{previewDetail?.height ?? previewTarget.height}
              </strong>
            </div>
            <div className="map-preview-meta-item">
              <span>更新时间</span>
              <strong>{formatUpdatedAt(previewTarget.updatedAt)}</strong>
            </div>
            {previewDecoded && (
              <>
                <div className="map-preview-meta-item">
                  <span>地形</span>
                  <strong>
                    山 {previewDecoded.stats.mountain} · 城 {previewDecoded.stats.city} · 海{' '}
                    {previewDecoded.stats.ocean} · 中立 {previewDecoded.stats.neutral}
                  </strong>
                </div>
                <div className="map-preview-meta-item">
                  <span>王城候选</span>
                  <strong>{previewDecoded.stats.base} 个（地图库可见）</strong>
                </div>
              </>
            )}
          </div>
          {previewDecoded && previewDecoded.stats.base > 0 && (
            <div className="map-preview-colors" aria-label="候选分组色（与玩家/塔色无关）">
              <span>
                候选分组色
                <small>与玩家/塔色无关</small>
              </span>
              <div className="map-preview-color-chips">
                {previewDecoded.stats.baseUncolored > 0 && (
                  <span className="map-color-chip">
                    <i style={{ backgroundColor: baseColorHex(0) }} aria-hidden="true" />
                    不分组（古金） × {previewDecoded.stats.baseUncolored}
                  </span>
                )}
                {previewDecoded.stats.baseGroups.map((group) => (
                  <span className="map-color-chip" key={group.color}>
                    <i style={{ backgroundColor: baseColorHex(group.color) }} aria-hidden="true" />
                    {baseColorName(group.color)} × {group.count}
                  </span>
                ))}
              </div>
            </div>
          )}
          {previewDecoded && previewDecoded.stats.cityArmies.length > 0 && (
            <div className="map-preview-armies" aria-label="城初始兵力">
              <span>城初始兵力</span>
              <div className="map-preview-army-chips">
                {previewDecoded.stats.cityArmies.map((entry) => (
                  <span className="map-army-chip" key={entry.label}>
                    {entry.label} × {entry.count}
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="map-modal-footer">
            <button
              type="button"
              className="ghost-button"
              onClick={() => handleFork(previewTarget)}
              disabled={pendingForkId === previewTarget.id}
            >
              <Icon name="copy" size={15} />
              {pendingForkId === previewTarget.id ? '载入中…' : '复制并编辑'}
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => setPreviewTargetId(null)}
            >
              关闭
            </button>
          </div>
        </LibraryModal>
      )}

      {deleteTarget && (
        <LibraryModal
          labelledBy="map-delete-dialog-title"
          className="map-delete-modal"
          onClose={() => setDeleteTarget(null)}
        >
          <div className="map-modal-head">
            <div>
              <span className="eyebrow">删除地图</span>
              <h2 id="map-delete-dialog-title">确认删除《{deleteTarget.name}》？</h2>
            </div>
            <button
              type="button"
              className="icon-button small"
              onClick={() => setDeleteTarget(null)}
              aria-label="关闭删除确认"
            >
              <Icon name="close" size={17} />
            </button>
          </div>
          <dl className="map-delete-facts">
            <div>
              <dt>名称</dt>
              <dd>{deleteTarget.name}</dd>
            </div>
            <div>
              <dt>尺寸</dt>
              <dd>
                {deleteTarget.width}×{deleteTarget.height} 格
              </dd>
            </div>
            <div>
              <dt>影响</dt>
              <dd>删除后无法恢复；正在等待的房间若选用此地图，需要房主重新选择地图。</dd>
            </div>
          </dl>
          <div className="map-modal-footer">
            <button
              type="button"
              className="ghost-button"
              onClick={() => setDeleteTarget(null)}
              autoFocus
            >
              取消
            </button>
            <button type="button" className="danger-button" onClick={confirmDelete} disabled={connection !== 'open'}>
              <Icon name="trash" size={15} />
              删除地图
            </button>
          </div>
        </LibraryModal>
      )}

      {importOpen && (
        <LibraryModal
          labelledBy="map-import-dialog-title"
          className="map-import-modal"
          onClose={() => setImportOpen(false)}
        >
          <form onSubmit={handleImportSubmit}>
            <div className="map-modal-head">
              <div>
                <span className="eyebrow">导入地图</span>
                <h2 id="map-import-dialog-title">选择 .json 文件或粘贴 JSON</h2>
              </div>
              <button
                type="button"
                className="icon-button small"
                onClick={() => setImportOpen(false)}
                aria-label="关闭导入"
              >
                <Icon name="close" size={17} />
              </button>
            </div>
            <div className="map-import-body">
              <label className="map-import-file">
                <span className="field-label">从文件读取</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFile}
                />
              </label>
              <label className="map-import-paste">
                <span className="field-label">或粘贴 JSON 文档</span>
                <textarea
                  value={importText}
                  onChange={(event) => {
                    setImportText(event.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder="在此粘贴导出的地图 JSON…"
                  spellCheck={false}
                  autoFocus
                />
              </label>
              {importError && (
                <p className="map-import-error" role="alert">
                  {importError}
                </p>
              )}
            </div>
            <div className="map-modal-footer">
              <button
                type="button"
                className="ghost-button"
                onClick={() => setImportOpen(false)}
              >
                取消
              </button>
              <button type="submit" className="primary-button" disabled={!importText.trim()}>
                <Icon name="upload" size={15} />
                导入并编辑
              </button>
            </div>
          </form>
        </LibraryModal>
      )}
    </div>
  );
}