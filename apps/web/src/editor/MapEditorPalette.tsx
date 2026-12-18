import { EDITOR_BRUSHES, MAP_LIMITS, armyInputError, type EditorBrush } from './mapEditor.js';
import { TILE_COLORS } from './mapEditorRenderer.js';
import { Icon } from '../components/Icon.js';

interface MapEditorPaletteProps {
  brush: EditorBrush;
  fillMode: boolean;
  onBrushSelect: (brush: EditorBrush) => void;
  onToggleFill: () => void;
  countByBrush: Record<EditorBrush, number>;
  cityArmyText: string;
  cityArmyTextChange: (value: string) => void;
  normalizeCityArmyText: () => void;
  neutralArmyText: string;
  neutralArmyTextChange: (value: string) => void;
  normalizeNeutralArmyText: () => void;
}

export function MapEditorPalette({
  brush,
  fillMode,
  onBrushSelect,
  onToggleFill,
  countByBrush,
  cityArmyText,
  cityArmyTextChange,
  normalizeCityArmyText,
  neutralArmyText,
  neutralArmyTextChange,
  normalizeNeutralArmyText,
}: MapEditorPaletteProps) {
  const activeBrushInfo = EDITOR_BRUSHES.find((entry) => entry.id === brush);
  const cityArmyError = armyInputError(cityArmyText);
  const neutralArmyError = armyInputError(neutralArmyText, { allowZero: true });

  return (
    <aside className="ew-island ew-palette" aria-label="画笔与规则">
      <div className="ew-palette-head">
        <span className="ew-kicker">画笔</span>
        <span className="ew-palette-tip">按 1–6 切换</span>
      </div>
      <div className="ew-brush-group" role="group" aria-label="画笔">
        {EDITOR_BRUSHES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`ew-brush ${brush === entry.id ? 'active' : ''}`}
            aria-pressed={brush === entry.id}
            aria-keyshortcuts={entry.key}
            title={`${entry.key} · ${entry.hint}`}
            onClick={() => onBrushSelect(entry.id)}
          >
            <kbd className="ew-keycap" aria-hidden="true">
              {entry.key}
            </kbd>
            <span
              className="ew-swatch"
              data-brush={entry.id}
              style={{ backgroundColor: TILE_COLORS[entry.tile] }}
              aria-hidden="true"
            >
              {entry.id === 'base' && <Icon name="crown" size={14} />}
            </span>
            <span className="ew-brush-name">{entry.label}</span>
            <span className="ew-brush-count">
              {countByBrush[entry.id]}
              <small>格</small>
            </span>
          </button>
        ))}
      </div>
      <div className="ew-palette-divider" role="separator" aria-label="填充工具" />
      <button
        type="button"
        className={`ew-fill-toggle ${fillMode ? 'active' : ''}`}
        aria-pressed={fillMode}
        aria-keyshortcuts="F"
        onClick={onToggleFill}
        title="F 切换填充桶；Esc 取消；左键填充同地形四连通区域，沿用当前画笔与初始兵力"
      >
        <kbd className="ew-keycap" aria-hidden="true">
          F
        </kbd>
        <span className="ew-fill-mark" aria-hidden="true" />
        <span className="ew-brush-name">填充桶</span>
        <span className="ew-brush-count ew-fill-state">{fillMode ? '开启' : '关闭'}</span>
      </button>

      {brush === 'city' && (
        <label className="ew-army-field">
          <span>初始兵力</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={cityArmyText}
            onChange={(event) => cityArmyTextChange(event.target.value)}
            onBlur={normalizeCityArmyText}
            className={cityArmyError ? 'invalid' : ''}
            aria-label="城的初始兵力"
            aria-invalid={cityArmyError ? true : undefined}
            aria-describedby="editor-army-hint"
            title={`-9999 到 9999，可为负，不能为 0；默认 ${MAP_LIMITS.defaultCityArmy}`}
          />
          <small
            id="editor-army-hint"
            className={cityArmyError ? 'invalid' : ''}
            role={cityArmyError ? 'alert' : undefined}
          >
            {cityArmyError ?? `-9999 到 9999，可为负，不能为 0 · 默认 ${MAP_LIMITS.defaultCityArmy}`}
          </small>
        </label>
      )}
      {brush === 'neutral' && (
        <label className="ew-army-field">
          <span>中立兵力</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={neutralArmyText}
            onChange={(event) => neutralArmyTextChange(event.target.value)}
            onBlur={normalizeNeutralArmyText}
            className={neutralArmyError ? 'invalid' : ''}
            aria-label="中立兵力"
            aria-invalid={neutralArmyError ? true : undefined}
            aria-describedby="editor-army-hint"
            title={`-9999 到 9999，可为负或 0；默认 ${MAP_LIMITS.defaultNeutralArmy}`}
          />
          <small
            id="editor-army-hint"
            className={neutralArmyError ? 'invalid' : ''}
            role={neutralArmyError ? 'alert' : undefined}
          >
            {neutralArmyError ?? `-9999 到 9999，可为负或 0 · 默认 ${MAP_LIMITS.defaultNeutralArmy}`}
          </small>
        </label>
      )}
      <p className="editor-brush-rule ew-brush-rule" aria-live="polite">
        <strong>{fillMode ? `${activeBrushInfo?.label} · 填充桶` : activeBrushInfo?.label}</strong>
        <span>
          {fillMode
            ? `左键把当前同地形四连通区域填成「${activeBrushInfo?.label}」，沿用当前初始兵力；右键仍只擦单格，Esc 取消。`
            : activeBrushInfo?.hint}
        </span>
      </p>
    </aside>
  );
}
