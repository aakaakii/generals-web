import type { CSSProperties } from 'react';
import { useEditorDocumentActions } from '../editor/useEditorDocumentActions.js';
import { useEditorHistory, type MapEditorInitial } from '../editor/useEditorHistory.js';
import { useEditorInteractions } from '../editor/useEditorInteractions.js';
import { MapEditorTopBar } from '../editor/MapEditorTopBar.js';
import { MapEditorPalette } from '../editor/MapEditorPalette.js';
import { MapEditorDock } from '../editor/MapEditorDock.js';
import { MapEditorDrawer } from '../editor/MapEditorDrawer.js';
import { MapImportDialog } from '../editor/MapEditorOverlays.js';
import '../editor/editor.css';
import { Icon } from './Icon.js';

interface MapEditorViewProps {
  onBack: () => void;
  initial?: MapEditorInitial | null;
}

/**
 * Desktop map workbench. Editing rules live in `editor/` modules; this view
 * only composes the history, interaction, and document-action controllers.
 */
export function MapEditorView({ onBack, initial }: MapEditorViewProps) {
  const history = useEditorHistory(initial);
  const interactions = useEditorInteractions({ history });
  const documentActions = useEditorDocumentActions({ initial, history, interactions, onBack });

  const { draft, name, dirty, canUndo, canRedo, replaceName } = history;
  const {
    stageRef,
    canvasRef,
    cellPx,
    canvasW,
    canvasH,
    panning,
    brush,
    fillMode,
    toggleFill,
    handleSelectBrush,
    cityArmyText,
    setCityArmyText,
    normalizeCityArmyText,
    neutralArmyText,
    setNeutralArmyText,
    normalizeNeutralArmyText,
    baseColor,
    setBaseColor,
    hoverCell,
    kbdCell,
    kbdFocused,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onCanvasFocus,
    onCanvasBlur,
    onCanvasLostPointerCapture,
    onCanvasPointerLeave,
    handleCanvasKeyDown,
    onStagePointerDown,
    onStagePointerMove,
    onStagePointerUp,
    onStagePointerCancel,
    onStageLostPointerCapture,
    onStageMouseDown,
    onStageAuxClick,
  } = interactions;
  const {
    connectionOpen,
    error,
    clearError,
    requestMaps,
    sortedMaps,
    countByBrush,
    widthText,
    heightText,
    onWidthTextChange,
    onHeightTextChange,
    sizeMessage,
    feedback,
    clearArmed,
    loadingMapId,
    lastPublished,
    publishing,
    publishClean,
    publishLabel,
    helpOpen,
    drawerOpen,
    importOpen,
    onApplySize,
    onClear,
    onPublish,
    onLoadMap,
    onBack: handleBack,
    onExport,
    onOpenImport,
    onImportParsed,
    onUndo,
    onRedo,
    zoom,
    zoomPercent,
    onZoomOut,
    onZoomIn,
    onResetView,
    onToggleDrawer,
    onCloseDrawer,
    onToggleHelp,
    onCloseHelp,
    onCloseImport,
  } = documentActions;

  const wrapStyle = {
    width: canvasW,
    height: canvasH,
    '--ew-cell': `${cellPx}px`,
  } as CSSProperties;

  return (
    <div
      className={`editor-workbench editor-grid${panning ? ' is-panning' : ''}${fillMode ? ' is-fill-mode' : ''}`}
    >
      <div
        className="editor-stage"
        ref={stageRef}
        role="region"
        aria-label="地图画布工作区"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerCancel}
        onLostPointerCapture={onStageLostPointerCapture}
        onMouseDown={onStageMouseDown}
        onAuxClick={onStageAuxClick}
      >
        <div className="editor-canvas-wrap" style={wrapStyle}>
          <div className="ew-world-frame" aria-hidden="true" />
          <canvas
            ref={canvasRef}
            className={`editor-canvas${panning ? ' is-panning' : ''}${fillMode ? ' is-fill' : ''}`}
            style={{ width: canvasW, height: canvasH }}
            tabIndex={0}
            role="application"
            aria-describedby="editor-keyboard-hint"
            aria-label={`地图画布，${draft.width}×${draft.height} 格`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onKeyDown={handleCanvasKeyDown}
            onFocus={onCanvasFocus}
            onBlur={onCanvasBlur}
            onLostPointerCapture={onCanvasLostPointerCapture}
            onPointerLeave={onCanvasPointerLeave}
            onContextMenu={(event) => event.preventDefault()}
          />
          {hoverCell && !panning && (
            <div
              className="editor-hover"
              aria-hidden="true"
              style={{
                left: hoverCell.x * cellPx,
                top: hoverCell.y * cellPx,
                width: cellPx,
                height: cellPx,
              }}
            />
          )}
          {kbdFocused && (
            <div
              className="editor-kbd-cursor"
              aria-hidden="true"
              style={{
                left: kbdCell.x * cellPx,
                top: kbdCell.y * cellPx,
                width: cellPx,
                height: cellPx,
              }}
            />
          )}
        </div>
      </div>

      <MapEditorTopBar
        name={name}
        onNameChange={replaceName}
        widthText={widthText}
        heightText={heightText}
        onWidthTextChange={onWidthTextChange}
        onHeightTextChange={onHeightTextChange}
        onApplySize={onApplySize}
        connectionOpen={connectionOpen}
        publishing={publishing}
        publishClean={publishClean}
        hasLastPublished={lastPublished !== null}
        publishLabel={publishLabel}
        onPublish={onPublish}
        onImport={onOpenImport}
        onExport={onExport}
        onBack={handleBack}
      />

      <MapEditorPalette
        brush={brush}
        fillMode={fillMode}
        onBrushSelect={handleSelectBrush}
        onToggleFill={toggleFill}
        countByBrush={countByBrush}
        cityArmyText={cityArmyText}
        cityArmyTextChange={setCityArmyText}
        normalizeCityArmyText={normalizeCityArmyText}
        neutralArmyText={neutralArmyText}
        neutralArmyTextChange={setNeutralArmyText}
        normalizeNeutralArmyText={normalizeNeutralArmyText}
        baseColor={baseColor}
        onBaseColorSelect={setBaseColor}
      />

      <div className="ew-feedback-stack" aria-label="编辑反馈">
        {error && (
          <div className="toast error-toast ew-global-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={clearError} aria-label="关闭错误提示">
              ×
            </button>
          </div>
        )}
        {sizeMessage && (
          <div className="editor-inline-error" role="alert">
            {sizeMessage}
          </div>
        )}
        {lastPublished && !dirty && (
          <div className="editor-feedback success" role="status">
            <Icon name="check" size={15} />
            <span>
              已发布《{lastPublished.name}》 · {lastPublished.width}×{lastPublished.height} · 城{' '}
              {lastPublished.stats.city} · 王城 {lastPublished.stats.base} · 山 {lastPublished.stats.mountain} · 海洋{' '}
              {lastPublished.stats.ocean} · 中立 {lastPublished.stats.neutral} · 空地 {lastPublished.stats.empty}
            </span>
          </div>
        )}
        {lastPublished && dirty && (
          <div className="editor-feedback pending" role="status">
            <span>有未发布修改 · 重新发布会另存为新地图（同名会被拒绝，可改名）</span>
          </div>
        )}
        {feedback && (
          <div
            className={`editor-feedback ${feedback.tone}`}
            role={feedback.tone === 'error' ? 'alert' : 'status'}
          >
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      <button
        type="button"
        className="ew-drawer-toggle"
        aria-expanded={drawerOpen}
        aria-controls="editor-map-drawer"
        onClick={onToggleDrawer}
        title="已发布地图"
      >
        <Icon name="map" size={16} />
        <span className="ew-drawer-toggle-label">已发布地图</span>
        <span className="ew-badge" aria-label={`${sortedMaps.length} 张已发布地图`}>
          {sortedMaps.length}
        </span>
      </button>

      <MapEditorDock
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={onUndo}
        onRedo={onRedo}
        zoom={zoom}
        zoomPercent={zoomPercent}
        onZoomOut={onZoomOut}
        onZoomIn={onZoomIn}
        onResetView={onResetView}
        panning={panning}
        fillMode={fillMode}
        clearArmed={clearArmed}
        onClear={onClear}
        helpOpen={helpOpen}
        onToggleHelp={onToggleHelp}
        onCloseHelp={onCloseHelp}
      />

      {drawerOpen && (
        <MapEditorDrawer
          maps={sortedMaps}
          connectionOpen={connectionOpen}
          loadingMapId={loadingMapId}
          onRefresh={requestMaps}
          onClose={onCloseDrawer}
          onLoadMap={onLoadMap}
        />
      )}

      {importOpen && (
        <MapImportDialog onClose={onCloseImport} onImport={onImportParsed} />
      )}
    </div>
  );
}