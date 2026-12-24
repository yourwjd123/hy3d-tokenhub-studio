"use strict";

const HY_FLASH = "hy-3d-3.6-flash";
const HY_RATE_CHANGE = Date.parse("2026-12-08T00:00:00+08:00");
const hyCreditsToCents = credits => credits * 12;
const yuan = cents => "¥"+(cents/100).toFixed(2);

function hyQuote({model,mode,generation,resolution,faces,pbr,format}, now = Date.now()) {
  const multi = ["multi","localMulti"].includes(mode);
  if (model === HY_FLASH) {
    const label = mode === "text" ? "文字" : multi ? "多视图" : "单图";
    const white = generation === "Geometry";
    return [["Flash · "+label+(white ? "白模" : "贴图 "+resolution.toUpperCase()),
      (white ? 10 : 25) + (mode === "text" ? 5 : 0)]];
  }
  if (model === "hy-3d-3.6") {
    const next = now >= HY_RATE_CHANGE;
    const input = multi ? "多视图" : mode === "text" ? "文字" : "单图";
    const textured = generation !== "Geometry";
    const points = next
      ? textured ? (resolution === "8k" ? 60 : 45) + (mode === "text" ? 5 : 0)
                 : mode === "text" ? 30 : 25
      : (textured ? 55 : 25) + (multi || mode === "text" ? 20 : 0);
    const label = input + (textured ? "带贴图 · "+resolution.toUpperCase() : "白模");
    return [[label,points]];
  }
  const steps = [[{Normal:"普通贴图",LowPoly:"低模",Geometry:"白模",Sketch:"草图"}[generation],
    {Normal:20,LowPoly:25,Geometry:15,Sketch:25}[generation]]];
  if (multi) steps.push(["多视图",10]);
  if (generation !== "Geometry" && pbr) steps.push(["PBR 材质",10]);
  if (generation !== "LowPoly" && faces !== "") steps.push(["指定面数",10]);
  if (format) steps.push(["指定输出格式",5]);
  return steps;
}

const TASK_HISTORY_KEY = "hy3d-tokenhub-studio.history";
const TASK_HISTORY_LIMIT = 200;
const TASK_HISTORY_BYTES = 900_000;

function resultTime(value) {
  const parsed = typeof value === "number" ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 8.64e15 ? parsed : null;
}

function tripoCostCents(data) {
  if (typeof data.cost_amount === "string" && /^\d{1,9}(\.\d{1,2})?$/.test(data.cost_amount))
    return Math.round(Number(data.cost_amount)*100);
  return Number.isFinite(data.credits_consumed) && data.credits_consumed >= 0
    ? Math.round(data.credits_consumed*7) : null;
}

function checkedHistoryItem(entry) {
  if (!entry || !["hy","tripo"].includes(entry.provider) ||
      typeof entry.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(entry.id)) return null;
  if (entry.provider === "hy" && !/^hy-3d-3\.(?:[01]|6(?:-flash)?)$/.test(entry.model)) return null;
  const short = (value,max) => typeof value === "string" ? value.slice(0,max) : "";
  const timestamp = value => typeof value === "number" ? resultTime(value) : null;
  const cents = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const assets = (Array.isArray(entry.assets) ? entry.assets : []).slice(0,32)
    .flatMap(asset => {
      if (!asset || typeof asset.url !== "string" || asset.url.length > 8192) return [];
      const url = safeAssetUrl(asset.url);
      const extension = /^[a-zA-Z0-9]{1,8}$/.test(asset.extension || "") ? asset.extension : undefined;
      return url ? [{type:short(asset.type,80)||"asset",url,extension}] : [];
    });
  return {
    provider:entry.provider,id:entry.id,model:short(entry.model,80),type:short(entry.type,80),
    created:timestamp(entry.created),updated:timestamp(entry.updated),expires:timestamp(entry.expires),
    estimate:cents(entry.estimate),actual:cents(entry.actual),assets,expired:entry.expired === true
  };
}

function initTaskHistory(refreshTask) {
  const rows = new Map();
  const refreshing = new Set();
  let visibleCount = 20;
  const rowKey = entry => [entry.provider,entry.model && entry.provider === "hy" ? entry.model : "",entry.id].join(":");
  const timeLabel = timestamp => new Date(timestamp).toLocaleString();
  const sorted = () => Array.from(rows.values()).sort((a,b) => (b.updated || 0) - (a.updated || 0));

  function node(tag,text,cls) {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    if (cls) result.className = cls;
    return result;
  }

  function render() {
    const provider = $("historyFilter").value;
    const filtered = sorted().filter(row => provider === "all" || row.provider === provider);
    const listing = $("historyList");
    listing.replaceChildren();
    $("historyCount").textContent = filtered.length ? `${filtered.length} 条记录` : "暂无产物记录";
    $("historyMore").hidden = filtered.length <= visibleCount;
    for (const entry of filtered.slice(0,visibleCount)) {
      const row = node("div",null,"asset history-entry");
      const info = node("div",null,"stack");
      const product = entry.provider === "hy" ? "混元 " + entry.model.replace("hy-3d-","") : "Tripo";
      info.append(node("strong", [product,entry.provider === "tripo" && entry.model,entry.type].filter(Boolean).join(" · ")));
      info.append(node("small","任务 "+entry.id+" · "+timeLabel(entry.created || entry.updated)));
      const knownExpired = entry.expired || (entry.expires !== null && entry.expires <= Date.now());
      const note = [];
      if (entry.actual !== null) note.push("实际扣费 "+yuan(entry.actual));
      else if (entry.estimate !== null) note.push("提交时估价 "+yuan(entry.estimate));
      if (knownExpired) note.push("云端产物已过期");
      else if (entry.expires !== null) note.push("产物保留至 "+timeLabel(entry.expires));
      if (entry.provider === "hy" && entry.created && entry.created + 86_400_000 <= Date.now())
        note.push("已超过 24 小时查询期，原链接以实际可用性为准");
      if (note.length) info.append(node("small",note.join(" · ")));
      const rowActions = node("div",null,"actions");
      const refresh = node("button","刷新链接");
      refresh.type = "button";
      const id = rowKey(entry);
      refresh.disabled = refreshing.has(id) || location.protocol === "file:";
      refresh.onclick = async () => {
        refreshing.add(id);
        render();
        $("historyMessage").textContent = "正在查询任务产物…";
        try {
          await refreshTask(entry);
          $("historyMessage").textContent = "已查询任务 "+entry.id+"。";
        } catch (error) {
          $("historyMessage").textContent = error.message || "无法查询该任务。";
        } finally {
          refreshing.delete(id);
          render();
        }
      };
      rowActions.append(refresh);
      if (!knownExpired) {
        for (const [index,asset] of entry.assets.entries()) {
          const link = node("a",asset.type+" 原链接");
          link.href = asset.url;
          link.rel = "noopener noreferrer";
          link.target = "_blank";
          const save = node("button","下载 "+asset.type);
          save.type = "button";
          save.disabled = location.protocol === "file:";
          save.onclick = async () => {
            save.disabled = true;
            const tripo = entry.provider === "tripo";
            try { await saveAsset(asset,index,tripo ? "/tripo-asset" : "/asset",tripo ? $("trPrefix").value : $("prefix").value,entry.assets); }
            catch { $("historyMessage").textContent = "下载未完成，可尝试刷新链接或打开原链接。"; }
            finally { save.disabled = false; }
          };
          rowActions.append(link,save);
        }
      }
      row.append(info,rowActions);
      listing.append(row);
    }
  }

  function trim() {
    const ordered = sorted();
    let bytes = 2;
    for (const [index,entry] of ordered.entries()) {
      bytes += new Blob([JSON.stringify(entry)]).size+1;
      if (index >= TASK_HISTORY_LIMIT || bytes > TASK_HISTORY_BYTES) rows.delete(rowKey(entry));
    }
  }

  function save() {
    localStorage.setItem(TASK_HISTORY_KEY,JSON.stringify(sorted()));
  }

  function merge(entries) {
    for (const entry of entries) {
      const id = rowKey(entry);
      if (!rows.has(id) || (entry.updated || 0) >= (rows.get(id).updated || 0)) rows.set(id,entry);
    }
    trim();
    render();
  }

  function validate(entries) {
    if (!Array.isArray(entries) || entries.length > TASK_HISTORY_LIMIT) throw new Error("历史产物列表格式无效。");
    const cleaned = entries.map(checkedHistoryItem);
    if (cleaned.some(entry => !entry || !entry.updated)) throw new Error("历史产物记录格式无效。");
    return cleaned;
  }

  function record(entry) {
    const id = rowKey(entry);
    const saved = rows.get(id);
    const candidate = {...saved,...Object.fromEntries(Object.entries(entry).filter(([,value]) => value !== undefined))};
    const cleaned = checkedHistoryItem({...candidate,updated:Date.now()});
    if (!cleaned) return;
    rows.set(id,cleaned);
    trim();
    try { save(); }
    catch { $("historyMessage").textContent = "无法写入浏览器存储，可导出 JSON 备份本次历史。"; }
    render();
  }

  $("historyFilter").onchange = () => { visibleCount = 20; render(); };
  $("historyMore").onclick = () => { visibleCount += 20; render(); };
  try {
    const encoded = localStorage.getItem(TASK_HISTORY_KEY);
    if (encoded) merge(validate(JSON.parse(encoded)));
  } catch {
    $("historyMessage").textContent = "无法读取本机任务历史，可从之前导出的 JSON 恢复。";
  }
  render();
  return {record,validate,merge,save,export:sorted,forget() {
    localStorage.removeItem(TASK_HISTORY_KEY);
    rows.clear();
    $("historyMessage").textContent = "";
    render();
  }};
}

const submissionViewOrder = ["front","left","back","right","top","bottom","left_front","right_front"];

function submissionViews(names, fileFor, urlFor) {
  return submissionViewOrder.filter(view => Object.hasOwn(names,view)).map(view => ({
    view,label:names[view],file:fileFor?.(view),url:urlFor?.(view)?.trim()
  })).filter(item => item.file || item.url);
}

function viewPreviewItems(views) {
  return views.flatMap(({label,file,url}) => [
    ...(file ? [{label,file,image:true}] : []),
    ...(url ? [{label,url,image:true}] : [])
  ]);
}

function previewHttpUrl(value) {
  try {
    const url = new URL(value);
    return ["https:","http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function initSubmissionPreview(panel) {
  const tools = panel.querySelector(".submission-tools");
  const note = panel.querySelector("[data-preview-note]");
  const list = panel.querySelector("[data-preview-items]");
  const dialog = $("submitImageDialog");
  const buttons = [...tools.querySelectorAll("button")];
  const fileUrls = new Map();
  let draft = [];
  let submitted = [];
  let taskId = "";
  let current = "draft";

  function labelFor(item,url) {
    if (item.file) {
      const size = item.file.size < 1024*1024 ? Math.max(1,Math.round(item.file.size/1024))+" KB"
        : (item.file.size/(1024*1024)).toFixed(1)+" MB";
      return item.file.name+" · "+size;
    }
    if (item.url) return url ? url.hostname : "链接格式无效";
    return "";
  }

  function thumbnail(item,url) {
    const button = document.createElement("button");
    const placeholder = document.createElement("small");
    const image = document.createElement("img");
    button.type = "button";
    button.className = "submission-thumb";
    button.setAttribute("aria-label","放大查看"+item.label);
    image.alt = item.label;
    image.referrerPolicy = "no-referrer";
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("error",() => {
      button.hidden = true;
      placeholder.hidden = false;
    },{once:true});
    image.src = url;
    button.append(image);
    button.onclick = () => {
      const large = dialog.querySelector("img");
      $("submitImageTitle").textContent = item.label;
      large.alt = item.label;
      large.referrerPolicy = "no-referrer";
      large.src = url;
      dialog.showModal();
    };
    placeholder.textContent = "无法显示此图预览";
    placeholder.hidden = true;
    return [button,placeholder];
  }

  function render() {
    const liveFiles = new Set([...draft,...submitted].filter(item => item.image && item.file).map(item => item.file));
    for (const [file,url] of fileUrls) {
      if (!liveFiles.has(file)) {
        URL.revokeObjectURL(url);
        fileUrls.delete(file);
      }
    }
    const items = current === "submitted" ? submitted : draft;
    tools.hidden = !taskId;
    for (const button of buttons) button.setAttribute("aria-pressed",String(button.dataset.view === current));
    note.textContent = current === "submitted" ? "最近提交 · 任务 "+taskId :
      items.length ? "提交前可核对输入。点击图片放大查看。" : "选择输入后，这里会显示本次任务的预览。";
    list.replaceChildren(...items.map(item => {
      const row = document.createElement("div");
      row.className = "submission-item" + (item.text ? " submission-text" : "");
      const heading = document.createElement("strong");
      heading.textContent = item.label;
      row.append(heading);
      if (item.text) {
        const text = document.createElement("p");
        text.textContent = item.text;
        row.append(text);
      }
      const url = item.url ? previewHttpUrl(item.url) : null;
      if (item.image && item.file && !fileUrls.has(item.file)) fileUrls.set(item.file,URL.createObjectURL(item.file));
      const imageUrl = item.image && (item.file ? fileUrls.get(item.file) : url?.href);
      if (imageUrl) row.append(...thumbnail(item,imageUrl));
      const detail = labelFor(item,url);
      if (detail) {
        const caption = document.createElement("small");
        caption.textContent = detail;
        row.append(caption);
      }
      return row;
    }));
  }

  for (const button of buttons) button.onclick = () => {
    current = button.dataset.view;
    render();
  };
  render();

  return {
    update(items) {
      const same = items.length === draft.length && items.every((item,index) =>
        ["label","text","file","url","image"].every(key => item[key] === draft[index][key]));
      if (!same) {
        draft = items;
        current = "draft";
        render();
      }
    },
    commit(items,id) {
      submitted = items;
      taskId = id;
      current = "submitted";
      render();
    }
  };
}

function initLocalControls(isBusy) {
  if (location.protocol === "file:") return;
  const check = $("checkUpdates");
  const download = $("downloadUpdate");
  const exit = $("exitWorkbench");
  let supported = false;
  let pending = null;
  let latest = null;
  $("localControls").hidden = false;

  // The local service resolves the GitHub release. Never pass a profile, API
  // credentials or a client-supplied download URL to the updater.
  async function request(action,body = {}) {
    let response, data;
    try {
      response = await fetch("/local/"+action,{
        method:"POST", mode:"same-origin", redirect:"error", credentials:"omit",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
      });
      data = await response.json();
    } catch {
      throw new Error("无法连接本地工作台。请检查服务是否仍在运行。");
    }
    if (!response.ok || data.error) throw new Error(data.error || data.message || "操作失败，请稍后重试。");
    return data;
  }

  function message(text,error = false) {
    $("updatePanel").hidden = false;
    $("updatePanel").classList.toggle("error",error);
    $("updateMessage").textContent = text;
  }

  async function run(operation) {
    check.disabled = download.disabled = exit.disabled = true;
    try {
      await operation();
    } catch (error) {
      message(error.message,true);
    } finally {
      check.disabled = !supported || !!pending;
      download.disabled = exit.disabled = false;
    }
  }

  function ready(version) {
    pending = version;
    $("updateActions").hidden = true;
    message(`v${version} 已就绪。请保存需要保留的设置，点击「退出工作台」，再双击 Hy3D.exe 完成更新。原浏览器中已保存的密钥和设置会保留。`);
  }

  check.onclick = () => run(async () => {
    $("updateActions").hidden = true;
    message("正在检查 GitHub 最新正式版…");
    const release = await request("check");
    if (!release.available) {
      message(`当前已是最新版（v${release.version}）。`);
      return;
    }
    latest = release.latest;
    const size = release.size ? " · "+Math.ceil(release.size/1024)+" KB" : "";
    message(`发现新版本 v${latest}（Windows x64${size}）。下载后将在下次启动时安装。`);
    $("releaseNotes").href = "https://github.com/yourwjd123/hy3d-tokenhub-studio/releases/latest";
    $("updateActions").hidden = false;
  });

  download.onclick = () => run(async () => {
    message(`正在下载并校验 v${latest}…`);
    const result = await request("download",{version:latest});
    ready(result.pending);
  });

  const dialog = $("exitedDialog");
  dialog.oncancel = event => event.preventDefault();
  exit.onclick = () => {
    if (isBusy()) {
      message("有任务正在提交或查询。请等待请求完成或记下任务 ID 并停止轮询后再退出。",true);
      return;
    }
    const prompt = "确定停止本机工作台吗？所有页面的本地服务都会停止，云端任务会继续。请先保存配置、记下任务 ID 并等待上传和下载完成。未保存的输入和选图不会恢复。";
    if (!confirm(prompt)) return;
    run(async () => {
      await request("exit");
      $("exitedMessage").textContent = pending
        ? `可关闭此页面。请重新打开 Hy3D.exe 安装 v${pending}。`
        : "本地服务已停止，可以关闭此页面。";
      dialog.showModal();
    });
  };

  run(async () => {
    const status = await request("status");
    supported = status.supported;
    $("appVersion").textContent = "v"+status.version;
    if (!supported) check.title = "仅 Windows x64 支持手动更新";
    if (status.pending) ready(status.pending);
  });
}
