import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { familyLabels, importWork, libraryRecipe, newEntry, nextPaletteName, restoreLibrary, updateLibraryItem, type SavedPalette } from './saved-palettes';
import { asText, groupNameKey, namedAlignment, protectedCandidate, type Recipe } from './studio-model';
import type { Studio } from './use-studio';
import { MiniStrip, download } from './ui';
import { sameSource, type LibraryState } from './use-palette-library';
import { ImportEncodingError, readImportFile } from './import-limits';

export type LibraryProps = LibraryState & {
  studio: Studio; close: () => void;
  compare: (id: string) => void; notify: (text: string) => void;
  recent: string[]; remember: (id: string) => void;
};
type PaletteEditDraft = { source: SavedPalette; name: string; project: string; baseName: string; baseProject: string };

// Name and project edits can merge, but a reused ID must never redirect an open draft.
function sameVersion(selected: SavedPalette, latest: SavedPalette) {
  return sameSource({ ...selected, name: latest.name }, latest);
}

export function LibraryStatus({ snapshot, stale, busy, error, refresh }: LibraryState) {
  const unavailable = snapshot.readError === 'storage';
  if (!stale && !unavailable && !snapshot.damaged && !error) return null;
  return <div role="alert" className="library-warning">
    {stale ? '其他页面已更新配色库。请刷新配色库，核对后再提交。'
      : unavailable ? '无法读取配色库。请检查浏览器的本地存储权限。'
      : snapshot.damaged ? `配色库异常，可读 ${snapshot.validCount} 条，${snapshot.readError ? '原文格式有误' : `异常 ${snapshot.invalidCount} 条`}。已暂停写入。请在「我的配色」中备份并修复。` : error}
    {snapshot.damaged && error && <div>{error}</div>}
    {(stale || unavailable) && <button type="button" className="outlined" disabled={busy} onClick={refresh}>刷新配色库</button>}
  </div>;
}

export function SavePanel(props: LibraryProps) {
  const { studio, entries, save, close, remember, stale, busy, snapshot } = props;
  const [selection, setSelection] = useState<SavedPalette>();
  const [draftName, setName] = useState<string>();
  const [draftProject, setProject] = useState<string>();
  // Backup order need not be chronological. Keep each family's place while choosing its latest version.
  const latestByFamily = new Map<string, SavedPalette>();
  for (const item of entries) {
    const key = item.family ?? item.id;
    const latest = latestByFamily.get(key);
    if (!latest || (item.version ?? 1) > (latest.version ?? 1)) latestByFamily.set(key, item);
  }
  const families = [...latestByFamily.values()];
  const familyLabel = familyLabels(entries);
  const parent = selection && families.find(item => sameVersion(selection, item));
  const missing = !!selection && !parent;
  const name = draftName ?? (parent ?? selection)?.name ?? nextPaletteName(entries, studio.r.name);
  const project = draftProject ?? (parent ?? selection)?.project ?? '';
  const exhausted = parent?.version === Number.MAX_SAFE_INTEGER;
  const blocked = busy || stale || snapshot.damaged || !!snapshot.readError || missing || exhausted;
  return <form className="stack" onSubmit={async e => {
    e.preventDefault();
    if (blocked || !asText(name)) return;
    const item = newEntry(studio.work, name, project, entries, parent);
    if (await save([item, ...entries], `已保存 ${item.name} · v${item.version}`)) {
      studio.markSaved(item.name, item.version!); remember(item.id); close();
    }
  }}>
    <MiniStrip colors={studio.r.colors}/>
    <LibraryStatus {...props}/>
    {missing && <p role="alert">所选版本已更改或移除，请重新选择保存方式。</p>}
    {exhausted && <p role="alert">版本号已达上限，请新建独立方案。</p>}
    {(entries.length > 0 || missing) && <label>保存方式<select value={missing ? 'missing' : parent ? `version:${parent.id}` : ''} disabled={busy} onChange={e => {
      setSelection(families.find(p => `version:${p.id}` === e.target.value));
      if (!missing) { setName(undefined); setProject(undefined); }
    }}>{missing && <option disabled value="missing">请选择保存方式</option>}<option value="">新建独立方案</option>{families.map(p => <option value={`version:${p.id}`} key={p.id}>新增版本 · {p.name} {p.project}{familyLabel(p)}</option>)}</select></label>}
    <label>配色名称<input autoFocus disabled={busy} maxLength={40} required value={name} onChange={e => setName(e.target.value)}/></label>
    <label>课题或论文<input disabled={busy} placeholder="可选，例如 薄膜光谱研究" maxLength={40} value={project} onChange={e => setProject(e.target.value)} list="projects"/></label>
    <datalist id="projects">{[...new Set(entries.map(p => p.project).filter(Boolean))].map(p => <option key={p} value={p}/>)}</datalist>
    <p>保存在此浏览器，可在“我的配色”中批量备份。</p>
    <div className="actions"><button className="primary" disabled={blocked || !asText(name)}>保存方案</button></div>
  </form>;
}

export function ImportPanel({ studio, close }: Pick<LibraryProps, 'studio'|'close'>) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  return <form className="stack" onSubmit={e => {
    e.preventDefault();
    if (reading || !text.trim()) return;
    try { const { recipe, sourceOrigin } = importWork(text, studio.r.kind); studio.load(recipe, sourceOrigin); close(); }
    catch (err) { setError((err as Error).message); }
  }}>
    <label>导入 HEX 或方案 JSON<textarea aria-label="导入配色色值" rows={6} placeholder="#205687, #CB5A28, #398B90" value={text} onChange={e => {
      request.current++; setReading(false); setText(e.target.value); setError('');
    }}/></label>
    <input aria-label="选择配色文件" type="file" accept=".json,.txt" onChange={async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      const ticket = ++request.current;
      setReading(true); setText(''); setError('');
      try {
        const value = await readImportFile(file, 'palette');
        if (ticket !== request.current) return;
        setText(value);
        if (!value.trim()) setError('文件为空，请选择含有配色的文件。');
      } catch (reason) {
        if (ticket === request.current) setError(reason instanceof RangeError || reason instanceof ImportEncodingError
          ? reason.message : '读取失败，请重新选择文件。');
      } finally {
        if (ticket === request.current) setReading(false);
      }
    }}/>
    {reading && <p role="status">正在读取配色文件…</p>}
    <p>可粘贴 2–12 个 HEX 色值，配色文件最多 1 MiB。配色库整库备份请在“我的配色”中恢复。</p>
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button className="primary" disabled={reading || !text.trim()}>导入配色</button></div>
  </form>;
}

function GroupReuse({ current, source, blocked, back, apply }: {
  current: Recipe; source: Recipe; blocked: boolean; back: () => void; apply: (colors: string[], count: number) => void;
}) {
  const automatic = namedAlignment(current, source);
  const [links, setLinks] = useState(automatic);
  const colors = links.map((j, i) => current.locks[i] || j < 0 ? current.colors[i] : source.colors[j]);
  const changes = colors.filter((c,i) => current.colors[i] !== c).length;
  const unmatched = links.filter((j,i) => j < 0 && !current.locks[i]).length;
  const chosen = links.filter(i => i >= 0);
  const conflicts = new Set(chosen).size !== chosen.length;
  const candidate = protectedCandidate(colors, current, 'exact');
  return <div className="reuse-panel stack">
    <div className="row"><button className="outlined" onClick={back}><Icon name="arrowLeft"/>返回</button><h3>从 {source.name} 复用组色</h3></div>
    <p>只自动匹配双方唯一同名的组。锁定组保留原色并占用同名来源。互换来源时，先把原匹配改为“保留原色”。</p>
    {[...current.groups, ...source.groups].some(g => g.nameNeedsConfirmation) && <p role="status">导入时有重复组名。请手动指定这些组的来源，或在实验组设置中确认名称。</p>}
    <div className="reuse-table">
      <div className="reuse-row"><span>当前实验组</span><span>来源实验组</span><span>调整后</span></div>
      {current.groups.map((group, i) => {
        const selected = links[i];
        const label = current.locks[i] ? '已锁定' : selected < 0 ? '未匹配' : automatic[i] === selected ? '唯一同名' : '手动';
        return <div key={group.id} className="reuse-row">
          <div><i style={{ background:current.colors[i] }}/><span>{group.name}<small>{label}</small></span></div>
          <select aria-label={`实验组 ${i+1} 的来源`} value={selected} disabled={blocked || current.locks[i]}
            onChange={event => setLinks(links.map((j,k) => i === k ? Number(event.target.value) : j))}>
            <option value={-1}>保留原色</option>
            {source.groups.map((g,j) => {
              const occupied = selected !== j && links.includes(j);
              // A same-number source with a different name must be chosen explicitly.
              // Keep it unavailable while a named match is active; choosing “保留原色”
              // first makes the manual reassignment intentional and visible.
              const sameNumber = selected >= 0 && selected !== j && g.id === group.id && groupNameKey(g.name) !== groupNameKey(group.name);
              const disabled = occupied || sameNumber;
              return <option key={g.id} value={j} disabled={disabled}>{g.name}{occupied ? ' · 已占用' : sameNumber ? ' · 需手动' : g.nameNeedsConfirmation ? ' · 重名' : ''}</option>;
            })}
          </select>
          <div><i style={{ background:colors[i] }}/><code>{colors[i]}</code></div>
        </div>;
      })}
    </div>
    <div className="actions"><p role="status">{conflicts ? '来源重复，请重新分配。' : candidate.notice || `${changes} 组将变色 · ${unmatched} 组未匹配`}</p>
      <button className="primary" disabled={blocked || !changes || conflicts || !candidate.colors} onClick={() => apply(colors,changes)}>应用组色</button></div>
  </div>;
}

function RepairLibrary({ snapshot, entries, busy, save, setFileReading }: LibraryState) {
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [replacement, setReplacement] = useState<SavedPalette[]>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const next = replacement ?? entries;
  if (snapshot.raw === null) return null;
  return <section className="stack library-repair" aria-label="修复配色库">
    <div className="row library-actions">
      <button className="outlined" onClick={() => {
        download(new Blob([snapshot.raw!], { type: 'text/plain;charset=utf-8' }), 'scientific-palette-library-original.txt');
        setDownloaded(true);
      }}><Icon name="download"/>下载原始备份</button>
      <label className="file-label">选择修复用备份<input type="file" accept=".json" disabled={reading || busy} onChange={async event => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        event.currentTarget.value = '';
        setConfirmed(false); setReading(true); setFileReading(true); setError(''); setReplacement(undefined);
        try { setReplacement(restoreLibrary(await readImportFile(file, 'library'), entries)); }
        catch (reason) { setError((reason as Error).message); }
        finally { setReading(false); setFileReading(false); }
      }}/></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {next.length > 0 ? <>
      <p>重建时保留 {entries.length} 条可读记录{replacement ? `，从备份追加 ${next.length - entries.length} 条` : ''}。异常内容只留在原始备份中。</p>
      <label><input type="checkbox" disabled={busy || reading || !downloaded || !!error} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/> 我已保存原始备份，同意用这 {next.length} 条记录重建配色库</label>
      <button className="outlined" disabled={!confirmed || !downloaded || busy || reading || !!error} onClick={() => void save(next, `已重建配色库，共 ${next.length} 条`, 'repair')}>确认重建配色库</button>
    </> : <p>没有可直接恢复的记录，重建时保留 0 条可读记录。{!downloaded && '请先下载原始备份。'}请选择一份有效的配色库 JSON。</p>}
  </section>;
}

export function PaletteLibrary(props: LibraryProps) {
  const { entries, close, save, undo, studio, compare, notify, recent, remember, busy, stale, snapshot, setFileReading, canUseSource } = props;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('最近保存');
  const [project, setProject] = useState('');
  const [edit, setEdit] = useState<PaletteEditDraft>();
  const [reuse, setReuse] = useState<SavedPalette>();
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState<string>();
  const [reading, setReading] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => {
    if (!edit) return;
    const latest = entries.find(item => sameVersion(edit.source, item));
    if (!latest) return;
    setEdit(current => {
      if (!current || current.source !== edit.source) return current;
      const nameDirty = asText(current.name) !== current.baseName;
      const projectDirty = asText(current.project) !== current.baseProject;
      const latestProject = latest.project ?? '';
      return {
        ...current,
        name: nameDirty ? current.name : latest.name,
        project: projectDirty ? current.project : latestProject,
        baseName: nameDirty ? current.baseName : latest.name,
        baseProject: projectDirty ? current.baseProject : latestProject,
      };
    });
  }, [entries, edit?.source]);
  useEffect(() => {
    if (project && !entries.some(item => item.project === project)) setProject('');
  }, [entries, project]);
  const sourceBlocked = busy || reading || stale || snapshot.readError === 'storage';
  const blocked = busy || stale || snapshot.damaged || !!snapshot.readError;
  const [family, setFamily] = useState('');
  const familyLabel = familyLabels(entries);
  useEffect(() => {
    if (family && !entries.some(item => (item.family ?? item.id) === family)) setFamily('');
  }, [entries, family]);
  const projects = [...new Set(entries.map(p => p.project).filter(Boolean))];
  const editedCurrent = edit && entries.find(item => sameVersion(edit.source, item));
  const items = entries.filter(p => p === editedCurrent || `${p.name} ${p.project ?? ''}`.toLowerCase().includes(search.toLowerCase().trim()) &&
    (!family || (p.family ?? p.id) === family) && (!project || p.project === project) && (filter !== '已收藏' || p.favorite) &&
    (filter !== '最近使用' || recent.includes(p.id)))
    .sort((a,b) => filter === '最近使用' ? recent.indexOf(a.id) - recent.indexOf(b.id) : (b.savedAt ?? 0) - (a.savedAt ?? 0));
  const dirtyName = !!edit && asText(edit.name) !== edit.baseName;
  const dirtyProject = !!edit && asText(edit.project) !== edit.baseProject;
  const nameConflict = !!edit && !!editedCurrent && dirtyName && editedCurrent.name !== edit.baseName && editedCurrent.name !== asText(edit.name);
  const projectConflict = !!edit && !!editedCurrent && dirtyProject && (editedCurrent.project ?? '') !== edit.baseProject && (editedCurrent.project ?? '') !== asText(edit.project);
  async function commit(next: SavedPalette[], text: string) {
    setMessage('');
    notify('');
    return save(next,text);
  }
  async function restore(text: string) {
    const next = restoreLibrary(text, entries);
    const saved = await commit(next, `已追加恢复 ${next.length - entries.length} 套，原记录已保留`);
    setRetry(saved ? undefined : text);
  }
  if (reuse) return <div className="stack">
    <LibraryStatus {...props}/>
    {sameSource(reuse, entries.find(p => p.id === reuse.id)) ?
      <GroupReuse current={studio.r} source={libraryRecipe(reuse)} blocked={sourceBlocked} back={() => setReuse(undefined)} apply={(colors,count) => {
        if (!canUseSource()) return;
        studio.update({ colors, linkRule: 'preserve' }); remember(reuse.id); close(); notify(`已更新 ${count} 个实验组的颜色`);
      }}/> : <div className="stack">
        <p role="alert">来源方案已更改或移除，请返回配色库重新选择。</p>
        <button className="outlined" onClick={() => setReuse(undefined)}><Icon name="arrowLeft"/>返回</button>
      </div>}
  </div>;
  return <div className="stack">
    <LibraryStatus {...props}/>
    {snapshot.damaged && !stale && snapshot.readError !== 'storage' && <RepairLibrary key={snapshot.raw} {...props}/>}
    <div className="filters">
      <input type="search" aria-label="搜索我的配色" placeholder="搜索配色或课题" value={search} onChange={e => setSearch(e.target.value)}/>
      <select aria-label="课题分类" value={project} onChange={e => setProject(e.target.value)}><option value="">全部课题</option>{projects.map(p => <option key={p}>{p}</option>)}</select>
      <select aria-label="收藏筛选" value={filter} onChange={e => setFilter(e.target.value)}><option>最近保存</option><option>最近使用</option><option>已收藏</option></select>
    </div>
    <div className="library-actions row">
      <button className="outlined" disabled={sourceBlocked || !entries.length} onClick={() => {
        if (!canUseSource()) return;
        download(new Blob([JSON.stringify({ schemaVersion: 2, palettes: entries }, null, 2)], { type: 'application/json' }), 'scientific-palette-library.json');
      }}><Icon name="download"/>{snapshot.damaged ? '备份可读记录' : '备份全部'}</button>
      <label className="outlined file-label"><Icon name="upload"/>恢复备份<input type="file" accept=".json" aria-label="恢复备份" disabled={blocked || reading} onChange={async e => {
        const file = e.target.files?.[0]; if (!file) return; e.target.value = '';
        const ticket = ++request.current;
        setReading(true); setFileReading(true); setRetry(undefined); setMessage(''); notify('');
        try {
          const text = await readImportFile(file, 'library');
          if (ticket === request.current) await restore(text);
        } catch (err) { setMessage((err as Error).message); }
        finally { setReading(false); setFileReading(false); }
      }}/></label>
      {retry && <button className="outlined" disabled={blocked || reading} onClick={() => void restore(retry)}>重试恢复</button>}
      <button disabled={!undo || blocked} onClick={() => { setMessage(''); notify(''); void undo?.(); }}>撤销库操作</button>
      {family && <button className="text-blue" onClick={() => setFamily('')}>显示全部版本组</button>}
    </div>
    {!stale && (reading || message) && <p role="status">{reading ? '正在读取备份…' : message}</p>}
    {!items.length && !snapshot.damaged && !snapshot.readError && <p>{entries.length ? '未找到符合条件的配色。' : '还没有本地方案。可在工作台保存当前配色，或恢复配色库备份。'}</p>}
    {items.map(p => <article className="saved-row" key={p.id}>
      {edit && p === editedCurrent ? <form className="filters" onSubmit={async e => {
        e.preventDefault();
        if (blocked || reading || !asText(edit.name) || !sameVersion(edit.source, p)) return;
        const name = dirtyName ? asText(edit.name) : p.name;
        const project = dirtyProject ? asText(edit.project) : p.project ?? '';
        if (name === p.name && project === (p.project ?? '')) { setEdit(undefined); return; }
        const next = entries.map(item => item.id === p.id ? { ...item, name, project } : item);
        if (await commit(next,'已更新配色信息')) setEdit(undefined);
      }}><input aria-label="名称" disabled={busy} value={edit.name} maxLength={40} onChange={e => setEdit({ ...edit, name: e.target.value })}/>
        <input aria-label="课题" disabled={busy} placeholder="课题或论文" value={edit.project} maxLength={40} onChange={e => setEdit({ ...edit, project: e.target.value })}/>
        {editedCurrent && (nameConflict || projectConflict) && <p role="status" className="draft-conflict">库中最新记录为“{editedCurrent.name}”（{editedCurrent.project || '未分类'}）。合并时，会用输入框中的内容更新你改过的字段。</p>}
        <button className="primary" disabled={blocked || reading || !asText(edit.name)}>{nameConflict || projectConflict ? '合并我的修改' : '确定'}</button><button type="button" disabled={busy} onClick={() => setEdit(undefined)}>取消</button></form> : <>
        <div className="row"><button className="favorite" disabled={blocked || reading} aria-pressed={!!p.favorite} aria-label={`收藏 ${p.name}`} onClick={() => commit(entries.map(q => p.id === q.id ? { ...p, favorite: !p.favorite } : q),p.favorite ? '已取消收藏' : '已收藏')}><Icon name="star"/></button>
        <strong>{p.name}</strong><span>v{p.version ?? 1}</span><small>{p.project || '未分类'}{familyLabel(p)}</small><span className="grow"/>
        <button className="primary" disabled={sourceBlocked} onClick={() => { if (!canUseSource()) return; studio.load(libraryRecipe(p), p.origin); remember(p.id); close(); notify(`已载入 ${p.name}`); }}>载入</button></div>
        <MiniStrip colors={p.colors}/>
        <div className="row library-actions">
          <button disabled={sourceBlocked || p.kind !== studio.r.kind || (p.kind !== 'qualitative' && p.colors.length !== studio.r.colors.length)} title={p.kind === 'qualitative' ? '按唯一同名实验组对比' : '对比同类型、同数量的色阶'} onClick={() => { if (canUseSource()) compare(p.id); }}>对比</button>
          {p.kind === 'qualitative' && studio.r.kind === 'qualitative' && <button disabled={sourceBlocked} onClick={() => { if (canUseSource()) setReuse(p); }}>复用组色</button>}
          <button disabled={busy || reading} onClick={() => { setFamily(p.family ?? p.id); setFilter('最近保存'); setSearch(''); setProject(''); }}>版本历史</button>
          <button disabled={blocked || reading || !!edit} onClick={() => setEdit({ source: p, name: p.name, baseName: p.name, project: p.project ?? '', baseProject: p.project ?? '' })}>改名与分类</button>
          <button disabled={blocked || reading} onClick={() => { const r = libraryRecipe(p); void commit([newEntry({ recipe: r, origin: p.origin ?? r }, nextPaletteName(entries,p.name), p.project ?? '', entries),...entries], '已复制配色'); }}>复制</button>
          <button disabled={blocked || reading} onClick={() => commit(updateLibraryItem(entries,p.id,null),'已移除配色，可撤销恢复')}>移除</button>
        </div>
      </>}
    </article>)}
    {edit && !editedCurrent && <section className="stack saved-row" aria-label="保留改名草稿">
      <p role="alert">这条配色已在其他页面更改或移除。草稿仍保留，请复制需要的内容或取消。</p>
      <label>待提交名称<input readOnly value={edit.name}/></label>
      <label>待提交课题<input readOnly value={edit.project}/></label>
      <div className="row"><button className="outlined" onClick={async () => {
        try { await navigator.clipboard.writeText(JSON.stringify({ name: edit.name, project: edit.project })); notify('改名草稿已复制'); }
        catch { setMessage('请从草稿输入框中选中并复制内容。'); }
      }}>复制改名草稿</button><button onClick={() => setEdit(undefined)}>取消草稿</button></div>
    </section>}
  </div>;
}
