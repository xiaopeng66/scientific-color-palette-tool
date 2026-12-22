import { useRef, useState } from 'react';
import { confirmGroupName, groupNameKey, type Recipe } from './studio-model';
import { analyzeXYNames, bindXY, defaultXYLabels, parseXY, previewXY, XY_MAX_BYTES, type XYLabels, type XYSession, type XYTable } from './xy-data';
import './chart-xy.css';

type PanelProps = {
  recipe: Recipe;
  current?: XYSession;
  apply: (recipe: Recipe, data: XYSession, sameBinding: boolean) => void;
  remove: () => void;
  close: () => void;
};
type Draft = {
  table: XYTable; recipe: Recipe; binding: string[];
  mappingBasis: ('name' | 'order' | 'manual')[]; displacedColumns: number[]; needsReview: boolean;
};

function existing(recipe: Recipe, current?: XYSession): Draft | undefined {
  if (!current) return;
  const { series, rowCount, pointCount, missingCount, xHeader, sample, xValues, yValues, displacedColumns = [] } = current;
  const table: XYTable = { columns: series, rowCount, pointCount, missingCount, xHeader, sample, xValues, yValues };
  return {
    table, recipe, binding: series.map(s => s.groupId), mappingBasis: series.map(() => 'manual'), displacedColumns,
    // The existing binding was already checked. A swap invalidates that review.
    needsReview: displacedColumns.length > 0 || analyzeXYNames(table, recipe).needsReview,
  };
}

function TablePreview({ table }: { table: XYTable }) {
  return <div className="xy-summary">
    <p><strong>{table.rowCount} 行 · {table.columns.length} 组 · {table.pointCount} 个有效点</strong> · {table.missingCount} 个缺失</p>
    <div className="xy-table" tabIndex={0} aria-label="数据样本" role="region">
      <table><thead><tr>{[table.xHeader, ...table.columns.map(c => c.sourceName)].map(name =>
        <th scope="col" title={name} key={name}>{name}</th>)}</tr></thead>
        <tbody>{table.sample.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} title={v?.toString()}>{v ?? '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <small>显示前 {table.sample.length} 行，空白 Y 值处断线，按采集顺序绘制。</small>
  </div>;
}

export function DataPanel({ recipe, current, apply, remove, close }: PanelProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState(() => existing(recipe, current));
  const [adopt, setAdopt] = useState(false);
  const [reviewed, setReviewed] = useState(true);
  const [showXYCounts, setShowXYCounts] = useState(() => current?.showXYCounts ?? false);
  const [labels, setLabels] = useState<XYLabels>(() => current ? {
    xTitle: current.xTitle, yTitle: current.yTitle, xUnit: current.xUnit, yUnit: current.yUnit,
  } : defaultXYLabels);
  const request = useRef(0);
  const groupNames = draft?.table.columns.map(column => column.sourceName.replace(/\t+/g, ' ')) ?? [];
  const normalizedHeaders = nameCounts(groupNames);
  const headerIssue = draft?.table.columns.some(column => column.sourceName.length > 24)
    ? '有列名超过组名长度上限 24 字，保留当前组名。'
    : [...normalizedHeaders.values()].some(count => count > 1) ? '列名规范化后会出现重复组名，保留当前组名。' : '';
  const clearDraft = () => { setDraft(undefined); setError(''); setLoading(false); setAdopt(false); setReviewed(true); setShowXYCounts(false); request.current++; };
  function preview(raw: string) {
    clearDraft();
    try {
      const table = parseXY(raw);
      const mapped = previewXY(recipe, table);
      setDraft({ table, ...mapped });
      setReviewed(!mapped.needsReview);
      setLabels(defaultXYLabels);
    } catch (err) { setError((err as Error).message); }
  }
  async function choose(file: File) {
    clearDraft(); setText('');
    if (file.size > XY_MAX_BYTES) return setError('文件超过 2 MiB，请缩小表格后再导入。');
    const ticket = request.current;
    setLoading(true);
    try {
      const bytes = await file.arrayBuffer();
      if (ticket === request.current) preview(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      if (ticket === request.current) { setError('无法读取文件，请确认已保存为 UTF-8 文本。'); setLoading(false); }
    }
  }
  function swap(index: number, groupId: string) {
    if (!draft) return;
    const binding = [...draft.binding];
    const other = binding.indexOf(groupId);
    if (other < 0) return;
    [binding[other], binding[index]] = [binding[index], binding[other]];
    const mappingBasis = [...draft.mappingBasis];
    mappingBasis[index] = 'manual';
    mappingBasis[other] = 'manual';
    setDraft({ ...draft, binding, mappingBasis });
    if (draft.needsReview) setReviewed(false);
    setShowXYCounts(false);
  }
  const axis = (key: keyof XYLabels, label: string) => <label>{label}
    <input aria-label={label} maxLength={key.endsWith('Unit') ? 16 : 36} value={labels[key]}
      onChange={event => setLabels({ ...labels, [key]: event.currentTarget.value })} />
  </label>;
  function submit() {
    if (!draft) return;
    const { table, binding } = draft;
    const next = adopt && !headerIssue ? { ...draft.recipe, groups: draft.recipe.groups.map(group =>
      confirmGroupName(group, groupNames[binding.indexOf(group.id)])) } : draft.recipe;
    const sameBinding = table.columns === current?.series && binding.every((groupId, index) => groupId === current.series[index].groupId);
    const session = bindXY(table, next, binding, labels, showXYCounts);
    if (draft.displacedColumns.length) session.displacedColumns = draft.displacedColumns;
    apply(next, session, sameBinding);
  }
  return <div className="stack xy-panel">
    <div className="xy-entry">
      <p>首行写列名，第一列为 X，后接 2–12 列 Y。支持 UTF-8 CSV、TSV 或复制表格，最多 2 MiB、20,000 个有效点。</p>
      <textarea rows={3} spellCheck={false} autoComplete="off" aria-label="粘贴实验数据" value={text}
        placeholder={'时间 (s)\t对照组\t处理组\n0\t1.25\t1.18\n5\t1.43\t1.51'}
        onChange={event => { clearDraft(); setText(event.currentTarget.value); }} />
      <div className="xy-tools">
        <label className="file-label">选择文件<input type="file" aria-label="选择实验数据文件" accept=".csv,.tsv,.txt"
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void choose(file); }} /></label>
        <button className="outlined" onClick={() => preview(text)} disabled={!text.trim() || loading}>预览数据</button>
        {current && <button className="text-blue" onClick={remove}>移除数据</button>}
      </div>
      {loading && <p role="status">正在读取文件…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    {draft && <>
      <TablePreview table={draft.table}/>
      <section className="xy-map">
        <h3>数据列与实验组</h3>
        {recipe.kind !== 'qualitative' && <p className="xy-note">应用后切换到类别型，沿用现有色值与锁定。</p>}
        {draft.recipe.groups.some(group => group.nameNeedsConfirmation) && <p className="xy-note">导入时发现重复组名。请在实验组设置中核对{!headerIssue && '，或勾选“采用列名作为组名”'}，以恢复配色库的同名匹配。</p>}
        {recipe.colors.length !== draft.recipe.colors.length && <p className="xy-note">应用后由 {recipe.colors.length} 组调整为 {draft.recipe.colors.length} 组，保留锁定组。</p>}
        {draft.displacedColumns.length > 0 && <div className="xy-displaced xy-note" role="status">
          <strong>缩减组数时优先保留了锁定组或指定的实验组，以下列的同名组未保留。请核对对应关系。</strong>
          {draft.displacedColumns.map(index => {
            const group = draft.recipe.groups.find(g => g.id === draft.binding[index])!;
            return <p key={index}>第 {index + 2} 列「{draft.table.columns[index].sourceName}」现对应「{group.name}」</p>;
          })}
        </div>}
        <small>名称按 NFC 与空白规范化后，只有唯一且已确认的名称才自动匹配；其他列按剩余组顺序对应。修改对应关系会交换两列的实验组。</small>
        <div className="xy-pairs">{draft.table.columns.map((column, index) => {
          const id = draft.binding[index];
          const i = draft.recipe.groups.findIndex(group => group.id === id);
          return <label key={column.sourceName} className="xy-binding">
            <span title={column.sourceName}>{column.sourceName}<small>{column.count} 点 · {draft.mappingBasis[index] === 'name' ? '唯一同名' : draft.mappingBasis[index] === 'manual' ? '手动指定' : '按序对应'}</small></span>
            <i style={{ background: draft.recipe.colors[i] }} />
            <select aria-label={`第 ${index + 2} 列对应实验组`} value={id} onChange={event => swap(index, event.currentTarget.value)}>
              {draft.recipe.groups.map((group, j) => <option key={group.id} value={group.id}>{group.name}{draft.recipe.locks[j] ? ' · 锁定' : ''}</option>)}
            </select>
          </label>;
        })}</div>
        <label className="xy-adopt"><input type="checkbox" checked={adopt} disabled={!!headerIssue} aria-label="采用列名作为组名"
          onChange={event => setAdopt(event.currentTarget.checked)} />采用列名作为组名</label>
        <small>{headerIssue || (adopt ? '采用的列名会成为组名，随方案保存和导出。' : '默认保留现有组名。')}
          {adopt && draft.table.columns.some(column => column.sourceName.includes('\t')) && '组名中的连续制表符会替换为一个空格。'}</small>
        {draft.needsReview && <label className="xy-adopt xy-review"><input type="checkbox" aria-label="已核对列与实验组对应关系" required
          checked={reviewed} onChange={event => setReviewed(event.currentTarget.checked)} />我已核对所有数据列与实验组的对应关系（必选）</label>}
        <label className="xy-adopt"><input type="checkbox" aria-label="图例显示每组 n" checked={showXYCounts} disabled={draft.recipe.settings.legend === 'none'}
          onChange={event => setShowXYCounts(event.currentTarget.checked)} />图例显示每组 n</label>
        <small>{draft.recipe.settings.legend === 'none' ? '论文版式中已关闭图例；开启图例后才能显示每组有效点数。' : 'n 为该组实际绘制的有效点数，不代表独立重复次数。更换数据或调整列映射后需重新启用。'}</small>
      </section>
      <div className="xy-axes">
        <label>图型<select value={draft.recipe.chartKind} aria-label="本机数据图型" onChange={event => setDraft({
          ...draft, recipe: { ...draft.recipe, chartKind: event.currentTarget.value === 'line' ? 'line' : 'scatter' },
        })}><option value="line">多组折线</option><option value="scatter">散点图</option></select></label>
        {axis('xTitle', 'X 轴标题')}{axis('xUnit', 'X 轴单位')}{axis('yTitle', 'Y 轴标题')}{axis('yUnit', 'Y 轴单位')}
      </div>
    </>}
    <small>观测值仅在本页使用，刷新或移除即清除。导出的本机图包含坐标与曲线，可据图估读数值。</small>
    <div className="actions"><button onClick={close}>取消</button><button className="primary" disabled={!draft || loading || !!(draft?.needsReview && !reviewed)} onClick={submit}>应用数据</button></div>
  </div>;
}

function nameCounts(names: readonly string[]) {
  const counts = new Map<string, number>();
  names.forEach(name => {
    const key = groupNameKey(name);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return counts;
}
