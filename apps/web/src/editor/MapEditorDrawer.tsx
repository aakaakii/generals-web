import { useEffect, useRef } from 'react';
import type { MapSummary } from '@generals/protocol';
import { Icon } from '../components/Icon.js';

interface MapEditorDrawerProps {
  maps: MapSummary[];
  connectionOpen: boolean;
  loadingMapId: string | null;
  onRefresh: () => void;
  onClose: () => void;
  onLoadMap: (map: MapSummary) => void;
}

function formatUpdatedAt(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function MapEditorDrawer({
  maps,
  connectionOpen,
  loadingMapId,
  onRefresh,
  onClose,
  onLoadMap,
}: MapEditorDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousFocusRef.current = previous;
    const timer = window.setTimeout(() => closeRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus();
    };
  }, []);

  return (
    <>
      <div className="ew-drawer-scrim" aria-hidden="true" onClick={onClose} />
      <aside id="editor-map-drawer" className="ew-drawer" role="dialog" aria-label="已发布地图">
        <div className="ew-drawer-head">
          <div>
            <span className="ew-kicker">地图库</span>
            <h2 className="ew-drawer-title">
              已发布地图
              <span className="ew-badge">{maps.length}</span>
            </h2>
          </div>
          <div className="ew-drawer-actions">
            <button
              type="button"
              className="ew-icon-btn"
              onClick={onRefresh}
              disabled={!connectionOpen}
              title="刷新地图列表"
              aria-label="刷新地图列表"
            >
              <Icon name="refresh" size={17} />
            </button>
            <button
              ref={closeRef}
              type="button"
              className="ew-icon-btn"
              onClick={onClose}
              title="关闭已发布地图"
              aria-label="关闭已发布地图"
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        </div>
        <p className="ew-drawer-sub">
          可载入参考或继续修改后发布；载入会复制一份并默认改名，不覆盖原图。
        </p>
        {maps.length === 0 ? (
          <div className="editor-empty">
            <strong>还没有发布地图</strong>
            <span>画好并发布后，会出现在这里，也可以被房主选进房间。</span>
          </div>
        ) : (
          <ul className="editor-map-list">
            {maps.map((map) => (
              <li key={map.id} className="editor-map-row">
                <div className="editor-map-info">
                  <strong>{map.name}</strong>
                  <small>
                    {map.width}×{map.height}
                    {map.updatedAt ? ` · ${formatUpdatedAt(map.updatedAt)}` : ''}
                  </small>
                </div>
                <button
                  type="button"
                  className="ew-btn"
                  onClick={() => onLoadMap(map)}
                  disabled={!connectionOpen || loadingMapId !== null}
                  title={`载入《${map.name}》到画布（另存为副本，不覆盖原图）`}
                >
                  {loadingMapId === map.id ? '载入中' : '载入'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </>
  );
}
