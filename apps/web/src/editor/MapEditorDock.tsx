import { EDITOR_ZOOM } from './mapEditor.js';
import { Icon } from '../components/Icon.js';

interface MapEditorDockProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  zoom: number;
  zoomPercent: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onResetView: () => void;
  panning: boolean;
  fillMode: boolean;
  clearArmed: boolean;
  onClear: () => void;
  helpOpen: boolean;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
}

export function MapEditorDock({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  zoomPercent,
  onZoomOut,
  onZoomIn,
  onResetView,
  panning,
  fillMode,
  clearArmed,
  onClear,
  helpOpen,
  onToggleHelp,
  onCloseHelp,
}: MapEditorDockProps) {
  const modeNote = panning
    ? '平移画布中…'
    : fillMode
      ? '填充桶：左键填充同地形同兵力连通区 · 右键擦单格 · Esc 退出'
      : '左键绘制 · 右键擦单格 · 中键平移 · 滚轮缩放';

  return (
    <div className="ew-bottom-dock">
      {helpOpen && <div className="ew-help-scrim" aria-hidden="true" onClick={onCloseHelp} />}
      <div className="ew-bottom-bar" role="group" aria-label="画布工具">
        <div className="ew-history" role="group" aria-label="编辑历史">
          <button
            type="button"
            className="ew-btn ew-history-btn"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="撤销"
            aria-keyshortcuts="Control+Z"
            title="撤销（Ctrl+Z）"
          >
            撤销
          </button>
          <button
            type="button"
            className="ew-btn ew-history-btn"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="重做"
            aria-keyshortcuts="Control+Y Control+Shift+Z"
            title="重做（Ctrl+Y / Ctrl+Shift+Z）"
          >
            重做
          </button>
        </div>
        <span className="ew-vrule" aria-hidden="true" />
        <div className="ew-zoom" role="group" aria-label="画布缩放">
          <button
            type="button"
            className="ew-zoom-btn"
            aria-label="缩小画布"
            title="缩小（最低 25%）"
            onClick={onZoomOut}
            disabled={zoom <= EDITOR_ZOOM.min + 1e-4}
          >
            −
          </button>
          <span className="ew-zoom-value">{zoomPercent}%</span>
          <button
            type="button"
            className="ew-zoom-btn"
            aria-label="放大画布"
            title="放大（最高 800%）"
            onClick={onZoomIn}
            disabled={zoom >= EDITOR_ZOOM.max - 1e-4}
          >
            ＋
          </button>
        </div>
        <button
          type="button"
          className="ew-btn ew-fit"
          onClick={onResetView}
          title="适应窗口：回到 100% 并滚回起点"
        >
          适应窗口
        </button>
        <span className="ew-vrule" aria-hidden="true" />
        <span className="ew-mode-note" aria-live="polite">
          {modeNote}
        </span>
        <span className="ew-vrule" aria-hidden="true" />
        <button
          type="button"
          className={`ew-btn ew-clear editor-clear ${clearArmed ? 'armed' : ''}`}
          onClick={onClear}
        >
          <Icon name="trash" size={14} />
          {clearArmed ? '再点一次清空' : '清空'}
        </button>
        <button
          type="button"
          className="ew-btn ew-help-toggle"
          aria-expanded={helpOpen}
          aria-controls="editor-keyboard-hint"
          onClick={onToggleHelp}
          title="操作说明（Esc 关闭）"
        >
          <Icon name="help" size={15} />
          操作说明
        </button>
        <div
          className={`ew-help-popover editor-hint ${helpOpen ? 'is-open' : 'is-sr'}`}
          id="editor-keyboard-hint"
        >
          <div className="ew-help-head">
            <strong>操作说明</strong>
            <span>Esc 关闭</span>
          </div>
          <dl className="ew-help-list">
            <div>
              <dt>鼠标</dt>
              <dd>
                左键落笔，拖动连续绘制；右键只擦除单格。填充桶开启时左键改为填充当前格所在的同地形、同兵力四连通区域。
              </dd>
            </div>
            <div>
              <dt>填充桶</dt>
              <dd>
                按 F 切换填充态，按 1–6 永远回到普通画笔，Esc 取消填充态。填充沿用当前画笔、初始兵力与出生点颜色；目标区域与当前画笔同地形、同兵力且同色时不做任何操作。
              </dd>
            </div>
            <div>
              <dt>数字键</dt>
              <dd>
                按 1–6 切换画笔：1 空地、2 山、3 城、4 王城、5 海洋、6 中立兵力。在名称、尺寸或兵力输入框里打数字不会触发。
              </dd>
            </div>
            <div>
        <dt>候选分组色</dt>
        <dd>
          4 王城是出生点候选。选中王城画笔后可在左侧选择不分组（默认古金）或 1–8 个候选分组色；这些颜色只用于同色互斥，与玩家/塔色无关。随机开局时同色候选最多同时选中 1 个，未染色不分组。填充桶沿用当前颜色。
        </dd>
            </div>
            <div>
              <dt>撤销与重做</dt>
              <dd>
                Ctrl+Z 撤销，Ctrl+Y 或 Ctrl+Shift+Z 重做；一次拖动、一次填充、一次尺寸应用、清空、载入或导入各算一步，最多保留 64 步。输入框聚焦时保留浏览器原生文本撤销。
              </dd>
            </div>
            <div>
              <dt>缩放</dt>
              <dd>
                在画布或舞台上滚动滚轮，以鼠标位置为锚点缩放（25% 到 800%，100% 即适应窗口）；底部 −/＋ 也可缩放，「适应窗口」回到 100%。
              </dd>
            </div>
            <div>
              <dt>平移</dt>
              <dd>
                按住鼠标中键在画布或舞台上拖动即可平移视野（拖动中光标变为抓取，且不会落笔）；放大后也可用滚动条查看各处。
              </dd>
            </div>
            <div>
              <dt>键盘</dt>
              <dd>
                聚焦画布后方向键移动笔位（视野会跟随），空格/Enter 用当前画笔落笔（填充态下执行填充），退格/Delete 只擦单格。
              </dd>
            </div>
            <div>
              <dt>兵力</dt>
              <dd>
                城与中立兵力都支持 -9999 到 9999 的负数：城兵不能为 0；中立兵力 0 表示无守军。中立守军不自然增长、不产兵或收入、无泛光，被攻占后变普通空地。
              </dd>
            </div>
            <div>
              <dt>尺寸</dt>
              <dd>
                宽高各 4 到 128 格，应用尺寸保留左上重叠区域并回到 100%；有未发布修改且缩小会裁掉非空格时会先确认。
              </dd>
            </div>
            <div>
              <dt>导入导出</dt>
              <dd>
                可导入 .json 文件或粘贴 JSON，成功后载入草稿；导出下载 .generals-map.json。Agent 提示词仅在地图库页头提供，内容为不含当前地图数据的空白模板。
              </dd>
            </div>
            <div>
              <dt>草稿与发布</dt>
              <dd>
                有未发布修改时返回大厅、载入其他地图、导入或关闭页面会先确认。同名发布会另存为新地图且会被服务端拒绝，需改名；发布成功后继续编辑，再次发布也不会覆盖原图。
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}
