// 第一百二十六輪批次 HA 組：模擬雲端硬碟（`Drive` 進階服務 v3、文件匯出、DriveApp 讀純文字檔）。
//
// 只回傳 `fields` 寫明的欄位：正式的服務亦是這樣，漏寫欄位時測試會變紅。
// 每次呼叫記在 calls；建立及更新檔案時，擁有人和最後修改的人是 me（部署帳戶）。

function pick(obj, fields) {
  const inner = /^(?:.*,)?files\((.*)\)$/.exec(fields);
  const names = (inner ? inner[1] : fields).replace(/\([^)]*\)/g, '').split(',').map((x) => x.trim());
  const out = {};
  names.forEach((n) => { if (obj[n] !== undefined) out[n] = JSON.parse(JSON.stringify(obj[n])); });
  return out;
}

function makeDrive(g, me) {
  const d = { files: {}, calls: [], me: me, n: 0, loose: false, fail: {}, beforeGet: null };
  const clock = () => new Date(Date.now()).toISOString();
  const call = (name, args) => { d.calls.push({ name: name, args: args }); if (d.fail[name]) throw new Error(d.fail[name]); };
  const need = (id) => { const f = d.files[id]; if (!f) throw new Error('File not found: ' + id); return f; };
  const user = (mail) => ({ emailAddress: mail });
  // 加一個檔案；ago＝多少分鐘之前建立
  d.add = (o) => {
    const id = o.id || 'file-' + (++d.n);
    const at = new Date(Date.now() - (o.ago || 0) * 60000).toISOString();
    d.files[id] = Object.assign({ id: id, mimeType: 'application/vnd.google-apps.document', trashed: false, ownedByMe: (o.owner || me) === me, parents: [o.parent || 'root-id'], createdTime: at,
      modifiedTime: at, owners: [user(o.owner || me)], lastModifyingUser: user(o.editor || o.owner || me), text: o.text || '',
      permissions: [{ id: 'perm-owner', type: 'user', role: 'owner', emailAddress: o.owner || me }], webViewLink: 'https://drive.example.invalid/' + id }, o.set || {}, { name: o.name });
    return d.files[id];
  };
  // 之後有人修改
  d.edit = (id, text, by, ago) => Object.assign(need(id), { text: text, lastModifyingUser: user(by || d.files[id].owners[0].emailAddress), modifiedTime: new Date(Date.now() - (ago || 0) * 60000 + (++d.n)).toISOString() });
  d.count = (name) => d.calls.filter((c) => c.name === name).length;
  d.add({ id: 'root-id', name: 'root', set: { mimeType: 'application/vnd.google-apps.folder', parents: [] } });
  d.add({ id: 'main-folder', name: '職事表', set: { mimeType: 'application/vnd.google-apps.folder' } });
  d.add({ id: 'main-sheet', name: '主試算表', parent: 'main-folder' });

  g.Drive = {
    Files: {
      get: (id, o) => { call('Files.get', [id, o]); if (d.beforeGet) d.beforeGet(id); return pick(need(id === 'root' ? 'root-id' : id), o.fields); },
      list: (o) => {
        call('Files.list', [o]);
        const place = /'([^']+)' in parents/.exec(o.q)[1]; const parent = place === 'root' ? 'root-id' : place;
        const mine = /'me' in owners/.test(o.q);
        const since = (/createdTime > '([^']+)'/.exec(o.q) || [])[1] || '';
        const kinds = (o.q.match(/mimeType = '([^']+)'/g) || []).map((x) => /'([^']+)'/.exec(x)[1]);
        const hits = Object.values(d.files).filter((f) => f.parents.indexOf(parent) !== -1 && (!mine || (f.owners || []).some((x) => x.emailAddress === me)) && (d.loose || (!(/trashed = false/.test(o.q) && f.trashed) && f.createdTime > since && (!kinds.length || kinds.indexOf(f.mimeType) !== -1))))
          .sort((a, b) => (a.createdTime < b.createdTime ? -1 : 1));
        const from = Number(o.pageToken || 0); const size = d.page || o.pageSize || 100;
        return { files: hits.slice(from, from + size).map((f) => pick(f, o.fields)), nextPageToken: from + size < hits.length && /nextPageToken/.test(o.fields) ? String(from + size) : undefined };
      },
      create: (res, media, o) => { call('Files.create', [res, media, o]); const f = d.add({ name: res.name, parent: (res.parents || [])[0], text: media ? media.data : '', set: { mimeType: res.mimeType, writersCanShare: res.writersCanShare } }); return pick(f, (o || {}).fields || 'id'); },
      update: (res, id, media, o) => { call('Files.update', [res, id, media, o]); const f = need(id); Object.assign(f, res); if (o && o.addParents) f.parents = f.parents.filter((p) => String(o.removeParents || '').split(',').indexOf(p) === -1).concat([o.addParents]); if (media) f.text = d.garble ? d.garble(media.data) : media.data; f.lastModifyingUser = user(me); f.modifiedTime = clock(); return pick(f, (o || {}).fields || 'id'); }
    },
    Permissions: {
      create: (res, id, o) => { call('Permissions.create', [res, id, o]); const f = need(id); f.permissions.push(Object.assign({ id: 'perm-' + (++d.n) }, res)); return {}; },
      update: (res, id, pid) => { call('Permissions.update', [res, id, pid]); Object.assign(need(id).permissions.filter((p) => p.id === pid)[0], res); return {}; },
      remove: (id, pid) => { call('Permissions.remove', [id, pid]); const f = need(id); f.permissions = f.permissions.filter((p) => p.id !== pid); }
    }
  };
  const blob = (id) => ({ getDataAsString: () => need(id).text });
  const driveApp = g.DriveApp;
  g.DriveApp = { getFileById: (id) => (d.files[id] ? { getBlob: () => blob(id) } : driveApp.getFileById(id)) };
  g.UrlFetchApp = { fetch: (url) => {
    const id = /document\/d\/([^/]+)\/export\?format=txt$/.exec(url)[1];
    d.calls.push({ name: 'export', args: [id] });
    return { getResponseCode: () => (d.files[id] && !d.files[id].trashed ? 200 : 404), getBlob: () => ({ getDataAsString: () => '\ufeff' + need(id).text.replace(/\n/g, '\r\n') }) };
  } };
  return d;
}

module.exports = { makeDrive };
