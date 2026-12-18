import { MAP_LIMITS } from './mapEditor.js';
import { QualityMenu } from '../components/QualityMenu.js';
import { Icon } from '../components/Icon.js';

interface MapEditorTopBarProps {
  name: string;
  onNameChange: (name: string) => void;
  widthText: string;
  heightText: string;
  onWidthTextChange: (value: string) => void;
  onHeightTextChange: (value: string) => void;
  onApplySize: () => void;
  connectionOpen: boolean;
  publishing: boolean;
  publishClean: boolean;
  hasLastPublished: boolean;
  publishLabel: string;
  onPublish: () => void;
  onImport: () => void;
  onExport: () => void;
  onBack: () => void;
}

export function MapEditorTopBar({
  name,
  onNameChange,
  widthText,
  heightText,
  onWidthTextChange,
  onHeightTextChange,
  onApplySize,
  connectionOpen,
  publishing,
  publishClean,
  hasLastPublished,
  publishLabel,
  onPublish,
  onImport,
  onExport,
  onBack,
}: MapEditorTopBarProps) {
  return (
    <>
      <header className="ew-island ew-topbar-left" aria-label="编辑器与地图名称">
        <button
          type="button"
          className="ew-btn ew-back"
          onClick={onBack}
          title="返回地图库（有未发布修改会先确认）"
        >
          <Icon name="back" size={15} />
          地图库
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <h1 className="ew-kicker">地图编辑器</h1>
        <label className="ew-name-field">
          <input
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            maxLength={MAP_LIMITS.maxName}
            placeholder="给地图起个名字"
            aria-label="地图名称"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </header>

      <div className="ew-island ew-topbar-right" role="group" aria-label="地图尺寸、传输与发布">
        <div className="ew-dim-field">
          <span className="ew-dim-label">尺寸</span>
          <input
            className="ew-num"
            type="number"
            min={MAP_LIMITS.minDim}
            max={MAP_LIMITS.maxDim}
            step={1}
            inputMode="numeric"
            value={widthText}
            onChange={(event) => onWidthTextChange(event.target.value)}
            aria-label="地图宽度"
            title={`地图宽度 ${MAP_LIMITS.minDim} 到 ${MAP_LIMITS.maxDim}`}
          />
          <span className="ew-times" aria-hidden="true">
            ×
          </span>
          <input
            className="ew-num"
            type="number"
            min={MAP_LIMITS.minDim}
            max={MAP_LIMITS.maxDim}
            step={1}
            inputMode="numeric"
            value={heightText}
            onChange={(event) => onHeightTextChange(event.target.value)}
            aria-label="地图高度"
            title={`地图高度 ${MAP_LIMITS.minDim} 到 ${MAP_LIMITS.maxDim}`}
          />
        </div>
        <button type="button" className="ew-btn ew-apply" onClick={onApplySize}>
          应用
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <button
          type="button"
          className="ew-btn ew-transfer-btn"
          onClick={onImport}
          title="从 .generals-map.json 文件或粘贴 JSON 导入草稿"
        >
          导入
        </button>
        <button
          type="button"
          className="ew-btn ew-transfer-btn"
          onClick={onExport}
          title="导出为 .generals-map.json"
        >
          导出
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <button
          type="button"
          className={`ew-publish editor-publish ${publishClean ? 'published' : ''}`}
          onClick={onPublish}
          disabled={!connectionOpen || publishing || publishClean}
          title={
            !connectionOpen
              ? '连接服务器后才能发布'
              : publishing
                ? '正在发布…'
                : publishClean
                  ? '当前内容已发布；修改后可再次发布'
                  : hasLastPublished
                    ? '另存为新地图；同名会被拒绝，可改名后重试'
                    : '发布到已发布地图'
          }
        >
          {publishLabel}
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <QualityMenu variant="editor" />
      </div>
    </>
  );
}
