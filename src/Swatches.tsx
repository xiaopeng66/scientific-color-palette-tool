import { getReadableTextColor } from './accessibility';
import { Icon } from './Icon';
import { chartScale, pointLabel } from './scale';
import { canReorder, minColors, twoDigits } from './studio-model';
import type { Studio } from './use-studio';

export function Swatches({ studio, copy, compare, source, groups, collapsed, toggleSidebar }: { studio: Studio; copy: () => void; compare: () => void; source: () => void; groups: () => void; collapsed: boolean; toggleSidebar: () => void }) {
  const { r, work, update, step, reorder, resize } = studio;
  const { colors, locks, anchorIndex: active, kind } = r;
  const n = colors.length;
  const locked = locks.filter(Boolean).length;
  const scope = r.editMode === 'linked' ? `${n - locked} 色联动` : locks[active] ? '当前色已锁定' : '仅调当前色';
  const min = minColors(kind);
  const changed = colors.join() !== work.origin.colors.join();
  const scale = chartScale(r.chartKind, r.scale);
  const prefix = r.name.match(/^(ColorBrewer |Paul Tol |Seaborn )/)?.[0] ?? '';
  return <section className="swatch-panel panel" aria-label="可编辑调色板">
    <div className="swatch-head row">
        <button className="sidebar-toggle" aria-label={collapsed ? '展开实验配置' : '收起实验配置'} aria-pressed={collapsed} onClick={toggleSidebar}><Icon name="sidebar"/></button>
        <button className="palette-name" onClick={source} aria-label={r.name} title={`${r.name} · 查看色板来源与方法`}><b><span className="palette-prefix">{prefix}</span>{r.name.slice(prefix.length)}</b>{changed && <span>已调整</span>}<Icon name="info" /></button>
      <div className="stepper row" role="group" aria-label="调整颜色数量">
        <button aria-label="减少颜色" title="减少颜色" disabled={n <= min} onClick={() => resize(n - 1)}><Icon name="minus"/></button>
        <select aria-label="颜色数量" id="color-count" value={n} onChange={e => resize(Number(e.target.value))}>{Array.from({ length: 13-min }, (_,i) => <option value={min+i} key={i}>{min+i} 色</option>)}</select>
        <button aria-label="＋ 添加" title="添加颜色" disabled={n >= 12} onClick={() => resize(n + 1)}><Icon name="plus"/></button>
      </div>
      <div className="history row">
        <button aria-label="撤销" title="撤销 Ctrl + Z" disabled={!studio.canUndo} onClick={() => step('past')}><Icon name="undo"/></button>
        <button aria-label="重做" title="重做 Ctrl + Y" disabled={!studio.canRedo} onClick={() => step('future')}><Icon name="redo"/></button>
        <button aria-label="重置" title="恢复打开此方案时的完整状态" onClick={studio.reset}><Icon name="reset"/><span>重置</span></button>
      </div>
      <button className="copy-palette" onClick={copy} aria-label="复制整套 HEX" title="复制当前方案全部原色 HEX"><Icon name="copy"/><span>复制 HEX</span></button>
      <button className="outlined compare-btn" onClick={compare} aria-label="方案对比"><Icon name="compare"/><span>方案对比</span></button>
    </div>
    <div className={`editor-swatches ${n>6 ? 'many' : ''} ${n>8 ? 'dense' : ''} ${n===6 || n===9 ? 'thirds' : ''}`}>
      {colors.map((color, i) => {
        const label = kind === 'qualitative' ? r.groups[i].name : pointLabel(i,n,kind,scale);
        return <div className={`editor-color ${active === i ? 'is-selected' : ''}`} data-group-index={i} key={r.groups[i].id} style={{ background: color, color: getReadableTextColor(color) }}>
          <button className="editor-color-select" aria-label={`编辑颜色 ${i+1} ${color} ${label}`} aria-pressed={i === active} title={`${label} · ${color}`} onClick={() => studio.select(i)}>
            <span className="swatch-id">{twoDigits(i+1)}{i === active && <Icon name="check"/>}</span>
            <span className="swatch-name">{label}</span>
            <span className="editor-color-value">{color}</span>
          </button>
          <button className="editor-lock" title={locks[i] ? '解除颜色锁定' : '锁定此色'} aria-label={`${locks[i] ? '解锁' : '锁定'}颜色 ${i+1}`} aria-pressed={locks[i]}
            onClick={() => update({ locks: locks.map((flag, j) => i === j ? !flag : flag) })}><Icon name={locks[i] ? 'lock' : 'unlock'}/></button>
        </div>;
      })}
    </div>
    <div className="swatch-tools row">
      <span className="active-dot" style={{ background: colors[active] }}/><strong>{r.editMode === 'linked' ? '基准色' : '当前色'} {twoDigits(active + 1)}</strong>
      <button aria-label="将当前颜色左移" title="向左移动" disabled={!canReorder(r, -1)} onClick={() => reorder(-1)}><Icon name="arrowLeft"/></button>
      <button aria-label="将当前颜色右移" title="向右移动" disabled={!canReorder(r, 1)} onClick={() => reorder(1)}><Icon name="arrowRight"/></button>
      <button onClick={() => reorder('reverse')} disabled={!canReorder(r, 'reverse')}><Icon name="reverse"/>反转</button>
      <button onClick={() => reorder('remove')} disabled={!canReorder(r, 'remove')}>{kind === 'qualitative' ? '删除' : '减一阶'}</button>
      <span className="grow"/><span className="participant-count"><strong>{scope}</strong>{locked > 0 && ` · ${locked} 色锁定`}</span>
      <button className="text-blue" onClick={groups}><Icon name={kind === 'qualitative' ? 'groups' : 'adjust'}/>{kind === 'qualitative' ? '实验组设置' : '数值映射'}</button>
    </div>
    {studio.notice && <p className="mobile-feedback" role="status">{studio.notice}</p>}
  </section>;
}
