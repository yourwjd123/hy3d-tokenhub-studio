"use strict";

// Static path data only. User names and cloud task values always use textContent.
const symbols = {
  cube:"M12 1.7 22 7v10l-10 5.3L2 17V7zM2 7l10 5.3L22 7M12 12.3v10M7 4.4l10 5.3v5",
  box:"M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
  wire:"M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M3 17 12 2l9 15L3 7v10L21 7",
  sphere:"M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M5 14a8 8 0 0 1 9-9M8 20c6-1 10-6 12-11",
  tune:"M3 5h4m4 0h10M3 12h10m4 0h4M3 19h4m4 0h10M7 3v4h4V3zM13 10v4h4v-4zM7 17v4h4v-4z",
  refresh:"M21 4v6h-6M3 20v-6h6M4 8a9 9 0 0 1 17 2M3 14a9 9 0 0 0 17 2",
  gear:"M9 4l1-2h4l1 2 2 1 3-.2 2 4-2 2v2l2 2-2 4-3-.2-2 1-1 2h-4l-1-2-2-1-3 .2-2-4 2-2v-2L2 9l2-4 3 .2zM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  power:"M12 2v9M6 5a9 9 0 1 0 12 0", close:"M5 5l14 14M5 19 19 5",
  link:"M9 15l6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2",
  upload:"M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5", download:"M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5",
  trash:"M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  info:"M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7v.25",
  spark:"M10 4q1 9 8 9-7 1-8 9-1-8-8-9 7 0 8-9zM19 2v6m-3-3h6M4 3v4M2 5h4",
  fit:"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 8h8v8H8z",
  expand:"M3 9V3h6M3 3l6 6m6-6h6v6m0-6-6 6M3 15v6h6m-6 0 6-6m6 6h6v-6m0 6-6-6",
  target:"M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6m-11 0h.1",
  grid:"M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18",
  pen:"M3 21l1-5L17 3q1-1 2 0l2 2q1 1 0 2L8 20zM14 6l4 4",
  folder:"M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2zM2 10h20",
  panel:"M3 4h18v16H3zM15 4v16M7 9l3 3-3 3",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6",
  filter:"M2 4h20l-8 9v6l-4 2v-8z"
};
function symbol(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg"), path = document.createElementNS(ns,"path");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  path.setAttribute("d",symbols[name]);
  svg.append(path);
  return svg;
}
function initLayout() {
  const desk = $("desk");
  const key = "hy3d-tokenhub-studio.layout";
  let layout = {};
  try { layout = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const persist = () => { try { localStorage.setItem(key,JSON.stringify(layout)); } catch {} };
  function collapse(value) {
    layout.closed = value;
    desk.classList.toggle("closed",value);
    $("rightPane").hidden = value;
    $("expandTasks").hidden = !value;
  }
  collapse(layout.closed === true);
  $("collapseTasks").onclick = () => { collapse(true); persist(); $("expandTasks").focus(); };
  $("expandTasks").onclick = () => { collapse(false); persist(); $("collapseTasks").focus(); };
  for (const side of ["left","right"]) {
    const grip = $(side+"Grip");
    const set = n => {
      layout[side] = Math.max(side === "left" ? 268 : 240,Math.min(n,innerWidth*.34));
      desk.style.setProperty("--"+side,layout[side]+"px");
    };
    if (Number.isFinite(layout[side])) set(layout[side]);
    grip.onpointerdown = e => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      grip.onpointermove = event => set(side === "left" ? event.clientX : desk.clientWidth-event.clientX);
    };
    grip.onlostpointercapture = () => { grip.onpointermove = null; persist(); };
    grip.ondblclick = () => { desk.style.removeProperty("--"+side); delete layout[side]; persist(); };
  }
}

function initDesk() {
  initLayout();
  const each = (q,fn) => document.querySelectorAll(q).forEach(fn);
  const pressed = (button,value) => button.setAttribute("aria-pressed",String(value));
  each("[data-i]",e => e.prepend(symbol(e.dataset.i)));
  const viewer = createModelViewer("stage");
  const sample = {name:"瑞狮机甲",sample:true};
  let current = sample, selected = null, state = "", items = [], tab = "all", toastTimer;
  const progress = new Map();
  let latestResult;
  const isTripo = () => $("hyPanel").hidden;
  const match = (a,b) => a && b && a.provider === b.provider && a.id === b.id;
  const related = (item,entry) => entry && item.task === entry.id &&
    item.platform === (entry.provider === "hy" ? "hy3d" : "tripo");
  const find = entry => items.find(i => related(i,entry) && /\.glb$/i.test(i.name));
  const isExpired = e => e.expired || (e.expires && e.expires <= Date.now());

  function status(message,error=false) {
    const toast = $("toast");
    const modal = document.querySelector("dialog[open]");
    (modal || document.querySelector("main")).append(toast);
    toast.querySelector("span").textContent = message;
    toast.classList.toggle("error",error);
    toast.hidden = !message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.hidden = true,error ? 9000 : 3500);
  }
  $("toast").querySelector("button").onclick = () => $("toast").hidden = true;
  $("closeUpdate").onclick = () => $("updatePanel").hidden = true;
  each("[data-close]",b => b.onclick = () => b.closest("dialog").close());
  each("[data-open]",b => b.onclick = () => $(b.dataset.open).showModal());
  each(".drawer",d => d.addEventListener("close",() => {
    if (d.contains($("toast"))) $("toast").hidden = true;
  }));
  each(".drawer",d => d.addEventListener("click",e => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) d.close();
  }));
  function settings() {
    if (!$("settingsDialog").open) $("settingsDialog").showModal();
  }
  $("manageFolder").onclick = () => { $("settingsDialog").close(); $("showLibrary").click(); };
  $("applyProxy").onclick = async () => {
    try {
      const response = await fetch("/local/proxy",{method:"POST",mode:"same-origin",redirect:"error",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({url:$("proxyUrl").value.trim()})});
      const result = await response.json();
      $("proxyHint").textContent = response.ok ? "已应用并保存到本机。" : result.message || result.error;
    } catch { $("proxyHint").textContent = "无法连接本地工作台。"; }
  };
  function queryTab(tr) {
    $("hyQueryBox").hidden = tr;
    $("trQueryBox").hidden = !tr;
    pressed($("hyQueryTab"),!tr);
    pressed($("trQueryTab"),tr);
  }
  $("hyQueryTab").onclick = () => queryTab(false);
  $("trQueryTab").onclick = () => queryTab(true);
  $("allJobs").addEventListener("click",() => queryTab(isTripo()));
  queryTab(isTripo());
  document.addEventListener("pointerdown",e => {
    if (!e.target.closest("#presets")) $("presets").open = false;
  });

  function countViews() {
    const views = Object.keys(isTripo() ? TRIPO_VIEWS : cropViews);
    const files = views.filter(view => $("local-"+view).files.length).length;
    $("viewFileCount").textContent = files+" / "+views.length;
    for (const [group,output] of [["hyLinkFields","hyLinkCount"],["trLinkFields","trLinkCount"]]) {
      const inputs = Array.from($(group).querySelectorAll("input"));
      $(output).textContent = inputs.filter(input => input.value.trim()).length+" / "+inputs.length;
    }
  }
  $("generationPanel").addEventListener("input",event => {
    if (event.target.closest(".view-group")) countViews();
  });
  function sync() {
    countViews();
    const mode = $("mode").value;
    const remote = mode === "url" || mode === "multi";
    $("urlMode").hidden = mode === "text";
    $("urlMode").lastChild.textContent = remote ? "本地图片" : "链接";
    pressed($("urlMode"),remote);
    each("[data-mode]",b => {
      const choice = b.dataset.mode;
      b.disabled = !Array.from($("mode").options).some(o => o.value === choice);
      pressed(b,choice === ({url:"file",multi:"localMulti"}[mode] || mode));
    });
    $("resolutionField").hidden = $("textureField").hidden;
    each("[data-res]",b => {
      b.hidden = $("resolution").querySelector('[value="'+b.dataset.res+'"]').disabled;
      pressed(b,$("resolution").value === b.dataset.res);
    });
    $("hyBill").hidden = $("hySubmitPreview").hidden = isTripo();
    $("trBill").hidden = $("trSubmitPreview").hidden = !isTripo();
  }
  function mode(value) {
    $("mode").value = value;
    $("mode").dispatchEvent(new Event("change",{bubbles:true}));
  }
  each("[data-mode]",b => b.onclick = () => mode(b.dataset.mode));
  $("urlMode").onclick = () => mode(({url:"file",multi:"localMulti",file:"url",localMulti:"multi"})[$("mode").value]);
  each("[data-res]",b => b.onclick = () => {
    $("resolution").value = b.dataset.res;
    $("resolution").dispatchEvent(new Event("input"));
    sync();
  });
  $("pickImage").onclick = $("replaceImage").onclick = () => $("image").click();
  $("removeImage").onclick = () => {
    $("image").value = "";
    $("image").dispatchEvent(new Event("change",{bubbles:true}));
  };
  $("image").addEventListener("change",() => {
    const img = $("chosenThumb"), file = $("image").files[0];
    if (img.src) URL.revokeObjectURL(img.src);
    $("chosen").hidden = !file;
    $("pickImage").hidden = !!file;
    if (file) {
      img.src = URL.createObjectURL(file);
      $("chosenName").textContent = file.name;
    }
  });
  for (const zone of [$("stage"),$("fileField")]) {
    zone.ondragover = e => e.preventDefault();
    zone.ondrop = e => {
      e.preventDefault();
      const files = e.dataTransfer.files;
      if (isTripo() || files.length !== 1 || !/^image\/(png|jpeg|webp)$/.test(files[0].type))
        return status("请在对应的输入区选择文件。",true);
      mode("file");
      $("image").files = files;
      $("image").dispatchEvent(new Event("change",{bubbles:true}));
    };
  }

  function display(draft) {
    const pane = $(isTripo() ? "trSubmitPreview" : "hySubmitPreview");
    const input = !!pane.querySelector(".submission-item,.submission-tools:not([hidden])");
    draft = draft && input;
    $("switchView").hidden = !input;
    $("switchView").textContent = draft ? "查看模型" : "查看输入";
    $("stage").classList.toggle("draft",draft);
    $("draftPane").hidden = !draft;
    $("editName").hidden = draft || !current.id;
    $("fileName").textContent = draft ? "输入预览" : current.name;
    $("fileName").title = $("fileName").textContent;
    $("fileState").textContent = draft ? pane.querySelector(".submission-note").textContent : state;
    $("downloads").disabled = !selected || draft;
  }
  $("switchView").onclick = () => display($("draftPane").hidden);
  each("#showHy,#showTripo,#usePreset",b => b.addEventListener("click",() => {
    $("showGeneration").click();
    render();
    sync();
    display(true);
  }));
  for (const id of ["hySubmitPreview","trSubmitPreview"]) {
    new MutationObserver(() => {
      if (!$(id).hidden) display(true);
    }).observe($(id).querySelector(".submission-items"),{childList:true});
  }
  $("generationPanel").addEventListener("change",() => {
    sync();
    if ($("workspace").hidden) $("showGeneration").click();
  });
  each("[data-viewmode]",b => b.onclick = () => {
    $("stageDisplay").value = b.dataset.viewmode;
    $("stageDisplay").dispatchEvent(new Event("change"));
    each("[data-viewmode]",other => pressed(other,other===b));
  });
  $("centerView").onclick = () => $("stageReset").click();
  $("gridToggle").onclick = () => {
    const ground = document.querySelector(".ground");
    ground.hidden = !ground.hidden;
    pressed($("gridToggle"),!ground.hidden);
  };
  $("fullScreen").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $("stage").requestFullscreen();
    } catch { status("浏览器未允许全屏。",true); }
  };
  $("openFolder").onclick = async () => {
    try { await libraryRequest("open"); } catch (err) { status(err.message,true); }
  };
  $("editName").onclick = async () => {
    const before = current;
    const value = prompt("重命名模型",before.name.slice(0,-4))?.trim();
    if (!value) return;
    const name = value.replace(/\.glb$/i,"")+".glb";
    try {
      const result = await libraryRequest("rename",{id:before.id,name});
      const renamed = result.items.find(i => i.name === name);
      library(result.items,before.id,renamed);
      $("libraryPanel").dispatchEvent(new Event("library-saved"));
    } catch (err) { status(err.message,true); }
  };
  function library(list,oldId,renamed) {
    items = list;
    if (renamed && current.id === oldId) {
      current = renamed;
      display(false);
    }
    render();
  }
  function openModel(item,entry,info) {
    $("showGeneration").click();
    selected = entry || taskHistory.export().find(e => related(item,e));
    current = item;
    state = info || (item.sample ? "内置示例 · 拖动旋转，滚轮缩放" : "✓  已入库");
    display(false);
    viewer.show(item);
    render();
  }

  function downloads(entry) {
    const tr = entry.provider === "tripo";
    const live = $(tr ? "trAssets" : "assets").dataset.task === entry.id &&
      $(tr ? "trAssets" : "assets").childElementCount > 0;
    if (live) return showLive(tr);
    $("assetsBox").hidden = $("trAssetsBox").hidden = true;
    const list = $("selectedAssets");
    list.replaceChildren();
    list.className = "card stack";
    if (isExpired(entry)) list.textContent = "云端链接已过期，请从全部任务刷新链接。";
    else entry.assets.forEach((asset,index) => {
      const row = document.createElement("div");
      row.className = "actions";
      const save = document.createElement("button");
      save.textContent = "下载 "+asset.type;
      save.onclick = async () => {
        save.disabled = true;
        try { await saveAsset(asset,index,tr ? "/tripo-asset" : "/asset",$(tr ? "trPrefix" : "prefix").value,entry.assets); }
        catch { status("下载失败，请刷新链接后重试。",true); }
        finally { save.disabled = false; }
      };
      row.append(save);
      addLibraryActions(row,entry,asset);
      list.append(row);
    });
    list.hidden = false;
    $("resultDialog").showModal();
  }
  function showLive(tr) {
    $("selectedAssets").hidden = true;
    $("assetsBox").hidden = tr;
    $("trAssetsBox").hidden = !tr;
    $("resultDialog").showModal();
  }
  $("hyShowResult").onclick = () => showLive(false);
  $("trShowResult").onclick = () => showLive(true);
  $("downloads").onclick = () => downloads(selected);
  $("trNext").addEventListener("click",() => { $("resultDialog").close(); $("tasksDialog").close(); $("showTripo").click(); });

  const day = time => {
    const d = new Date(time);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  };
  function render() {
    const list = $("jobList");
    if (selected && !taskHistory.export().some(e => match(e,selected))) {
      selected = null;
      $("downloads").disabled = true;
    }
    const pending = pendingTasks.export();
    const active = pending.find(e => e.provider === (isTripo() ? "tripo" : "hy")) || pending[0];
    const indicator = $("progressPane");
    indicator.hidden = !active;
    if (active) {
      const tr = active.provider === "tripo";
      const percent = tr ? progress.get(active.id) : null;
      indicator.textContent = (tr ? "Tripo" : "混元")+" · "+(percent != null ? percent+"%" : "有未完成任务")+"   ›";
      indicator.onclick = () => { queryTab(tr); $("tasksDialog").showModal(); };
    }
    const entries = [...pending,...taskHistory.export()].sort((a,b) =>
      (b.time || b.updated) - (a.time || a.updated));
    const query = $("jobSearch").value.trim().toLowerCase();
    const source = $("jobSource").value;
    const filter = $("jobDay").value;
    list.replaceChildren();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate()-1);
    let group;
    const node = (kind,cls,text="") => {
      const el = document.createElement(kind);
      el.className = cls;
      el.textContent = text;
      return el;
    };
    for (const e of entries) {
      const active = !!e.time;
      if ((tab !== "all" && active !== (tab === "active")) || (source && source !== e.provider)) continue;
      const time = e.time || e.updated;
      const date = day(time);
      if (filter && filter !== date) continue;
      const provider = e.provider === "hy" ? "混元" : "Tripo";
      const model = find(e);
      const name = model?.name || provider+" · "+e.id;
      if (![name,provider,e.id,e.model,e.type].join(" ").toLowerCase().includes(query)) continue;
      if (date !== group) {
        list.append(node("div","day",date === day(Date.now()) ? "今天" : date === day(yesterday) ? "昨天" : date));
        group = date;
      }
      const row = node("button","job");
      const thumb = node("span","thumb"), meta = node("span","meta");
      const image = e.assets?.find(a => /preview|thumbnail|image/i.test(a.type) || /\.(png|jpe?g|webp)$/i.test(new URL(a.url).pathname));
      // Imported histories must never trigger background requests to arbitrary hosts.
      const trusted = /\.(myqcloud\.com|tencentcos\.cn|qcloudimg\.com|qcloudimg\.tencent-cloud\.cn|tripo3d\.(ai|com))$/i;
      if (image && !isExpired(e) && trusted.test(new URL(image.url).hostname)) {
        const img = node("img","");
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => thumb.replaceChildren(symbol("cube"));
        img.src = image.url;
        thumb.append(img);
      } else thumb.append(symbol("cube"));
      row.title = name+" · "+e.id;
      const percent = active && e.provider === "tripo" ? progress.get(e.id) : null;
      meta.append(node("b","",name),node("small","",new Date(time).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})),
        node("em","",active ? (percent != null ? "进行中 · "+percent+"%" : "待完成") : isExpired(e) ? "链接过期" : "✓  已完成"));
      if (percent != null) {
        const bar = node("progress","");
        bar.max = 100; bar.value = percent;
        meta.append(bar);
      }
      pressed(row,!!match(e,selected));
      row.append(thumb,meta);
      row.onclick = () => {
        if (active) {
          queryTab(e.provider === "tripo");
          $("tasksDialog").showModal();
        } else if (model) openModel(model,e);
        else downloads(e);
      };
      list.append(row);
    }
    if (!list.childElementCount) list.append(node("div","empty",entries.length ? "没有匹配的任务" : "生成后，任务会显示在这里"));
  }
  each("[data-tab]",b => b.onclick = () => {
    tab = b.dataset.tab;
    each("[data-tab]",other => pressed(other,b===other));
    render();
  });
  for (const [id,box] of [["toggleSearch","jobSearch"],["toggleFilters","jobFilters"]]) {
    $(id).onclick = () => {
      $(box).hidden = !$(box).hidden;
      if (box === "jobSearch") {
        if ($(box).hidden) { $(box).value = ""; render(); }
        else $(box).focus();
      }
    };
  }
  $("clearFilters").onclick = () => { $("jobSource").value = $("jobDay").value = ""; render(); };
  for (const id of ["jobSource","jobDay","jobSearch"]) $(id).oninput = render;

  window.studioDesk = {
    sync,settings,status,render,library,openModel,
    result(entry) {
      latestResult = entry;
      const model = find(entry);
      if (model && !$("workspace").hidden) openModel(model,entry);
      else status("任务完成，可从任务记录查看产物。");
    },
    progress(id,value) {
      if (Number.isFinite(value)) { progress.set(id,value); render(); }
    },
    saved(entry,item,auto) {
      items = [item,...items.filter(i => i.id !== item.id)];
      if (/\.glb$/i.test(item.name) && match(entry,latestResult)) {
        if ($("workspace").hidden) {
          render();
          status("已入库 · "+item.name);
        } else openModel(item,entry,auto ? "✓  已自动入库" : "✓  已入库");
      } else render();
    }
  };
  sync();
  openModel(sample);
  if (taskHistory.export().length) libraryRequest("status").then(data => {
    library(data.items);
    const last = taskHistory.export().find(e => find(e));
    if (last && current === sample && !$("workspace").hidden && $("draftPane").hidden) openModel(find(last),last);
  }).catch(() => {});
}
